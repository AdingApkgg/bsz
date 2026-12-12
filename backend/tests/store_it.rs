//! Store behaviour against real PostgreSQL and Valkey.

mod common;

use std::collections::HashMap;
use std::sync::LazyLock;

use busuanzi_rs::store::{counters, day, flush, hash, keys, pg, snapshot, Store};
use common::*;

static SERIAL: LazyLock<tokio::sync::Mutex<()>> = LazyLock::new(|| tokio::sync::Mutex::new(()));

async fn hit(st: &Store, site: &str, path: &str, who: &str) -> counters::Counts {
    counters::record(st, site, &format!("{site}:{path}"), who)
        .await
        .unwrap()
}

#[tokio::test]
async fn hits_are_counted_and_flushed() {
    let _g = SERIAL.lock().await;
    let st = store().await;
    reset(&st).await;

    hit(&st, "a.test", "/", "v1").await;
    hit(&st, "a.test", "/", "v2").await;
    let c = hit(&st, "a.test", "/", "v1").await;
    assert_eq!((c.site_pv, c.site_uv, c.page_pv), (3, 2, 3));
    hit(&st, "a.test", "/b", "v3").await;

    let got = counters::get(&st, "a.test", "a.test:/").await.unwrap();
    assert_eq!((got.site_pv, got.site_uv, got.page_pv), (4, 3, 3));

    flush::flush_dirty(&st).await.unwrap();
    assert_eq!(site_row(&st, "a.test").await, Some((4, 3)));
    let pages = pg::pages_by_keys(&st.pg, &["a.test:/".into(), "a.test:/b".into()])
        .await
        .unwrap();
    assert_eq!(pages.len(), 2);
    assert!(pages.iter().any(|(_, _, pv)| *pv == 3));
    assert!(pages.iter().any(|(_, _, pv)| *pv == 1));

    let today = day::shift_days(&st.today(), 0).unwrap();
    let daily = pg::site_daily_by(&st.pg, &["a.test".into()], &[today.parse().unwrap()])
        .await
        .unwrap();
    assert_eq!(daily, vec![("a.test".into(), today.parse().unwrap(), 4, 3)]);
}

#[tokio::test]
async fn reconcile_repairs_valkey_from_postgres() {
    let _g = SERIAL.lock().await;
    let st = store().await;
    reset(&st).await;

    hit(&st, "r.test", "/", "v1").await;
    hit(&st, "r.test", "/", "v2").await;
    hit(&st, "r.test", "/", "v1").await;
    flush::flush_dirty(&st).await.unwrap();
    let ks = st.keys.clone();

    // Valkey loses the counters: they come back from PostgreSQL.
    let mut con = st.valkey.clone();
    redis::cmd("DEL")
        .arg(ks.site_pv("r.test"))
        .arg(ks.site_uv("r.test"))
        .query_async::<()>(&mut con)
        .await
        .unwrap();
    flush::reconcile(&st, &[st.today()]).await.unwrap();
    let got = counters::get(&st, "r.test", "r.test:/").await.unwrap();
    assert_eq!((got.site_pv, got.site_uv), (3, 2));

    // Valkey fell behind (a stale replica, a partial restore): PostgreSQL is added on top.
    counters::set_site_pv(&st, "r.test", 1).await.unwrap();
    flush::reconcile(&st, &[st.today()]).await.unwrap();
    let got = counters::get(&st, "r.test", "r.test:/").await.unwrap();
    assert_eq!(got.site_pv, 4);
    assert_eq!(site_row(&st, "r.test").await, Some((4, 2)));
}

