//! Exercise both upload endpoints against the same live, partly unflushed dataset.
mod common;

use std::time::Duration;

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use busuanzi_rs::{
    http,
    store::{counters, flush, pg, Store},
};
use common::*;
use reqwest::{
    multipart::{Form, Part},
    Client, StatusCode,
};
use serde_json::{json, Value};

async fn upload(client: &Client, url: &str, bytes: &[u8], expected: StatusCode) -> Value {
    let res = client
        .post(url)
        .bearer_auth("test-token")
        .multipart(Form::new().part("file", Part::bytes(bytes.to_vec()).file_name("upload")))
        .send()
        .await
        .unwrap();
    let status = res.status();
    let body: Value = res.json().await.unwrap();
    assert_eq!(status, expected, "{body}");
    assert_eq!(body["success"], expected.is_success(), "{body}");
    body["data"].clone()
}

async fn keys(st: &Store) -> Vec<String> {
    let mut keys: Vec<String> = redis::cmd("KEYS")
        .arg(st.keys.all_pattern())
        .query_async(&mut st.valkey.clone())
        .await
        .unwrap();
    keys.sort();
    keys
}

async fn dump(st: &Store, key: String) -> String {
    let bytes: Vec<u8> = redis::cmd("DUMP")
        .arg(key)
        .query_async(&mut st.valkey.clone())
        .await
        .unwrap();
    B64.encode(bytes)
}

fn legacy(orphan: bool) -> Vec<u8> {
    let path = std::env::temp_dir().join(format!("bsz-preview-{:032x}.db", rand::random::<u128>()));
    let db = rusqlite::Connection::open(&path).unwrap();
    db.execute_batch(
        "PRAGMA journal_mode=WAL;
         CREATE TABLE sites (key TEXT PRIMARY KEY, pv INTEGER, uv INTEGER);
         CREATE TABLE pages (key TEXT PRIMARY KEY, pv INTEGER);
         CREATE TABLE visitors (site_key TEXT, hash INTEGER);
         INSERT INTO sites VALUES ('old.test', 6, 1);
         INSERT INTO pages VALUES ('old.test:/', 3);
         INSERT INTO visitors VALUES ('old.test', -1);",
    )
    .unwrap();
    if orphan {
        db.execute("INSERT INTO pages VALUES ('missing.test:/', 1)", [])
            .unwrap();
    }
    drop(db);
    let bytes = std::fs::read(&path).unwrap();
    std::fs::remove_file(path).unwrap();
    bytes
}

