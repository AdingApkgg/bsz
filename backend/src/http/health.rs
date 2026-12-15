//! Public probes reveal no configuration, queue sizes or dependency errors.
//! The detailed status handler belongs behind the admin middleware.

use std::{sync::Arc, time::Duration};

use axum::{extract::State, http::StatusCode, routing::get, Json, Router};
use serde_json::{json, Value};
use tokio::time::timeout;

use crate::store::Store;

const PROBE_TIMEOUT: Duration = Duration::from_secs(1);

pub fn router(st: Arc<Store>) -> Router {
    Router::new()
        .route("/health", get(|| async { StatusCode::OK }))
        .route("/ready", get(ready))
        .with_state(st)
}

async fn dependencies(st: &Store) -> (bool, bool) {
    let mut con = st.valkey.clone();
    tokio::join!(
        async {
            matches!(
                timeout(PROBE_TIMEOUT, sqlx::query("SELECT 1").execute(&st.pg)).await,
                Ok(Ok(_))
            )
        },
        async {
            matches!(timeout(PROBE_TIMEOUT, redis::cmd("PING").query_async::<String>(&mut con)).await, Ok(Ok(reply)) if reply == "PONG")
        }
    )
}

async fn ready(State(st): State<Arc<Store>>) -> StatusCode {
    if dependencies(&st).await == (true, true) {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    }
}

pub async fn status(State(st): State<Arc<Store>>) -> Json<Value> {
    let (postgres, valkey) = dependencies(&st).await;
    // A cutover writer holding the lock is itself part of buffering. Do not
    // wait for the handoff, or flush anything just to inspect the backlog.
    let buffering = !st.buffering.try_read().is_ok_and(|active| !*active);
    let mut data = json!(st.dirty.status());
    data["postgres"] = json!(postgres);
    data["valkey"] = json!(valkey);
    data["origin_degraded"] = json!(st.origins.degraded());
    data["buffering"] = json!(buffering);
    data["traffic"] = super::traffic::snapshot();
    Json(json!({ "success": true, "data": data }))
}
