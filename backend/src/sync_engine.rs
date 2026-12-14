//! Fetching historical numbers from the original busuanzi (busuanzi.ibruce.info).
//!
//! Upstream answers JSONP to requests that carry the page URL as `Referer`. The numbers
//! are merged as a floor: counters only ever move up to the fetched value.

use std::time::Duration;

use crate::error::AppResult;
use crate::store::Store;

pub const DEFAULT_UPSTREAM: &str = "https://busuanzi.ibruce.info/busuanzi";
const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
const MAX_RETRIES: u32 = 3;

/// Every `<loc>` of a sitemap, minus sitemap index files.
pub fn parse_sitemap(xml: &str) -> Result<Vec<String>, String> {
    let doc = roxmltree::Document::parse(xml).map_err(|e| e.to_string())?;
    Ok(doc
        .descendants()
        .filter(|node| node.tag_name().name() == "loc")
        .filter_map(|node| node.text())
        .map(str::trim)
        .filter(|url| !url.is_empty() && !url.ends_with(".xml"))
        .map(str::to_string)
        .collect())
}

/// Path of a URL for the progress feed, truncated.
pub fn extract_short_path(url: &str) -> String {
    let path = url::Url::parse(url)
        .map(|u| u.path().to_string())
        .unwrap_or_else(|_| url.to_string());
    if path.chars().count() > 40 {
        let cut: String = path.chars().take(37).collect();
        format!("{cut}...")
    } else {
        path
    }
}

/// site_pv, site_uv, page_pv for one page URL.
pub async fn fetch_busuanzi_stats(
    http: &reqwest::Client,
    upstream: &str,
    page_url: &str,
) -> Result<(u64, u64, u64), String> {
    let mut attempt = 0;
    loop {
        match fetch_once(http, upstream, page_url).await {
            Ok(result) => return Ok(result),
            Err(_) if attempt + 1 < MAX_RETRIES => {
                attempt += 1;
                tokio::time::sleep(Duration::from_millis(500 * (1 << attempt))).await;
            }
            Err(e) => return Err(e),
        }
    }
}

async fn fetch_once(
    http: &reqwest::Client,
    upstream: &str,
    page_url: &str,
) -> Result<(u64, u64, u64), String> {
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let url = format!("{upstream}?jsonpCallback=cb&_={ts}");
    let res = http
        .get(&url)
        .header("Referer", page_url)
        .header("User-Agent", UA)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if res.status() == 503 || res.status() == 429 {
        return Err("Rate limited".to_string());
    }
    let text = res.text().await.map_err(|e| e.to_string())?;
    if text.contains("<!DOCTYPE") || text.contains("<html") {
        return Err("Rate limited (HTML response)".to_string());
    }
    // try{cb({...});}catch(e){}
    let json = match (text.find("cb("), text.find(");")) {
        (Some(start), Some(end)) if start + 3 < end => &text[start + 3..end],
        _ => {
            let preview: String = text.chars().take(200).collect();
            return Err(format!("Invalid JSONP: {preview}"));
        }
    };
    let data: serde_json::Value =
        serde_json::from_str(json).map_err(|e| format!("JSON parse error: {e} for: {json}"))?;
    Ok((
        data["site_pv"].as_u64().unwrap_or(0),
        data["site_uv"].as_u64().unwrap_or(0),
        data["page_pv"].as_u64().unwrap_or(0),
    ))
}

/// site_pv, site_uv, page_pv, host, path
pub async fn fetch_and_parse(
    http: &reqwest::Client,
    upstream: &str,
    url: &str,
) -> Result<(u64, u64, u64, String, String), String> {
    let (site_pv, site_uv, page_pv) = fetch_busuanzi_stats(http, upstream, url).await?;
    let parsed = url::Url::parse(url).map_err(|_| "Invalid URL".to_string())?;
    let host = parsed.host_str().unwrap_or("").to_string();
    if !crate::store::keys::valid_site_key(&host) {
        return Err(format!("invalid host: {host}"));
    }
    Ok((site_pv, site_uv, page_pv, host, parsed.path().to_string()))
}

/// Raise the counters of a page to what upstream reports (never lower them).
pub async fn store_stats(
    st: &Store,
    site: &str,
    page_key: &str,
    site_pv: u64,
    site_uv: u64,
    page_pv: u64,
) -> AppResult<()> {
    let ks = &st.keys;
    let mut con = st.valkey.clone();
    let vals: Vec<redis::Value> = redis::pipe()
        .cmd("GET")
        .arg(ks.site_pv(site))
        .cmd("GET")
        .arg(ks.site_uvb(site))
        .cmd("PFCOUNT")
        .arg(ks.site_uv(site))
        .query_async(&mut con)
        .await?;
    let num = |i: usize| -> AppResult<i64> {
        Ok(redis::from_redis_value::<Option<i64>>(vals[i].clone())?.unwrap_or(0))
    };
    let current_pv = num(0)?;
    let uv_base = num(1)?;
    let uv_hll = redis::from_redis_value::<i64>(vals[2].clone())?;

    let mut pipe = redis::pipe();
    pipe.atomic();
    if site_pv > current_pv.max(0) as u64 {
        pipe.cmd("SET").arg(ks.site_pv(site)).arg(site_pv as i64);
    }
    if site_uv > (uv_base + uv_hll).max(0) as u64 {
        // The fetched total becomes the floor; the set restarts from empty.
        pipe.cmd("SET")
            .arg(ks.site_uvb(site))
            .arg(site_uv as i64)
            .cmd("DEL")
            .arg(ks.site_uv(site));
    }
    pipe.cmd("SET")
        .arg(ks.page_pv(site, page_key))
        .arg(page_pv as i64);
    pipe.query_async::<()>(&mut con).await?;
    st.dirty.mark_page(site, page_key);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sitemap_urls_are_extracted() {
        let xml = r#"<urlset><url><loc> https://a.com/x </loc></url><url><loc>https://a.com/sitemap.xml</loc></url></urlset>"#;
        assert_eq!(parse_sitemap(xml).unwrap(), vec!["https://a.com/x"]);
        assert!(parse_sitemap("<broken").is_err());
    }

    #[test]
    fn paths_are_shortened() {
        assert_eq!(extract_short_path("https://a.com/x?y"), "/x");
        assert_eq!(
            extract_short_path(&format!("https://a.com/{}", "a".repeat(50)))
                .chars()
                .count(),
            40
        );
        assert_eq!(extract_short_path("nonsense"), "nonsense");
    }
}