#[tokio::test]
async fn preview_and_rejected_imports_do_not_replace_or_flush() {
    let st = store().await;
    reset(&st).await;
    for site in ["keep.test", "gone.test"] {
        counters::record(&st, site, &format!("{site}:/"), "visitor")
            .await
            .unwrap();
    }
    flush::flush_dirty(&st).await.unwrap();
    counters::record(&st, "pending.test", "pending.test:/", "v")
        .await
        .unwrap();
    let before = keys(&st).await;
    let hll = dump(&st, st.keys.site_uv("keep.test")).await;
    let not_hll = dump(&st, st.keys.site_pv("keep.test")).await;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let import = format!("http://{}/api/admin/import", listener.local_addr().unwrap());
    let preview = format!("{import}/preview");
    let app = http::app(st.clone());
    tokio::spawn(async move {
        axum::serve(
            listener,
            app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
        )
        .await
        .unwrap();
    });
    let client = Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .unwrap();
    let snap = json!({
        "format":"busuanzi-rs", "version":3, "exported_at":"2026-01-01T00:00:00Z",
        "sites":[{"site_key":"keep.test","pv":42,"uv_base":0,"uv_hll":hll},
                 {"site_key":"new.test","pv":3,"uv_base":1}],
        "pages":[{"site_key":"keep.test","page_key":"keep.test:/","path":"/","pv":8},
                 {"site_key":"keep.test","page_key":"keep.test:/b","path":"/b","pv":4}],
        "site_daily":[{"site_key":"keep.test","day":"2026-01-01","pv":8,"uv":1}],
        "page_daily":[{"site_key":"keep.test","page_key":"keep.test:/","day":"2026-01-01","pv":8},
                      {"site_key":"keep.test","page_key":"keep.test:/","day":"2026-01-02","pv":2}]
    });
    let bytes = serde_json::to_vec(&snap).unwrap();
    let result = upload(&client, &preview, &bytes, StatusCode::OK).await;
    for kind in ["sites", "pages"] {
        assert_eq!(result[kind], json!({"added":1,"overwritten":1,"removed":1}));
    }
    assert_eq!(result["days"], 2);
    assert!(!result["warnings"].as_array().unwrap().is_empty());
    let mut old = snap.clone();
    old.as_object_mut().unwrap().remove("site_daily");
    old.as_object_mut().unwrap().remove("page_daily");
    old["sites"][0]["uv_base"] = json!(-1);
    assert_eq!(
        upload(
            &client,
            &preview,
            &serde_json::to_vec(&old).unwrap(),
            StatusCode::OK
        )
        .await["days"],
        0
    );
    let sqlite = legacy(false);
    let result = upload(&client, &preview, &sqlite, StatusCode::OK).await;
    assert_eq!(
        result["sites"],
        json!({"added":1,"overwritten":0,"removed":2})
    );
    assert_eq!(result["pages"]["added"], 1);
    assert_eq!(result["days"], 0);

    let mut bad = vec![legacy(true), b"SQLite format 3\0".to_vec(), b"{}".to_vec()];
    for (pointer, value) in [
        ("/version", json!(99)),
        ("/format", json!("unknown")),
        ("/sites/0/uv_hll", json!("%%%")),
        ("/sites/0/uv_hll", json!("AQID")),
        ("/sites/0/uv_hll", json!(not_hll)),
        ("/sites/0/uv_base", json!(i64::MAX)),
        ("/sites/0/uv_base", json!(-2)),
        ("/pages/0/path", json!("/wrong")),
        ("/pages/0/site_key", json!("new.test")),
        ("/site_daily/0/site_key", json!("absent.test")),
        ("/site_daily/0/uv", json!(-1)),
        ("/page_daily/0/site_key", json!("new.test")),
        ("/page_daily/0/page_key", json!("keep.test:/missing")),
        ("/page_daily/0/pv", json!(-1)),
        ("/page_daily/0/day", json!("2026-02-31")),
    ] {
        let mut invalid = snap.clone();
        *invalid.pointer_mut(pointer).unwrap() = value;
        bad.push(serde_json::to_vec(&invalid).unwrap());
    }
    for array in ["sites", "pages", "site_daily", "page_daily"] {
        let mut invalid = snap.clone();
        invalid[array]
            .as_array_mut()
            .unwrap()
            .push(snap[array][0].clone());
        bad.push(serde_json::to_vec(&invalid).unwrap());
    }
    for input in bad {
        for url in [&preview, &import] {
            upload(&client, url, &input, StatusCode::BAD_REQUEST).await;
        }
    }
    assert_eq!(keys(&st).await, before);
    assert_eq!(dump(&st, st.keys.site_uv("keep.test")).await, hll);
    assert_eq!(valkey_int(&st, &st.keys.site_pv("pending.test")).await, 1);
    assert_eq!(site_row(&st, "pending.test").await, None);
    assert_eq!(site_row(&st, "keep.test").await, Some((1, 1)));
    assert_eq!(pg::all_page_keys(&st.pg).await.unwrap().len(), 2);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM operation_logs")
            .fetch_one(&st.pg)
            .await
            .unwrap(),
        0
    );

    let mut today = snap.clone();
    today["site_daily"][0]["day"] = json!(st.today());
    upload(
        &client,
        &import,
        &serde_json::to_vec(&today).unwrap(),
        StatusCode::OK,
    )
    .await;
    assert_eq!(
        pg::meta_get(&st.pg, "analytics_hll_from").await.unwrap(),
        busuanzi_rs::store::day::shift_days(&st.today(), 1)
    );
    assert_eq!(site_row(&st, "keep.test").await, Some((42, 1)));
    assert_eq!(site_row(&st, "gone.test").await, None);
    assert_eq!(valkey_int(&st, &st.keys.site_pv("pending.test")).await, 0);
    upload(&client, &import, &sqlite, StatusCode::OK).await;
    assert_eq!(site_row(&st, "keep.test").await, None);
    assert_eq!(site_row(&st, "old.test").await, Some((6, 1)));
    assert_eq!(
        pg::meta_get(&st.pg, "analytics_hll_from").await.unwrap(),
        Some(st.today())
    );
}
