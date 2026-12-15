//! Failure and recovery tests against throwaway PostgreSQL and Valkey services.

mod common;

use std::sync::{Arc, LazyLock};
use std::time::Duration;

use axum::{body::Body, http::Request, http::StatusCode};
use busuanzi_rs::{
    http,
    store::{counters, day, flush, pg, Store},
};
use common::*;
use tower::Service;

static SERIAL: LazyLock<tokio::sync::Mutex<()>> = LazyLock::new(|| tokio::sync::Mutex::new(()));
const SITE: &str = "retry.test";
const PAGE: &str = "retry.test:/p";

async fn hit(st: &Store, who: &str) {
    counters::record(st, SITE, PAGE, who).await.unwrap();
}

async fn assert_pvs(st: &Store, day: &str, expected: i64) {
    let dates = [day.parse().unwrap()];
    let sites = [SITE.to_owned()];
    let pages = [PAGE.to_owned()];
    assert_eq!(site_row(st, SITE).await.unwrap().0, expected);
    assert_eq!(
        pg::pages_by_keys(&st.pg, &pages).await.unwrap()[0].2,
        expected
    );
    assert_eq!(
        pg::site_daily_by(&st.pg, &sites, &dates).await.unwrap()[0].2,
        expected
    );
    assert_eq!(
        pg::page_daily_by(&st.pg, &pages, &dates).await.unwrap()[0].2,
        expected
    );
    for key in pv_keys(st, day) {
        assert_eq!(valkey_int(st, &key).await, expected, "{key}");
    }
}

fn pv_keys(st: &Store, day: &str) -> [String; 4] {
    [
        st.keys.site_pv(SITE),
        st.keys.page_pv(SITE, PAGE),
        st.keys.site_day_pv(SITE, day),
        st.keys.page_day_pv(SITE, PAGE, day),
    ]
}

#[tokio::test]
async fn failed_page_flush_retries_without_another_hit() {
    let _guard = SERIAL.lock().await;
    let st = store().await;
    reset(&st).await;
    hit(&st, "one").await;
    let key = st.keys.page_pv(SITE, PAGE);
    redis::cmd("SET")
        .arg(&key)
        .arg("not-a-counter")
        .query_async::<()>(&mut st.valkey.clone())
        .await
        .unwrap();
    assert!(flush::flush_dirty(&st).await.is_err());
    counters::set_page_pv(&st, SITE, PAGE, 1).await.unwrap();
    assert_eq!(flush::flush_dirty(&st).await.unwrap(), 2);
    assert_pvs(&st, &st.today(), 1).await;
    assert_eq!(flush::flush_dirty(&st).await.unwrap(), 0);
}

#[tokio::test]
async fn cancelled_flush_keeps_the_batch() {
    let _guard = SERIAL.lock().await;
    let st = store().await;
    reset(&st).await;
    hit(&st, "one").await;
    let mut tx = st.pg.begin().await.unwrap();
    sqlx::query("LOCK TABLE sites IN ACCESS EXCLUSIVE MODE")
        .execute(&mut *tx)
        .await
        .unwrap();
    assert!(
        tokio::time::timeout(Duration::from_millis(100), flush::flush_dirty(&st))
            .await
            .is_err()
    );
    tx.rollback().await.unwrap();
    assert_eq!(flush::flush_dirty(&st).await.unwrap(), 2);
    assert_pvs(&st, &st.today(), 1).await;
}

#[tokio::test]
async fn rollover_includes_a_new_site_not_yet_in_postgres() {
    let _guard = SERIAL.lock().await;
    let st = store().await;
    reset(&st).await;
    let yesterday = day::shift_days(&st.today(), -1).unwrap();
    pg::meta_set(&st.pg, pg::LAST_ROLLOVER, &yesterday)
        .await
        .unwrap();
    for key in pv_keys(&st, &yesterday) {
        redis::cmd("INCR")
            .arg(key)
            .query_async::<i64>(&mut st.valkey.clone())
            .await
            .unwrap();
    }
    st.dirty.mark_page(SITE, PAGE);
    flush::housekeeping(&st).await.unwrap();
    assert_pvs(&st, &yesterday, 1).await;
    assert!(status(&st).await["last_snapshot"].is_string());
}

