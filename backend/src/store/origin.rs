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

struct Entry {
    value: Option<String>,
    checked: Option<Instant>,
}

#[derive(Default)]
struct Cache {
    entries: HashMap<String, Entry>,
    revision: u64,
    degraded: bool,
}

#[derive(Default)]
pub struct OriginCache {
    inner: Mutex<Cache>,
}

impl OriginCache {
    /// Fail open only for unknown/unrestricted sites. Expiry and invalidation
    /// request a refresh; neither discards a known restriction during an outage.
    pub async fn get(&self, st: &Store, site: &str) -> Option<String> {
        loop {
            let revision = {
                let cache = self.inner.lock().unwrap();
                if let Some(entry) = cache.entries.get(site) {
                    if entry.checked.is_some_and(|at| at.elapsed() < TTL) {
                        return entry.value.clone();
                    }
                }
                cache.revision
            };
            let result = pg::get_site(&st.pg, site).await;
            let mut cache = self.inner.lock().unwrap();
            // An admin edit or import raced this lookup. Never publish the old rule.
            if cache.revision != revision {
                continue;
            }
            cache.degraded = result.is_err();
            match result {
                Ok(row) => {
                    let value = row.and_then(|r| r.4);
                    cache.entries.insert(
                        site.to_owned(),
                        Entry {
                            value: value.clone(),
                            checked: Some(Instant::now()),
                        },
                    );
                    return value;
                }
                Err(e) => {
                    tracing::warn!("origin lookup failed for {site}, using last known rule: {e}");
                    return cache
                        .entries
                        .get(site)
                        .and_then(|entry| entry.value.clone());
                }
            }
        }
    }

    pub fn degraded(&self) -> bool {
        self.inner.lock().unwrap().degraded
    }

    pub fn set(&self, site: &str, value: Option<String>) {
        let mut cache = self.inner.lock().unwrap();
        cache.revision += 1;
        cache.entries.insert(
            site.to_owned(),
            Entry {
                value,
                checked: Some(Instant::now()),
            },
        );
    }

    pub fn invalidate(&self, site: &str) {
        let mut cache = self.inner.lock().unwrap();
        cache.revision += 1;
        if let Some(entry) = cache.entries.get_mut(site) {
            entry.checked = None;
        }
    }

    pub fn clear(&self) {
        let mut cache = self.inner.lock().unwrap();
        cache.revision += 1;
        cache.entries.clear();
        cache.degraded = false;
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
