//! `/api/admin/sync`: pull historical numbers from the original busuanzi for every URL
//! of a sitemap. Progress is streamed as server-sent events.

use std::convert::Infallible;
use std::sync::Arc;

use axum::{
    extract::{Multipart, Query, State},
    response::sse::{Event, KeepAlive, Sse},
    response::IntoResponse,
};
use futures::Stream;
use serde::Deserialize;
use serde_json::json;

use crate::error::{AppError, AppResult};
use crate::store::Store;
use crate::sync_engine;

use super::ok;

/// POST /sync/upload — multipart field `file` (XML) → `{sync_id, url_count}`.
pub async fn upload(
    State(st): State<Arc<Store>>,
    headers: axum::http::HeaderMap,
    mut multipart: Multipart,
) -> AppResult<impl IntoResponse> {
    let ip = crate::http::client_ip(&headers, None);
    let mut text: Option<String> = None;
    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| AppError::BadRequest(format!("读取文件失败: {e}")))?
    {
        if field.name() == Some("file") {
            text = Some(
                field
                    .text()
                    .await
                    .map_err(|e| AppError::BadRequest(format!("读取文件失败: {e}")))?,
            );
            break;
        }
    }
    let xml = text
        .filter(|x| !x.is_empty())
        .ok_or_else(|| AppError::BadRequest("请上传 XML 文件".into()))?;
    let urls = sync_engine::parse_sitemap(&xml)
        .map_err(|e| AppError::BadRequest(format!("XML 解析失败: {e}")))?;
    if urls.is_empty() {
        return Err(AppError::BadRequest("未找到有效的 URL".into()));
    }

    let id = ticket_hex();
    let count = urls.len();
    let mut con = st.valkey.clone();
    let payload = serde_json::to_string(&urls).unwrap_or_else(|_| "[]".into());
    redis::cmd("SET")
        .arg(st.keys.upload(&id))
        .arg(payload)
        .arg("EX")
        .arg(300i64)
        .query_async::<()>(&mut con)
        .await?;
    st.log("sync_upload", format!("{} urls", count), ip).await;
    Ok(ok(
        json!({ "success": true, "sync_id": id, "url_count": count }),
    ))
}

/// POST /sync/ticket → `{ticket}`: a single-use credential valid 60 s for the SSE stream.
pub async fn ticket(State(st): State<Arc<Store>>) -> AppResult<impl IntoResponse> {
    let id = ticket_hex();
    let mut con = st.valkey.clone();
    redis::cmd("SET")
        .arg(st.keys.ticket(&id))
        .arg("1")
        .arg("EX")
        .arg(60i64)
        .query_async::<()>(&mut con)
        .await?;
    Ok(ok(json!({ "success": true, "ticket": id })))
}

