//! `/api/admin/logs`: operation log.

use std::sync::Arc;

use axum::{
    extract::{Query, State},
    response::IntoResponse,
};
use chrono::SecondsFormat;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::error::AppResult;
use crate::store::{pg, Store};

#[derive(Deserialize)]
pub struct ListParams {
    pub page: Option<i64>,
    pub size: Option<i64>,
    pub action: Option<String>,
    pub search: Option<String>,
}

/// GET /logs?page=1&size=20&action=…&search=… — newest first; timestamps are RFC 3339 UTC.
pub async fn list(
    State(st): State<Arc<Store>>,
    Query(p): Query<ListParams>,
) -> AppResult<impl IntoResponse> {
    let page = p.page.unwrap_or(1).max(1);
    let size = p.size.unwrap_or(20).clamp(1, 500);
    let action = p.action.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let search = p.search.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let (total, rows) = pg::logs_filtered(&st.pg, page, size, action, search).await?;
    let data: Vec<Value> = rows
        .into_iter()
        .map(|(id, ts, action, detail, ip)| {
            json!({
                "id": id,
                "timestamp": ts.to_rfc3339_opts(SecondsFormat::Secs, true),
                "action": action,
                "detail": detail,
                "ip": ip
            })
        })
        .collect();
    Ok(super::ok(json!({
        "success": true,
        "data": data,
        "total": total,
        "page": page,
        "size": size
    })))
}

/// GET /logs/actions — distinct action values present in operation_logs.
pub async fn actions(State(st): State<Arc<Store>>) -> AppResult<impl IntoResponse> {
    let list = pg::log_actions(&st.pg).await?;
    Ok(super::ok(json!({
        "success": true,
        "data": list
    })))
}