#[tokio::test]
async fn rename_and_merge_move_everything() {
    let _g = SERIAL.lock().await;
    let st = store().await;
    reset(&st).await;

    hit(&st, "a.test", "/x", "v1").await;
    hit(&st, "a.test", "/x", "v2").await;
    hit(&st, "a.test", "/y", "v1").await;
    hit(&st, "b.test", "/x", "v3").await;
    hit(&st, "b.test", "/x", "v3").await;
    hit(&st, "b.test", "/x", "v1").await;
    flush::flush_dirty(&st).await.unwrap();

    let pairs = vec![
        ("a.test:/x".to_string(), "c.test:/x".to_string()),
        ("a.test:/y".to_string(), "c.test:/y".to_string()),
    ];
    counters::move_site(&st, "a.test", "c.test", &pairs)
        .await
        .unwrap();
    pg::rename_site(&st.pg, "a.test", "c.test").await.unwrap();
    let c_pages: Vec<(String, String)> = pairs
        .iter()
        .map(|(_, new_pk)| ("c.test".to_string(), new_pk.clone()))
        .collect();
    flush::flush_keys(&st, &["c.test".into()], &c_pages)
        .await
        .unwrap();

    assert_eq!(site_row(&st, "a.test").await, None);
    assert_eq!(site_row(&st, "c.test").await, Some((3, 2)));
    let totals = counters::site_totals(&st, &["c.test".into()])
        .await
        .unwrap();
    assert_eq!(totals["c.test"], (3, 2));
    assert_eq!(
        pg::site_page_keys(&st.pg, "c.test").await.unwrap(),
        vec!["c.test:/x", "c.test:/y"]
    );

    let pairs = vec![("b.test:/x".to_string(), "c.test:/x".to_string())];
    counters::merge_site(&st, "b.test", "c.test", &pairs)
        .await
        .unwrap();
    pg::merge_site(&st.pg, "b.test", "c.test").await.unwrap();
    flush::flush_keys(
        &st,
        &["c.test".into()],
        &[("c.test".into(), "c.test:/x".into())],
    )
    .await
    .unwrap();

    assert_eq!(site_row(&st, "b.test").await, None);
    assert_eq!(site_row(&st, "c.test").await, Some((6, 3)));
    let pages = pg::pages_by_keys(&st.pg, &["c.test:/x".into()])
        .await
        .unwrap();
    assert_eq!(pages, vec![("c.test".into(), "c.test:/x".into(), 5)]);
    let totals = counters::site_totals(&st, &["b.test".into(), "c.test".into()])
        .await
        .unwrap();
    assert_eq!(totals["b.test"], (0, 0));
    assert_eq!(totals["c.test"], (6, 3));
}

#[tokio::test]
async fn snapshot_roundtrip_keeps_numbers() {
    let _g = SERIAL.lock().await;
    let st = store().await;
    reset(&st).await;

    for who in ["v1", "v2", "v3", "v4"] {
        hit(&st, "s.test", "/", who).await;
        hit(&st, "s.test", "/", who).await;
    }
    flush::flush_dirty(&st).await.unwrap();

    let snap = snapshot::export(&st).await.unwrap();
    let json = serde_json::to_string(&snap).unwrap();
    assert!(json.contains("\"format\":\"busuanzi-rs\""));

    reset(&st).await;
    let back: snapshot::Snapshot = serde_json::from_str(&json).unwrap();
    let counts = snapshot::apply(&st, &back, Some(&HashMap::new()))
        .await
        .unwrap();
    assert_eq!((counts.sites, counts.pages, counts.visitors), (1, 1, 4));

    let got = counters::get(&st, "s.test", "s.test:/").await.unwrap();
    assert_eq!((got.site_pv, got.site_uv, got.page_pv), (8, 4, 8));
    assert_eq!(site_row(&st, "s.test").await, Some((8, 4)));
    // New visitors still extend the restored set.
    let got = hit(&st, "s.test", "/", "v5").await;
    assert_eq!(got.site_uv, 5);
}

