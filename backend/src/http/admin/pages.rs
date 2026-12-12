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
use crate::store::{counters, day, keys as key_rules, pg, Store};

use super::{fail, ok, settle};

#[derive(Deserialize)]
pub struct ListParams {
    pub site_key: String,
    pub cursor: Option<i64>,
    pub count: Option<i64>,
    pub search: Option<String>,
    pub sort: Option<String>,
    pub order: Option<String>,
}

/// GET /pages?site_key=…&cursor=0&count=50&search=…&sort=pv&order=desc
pub async fn list(
    State(st): State<Arc<Store>>,
    Query(p): Query<ListParams>,
) -> AppResult<impl IntoResponse> {
    settle(&st).await?;
    let cursor = p.cursor.unwrap_or(0).max(0);
    let count = p.count.unwrap_or(50).clamp(1, 1000);
    let search = p.search.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let sort = match p.sort.as_deref() {
        Some("path") => pg::PageSort::Path,
        Some("key") => pg::PageSort::Key,
        _ => pg::PageSort::Pv,
    };
    let order = match p.order.as_deref() {
        Some("asc") => pg::SortOrder::Asc,
        Some("desc") => pg::SortOrder::Desc,
        _ => match sort {
            pg::PageSort::Pv => pg::SortOrder::Desc,
            pg::PageSort::Path | pg::PageSort::Key => pg::SortOrder::Asc,
        },
    };
    let rows =
        pg::list_pages_filtered(&st.pg, &p.site_key, search, sort, order, cursor, count).await?;
    let total = pg::count_pages_filtered(&st.pg, &p.site_key, search).await?;
    let next_cursor = if cursor + (rows.len() as i64) < total {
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
pub struct DailyParams {
    pub page_key: String,
    pub days: Option<i64>,
}

/// GET /pages/daily?page_key=…&days=30 → `[{day, pv}]`, oldest first, ending today.
pub async fn daily(
    State(st): State<Arc<Store>>,
    Query(p): Query<DailyParams>,
) -> AppResult<Json<Value>> {
    let page_key = p.page_key.trim();
    if page_key.is_empty() {
        return Ok(fail("invalid page_key"));
    }
    settle(&st).await?;
    let days = p.days.unwrap_or(30).clamp(1, 365);
    let today = st.today();
    let since: chrono::NaiveDate = day::shift_days(&today, -(days - 1))
        .and_then(|d| d.parse().ok())
        .unwrap_or_else(|| chrono::Utc::now().date_naive());
    let rows = pg::daily_page(&st.pg, page_key, since).await?;
    let mut by_day = std::collections::HashMap::new();
    for (d, pv) in rows {
        by_day.insert(d, pv);
    }
    let mut out = Vec::with_capacity(days as usize);
    for i in (0..days).rev() {
        let date = day::shift_days(&today, -i).and_then(|d| d.parse().ok());
        let pv = date.and_then(|d| by_day.get(&d).copied()).unwrap_or(0);
        let label = date.map(|d| d.to_string()).unwrap_or_default();
        out.push(json!({ "day": label, "pv": pv }));
    }
    Ok(ok(json!({ "success": true, "data": out })))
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
    let detail = match p.pv {
        Some(pv) => format!("{} pv = {}", p.page_key, pv),
        None => format!("{} pv unchanged", p.page_key),
    };
    st.log("edit_page", detail, ip).await;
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
    let detail = if deleted == 1 {
        "1 page deleted".to_string()
    } else {
        format!("{deleted} pages deleted")
    };
    st.log("batch_delete_pages", detail, ip).await;
    Ok(ok(json!({
        "success": true,
        "message": format!("批量删除 {} 个页面", deleted),
        "deleted": deleted
    })))
}
