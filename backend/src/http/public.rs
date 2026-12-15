//! Public endpoints: the counter (`/api`) and health checks.
//!
//! `POST /api` counts a visit, `GET /api` only reads, `PUT /api` counts without a body.
//! The site is the host of the `x-bsz-referer` header, the page its path.

use std::sync::Arc;

use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Value};

use crate::config::CONFIG;
use crate::error::AppError;
use crate::store::{counters, cutover, keys, origin, Store};

use super::{
    identity::{self, Visitor},
    rate_limit::rate_limit,
};

const PROJECT: &str = "https://github.com/AdingApkgg/bsz";

fn error(status: StatusCode, message: &str) -> Response {
    (
        status,
        Json(json!({
            "success": false,
            "message": message,
            "data": { "project": PROJECT }
        })),
    )
        .into_response()
}

fn ok(counts: &counters::Counts) -> Response {
    Json(json!({
        "success": true,
        "message": "ok",
        "data": {
            "site_pv": counts.site_pv,
            "site_uv": counts.site_uv,
            "page_pv": counts.page_pv
        }
    }))
    .into_response()
}

/// `x-bsz-referer` → (site key, page path).
fn parse_referer(headers: &HeaderMap) -> Result<(String, String), &'static str> {
    let raw = headers
        .get("x-bsz-referer")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .unwrap_or("");
    if raw.is_empty() {
        return Err("invalid referer");
    }
    let url = url::Url::parse(raw).map_err(|_| "unable to parse referer")?;
    let host = url.host_str().ok_or("invalid referer")?;
    if !keys::valid_site_key(host) {
        return Err("invalid referer");
    }
    let site = CONFIG.aliases.get(host).map_or(host, String::as_str);
    let path = if CONFIG.normalize_paths {
        let mut path = String::new();
        for segment in url.path().split('/').filter(|p| !p.is_empty()) {
            path.push('/');
            path.push_str(segment);
        }
        if let Some(prefix) = path.strip_suffix("/index.html") {
            path.truncate(prefix.len());
        }
        if path.is_empty() {
            path.push('/');
        }
        path
    } else {
        url.path().to_string()
    };
    Ok((site.to_string(), path))
}

async fn visit(
    st: &Store,
    headers: &HeaderMap,
    visitor: Visitor,
    silent: bool,
) -> Result<Response, AppError> {
    let (site, path) = match parse_referer(headers) {
        Ok(v) => v,
        Err(msg) => return Ok(error(StatusCode::BAD_REQUEST, msg)),
    };
    let allowed = st.origins.get(st, &site).await;
    if !origin::origin_allowed(allowed.as_deref(), headers) {
        return Ok(error(StatusCode::FORBIDDEN, "origin not allowed"));
    }
    let page_key = format!("{site}:{path}");
    if CONFIG.filter_bots && super::traffic::is_bot(headers) {
        super::traffic::filtered();
        if silent {
            return Ok(StatusCode::NO_CONTENT.into_response());
        }
        if *st.buffering.read().await {
            return Ok(error(
                StatusCode::SERVICE_UNAVAILABLE,
                "cutover in progress",
            ));
        }
        return Ok(ok(&counters::get(st, &site, &page_key).await?));
    }
    if cutover::enqueue(st, &site, &page_key, &visitor.id).await? {
        super::traffic::accepted();
        return Ok(if silent {
            StatusCode::NO_CONTENT.into_response()
        } else {
            (
                StatusCode::ACCEPTED,
                Json(json!({"success":false, "buffered":true, "message":"count queued"})),
            )
                .into_response()
        });
    }
    if silent {
        counters::put(st, &site, &page_key, &visitor.id).await?;
        super::traffic::accepted();
        return Ok(StatusCode::NO_CONTENT.into_response());
    }
    let counts = counters::record(st, &site, &page_key, &visitor.id).await?;
    super::traffic::accepted();
    Ok(ok(&counts))
}

pub async fn count(State(st): State<Arc<Store>>, headers: HeaderMap, visitor: Visitor) -> Response {
    match visit(&st, &headers, visitor, false).await {
        Ok(res) => res,
        Err(e) => e.into_response(),
    }
}

pub async fn read(State(st): State<Arc<Store>>, headers: HeaderMap) -> Response {
    let (site, path) = match parse_referer(&headers) {
        Ok(v) => v,
        Err(msg) => return error(StatusCode::BAD_REQUEST, msg),
    };
    let page_key = format!("{site}:{path}");
    if *st.buffering.read().await {
        return error(StatusCode::SERVICE_UNAVAILABLE, "cutover in progress");
    }
    match counters::get(&st, &site, &page_key).await {
        Ok(c) => ok(&c),
        Err(e) => e.into_response(),
    }
}

pub async fn silent(
    State(st): State<Arc<Store>>,
    headers: HeaderMap,
    visitor: Visitor,
) -> Response {
    match visit(&st, &headers, visitor, true).await {
        Ok(res) => res,
        Err(e) => e.into_response(),
    }
}

pub async fn ping() -> &'static str {
    "pong"
}

pub async fn root() -> Json<Value> {
    Json(json!({
        "name": env!("CARGO_PKG_NAME"),
        "version": env!("CARGO_PKG_VERSION"),
        "admin_enabled": !CONFIG.admin_token.is_empty(),
    }))
}

/// `/api`, `/ping`, `/`. The identity middleware runs inside; `/api` is rate limited.
pub fn router(st: Arc<Store>) -> Router {
    let api = post(count).get(read).put(silent);
    let api = if CONFIG.rate_limit_per_10s > 0 {
        api.layer(axum::middleware::from_fn(rate_limit))
    } else {
        api
    };
    Router::new()
        .route("/api", api)
        .route("/ping", get(ping))
        .route("/", get(root))
        .layer(axum::middleware::from_fn(identity::identity))
        .with_state(st)
}