#[tokio::test]
async fn legacy_sqlite_import_keeps_uv_continuous() {
    let _g = SERIAL.lock().await;
    let st = store().await;
    reset(&st).await;

    // What busuanzi-rs <= 0.2 wrote: visitor hashes produced by the same function.
    let path = std::env::temp_dir().join(format!("bsz-legacy-{}.db", std::process::id()));
    let _ = std::fs::remove_file(&path);
    {
        let db = rusqlite::Connection::open(&path).unwrap();
        db.execute_batch(
            "CREATE TABLE sites (key TEXT PRIMARY KEY, pv INTEGER, uv INTEGER);
             CREATE TABLE pages (key TEXT PRIMARY KEY, pv INTEGER);
             CREATE TABLE visitors (site_key TEXT, hash INTEGER, PRIMARY KEY (site_key, hash));",
        )
        .unwrap();
        db.execute("INSERT INTO sites VALUES ('old.test', 10, 5)", [])
            .unwrap();
        db.execute("INSERT INTO pages VALUES ('old.test:/', 7)", [])
            .unwrap();
        for who in ["u1", "u2", "u3", "u4", "u5"] {
            db.execute(
                "INSERT INTO visitors VALUES ('old.test', ?1)",
                [hash::visitor_hash(who) as i64],
            )
            .unwrap();
        }
    }

    let data = snapshot::read_sqlite(path.to_str().unwrap(), false).unwrap();
    let _ = std::fs::remove_file(&path);
    let (snap, visitors) = snapshot::from_sqlite(data);
    let counts = snapshot::apply(&st, &snap, Some(&visitors)).await.unwrap();
    assert_eq!((counts.sites, counts.pages, counts.visitors), (1, 1, 5));

    let got = counters::get(&st, "old.test", "old.test:/").await.unwrap();
    assert_eq!((got.site_pv, got.site_uv, got.page_pv), (10, 5, 7));
    assert_eq!(site_row(&st, "old.test").await, Some((10, 5)));

    // A returning visitor is not counted again; a new one is.
    let got = hit(&st, "old.test", "/", "u3").await;
    assert_eq!((got.site_pv, got.site_uv), (11, 5));
    let got = hit(&st, "old.test", "/", "u9").await;
    assert_eq!(got.site_uv, 6);
}

#[tokio::test]
async fn day_rollover_prunes_old_keys_and_snapshots_the_hll() {
    let _g = SERIAL.lock().await;
    let st = store().await;
    reset(&st).await;

    hit(&st, "d.test", "/", "v1").await;
    hit(&st, "d.test", "/", "v2").await;
    flush::flush_dirty(&st).await.unwrap();

    let today = st.today();
    let old = day::shift_days(&today, -3).unwrap();
    pg::meta_set(&st.pg, pg::LAST_ROLLOVER, &old).await.unwrap();
    let ks = st.keys.clone();
    let mut con = st.valkey.clone();
    redis::cmd("INCR")
        .arg(ks.site_day_pv("d.test", &old))
        .query_async::<i64>(&mut con)
        .await
        .unwrap();

    flush::housekeeping(&st).await.unwrap();

    assert_eq!(valkey_int(&st, &ks.site_day_pv("d.test", &old)).await, 0);
    assert!(valkey_int(&st, &ks.site_day_pv("d.test", &today)).await >= 1);
    assert_eq!(
        pg::meta_get(&st.pg, pg::LAST_ROLLOVER)
            .await
            .unwrap()
            .as_deref(),
        Some(today.as_str())
    );
    let row = pg::get_site(&st.pg, "d.test").await.unwrap().unwrap();
    assert!(
        row.5.is_some(),
        "visitor set snapshot is stored at rollover"
    );

    // Running twice the same day is a no-op.
    flush::housekeeping(&st).await.unwrap();
    assert!(valkey_int(&st, &ks.site_day_pv("d.test", &today)).await >= 1);
}

#[tokio::test]
async fn deletes_remove_rows_and_keys() {
    let _g = SERIAL.lock().await;
    let st = store().await;
    reset(&st).await;

    hit(&st, "x.test", "/", "v1").await;
    hit(&st, "x.test", "/p", "v1").await;
    flush::flush_dirty(&st).await.unwrap();
    let ks = st.keys.clone();

    counters::delete_page_keys(&st, "x.test", "x.test:/p")
        .await
        .unwrap();
    pg::delete_page(&st.pg, "x.test", "x.test:/p")
        .await
        .unwrap();
    assert_eq!(valkey_int(&st, &ks.page_pv("x.test", "x.test:/p")).await, 0);
    assert!(pg::pages_by_keys(&st.pg, &["x.test:/p".into()])
        .await
        .unwrap()
        .is_empty());

    counters::delete_site_keys(&st, "x.test", &["x.test:/".into()])
        .await
        .unwrap();
    pg::delete_site(&st.pg, "x.test").await.unwrap();
    assert_eq!(valkey_int(&st, &ks.site_pv("x.test")).await, 0);
    assert_eq!(site_row(&st, "x.test").await, None);
    assert!(pg::all_page_keys(&st.pg).await.unwrap().is_empty());

    // A key must be safe before it ends up in a Valkey key name.
    assert!(keys::valid_site_key("example.com"));
    assert!(!keys::valid_site_key("a{b}"));
    assert!(!keys::valid_site_key(""));
}