fn ticket_hex() -> String {
    let bytes: [u8; 16] = rand::random();
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[derive(Deserialize)]
pub struct SyncParams {
    pub sitemap_url: Option<String>,
    pub sync_id: Option<String>,
    pub concurrency: Option<usize>,
}

enum Source {
    Uploaded(String),
    Remote(String),
    None,
}

struct AbortOnDrop(tokio::task::JoinHandle<()>);

impl Drop for AbortOnDrop {
    fn drop(&mut self) {
        self.0.abort();
    }
}

/// GET /sync?sitemap_url=…&concurrency=3  |  GET /sync?sync_id=…&concurrency=3
pub async fn stream(
    State(st): State<Arc<Store>>,
    Query(p): Query<SyncParams>,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let concurrency = p.concurrency.unwrap_or(3).clamp(1, 10);
    let source = if let Some(id) = p.sync_id.filter(|s| !s.is_empty()) {
        Source::Uploaded(id)
    } else if let Some(url) = p.sitemap_url.filter(|s| !s.is_empty()) {
        Source::Remote(url)
    } else {
        Source::None
    };

    let stream = async_stream::stream! {
        let progress = |status: &str, message: String| {
            Ok(Event::default().event("progress").data(
                json!({ "status": status, "message": message }).to_string(),
            ))
        };
        let error = |message: String| {
            Ok(Event::default().event("error").data(json!({ "message": message }).to_string()))
        };

        let urls = match source {
            Source::Uploaded(sync_id) => {
                yield progress("parsing", format!("使用上传的 sitemap (并发: {})...", concurrency));
                let mut con = st.valkey.clone();
                match redis::cmd("GETDEL")
                    .arg(st.keys.upload(&sync_id))
                    .query_async::<Option<String>>(&mut con)
                    .await
                {
                    Ok(Some(raw)) => serde_json::from_str::<Vec<String>>(&raw).unwrap_or_default(),
                    Ok(None) => {
                        yield error("Sync ID 已过期或无效".into());
                        return;
                    }
                    Err(e) => {
                        yield error(format!("Sync ID 已过期或无效: {e}"));
                        return;
                    }
                }
            }
            Source::Remote(sitemap_url) => {
                yield progress("fetching", format!("正在获取 sitemap (并发: {})...", concurrency));
                match st.http.get(&sitemap_url).send().await {
                    Ok(res) => match res.text().await {
                        Ok(text) => match sync_engine::parse_sitemap(&text) {
                            Ok(urls) => urls,
                            Err(e) => {
                                yield error(format!("Failed to parse sitemap: {}", e));
                                return;
                            }
                        },
                        Err(e) => {
                            yield error(format!("Failed to read sitemap: {}", e));
                            return;
                        }
                    },
                    Err(e) => {
                        yield error(format!("Failed to fetch sitemap: {}", e));
                        return;
                    }
                }
            }
            Source::None => {
                yield error("请提供 sitemap_url 或 sync_id".into());
                return;
            }
        };

        if urls.is_empty() {
            yield error("No URLs found in sitemap".into());
            return;
        }

        let total = urls.len();
        yield Ok(Event::default().event("progress").data(
            json!({
                "status": "syncing",
                "message": format!("发现 {} 个页面，开始并发同步...", total),
                "total": total,
                "current": 0
            })
            .to_string(),
        ));

        let semaphore = Arc::new(tokio::sync::Semaphore::new(concurrency));
        let (tx, mut rx) = tokio::sync::mpsc::channel::<(
            String,
            Result<(u64, u64, u64, String, String), String>,
        )>(concurrency * 2);
        // Spawn the producer loop separately so `rx.recv()` drains concurrently;
        // otherwise > 3 * concurrency URLs would fill the channel while holding all permits.
        let producer = AbortOnDrop(tokio::spawn({
            let st = st.clone();
            async move {
                let mut tasks = tokio::task::JoinSet::new();
                for url in urls {
                    let Ok(permit) = semaphore.clone().acquire_owned().await else {
                        break;
                    };
                    let http = st.http.clone();
                    let upstream = st.sync_upstream.clone();
                    let tx = tx.clone();
                    tasks.spawn(async move {
                        let _permit = permit;
                        let result = sync_engine::fetch_and_parse(&http, &upstream, &url).await;
                        let _ = tx.send((url, result)).await;
                    });
                }
                while tasks.join_next().await.is_some() {}
            }
        }));

        let mut imported = 0usize;
        let mut errors = 0usize;
        let mut completed = 0usize;
        while let Some((url, result)) = rx.recv().await {
            completed += 1;
            let short_path = sync_engine::extract_short_path(&url);
            match result {
                Ok((site_pv, site_uv, page_pv, host, path)) => {
                    let page_key = format!("{host}:{path}");
                    let stored = sync_engine::store_stats(&st, &host, &page_key, site_pv, site_uv, page_pv).await;
                    match stored {
                        Ok(()) => {
                            imported += 1;
                            yield Ok(Event::default().event("progress").data(
                                json!({
                                    "status": "syncing",
                                    "total": total,
                                    "current": completed,
                                    "imported": imported,
                                    "errors": errors,
                                    "path": short_path,
                                    "page_pv": page_pv,
                                    "site_pv": site_pv,
                                    "site_uv": site_uv
                                })
                                .to_string(),
                            ));
                        }
                        Err(e) => {
                            errors += 1;
                            yield Ok(Event::default().event("progress").data(
                                json!({
                                    "status": "syncing",
                                    "total": total,
                                    "current": completed,
                                    "imported": imported,
                                    "errors": errors,
                                    "path": short_path,
                                    "error": e.to_string()
                                })
                                .to_string(),
                            ));
                        }
                    }
                }
                Err(e) => {
                    errors += 1;
                    yield Ok(Event::default().event("progress").data(
                        json!({
                            "status": "syncing",
                            "total": total,
                            "current": completed,
                            "imported": imported,
                            "errors": errors,
                            "path": short_path,
                            "error": e
                        })
                        .to_string(),
                    ));
                }
            }
        }
        drop(producer);

        if let Err(e) = crate::store::flush::flush_dirty(&st).await {
            tracing::error!("failed to flush after sync: {e}");
        }

        yield Ok(Event::default().event("complete").data(
            json!({
                "message": format!("同步完成: {}/{} 成功, {} 失败", imported, total, errors),
                "total": total,
                "imported": imported,
                "errors": errors
            })
            .to_string(),
        ));
    };

    Sse::new(stream).keep_alive(KeepAlive::default())
}
