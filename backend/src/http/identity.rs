//! Visitor identity: a first-party cookie, falling back to a hash of IP + User-Agent.
//! The identity only feeds the unique-visitor HyperLogLog (as a 64-bit hash).

use std::net::SocketAddr;

use axum::{
    body::Body,
    extract::ConnectInfo,
    http::{header, HeaderValue, Request},
    middleware::Next,
    response::Response,
};

use crate::store::hash::fallback_identity;

use super::client_ip;

pub const COOKIE: &str = "busuanziId";
/// Longer cookie values are treated as absent: they cannot be an id we issued.
const MAX_ID_LEN: usize = 128;

#[derive(Clone, Debug)]
pub struct Visitor {
    pub id: String,
    pub fresh: bool,
}

/// Available to handlers as soon as the identity middleware ran; a missing value is a
/// programming error (the middleware is mounted with the router), not a client problem.
impl<S: Send + Sync> axum::extract::FromRequestParts<S> for Visitor {
    type Rejection = (axum::http::StatusCode, &'static str);

    async fn from_request_parts(
        parts: &mut axum::http::request::Parts,
        _state: &S,
    ) -> Result<Self, Self::Rejection> {
        parts.extensions.get::<Visitor>().cloned().ok_or((
            axum::http::StatusCode::INTERNAL_SERVER_ERROR,
            "visitor identity missing",
        ))
    }
}

pub async fn identity(req: Request<Body>, next: Next) -> Response<Body> {
    let peer = req
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|c| c.0);
    let headers = req.headers().clone();

    let existing = cookie_value(
        headers.get(header::COOKIE).and_then(|v| v.to_str().ok()),
        COOKIE,
    )
    .filter(|v| !v.is_empty() && v.len() <= MAX_ID_LEN);

    let (id, fresh) = match existing {
        Some(id) => (id, false),
        None => {
            let ua = headers
                .get(header::USER_AGENT)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("");
            (fallback_identity(&client_ip(&headers, peer), ua), true)
        }
    };

    let mut req = req;
    req.extensions_mut().insert(Visitor {
        id: id.clone(),
        fresh,
    });
    let mut res = next.run(req).await;

    if fresh {
        let cookie = format!("{COOKIE}={id}; Path=/; Max-Age=31536000; SameSite=None; Secure");
        if let Ok(value) = HeaderValue::from_str(&cookie) {
            res.headers_mut().insert(header::SET_COOKIE, value);
        }
    }
    res
}

fn cookie_value(raw: Option<&str>, name: &str) -> Option<String> {
    let raw = raw?;
    raw.split(';').find_map(|part| {
        let (k, v) = part.trim().split_once('=')?;
        (k.trim() == name).then(|| v.trim().to_string())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_cookie() {
        assert_eq!(
            cookie_value(Some("a=1; busuanziId =abc123 ; b=2"), COOKIE).as_deref(),
            Some("abc123")
        );
        assert_eq!(cookie_value(Some("busuanziIdx=1"), COOKIE), None);
        assert_eq!(cookie_value(None, COOKIE), None);
    }
}
