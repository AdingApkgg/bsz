//! `/api/admin/export` and `/api/admin/import`: whole-dataset snapshots.
//!
//! Exports are JSON. Imports accept that JSON or a legacy SQLite `data.db`.

use std::sync::Arc;

use axum::{
    body::Body,
    extract::{Multipart, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use chrono::{Local, SecondsFormat};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::error::{AppError, AppResult};
use crate::store::{flush, keys as key_rules, pg, snapshot, Store};

use super::{fail, ok, settle};

fn stamped_name(ext: &str) -> String {
    format!("busuanzi-{}.{}", Local::now().format("%Y%m%d-%H%M%S"), ext)
}

/// GET /export — flushes first so the file matches what the admin sees.
pub async fn export(State(st): State<Arc<Store>>, headers: HeaderMap) -> AppResult<Response> {
    let ip = crate::http::client_ip(&headers, None);
    flush::flush_dirty(&st).await?;
    let snap = snapshot::export(&st).await?;
    let body =
        serde_json::to_vec(&snap).map_err(|e| AppError::BadRequest(format!("导出失败: {e}")))?;
    st.log("export", "export json (all sites)".to_string(), ip)
        .await;
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/json")
        .header(
            header::CONTENT_DISPOSITION,
            format!("attachment; filename=\"{}\"", stamped_name("json")),
        )
        .body(Body::from(body))
        .map_err(|e| AppError::BadRequest(e.to_string()))
}

#[derive(Deserialize)]
pub struct ExportCsvParams {
    pub site_key: Option<String>,
}

/// RFC 4180 CSV cell escaping.
pub(crate) fn csv_escape(cell: &str) -> String {
    if cell.contains([',', '"', '\r', '\n']) {
        format!("\"{}\"", cell.replace('"', "\"\""))
    } else {
        cell.to_string()
    }
}

fn safe_filename_part(s: &str) -> String {
    s.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                c
            } else {
                '_'
            }
        })
        .collect()
}

/// GET /export/csv?site_key=… — all sites when omitted, or one site's pages.
pub async fn export_csv(
    State(st): State<Arc<Store>>,
    headers: HeaderMap,
    Query(p): Query<ExportCsvParams>,
) -> AppResult<Response> {
    let ip = crate::http::client_ip(&headers, None);
    settle(&st).await?;
    let stamp = Local::now().format("%Y%m%d-%H%M%S");

    let (filename, csv, detail) = match p
        .site_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        None => {
            let rows = pg::list_all_sites_for_csv(&st.pg).await?;
            let mut out =
                String::from("site_key,site_pv,site_uv,page_count,allowed_origin,created_at\r\n");
            for (site_key, pv, uv, page_count, allowed_origin, created_at) in rows {
                let ts = created_at.to_rfc3339_opts(SecondsFormat::Secs, true);
                out.push_str(&format!(
                    "{},{},{},{},{},{}\r\n",
                    csv_escape(&site_key),
                    pv,
                    uv,
                    page_count,
                    csv_escape(allowed_origin.as_deref().unwrap_or("")),
                    csv_escape(&ts),
                ));
            }
            (
                format!("busuanzi-sites-{stamp}.csv"),
                out,
                "export csv (all sites)".to_string(),
            )
        }
        Some(site_key) => {
            if !key_rules::valid_site_key(site_key) {
                return Ok(fail("invalid site_key").into_response());
            }
            let rows = pg::list_site_pages_for_csv(&st.pg, site_key).await?;
            let mut out = String::from("page_key,path,pv\r\n");
            for (page_key, path, pv) in rows {
                out.push_str(&format!(
                    "{},{},{}\r\n",
                    csv_escape(&page_key),
                    csv_escape(&path),
                    pv,
                ));
            }
            (
                format!(
                    "busuanzi-pages-{}-{stamp}.csv",
                    safe_filename_part(site_key)
                ),
                out,
                format!("export csv (site={site_key})"),
            )
        }
    };

    st.log("export", detail, ip).await;
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/csv; charset=utf-8")
        .header(
            header::CONTENT_DISPOSITION,
            format!("attachment; filename=\"{filename}\""),
        )
        .body(Body::from(csv))
        .map_err(|e| AppError::BadRequest(e.to_string()))
}

/// POST /import — multipart field `file`: a JSON snapshot or a legacy `data.db`.
/// Replaces everything.
pub async fn import(
    State(st): State<Arc<Store>>,
    headers: HeaderMap,
    mut multipart: Multipart,
) -> AppResult<Json<Value>> {
    let ip = crate::http::client_ip(&headers, None);
    let mut data: Option<Vec<u8>> = None;
    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| AppError::BadRequest(format!("读取文件失败: {e}")))?
    {
        if field.name() == Some("file") {
            data = Some(
                field
                    .bytes()
                    .await
                    .map_err(|e| AppError::BadRequest(format!("读取文件失败: {e}")))?
                    .to_vec(),
            );
            break;
        }
    }
    let data = data
        .filter(|d| !d.is_empty())
        .ok_or_else(|| AppError::BadRequest("请上传 data.db 文件或 JSON 快照".into()))?;

    settle(&st).await?;
    let first = data.iter().find(|b| !b.is_ascii_whitespace()).copied();
    let (snap, visitors) = if data.starts_with(b"SQLite format 3\0") {
        let path = std::env::temp_dir().join(stamped_name("db"));
        tokio::fs::write(&path, &data)
            .await
            .map_err(|e| AppError::BadRequest(format!("写入临时文件失败: {e}")))?;
        let for_task = path.clone();
        let result = tokio::task::spawn_blocking(move || {
            snapshot::read_sqlite(for_task.to_str().unwrap_or_default(), false)
        })
        .await;
        let _ = tokio::fs::remove_file(&path).await;
        let sqlite = result
            .map_err(|e| AppError::BadRequest(format!("内部错误: {e}")))?
            .map_err(AppError::BadRequest)?;
        snapshot::from_sqlite(sqlite)
    } else if first == Some(b'{') {
        let snap: snapshot::Snapshot = serde_json::from_slice(&data)
            .map_err(|e| AppError::BadRequest(format!("无效的 JSON 快照: {e}")))?;
        (snap, Default::default())
    } else {
        return Err(AppError::BadRequest(
            "无效的文件：需要 data.db 或 JSON 快照".into(),
        ));
    };

    let counts = snapshot::apply(&st, &snap, Some(&visitors)).await?;
    st.log(
        "import",
        format!(
            "{} sites, {} pages, {} visitors",
            counts.sites, counts.pages, counts.visitors
        ),
        ip,
    )
    .await;
    Ok(ok(json!({
        "success": true,
        "message": format!("导入成功: {} 站点, {} 页面, {} 访客", counts.sites, counts.pages, counts.visitors),
        "data": {
            "sites": counts.sites,
            "pages": counts.pages,
            "visitors": counts.visitors
        }
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn csv_escape_handles_rfc4180() {
        assert_eq!(csv_escape("plain"), "plain");
        assert_eq!(csv_escape("a,b"), "\"a,b\"");
        assert_eq!(csv_escape("say \"hi\""), "\"say \"\"hi\"\"\"");
        assert_eq!(csv_escape("line1\nline2"), "\"line1\nline2\"");
        assert_eq!(csv_escape("line1\r\nline2"), "\"line1\r\nline2\"");
    }
}
