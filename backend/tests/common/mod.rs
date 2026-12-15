//! Shared setup for the integration tests. They need PostgreSQL and Valkey:
//! `TEST_DATABASE_URL` and `TEST_VALKEY_URL` (unset → the tests fail with a clear message).

use std::sync::{Arc, Once};

use busuanzi_rs::store::{pg, Store};

static INIT: Once = Once::new();

pub fn env(name: &str) -> String {
    match std::env::var(name) {
        Ok(v) => v,
        Err(_) => panic!("{name} must point at a throwaway test service"),
    }
}

pub fn setup() {
    INIT.call_once(|| {
        let nonce = format!(
            "{}{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.subsec_nanos())
                .unwrap_or(0)
        );
        // SAFETY: configuration is read once, before any test thread starts.
        unsafe {
            std::env::set_var("DATABASE_URL", env("TEST_DATABASE_URL"));
            std::env::set_var("VALKEY_URL", env("TEST_VALKEY_URL"));
            std::env::set_var("VALKEY_PREFIX", format!("bszt_{nonce}"));
            std::env::set_var("ADMIN_TOKEN", "test-token");
            std::env::set_var("RATE_LIMIT", "50");
            std::env::set_var("FLUSH_INTERVAL_MS", "1000");
            std::env::set_var("LOG_RETENTION_DAYS", "0");
            std::env::set_var("BIND", "127.0.0.1:0");
        }
    });
}

pub async fn store() -> Arc<Store> {
    setup();
    Arc::new(
        Store::connect()
            .await
            .expect("connect to the test services"),
    )
}

/// Empties PostgreSQL and the prefixed Valkey keys.
pub async fn reset(st: &Store) {
    for sql in [
        "TRUNCATE report_grants, page_daily, site_daily, pages, sites",
        "TRUNCATE operation_logs, meta, cutover_events",
    ] {
        sqlx::query(sql).execute(&st.pg).await.expect("truncate");
    }
    st.clear_valkey().await.expect("clear valkey");
}

#[allow(dead_code)]
pub async fn valkey_int(st: &Store, key: &str) -> i64 {
    let mut con = st.valkey.clone();
    redis::cmd("GET")
        .arg(key)
        .query_async::<Option<i64>>(&mut con)
        .await
        .expect("valkey get")
        .unwrap_or(0)
}

#[allow(dead_code)]
pub async fn site_row(st: &Store, key: &str) -> Option<(i64, i64)> {
    pg::get_site(&st.pg, key).await.unwrap().map(|r| (r.1, r.2))
}