#[tokio::test]
async fn old_nonempty_counters_are_not_new_hits() {
    let _guard = SERIAL.lock().await;
    let st = store().await;
    reset(&st).await;
    for who in ["one", "two", "three"] {
        hit(&st, who).await;
    }
    flush::flush_dirty(&st).await.unwrap();
    let today = st.today();
    for key in pv_keys(&st, &today) {
        redis::cmd("SET")
            .arg(key)
            .arg(2)
            .query_async::<()>(&mut st.valkey.clone())
            .await
            .unwrap();
    }
    redis::pipe()
        .cmd("DEL")
        .arg(st.keys.site_uv(SITE))
        .cmd("PFADD")
        .arg(st.keys.site_uv(SITE))
        .arg("one")
        .query_async::<()>(&mut st.valkey.clone())
        .await
        .unwrap();
    for _ in 0..2 {
        flush::reconcile(&st, std::slice::from_ref(&today))
            .await
            .unwrap();
    }
    assert_pvs(&st, &today, 3).await;
    assert_eq!(site_row(&st, SITE).await, Some((3, 3)));
    assert_eq!(counters::get(&st, SITE, PAGE).await.unwrap().site_uv, 3);
}

#[tokio::test]
async fn only_real_visits_are_added_to_a_stale_cache() {
    let _guard = SERIAL.lock().await;
    let st = store().await;
    reset(&st).await;
    for _ in 0..4 {
        hit(&st, "one").await;
    }
    flush::flush_dirty(&st).await.unwrap();
    let today = st.today();
    for key in pv_keys(&st, &today) {
        redis::cmd("SET")
            .arg(key)
            .arg(2)
            .query_async::<()>(&mut st.valkey.clone())
            .await
            .unwrap();
    }
    hit(&st, "two").await;
    flush::reconcile(&st, std::slice::from_ref(&today))
        .await
        .unwrap();
    flush::flush_dirty(&st).await.unwrap();
    assert_pvs(&st, &today, 5).await;
}

async fn dump_pending(st: &Store) -> Vec<(String, Vec<u8>)> {
    let mut snapshot = Vec::new();
    for key in pv_keys(st, &st.today()) {
        for name in [format!("{key}:pending"), key] {
            let blob: Vec<u8> = redis::cmd("DUMP")
                .arg(&name)
                .query_async(&mut st.valkey.clone())
                .await
                .unwrap();
            assert!(!blob.is_empty(), "missing {name}");
            snapshot.push((name, blob));
        }
    }
    snapshot
}

async fn restore_pending(st: &Store, snapshot: &[(String, Vec<u8>)]) {
    let mut pipe = redis::pipe();
    pipe.atomic();
    for (name, blob) in snapshot {
        pipe.cmd("RESTORE")
            .arg(name)
            .arg(0)
            .arg(blob.as_slice())
            .arg("REPLACE");
    }
    pipe.query_async::<()>(&mut st.valkey.clone())
        .await
        .unwrap();
}

#[tokio::test]
async fn restored_pending_already_in_postgres_is_not_added_twice() {
    let _guard = SERIAL.lock().await;
    let st = store().await;
    reset(&st).await;
    hit(&st, "one").await;
    let snapshot = dump_pending(&st).await;
    hit(&st, "two").await;
    flush::flush_dirty(&st).await.unwrap();
    hit(&st, "three").await;
    flush::flush_dirty(&st).await.unwrap();
    restore_pending(&st, &snapshot).await;
    flush::reconcile(&st, &[st.today()]).await.unwrap();
    assert_pvs(&st, &st.today(), 3).await;
    restore_pending(&st, &snapshot).await;
    let peer = store().await;
    hit(&peer, "four").await;
    tokio::try_join!(flush::recover_pending(&st), flush::flush_dirty(&peer)).unwrap();
    assert_pvs(&st, &st.today(), 4).await;
}

#[tokio::test]
async fn startup_finds_unflushed_new_site_and_page() {
    let _guard = SERIAL.lock().await;
    let st = store().await;
    reset(&st).await;
    hit(&st, "one").await;
    assert_eq!(site_row(&st, SITE).await, None);
    drop(st);
    let restarted = store().await;
    flush::recover_pending(&restarted).await.unwrap();
    assert_pvs(&restarted, &restarted.today(), 1).await;
    assert_eq!(flush::recover_pending(&restarted).await.unwrap(), 0);
}

