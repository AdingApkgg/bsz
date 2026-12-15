//! Configuration from environment variables (a `.env` next to the binary is honoured
//! for bare-metal runs; docker compose injects variables directly).

use std::collections::HashMap;
use std::env;
use std::net::SocketAddr;
use std::sync::LazyLock;
use std::time::Duration;

use chrono::FixedOffset;

#[derive(Debug, Clone)]
pub struct Config {
    pub bind: SocketAddr,
    /// PostgreSQL, e.g. `postgres://user:pass@host:5432/busuanzi`.
    pub database_url: String,
    /// Valkey, e.g. `valkey://host:6379`. Must be persistent: run it with AOF everysec.
    pub valkey_url: String,
    /// Namespace for every Valkey key of this deployment.
    pub valkey_prefix: String,
    /// When empty, /api/admin/* routes are not mounted at all.
    pub admin_token: String,
    pub flush_interval: Duration,
    pub reconcile_interval: Duration,
    /// Fixed offset used for "today" in daily aggregates (`STATS_TZ`, default +08:00).
    pub tz_offset: FixedOffset,
    /// Requests per 10 seconds per client IP on /api; 0 disables the limit.
    pub rate_limit_per_10s: u64,
    pub aliases: HashMap<String, String>,
    pub normalize_paths: bool,
    pub filter_bots: bool,
    pub traffic_spike_threshold: u64,
    pub max_body_size: usize,
    /// Operation logs older than this many days are pruned daily; 0 keeps everything.
    pub log_retention_days: i64,
}

pub static CONFIG: LazyLock<Config> =
    LazyLock::new(|| Config::from_env().unwrap_or_else(|e| panic!("invalid configuration: {e}")));

impl Config {
    pub fn from_env() -> Result<Config, String> {
        dotenvy::dotenv().ok();

        let bind = match env::var("BIND") {
            Ok(b) => b
                .parse()
                .map_err(|e| format!("BIND ({b}) is not a socket address: {e}"))?,
            Err(_) => {
                let port = env::var("PORT").unwrap_or_else(|_| "12700".to_string());
                format!("0.0.0.0:{port}")
                    .parse()
                    .map_err(|e| format!("PORT ({port}) is invalid: {e}"))?
            }
        };

        let database_url =
            env::var("DATABASE_URL").map_err(|_| "DATABASE_URL is required".to_string())?;
        let valkey_url =
            env::var("VALKEY_URL").unwrap_or_else(|_| "valkey://127.0.0.1:6379".to_string());
        let admin_token = env::var("ADMIN_TOKEN").unwrap_or_default();

        Ok(Config {
            bind,
            database_url,
            valkey_url,
            valkey_prefix: env::var("VALKEY_PREFIX").unwrap_or_else(|_| "bsz".to_string()),
            admin_token,
            flush_interval: Duration::from_millis(env_u64("FLUSH_INTERVAL_MS", 2000)?.max(100)),
            reconcile_interval: Duration::from_secs(
                env_u64("RECONCILE_INTERVAL_SECS", 3600)?.max(10),
            ),
            tz_offset: parse_offset(
                &env::var("STATS_TZ").unwrap_or_else(|_| "+08:00".to_string()),
            )?,
            rate_limit_per_10s: env_u64("RATE_LIMIT", 120)?,
            aliases: aliases(&env::var("SITE_ALIASES").unwrap_or_default())?,
            normalize_paths: flag("NORMALIZE_PATHS")?,
            filter_bots: flag("FILTER_BOTS")?,
            traffic_spike_threshold: env_u64("TRAFFIC_SPIKE_THRESHOLD", 0)?,
            max_body_size: env::var("MAX_BODY_SIZE")
                .ok()
                .and_then(|v| parse_size(&v))
                .unwrap_or(100 * 1024 * 1024),
            log_retention_days: env::var("LOG_RETENTION_DAYS")
                .ok()
                .and_then(|v| v.trim().parse().ok())
                .unwrap_or(90),
        })
    }
}

fn flag(name: &str) -> Result<bool, String> {
    match env::var(name)
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "true" | "1" => Ok(true),
        "false" | "0" | "" => Ok(false),
        _ => Err(format!("{name} must be true or false")),
    }
}

fn aliases(raw: &str) -> Result<HashMap<String, String>, String> {
    let mut out = HashMap::new();
    for entry in raw.split(',').map(str::trim).filter(|s| !s.is_empty()) {
        let (src, dst) = entry
            .split_once('=')
            .ok_or("SITE_ALIASES expects alias=host")?;
        let src = src.trim().to_ascii_lowercase();
        let dst = dst.trim().to_ascii_lowercase();
        if !crate::store::keys::valid_site_key(&src)
            || !crate::store::keys::valid_site_key(&dst)
            || out.insert(src, dst).is_some()
        {
            return Err("invalid or duplicate SITE_ALIASES host".into());
        }
    }
    if out.values().any(|dst| out.contains_key(dst)) {
        return Err("SITE_ALIASES cannot chain or loop".into());
    }
    Ok(out)
}

fn env_u64(name: &str, default: u64) -> Result<u64, String> {
    match env::var(name) {
        Ok(v) => v
            .trim()
            .parse()
            .map_err(|_| format!("{name} ({v}) is not a non-negative integer")),
        Err(_) => Ok(default),
    }
}

/// `+08:00`, `-05:30`, `Z`/`UTC`, or a bare hour count such as `8`.
fn parse_offset(s: &str) -> Result<FixedOffset, String> {
    let s = s.trim();
    let err = || format!("STATS_TZ ({s}) must look like +08:00, -05:30 or UTC");
    if s.eq_ignore_ascii_case("utc") || s == "Z" || s == "z" {
        return Ok(FixedOffset::east_opt(0).expect("zero offset"));
    }
    let (sign, rest) = match s.as_bytes().first() {
        Some(b'+') => (1, &s[1..]),
        Some(b'-') => (-1, &s[1..]),
        _ => (1, s),
    };
    let (h, m) = match rest.split_once(':') {
        Some((h, m)) => (
            h.parse::<i32>().map_err(|_| err())?,
            m.parse::<i32>().map_err(|_| err())?,
        ),
        None => (rest.trim().parse::<i32>().map_err(|_| err())?, 0),
    };
    if !(0..=23).contains(&h) || !(0..=59).contains(&m) {
        return Err(err());
    }
    let secs = sign * (h * 3600 + m * 60);
    FixedOffset::east_opt(secs).ok_or_else(err)
}

/// Parse human-readable size string, e.g. "100MB", "1GB", "512KB", or plain bytes "10485760".
pub fn parse_size(s: &str) -> Option<usize> {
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
    use super::*;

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

    #[test]
    fn offsets() {
        assert_eq!(parse_offset("+08:00").unwrap().local_minus_utc(), 8 * 3600);
        assert_eq!(
            parse_offset("-05:30").unwrap().local_minus_utc(),
            -(5 * 3600 + 1800)
        );
        assert_eq!(parse_offset("Z").unwrap().local_minus_utc(), 0);
        assert_eq!(parse_offset("8").unwrap().local_minus_utc(), 8 * 3600);
        assert!(parse_offset("25:00").is_err());
        assert!(parse_offset("noon").is_err());
    }
}
