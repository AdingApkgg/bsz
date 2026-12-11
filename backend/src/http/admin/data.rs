//! `/api/admin/export` and `/api/admin/import`: whole-dataset snapshots.
//!
//! Exports are JSON. Imports accept that JSON or a legacy SQLite `data.db`.

use std::sync::Arc;

use axum::{
    body::Body,
    extract::{Multipart, State},
    http::{header, HeaderMap, StatusCode},
    response::Response,
    Json,
};
use chrono::Local;
use serde_json::{json, Value};

use crate::error::{AppError, AppResult};
use crate::store::{flush, snapshot, Store};

use super::{ok, settle};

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
    st.log("export", "导出数据".to_string(), ip).await;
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