#[tokio::test]
async fn retry_uses_the_original_hit_day() {
    let _guard = SERIAL.lock().await;
    let st = store().await;
    reset(&st).await;
    let yesterday = day::shift_days(&st.today(), -1).unwrap();
    let keys = pv_keys(&st, &yesterday);
    for key in &keys {
        redis::cmd("SET")
            .arg(key)
            .arg(1)
            .query_async::<()>(&mut st.valkey.clone())
            .await
            .unwrap();
    }
    st.dirty.mark_page_on(SITE, PAGE, &yesterday);
    redis::cmd("SET")
        .arg(&keys[3])
        .arg("bad")
        .query_async::<()>(&mut st.valkey.clone())
        .await
        .unwrap();
    assert!(flush::flush_dirty(&st).await.is_err());
    redis::cmd("SET")
        .arg(&keys[3])
        .arg(1)
        .query_async::<()>(&mut st.valkey.clone())
        .await
        .unwrap();
    flush::flush_dirty(&st).await.unwrap();
    assert_pvs(&st, &yesterday, 1).await;
}

#[tokio::test]
async fn fresh_hits_after_cache_loss_survive_two_instances_flushing() {
    let _guard = SERIAL.lock().await;
    let st = store().await;
    let peer = store().await;
    reset(&st).await;
    for _ in 0..4 {
        hit(&st, "one").await;
    }
    flush::flush_dirty(&st).await.unwrap();
    st.clear_valkey().await.unwrap();
    hit(&st, "two").await;
    counters::put(&peer, SITE, PAGE, "three").await.unwrap();
    tokio::try_join!(flush::flush_dirty(&st), flush::flush_dirty(&peer)).unwrap();
    assert_pvs(&st, &st.today(), 6).await;
    flush::reconcile(&peer, &[st.today()]).await.unwrap();
    assert_pvs(&peer, &st.today(), 6).await;
}

#[tokio::test]
async fn origin_refresh_failure_keeps_the_known_rule() {
    let _guard = SERIAL.lock().await;
    let st = store().await;
    reset(&st).await;
    let rule = Some("https://allowed.test");
    pg::set_origin(&st.pg, SITE, rule).await.unwrap();
    assert_eq!(st.origins.get(&st, SITE).await.as_deref(), rule);
    st.origins.invalidate(SITE);
    st.pg.close().await;
    assert_eq!(st.origins.get(&st, SITE).await.as_deref(), rule);
    assert_eq!(st.origins.get(&st, "unknown.test").await, None);
    let data = status(&st).await;
    assert_eq!(data["origin_degraded"], true);
    assert_eq!(data["postgres"], false);
    assert_eq!(data["valkey"], true);
}

async fn status(st: &Arc<Store>) -> serde_json::Value {
    let response = http::app(st.clone())
        .call(
            Request::get("/api/admin/status")
                .header("x-admin-token", "test-token")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), 4096)
        .await
        .unwrap();
    let value: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(value["success"], true);
    value["data"].clone()
}

#[tokio::test]
async fn status_observes_the_queue_without_flushing_it() {
    let _guard = SERIAL.lock().await;
    let st = store().await;
    reset(&st).await;
    hit(&st, "one").await;
    let data = status(&st).await;
    assert_eq!(data["postgres"], true);
    assert_eq!(data["valkey"], true);
    assert_eq!(data["buffering"], false);
    assert_eq!(data["origin_degraded"], false);
    assert_eq!(data["dirty_sites"], 1);
    assert_eq!(data["dirty_pages"], 1);
    assert!(data["oldest_dirty_secs"].is_u64());
    assert!(data["last_flush"].is_null());
    assert!(data["last_snapshot"].is_null());
    assert_eq!(site_row(&st, SITE).await, None);
    flush::flush_dirty(&st).await.unwrap();
    let data = status(&st).await;
    assert_eq!(data["dirty_sites"], 0);
    assert_eq!(data["dirty_pages"], 0);
    assert!(data["oldest_dirty_secs"].is_null());
    assert!(data["last_flush"].is_string());
}

async fn probe(st: &Arc<Store>, path: &str) -> StatusCode {
    http::app(st.clone())
        .call(Request::get(path).body(Body::empty()).unwrap())
        .await
        .unwrap()
        .status()
}

#[tokio::test]
async fn liveness_is_independent_of_database_readiness() {
    let _guard = SERIAL.lock().await;
    let st = store().await;
    assert_eq!(probe(&st, "/health").await, StatusCode::OK);
    assert_eq!(probe(&st, "/ready").await, StatusCode::OK);
    st.pg.close().await;
    assert_eq!(probe(&st, "/health").await, StatusCode::OK);
    assert_eq!(probe(&st, "/ready").await, StatusCode::SERVICE_UNAVAILABLE);
}
