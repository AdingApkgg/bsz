//! Valkey key layout. Every site-scoped key carries the site key in a hash tag
//! (`{site}`) so a future Valkey Cluster keeps one site on one slot.

#[derive(Debug, Clone)]
pub struct Keys {
    prefix: String,
}

impl Keys {
    pub fn new(prefix: &str) -> Self {
        let prefix = prefix.trim_matches(':').to_string();
        Keys { prefix }
    }

    fn site(&self, site: &str, suffix: &str) -> String {
        format!("{}:s:{{{}}}:{}", self.prefix, site, suffix)
    }

    pub fn site_pv(&self, site: &str) -> String {
        self.site(site, "pv")
    }

    /// Lifetime unique-visitor HyperLogLog.
    pub fn site_uv(&self, site: &str) -> String {
        self.site(site, "uv")
    }

    /// Admin-adjustable part of UV (lifetime UV = uvb + PFCOUNT(uv)).
    pub fn site_uvb(&self, site: &str) -> String {
        self.site(site, "uvb")
    }

    pub fn site_day_pv(&self, site: &str, day: &str) -> String {
        self.site(site, &format!("d:{day}:pv"))
    }

    pub fn site_day_uv(&self, site: &str, day: &str) -> String {
        self.site(site, &format!("d:{day}:uv"))
    }

    fn page(&self, site: &str, page_key: &str, suffix: &str) -> String {
        format!("{}:p:{{{}}}:{}:{}", self.prefix, site, page_key, suffix)
    }

    pub fn page_pv(&self, site: &str, page_key: &str) -> String {
        self.page(site, page_key, "pv")
    }

    pub fn page_day_pv(&self, site: &str, page_key: &str, day: &str) -> String {
        self.page(site, page_key, &format!("d:{day}:pv"))
    }

    pub(super) fn cutover_sync(&self) -> String {
        format!("{}:cutover-sync", self.prefix)
    }

    pub fn ticket(&self, id: &str) -> String {
        format!("{}:tkt:{}", self.prefix, id)
    }

    pub fn upload(&self, id: &str) -> String {
        format!("{}:up:{}", self.prefix, id)
    }

    /// Pattern for every key of this deployment (used by import's clear-all).
    pub fn all_pattern(&self) -> String {
        format!("{}:*", self.prefix)
    }

    /// Pattern covering every daily key (used by rollover cleanup).
    pub fn daily_pattern(&self) -> String {
        format!("{}:*:d:*", self.prefix)
    }
}

/// Site keys end up inside Valkey key names, so keep them hostname-like and free of
/// glob/hash-tag metacharacters. IPv6 literals (`[::1]`) and ports are allowed.
pub fn valid_site_key(site: &str) -> bool {
    !site.is_empty()
        && site.len() <= 253
        && site.bytes().all(|b| {
            b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_' | b':' | b'[' | b']')
        })
}

/// Old-format page key `host:/path` → (site, path). Returns None when the key has no
/// `:/` separator.
pub fn split_page_key(page_key: &str) -> Option<(&str, &str)> {
    let idx = page_key.find(":/")?;
    Some((&page_key[..idx], &page_key[idx + 1..]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn site_keys_are_validated() {
        assert!(valid_site_key("example.com"));
        assert!(valid_site_key("localhost"));
        assert!(valid_site_key("[::1]"));
        assert!(valid_site_key("my-site.example:8080"));
        assert!(!valid_site_key(""));
        assert!(!valid_site_key("{a}"));
        assert!(!valid_site_key("a b"));
        assert!(!valid_site_key("a*"));
    }

    #[test]
    fn page_keys_split() {
        assert_eq!(
            split_page_key("example.com:/a/b"),
            Some(("example.com", "/a/b"))
        );
        assert_eq!(split_page_key("[::1]:/"), Some(("[::1]", "/")));
        assert_eq!(split_page_key("noseparator"), None);
    }

    #[test]
    fn key_layout() {
        let k = Keys::new("bsz:");
        assert_eq!(k.site_pv("a.com"), "bsz:s:{a.com}:pv");
        assert_eq!(
            k.site_day_uv("a.com", "2026-01-01"),
            "bsz:s:{a.com}:d:2026-01-01:uv"
        );
        assert_eq!(
            k.page_day_pv("a.com", "a.com:/x", "2026-01-01"),
            "bsz:p:{a.com}:a.com:/x:d:2026-01-01:pv"
        );
        assert_eq!(k.all_pattern(), "bsz:*");
        assert_eq!(k.daily_pattern(), "bsz:*:d:*");
    }
}
