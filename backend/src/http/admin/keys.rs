//! `/api/admin/keys`: sites — list, edit counters, rename, merge, delete, origin lock.

use std::sync::Arc;

use axum::{
    extract::{Query, State},
    http::HeaderMap,
    response::IntoResponse,
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::error::{AppError, AppResult};
use crate::store::{counters, flush, keys as key_rules, pg, Store};

use super::{fail, ok, settle};

#[derive(Deserialize)]
pub struct ListParams {
    pub cursor: Option<i64>,
    pub count: Option<i64>,
    pub search: Option<String>,
    pub sort: Option<String>,
    pub order: Option<String>,
}

#[derive(Serialize)]
pub struct KeyInfo {
    pub site_key: String,
    pub site_pv: i64,
    pub site_uv: i64,
    pub page_count: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub allowed_origin: Option<String>,
}

/// GET /keys?cursor=0&count=20&search=…&sort=pv&order=desc
pub async fn list(
    State(st): State<Arc<Store>>,
    Query(p): Query<ListParams>,
) -> AppResult<impl IntoResponse> {
    settle(&st).await?;
    let cursor = p.cursor.unwrap_or(0).max(0);
    let count = p.count.unwrap_or(20).clamp(1, 1000);
    let search = p.search.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let sort = match p.sort.as_deref() {
        Some("uv") => pg::SiteSort::Uv,
        Some("pages") => pg::SiteSort::Pages,
        Some("key") => pg::SiteSort::Key,
        _ => pg::SiteSort::Pv,
    };
    let order = match p.order.as_deref() {
        Some("asc") => pg::SortOrder::Asc,
        Some("desc") => pg::SortOrder::Desc,
        _ => match sort {
            pg::SiteSort::Key => pg::SortOrder::Asc,
            _ => pg::SortOrder::Desc,
        },
    };
    let rows = pg::list_sites_filtered(&st.pg, search, sort, order, cursor, count).await?;
    let total = pg::count_sites_filtered(&st.pg, search).await?;
    let next_cursor = if cursor + (rows.len() as i64) < total {
        cursor + count
    } else {
        0
    };
    let data: Vec<KeyInfo> = rows
        .into_iter()
        .map(|r| KeyInfo {
            site_key: r.site_key,
            site_pv: r.site_pv,
            site_uv: r.site_uv,
            page_count: r.page_count,
            allowed_origin: r.allowed_origin,
        })
        .collect();
    Ok(ok(json!({
        "success": true,
        "data": data,
        "total": total,
        "next_cursor": next_cursor
    })))
}

#[derive(Deserialize)]
pub struct CreateParams {
    pub site_key: String,
    pub allowed_origin: Option<String>,
}

/// POST /keys/create {site_key, allowed_origin?}
pub async fn create(
    State(st): State<Arc<Store>>,
    headers: HeaderMap,
    Json(p): Json<CreateParams>,
) -> AppResult<Json<Value>> {
    let ip = super::super::client_ip(&headers, None);
    let site_key = p.site_key.trim().to_string();
    if !key_rules::valid_site_key(&site_key) {
        return Ok(fail("invalid site_key"));
    }
    let origin = match p
        .allowed_origin
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(raw) => match crate::store::origin::parse_allowed_origin(raw) {
            Ok(parsed) => parsed,
            Err(_) => return Ok(fail("invalid allowed_origin")),
        },
        None => None,
    };
    settle(&st).await?;
    let created = pg::create_site(&st.pg, &site_key, origin.as_deref()).await?;
    if !created {
        return Ok(fail("站点已存在"));
    }
    if origin.is_some() {
        st.origins.set(&site_key, origin.clone());
    }
    let detail = match &origin {
        Some(o) => format!("{site_key} (origin={o})"),
        None => site_key.clone(),
    };
    st.log("create_site", detail, ip).await;
    Ok(ok(json!({
        "success": true,
        "created": true,
        "message": "created"
    })))
}

#[derive(Deserialize)]
pub struct UpdateParams {
    pub site_key: String,
    pub key_type: String,
    pub value: Option<i64>,
}

