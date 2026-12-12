//! Optional per-site origin restriction for the counting endpoint.
//!
//! A site that sets `allowed_origin` only accepts POST/PUT /api from that origin, so a
//! leaked site key cannot be used to inflate the counter from elsewhere. Reads (GET)
//! stay open: they never change the numbers.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use axum::http::{header, HeaderMap};

use super::{pg, Store};

const TTL: Duration = Duration::from_secs(60);

#[derive(Default)]
pub struct OriginCache {
    entries: Mutex<HashMap<String, (Option<String>, Instant)>>,
}

impl OriginCache {
    /// The allowed origin of a site (None = unrestricted). Fails open when PostgreSQL
    /// cannot answer: a database outage must not take the public counter down with it.
    pub async fn get(&self, st: &Store, site: &str) -> Option<String> {
        if let Ok(map) = self.entries.lock() {
            if let Some((value, at)) = map.get(site) {
                if at.elapsed() < TTL {
                    return value.clone();
                }
            }
        }
        let value = match pg::get_site(&st.pg, site).await {
            Ok(row) => row.and_then(|r| r.4),
            Err(e) => {
                tracing::warn!("origin lookup failed for {site}, allowing request: {e}");
                return None;
            }
        };
        if let Ok(mut map) = self.entries.lock() {
            map.insert(site.to_string(), (value.clone(), Instant::now()));
        }
        value
    }

    pub fn set(&self, site: &str, value: Option<String>) {
        if let Ok(mut map) = self.entries.lock() {
            map.insert(site.to_string(), (value, Instant::now()));
        }
    }

    pub fn invalidate(&self, site: &str) {
        if let Ok(mut map) = self.entries.lock() {
            map.remove(site);
        }
    }

    pub fn clear(&self) {
        if let Ok(mut map) = self.entries.lock() {
            map.clear();
        }
    }
}

/// Origin of the request as browsers report it: `Origin`, else the origin of `Referer`.
/// Neither header (same-page fetch, privacy stripping, curl) → None.
pub fn request_origin(headers: &HeaderMap) -> Option<String> {
    let text = |name: &header::HeaderName| -> Option<&str> {
        headers
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(str::trim)
    };
    if let Some(origin) = text(&header::ORIGIN).filter(|o| !o.is_empty()) {
        return normalize_origin(origin);
    }
    text(&header::REFERER).and_then(normalize_origin)
}

/// `scheme://host[:port]` with the default port dropped and the host lowercased.
pub fn normalize_origin(input: &str) -> Option<String> {
    let url = url::Url::parse(input).ok()?;
    match url.scheme() {
        "http" | "https" => {}
        _ => return None,
    }
    let host = url.host_str()?.to_ascii_lowercase();
    Some(match url.port() {
        Some(p) => format!("{}://{}:{}", url.scheme(), host, p),
        None => format!("{}://{}", url.scheme(), host),
    })
}

/// Whether `actual` satisfies `allowed`. An empty/invalid `allowed` means unrestricted.
pub fn origin_allowed(allowed: Option<&str>, headers: &HeaderMap) -> bool {
    let Some(allowed) = allowed.and_then(normalize_origin) else {
        return true;
    };
    match request_origin(headers) {
        Some(actual) => actual == allowed,
        None => false,
    }
}

/// Validate an operator-supplied origin ("" clears the restriction).
pub fn parse_allowed_origin(input: &str) -> Result<Option<String>, String> {
    let input = input.trim();
    if input.is_empty() {
        return Ok(None);
    }
    normalize_origin(input)
        .map(Some)
        .ok_or_else(|| format!("invalid origin: {input}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn origins_are_normalized() {
        assert_eq!(
            normalize_origin("HTTPS://Example.COM:443/x?y#z").as_deref(),
            Some("https://example.com")
        );
        assert_eq!(
            normalize_origin("http://localhost:8080/").as_deref(),
            Some("http://localhost:8080")
        );
        assert_eq!(normalize_origin("ftp://example.com"), None);
    }

    #[test]
    fn request_origin_prefers_origin_header() {
        let mut headers = HeaderMap::new();
        headers.insert(header::ORIGIN, "https://a.com".parse().unwrap());
        headers.insert(header::REFERER, "https://b.com/page".parse().unwrap());
        assert_eq!(request_origin(&headers).as_deref(), Some("https://a.com"));
        headers.remove(header::ORIGIN);
        assert_eq!(request_origin(&headers).as_deref(), Some("https://b.com"));
    }

    #[test]
    fn origin_is_enforced() {
        let mut headers = HeaderMap::new();
        headers.insert(header::ORIGIN, "https://a.com".parse().unwrap());
        assert!(origin_allowed(None, &headers));
        assert!(origin_allowed(Some("https://a.com"), &headers));
        assert!(!origin_allowed(Some("https://b.com"), &headers));
        assert!(!origin_allowed(Some("https://a.com"), &HeaderMap::new()));
    }
}
