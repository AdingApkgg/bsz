//! Configuration

use once_cell::sync::Lazy;
use std::env;

#[derive(Debug, Clone)]
pub struct Config {
    pub web_addr: String,
    /// When empty, /api/admin/* routes are not mounted at all (see main.rs).
    pub admin_token: String,
    pub save_interval: u64,   // seconds
    pub max_body_size: usize, // bytes, for file upload (import/sync)
}

pub static CONFIG: Lazy<Config> = Lazy::new(|| {
    dotenv::dotenv().ok();

    let port = env::var("PORT").unwrap_or_else(|_| "12700".to_string());

    Config {
        web_addr: format!("0.0.0.0:{}", port),
        admin_token: env::var("ADMIN_TOKEN").unwrap_or_default(),
        save_interval: env::var("SAVE_INTERVAL")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(30),
        max_body_size: env::var("MAX_BODY_SIZE")
            .ok()
            .and_then(|v| parse_size(&v))
            .unwrap_or(100 * 1024 * 1024), // default 100MB
    }
});

/// Parse human-readable size string, e.g. "100MB", "1GB", "512KB", or plain bytes "10485760"
fn parse_size(s: &str) -> Option<usize> {
    let s = s.trim().to_uppercase();
    if let Ok(n) = s.parse::<usize>() {
        return Some(n);
    }
    // Longest suffixes first so that "MB" is never misread as "B".
    const UNITS: [(&str, usize); 4] = [
        ("GB", 1024 * 1024 * 1024),
        ("MB", 1024 * 1024),
        ("KB", 1024),
        ("B", 1),
    ];
    UNITS.iter().find_map(|(suffix, multiplier)| {
        s.strip_suffix(suffix)?
            .trim()
            .parse::<usize>()
            .ok()
            .map(|n| n * multiplier)
    })
}

#[cfg(test)]
mod tests {
    use super::parse_size;

    #[test]
    fn parses_plain_bytes_and_units() {
        assert_eq!(parse_size("10485760"), Some(10_485_760));
        assert_eq!(parse_size(" 100mb "), Some(100 * 1024 * 1024));
        assert_eq!(parse_size("1GB"), Some(1024 * 1024 * 1024));
        assert_eq!(parse_size("512KB"), Some(512 * 1024));
        assert_eq!(parse_size("2B"), Some(2));
    }

    #[test]
    fn rejects_garbage() {
        assert_eq!(parse_size(""), None);
        assert_eq!(parse_size("abc"), None);
        assert_eq!(parse_size("-5"), None);
        assert_eq!(parse_size("MB"), None);
        assert_eq!(parse_size("1.5MB"), None);
    }
}
