//! `/api/admin/pages`: list, edit, batch delete.

use std::sync::Arc;

use axum::{
    extract::{Query, State},
    http::HeaderMap,
    response::IntoResponse,
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::error::AppResult;
use crate::store::{counters, keys as key_rules, pg, Store};

use super::{fail, ok, settle};

#[derive(Deserialize)]
pub struct ListParams {
    pub site_key: String,
    pub cursor: Option<i64>,
    pub count: Option<i64>,
}

/// GET /pages?site_key=…&cursor=0&count=50
pub async fn list(
    State(st): State<Arc<Store>>,
    Query(p): Query<ListParams>,
) -> AppResult<impl IntoResponse> {
    settle(&st).await?;
    let cursor = p.cursor.unwrap_or(0).max(0);
    let count = p.count.unwrap_or(50).clamp(1, 1000);
    let rows = pg::list_pages(&st.pg, &p.site_key, cursor, count).await?;
    let total = pg::count_pages(&st.pg, Some(&p.site_key)).await?;
    let next_cursor = if rows.len() as i64 == count {
        cursor + count
    } else {
        0
    };
    let data: Vec<Value> = rows
        .into_iter()
        .map(|r| json!({ "page_key": r.page_key, "path": r.path, "pv": r.pv }))
        .collect();
    Ok(ok(json!({
        "success": true,
        "data": data,
        "total": total,
        "next_cursor": next_cursor
    })))
}

#[derive(Deserialize)]
pub struct UpdateParams {
    pub page_key: String,
    pub pv: Option<i64>,
}

/// POST /pages/update {page_key, pv}
pub async fn update(
    State(st): State<Arc<Store>>,
    headers: HeaderMap,
    Json(p): Json<UpdateParams>,
) -> AppResult<Json<Value>> {
    let ip = super::super::client_ip(&headers, None);
    if p.pv.is_some_and(|v| v < 0) {
        return Ok(fail("invalid pv"));
    }
    let Some((site, path)) = key_rules::split_page_key(&p.page_key) else {
        return Ok(fail("invalid page_key"));
    };
    settle(&st).await?;
    if let Some(pv) = p.pv {
        counters::set_page_pv(&st, site, &p.page_key, pv).await?;
        pg::set_page_pv(&st.pg, site, &p.page_key, path, pv).await?;
    }
    st.log("edit_page", format!("{} pv = {:?}", p.page_key, p.pv), ip)
        .await;
    Ok(ok(json!({ "success": true, "message": "updated" })))
}

#[derive(Deserialize)]
pub struct BatchDeleteParams {
    pub page_keys: Vec<String>,
}

/// POST /pages/batch-delete {page_keys: […]}
pub async fn batch_delete(
    State(st): State<Arc<Store>>,
    headers: HeaderMap,
    Json(p): Json<BatchDeleteParams>,
) -> AppResult<Json<Value>> {
    let ip = super::super::client_ip(&headers, None);
    settle(&st).await?;
    let mut deleted = 0usize;
    for page_key in &p.page_keys {
        let Some((site, _)) = key_rules::split_page_key(page_key) else {
            continue;
        };
        counters::delete_page_keys(&st, site, page_key).await?;
        deleted += pg::delete_page(&st.pg, site, page_key).await? as usize;
    }
    st.log(
        "batch_delete_pages",
        format!("{} pages deleted", deleted),
        ip,
    )
    .await;
    Ok(ok(json!({
        "success": true,
        "message": format!("批量删除 {} 个页面", deleted),
        "deleted": deleted
    })))
}
