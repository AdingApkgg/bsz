//! Admin API auth: a shared token in a header, compared in constant time, with a
//! short lockout after repeated failures. The SSE endpoint cannot send headers from
//! `EventSource`, so it takes a single-use ticket issued by `POST /api/admin/sync/ticket`.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use axum::{
    body::Body,
    extract::{ConnectInfo, State},
    http::{header, Method, Request, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;

use crate::config::CONFIG;
use crate::store::Store;

use super::client_ip;

const MAX_FAILS: u32 = 5;
const LOCKOUT: Duration = Duration::from_secs(300);

static FAILS: LazyLock<Mutex<HashMap<String, (u32, Instant)>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn fail_json(status: StatusCode, message: String) -> Response<Body> {
    (
        status,
        Json(json!({ "success": false, "message": message })),
    )
        .into_response()
}

/// Constant-time equality for secrets of equal length.
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |diff, (x, y)| diff | (x ^ y)) == 0
}

fn supplied_token(headers: &axum::http::HeaderMap) -> Option<String> {
    let auth = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .map(|h| h.strip_prefix("Bearer ").unwrap_or(h))
        .map(str::trim)
        .filter(|t| !t.is_empty());
    if auth.is_some() {
        return auth.map(str::to_string);
    }
    headers
        .get("x-admin-token")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .map(str::to_string)
}

fn query_value(query: Option<&str>, name: &str) -> Option<String> {
    query?
        .split('&')
        .find_map(|pair| pair.strip_prefix(name)?.strip_prefix('='))
        .filter(|v| !v.is_empty())
        .map(str::to_string)
}

/// Seconds left in the lockout for `ip`, if any. Expired windows are dropped.
fn locked_for(ip: &str) -> Option<u64> {
    let mut map = FAILS.lock().ok()?;
    let now = Instant::now();
    let entry = map.get(ip)?;
    if now.duration_since(entry.1) >= LOCKOUT {
        map.remove(ip);
        return None;
    }
    (entry.0 >= MAX_FAILS).then(|| {
        LOCKOUT
            .saturating_sub(now.duration_since(entry.1))
            .as_secs()
    })
}

pub async fn admin_auth(
    State(st): State<Arc<Store>>,
    req: Request<Body>,
    next: Next,
) -> Response<Body> {
    let token = CONFIG.admin_token.as_str();
    if token.is_empty() {
        return fail_json(
            StatusCode::SERVICE_UNAVAILABLE,
            "admin api not configured".into(),
        );
    }

    let ip = client_ip(
        req.headers(),
        req.extensions()
            .get::<ConnectInfo<SocketAddr>>()
            .map(|c| c.0),
    );

    // Once an address has burned its attempts it waits, whatever it sends next.
    if let Some(secs) = locked_for(&ip) {
        return fail_json(
            StatusCode::TOO_MANY_REQUESTS,
            format!("登录失败次数过多，请 {} 秒后重试", secs),
        );
    }

    // The SSE stream authenticates with a one-time ticket instead of the token.
    let is_sse = req.method() == Method::GET && req.uri().path().ends_with("/sync");
    if is_sse {
        if let Some(ticket) = query_value(req.uri().query(), "ticket") {
            let mut con = st.valkey.clone();
            let valid = match redis::cmd("GETDEL")
                .arg(st.keys.ticket(&ticket))
                .query_async::<Option<String>>(&mut con)
                .await
            {
                Ok(Some(_)) => true,
                Ok(None) => false,
                Err(e) => {
                    tracing::warn!("ticket check failed, rejecting: {e}");
                    false
                }
            };
            if valid {
                return next.run(req).await;
            }
        }
    }

    let authorized = supplied_token(req.headers())
        .is_some_and(|t| constant_time_eq(t.as_bytes(), token.as_bytes()));
    if authorized {
        if let Ok(mut map) = FAILS.lock() {
            map.remove(&ip);
        }
        return next.run(req).await;
    }

    let locked_for = match FAILS.lock() {
        Ok(mut map) => {
            let now = Instant::now();
            let entry = map.entry(ip.clone()).or_insert((0, now));
            if now.duration_since(entry.1) >= LOCKOUT {
                entry.0 = 0;
                entry.1 = now;
            }
            entry.0 += 1;
            if entry.0 > MAX_FAILS {
                Some(
                    LOCKOUT
                        .saturating_sub(now.duration_since(entry.1))
                        .as_secs(),
                )
            } else {
                None
            }
        }
        Err(_) => None,
    };

    match locked_for {
        Some(secs) => fail_json(
            StatusCode::TOO_MANY_REQUESTS,
            format!("登录失败次数过多，请 {} 秒后重试", secs),
        ),
        None => fail_json(StatusCode::UNAUTHORIZED, "unauthorized".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_compare_in_constant_time_shape() {
        assert!(constant_time_eq(b"secret", b"secret"));
        assert!(!constant_time_eq(b"secret", b"secreT"));
        assert!(!constant_time_eq(b"secret", b"secrets"));
    }

    #[test]
    fn parses_query_values() {
        assert_eq!(
            query_value(Some("a=1&ticket=abc"), "ticket").as_deref(),
            Some("abc")
        );
        assert_eq!(query_value(Some("ticket="), "ticket"), None);
        assert_eq!(query_value(None, "ticket"), None);
    }
}
