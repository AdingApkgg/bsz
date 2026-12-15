//! Admin API, mounted at `/api/admin` only when `ADMIN_TOKEN` is set.
//!
//! Every handler first flushes the dirty counters into PostgreSQL so destructive
//! operations (delete, rename, import) act on the complete dataset.

use std::sync::Arc;

use axum::{
    extract::DefaultBodyLimit,
    middleware,
    response::Json,
    routing::{get, post},
    Router,
};
use serde_json::{json, Value};

use crate::config::CONFIG;
use crate::store::{flush, Store};

use super::admin_auth::admin_auth;

mod analytics;
mod data;
mod grants;
mod keys;
mod logs;
mod pages;
mod stats;
mod sync;

pub(super) use grants::reports;

/// Bring PostgreSQL up to date before reading or changing anything.
pub(crate) async fn settle(st: &Store) -> Result<(), crate::error::AppError> {
    flush::flush_dirty(st).await.map(|_| ())
}

pub(crate) fn ok(body: Value) -> Json<Value> {
    Json(body)
}

pub(crate) fn fail(message: impl Into<String>) -> Json<Value> {
    Json(json!({ "success": false, "message": message.into() }))
}

pub fn router(st: Arc<Store>) -> Router {
    Router::new()
        .route("/keys", get(keys::list).delete(keys::delete))
        .route("/keys/create", post(keys::create))
        .route("/keys/update", post(keys::update))
        .route("/keys/rename", post(keys::rename))
        .route("/keys/merge", post(keys::merge))
        .route("/keys/batch-delete", post(keys::batch_delete))
        .route("/keys/origin", post(keys::set_origin))
        .route("/pages", get(pages::list))
        .route("/pages/daily", get(pages::daily))
        .route("/pages/update", post(pages::update))
        .route("/pages/batch-delete", post(pages::batch_delete))
        .route("/stats", get(stats::stats))
        .route("/stats/daily", get(stats::daily))
        .route("/stats/sites/daily", get(stats::sites_daily))
        .route("/sites/{site_key}/daily", get(stats::site_daily))
        .route("/info", get(stats::info))
        .route("/status", get(super::health::status))
        .route("/traffic", get(super::traffic::stats))
        .route(
            "/grants",
            get(grants::list).post(grants::issue).delete(grants::revoke),
        )
        .route("/logs", get(logs::list))
        .route("/logs/actions", get(logs::actions))
        .route("/export", get(data::export))
        .route("/export/csv", get(data::export_csv))
        .route("/import", post(data::import))
        .route("/import/preview", post(data::preview))
        .route("/analytics", get(analytics::report))
        .route("/sync", get(sync::stream))
        .route("/sync/upload", post(sync::upload))
        .route("/sync/ticket", post(sync::ticket))
        .layer(DefaultBodyLimit::max(CONFIG.max_body_size))
        .layer(middleware::from_fn_with_state(st.clone(), admin_auth))
        .with_state(st)
}