/// POST /keys/update {site_key, key_type: "site_pv" | "site_uv", value?}
///
/// `site_uv` without a value resets UV to zero.
pub async fn update(
    State(st): State<Arc<Store>>,
    headers: HeaderMap,
    Json(p): Json<UpdateParams>,
) -> AppResult<Json<Value>> {
    let ip = super::super::client_ip(&headers, None);
    if !key_rules::valid_site_key(&p.site_key) || p.value.is_some_and(|v| v < 0) {
        return Ok(fail("invalid site_key or value"));
    }
    settle(&st).await?;
    match p.key_type.as_str() {
        "site_pv" => {
            if let Some(v) = p.value {
                counters::set_site_pv(&st, &p.site_key, v).await?;
                pg::set_site_pv(&st.pg, &p.site_key, v).await?;
            }
        }
        "site_uv" => {
            let v = p.value.unwrap_or(0);
            counters::set_site_uv(&st, &p.site_key, v).await?;
            pg::set_site_uv_base(&st.pg, &p.site_key, v).await?;
        }
        _ => return Ok(fail("invalid key_type")),
    }
    let detail = match p.value {
        Some(value) => format!("{} {} = {}", p.site_key, p.key_type, value),
        None => format!("{} {} reset", p.site_key, p.key_type),
    };
    st.log("edit_site", detail, ip).await;
    Ok(ok(json!({ "success": true, "message": "updated" })))
}

#[derive(Deserialize)]
pub struct DeleteParams {
    pub site_key: String,
    pub page_key: Option<String>,
}

/// DELETE /keys?site_key=…&page_key=… — a page when `page_key` is given, else the site.
pub async fn delete(
    State(st): State<Arc<Store>>,
    headers: HeaderMap,
    Query(p): Query<DeleteParams>,
) -> AppResult<Json<Value>> {
    let ip = super::super::client_ip(&headers, None);
    settle(&st).await?;

    if let Some(page_key) = p.page_key.filter(|k| !k.is_empty()) {
        let Some((site, _)) = key_rules::split_page_key(&page_key) else {
            return Ok(fail("invalid page_key"));
        };
        counters::delete_page_keys(&st, site, &page_key).await?;
        pg::delete_page(&st.pg, site, &page_key).await?;
        st.log("delete_page", page_key, ip).await;
        return Ok(ok(json!({ "success": true, "message": "page deleted" })));
    }

    if !remove_site(&st, &p.site_key).await? {
        return Ok(fail("源站点不存在"));
    }
    st.log("delete_site", p.site_key, ip).await;
    Ok(ok(json!({ "success": true, "message": "site deleted" })))
}

/// Delete a site with all of its data. Returns false when it did not exist.
pub(crate) async fn remove_site(st: &Store, site: &str) -> AppResult<bool> {
    if pg::get_site(&st.pg, site).await?.is_none() {
        return Ok(false);
    }
    let pages = pg::site_page_keys(&st.pg, site).await?;
    counters::delete_site_keys(st, site, &pages).await?;
    pg::delete_site(&st.pg, site).await?;
    st.origins.invalidate(site);
    Ok(true)
}

#[derive(Deserialize)]
pub struct RenameParams {
    pub old_key: String,
    pub new_key: String,
}

/// POST /keys/rename {old_key, new_key}
pub async fn rename(
    State(st): State<Arc<Store>>,
    headers: HeaderMap,
    Json(p): Json<RenameParams>,
) -> AppResult<Json<Value>> {
    let ip = super::super::client_ip(&headers, None);
    settle(&st).await?;
    if p.old_key == p.new_key {
        return Ok(fail("新旧域名相同"));
    }
    if !key_rules::valid_site_key(&p.new_key) {
        return Ok(fail("invalid site_key"));
    }
    if pg::get_site(&st.pg, &p.old_key).await?.is_none() {
        return Ok(fail("源站点不存在"));
    }
    if pg::get_site(&st.pg, &p.new_key).await?.is_some() {
        return Ok(fail("目标站点已存在，请使用合并功能"));
    }

    let pages = pg::site_page_keys(&st.pg, &p.old_key).await?;
    let pairs: Vec<(String, String)> = pages
        .iter()
        .map(|pk| {
            (
                pk.clone(),
                format!("{}{}", p.new_key, &pk[p.old_key.len()..]),
            )
        })
        .collect();

    counters::move_site(&st, &p.old_key, &p.new_key, &pairs).await?;
    if let Err(e) = pg::rename_site(&st.pg, &p.old_key, &p.new_key).await {
        // Put Valkey back the way it was; PostgreSQL never changed.
        let back: Vec<(String, String)> =
            pairs.iter().map(|(o, n)| (n.clone(), o.clone())).collect();
        if let Err(e2) = counters::move_site(&st, &p.new_key, &p.old_key, &back).await {
            tracing::error!("rename rollback failed for {}: {e2}", p.old_key);
        }
        return Err(e.into());
    }
    st.origins.invalidate(&p.old_key);
    st.origins.invalidate(&p.new_key);
    let to_flush: Vec<(String, String)> = pairs
        .iter()
        .map(|(_, new_pk)| (p.new_key.clone(), new_pk.clone()))
        .collect();
    flush::flush_keys(&st, std::slice::from_ref(&p.new_key), &to_flush).await?;

    st.log("rename_site", format!("{} -> {}", p.old_key, p.new_key), ip)
        .await;
    Ok(ok(json!({
        "success": true,
        "message": format!("已将 {} 重命名为 {}", p.old_key, p.new_key)
    })))
}

