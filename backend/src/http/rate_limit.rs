//! Sliding-window rate limit for the counting endpoint, kept in process memory:
//! per instance, per client IP, `RATE_LIMIT` hits per 10 seconds. Fails open.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use axum::{
    body::Body,
    http::{header, HeaderValue, Request, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;

use crate::config::CONFIG;

use super::client_ip;

const WINDOW: Duration = Duration::from_secs(10);
/// Housekeeping threshold so idle IPs do not pile up forever.
const SWEEP_AT: usize = 100_000;

static BUCKETS: LazyLock<Mutex<HashMap<String, (u64, Instant)>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

pub async fn rate_limit(req: Request<Body>, next: Next) -> Response<Body> {
    let limit = CONFIG.rate_limit_per_10s;
    if limit == 0 {
        return next.run(req).await;
    }

    let ip = client_ip(
        req.headers(),
        req.extensions()
            .get::<axum::extract::ConnectInfo<std::net::SocketAddr>>()
            .map(|c| c.0),
    );
    let now = Instant::now();
    let allowed = match BUCKETS.lock() {
        Ok(mut map) => {
            if map.len() >= SWEEP_AT {
                map.retain(|_, (_, start)| now.duration_since(*start) < WINDOW);
            }
            let entry = map.entry(ip).or_insert((0, now));
            if now.duration_since(entry.1) >= WINDOW {
                entry.0 = 0;
                entry.1 = now;
            }
            entry.0 += 1;
            entry.0 <= limit
        }
        // A poisoned lock must not turn into an outage.
        Err(_) => true,
    };

    if allowed {
        next.run(req).await
    } else {
        let retry = WINDOW.as_secs().to_string();
        (
            StatusCode::TOO_MANY_REQUESTS,
            [(
                header::RETRY_AFTER,
                HeaderValue::from_str(&retry).unwrap_or(HeaderValue::from_static("10")),
            )],
            Json(json!({ "success": false, "message": "rate limited" })),
        )
            .into_response()
    }
}
