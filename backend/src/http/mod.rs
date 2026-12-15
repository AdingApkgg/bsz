//! HTTP layer: public counter endpoints, admin API and their middleware.

use std::net::SocketAddr;

use std::sync::Arc;

use axum::{
    http::{header, HeaderMap, HeaderName, Method},
    Router,
};
use tower_http::cors::{AllowOrigin, CorsLayer};

use crate::{config::CONFIG, store::Store};

pub mod admin;
pub mod admin_auth;
pub mod health;
pub mod identity;
pub mod public;
pub mod rate_limit;
mod traffic;

/// Best-effort client IP: what the edge proxy says first, then the peer address.
pub fn client_ip(headers: &HeaderMap, peer: Option<SocketAddr>) -> String {
    let from_header = |name: &str| -> Option<String> {
        headers
            .get(name)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.split(',').next())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    };
    from_header("cf-connecting-ip")
        .or_else(|| from_header("x-forwarded-for"))
        .or_else(|| from_header("x-real-ip"))
        .or_else(|| peer.map(|p| p.ip().to_string()))
        .unwrap_or_else(|| "unknown".to_string())
}

/// The complete application: public endpoints, the admin API when a token is configured, CORS.
pub fn app(st: Arc<Store>) -> Router {
    let mut app = public::router(st.clone()).merge(health::router(st.clone()));
    if !CONFIG.admin_token.is_empty() {
        app = app.merge(admin::reports(st.clone()));
        let routes = admin::router(st.clone()).layer(axum::middleware::from_fn(
            move |req: axum::extract::Request, next: axum::middleware::Next| {
                let st = st.clone();
                async move {
                    if *st.buffering.read().await {
                        return Err(axum::http::StatusCode::SERVICE_UNAVAILABLE);
                    }
                    Ok(next.run(req).await)
                }
            },
        ));
        app = app.nest("/api/admin", routes);
    }
    app.layer(cors())
}

fn cors() -> CorsLayer {
    CorsLayer::new()
        .allow_origin(AllowOrigin::mirror_request())
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([
            header::CONTENT_TYPE,
            header::AUTHORIZATION,
            HeaderName::from_static("x-admin-token"),
            HeaderName::from_static("x-bsz-referer"),
        ])
        .allow_credentials(true)
        .expose_headers([header::SET_COOKIE])
}