#[derive(Deserialize)]
pub struct MergeParams {
    pub source_key: String,
    pub target_key: String,
}

/// POST /keys/merge {source_key, target_key}
pub async fn merge(
    State(st): State<Arc<Store>>,
    headers: HeaderMap,
    Json(p): Json<MergeParams>,
) -> AppResult<Json<Value>> {
    let ip = super::super::client_ip(&headers, None);
    settle(&st).await?;
    if p.source_key == p.target_key {
        return Ok(fail("源和目标站点相同"));
    }
    if pg::get_site(&st.pg, &p.source_key).await?.is_none() {
        return Ok(fail("源站点不存在"));
    }

    let source_pages = pg::site_page_keys(&st.pg, &p.source_key).await?;
    let pairs: Vec<(String, String)> = source_pages
        .iter()
        .map(|pk| {
            let path = key_rules::split_page_key(pk).map(|(_, p)| p).unwrap_or("");
            (pk.clone(), format!("{}:{}", p.target_key, path))
        })
        .collect();

    counters::merge_site(&st, &p.source_key, &p.target_key, &pairs).await?;
    pg::merge_site(&st.pg, &p.source_key, &p.target_key).await?;
    st.origins.invalidate(&p.target_key);
    let target_pages = pg::site_page_keys(&st.pg, &p.target_key).await?;
    let to_flush: Vec<(String, String)> = target_pages
        .iter()
        .map(|pk| (p.target_key.clone(), pk.clone()))
        .collect();
    flush::flush_keys(&st, std::slice::from_ref(&p.target_key), &to_flush).await?;

    let moved = source_pages.len();
    st.log(
        "merge_site",
        format!("{} -> {} ({} pages)", p.source_key, p.target_key, moved),
        ip,
    )
    .await;
    Ok(ok(json!({
        "success": true,
        "message": format!("已将 {} 合并到 {}，共迁移 {} 个页面", p.source_key, p.target_key, moved)
    })))
}

#[derive(Deserialize)]
pub struct BatchDeleteParams {
    pub site_keys: Vec<String>,
}

/// POST /keys/batch-delete {site_keys: […]}
pub async fn batch_delete(
    State(st): State<Arc<Store>>,
    headers: HeaderMap,
    Json(p): Json<BatchDeleteParams>,
) -> AppResult<Json<Value>> {
    let ip = super::super::client_ip(&headers, None);
    settle(&st).await?;
    let mut deleted = 0usize;
    for key in &p.site_keys {
        if remove_site(&st, key).await? {
            deleted += 1;
        }
    }
    let detail = if deleted == 1 {
        "1 site deleted".to_string()
    } else {
        format!("{deleted} sites deleted")
    };
    st.log("batch_delete_sites", detail, ip).await;
    Ok(ok(json!({
        "success": true,
        "message": format!("批量删除 {} 个站点", deleted),
        "deleted": deleted
    })))
}

#[derive(Deserialize)]
pub struct OriginParams {
    pub site_key: String,
    /// Empty string clears the restriction.
    pub origin: String,
}

/// POST /keys/origin {site_key, origin} — restrict counting to one origin.
pub async fn set_origin(
    State(st): State<Arc<Store>>,
    headers: HeaderMap,
    Json(p): Json<OriginParams>,
) -> AppResult<Json<Value>> {
    let ip = super::super::client_ip(&headers, None);
    if !key_rules::valid_site_key(&p.site_key) {
        return Ok(fail("invalid site_key"));
    }
    let origin =
        crate::store::origin::parse_allowed_origin(&p.origin).map_err(AppError::BadRequest)?;
    pg::set_origin(&st.pg, &p.site_key, origin.as_deref()).await?;
    st.origins.invalidate(&p.site_key);
    let detail = match origin.as_deref() {
        Some(origin) => format!("{} origin = {}", p.site_key, origin),
        None => format!("{} origin cleared", p.site_key),
    };
    st.log("set_origin", detail, ip).await;
    Ok(ok(json!({ "success": true, "message": "updated" })))
}
