//! Storage: Valkey holds the live counters, PostgreSQL the durable snapshot and
//! aggregates, and the flush loop in `flush` copies one into the other.

pub mod analytics;
pub mod counters;
pub mod cutover;
pub mod day;
pub mod flush;
pub mod hash;
pub mod keys;
pub mod legacy_logs;
pub mod origin;
pub mod pg;
pub mod snapshot;

use crate::config::CONFIG;
use crate::error::AppError;
use redis::aio::ConnectionManager;
use sqlx::PgPool;

pub struct Store {
    pub pg: PgPool,
    pub valkey: ConnectionManager,
    pub keys: keys::Keys,
    pub dirty: flush::Dirty,
    /// Only true during a one-shot SQLite cutover. Writers wait at the final handoff.
    pub buffering: tokio::sync::RwLock<bool>,
    /// Per-site origin restrictions, read from PostgreSQL with a short cache.
    pub origins: origin::OriginCache,
    /// Shared client for the sitemap sync (outbound requests to busuanzi.ibruce.info).
    pub http: reqwest::Client,
    /// Upstream URL used by sitemap sync (overridable for tests or mirrors).
    pub sync_upstream: String,
    /// When the store (and process) was initialized.
    pub started_at: std::time::Instant,
}

impl Store {
    /// Connects to PostgreSQL (running migrations) and Valkey, retrying for a while so
    /// `docker compose up` does not race the containers' readiness.
    pub async fn connect() -> Result<Store, Box<dyn std::error::Error + Send + Sync>> {
        let pool = connect_postgres(&CONFIG.database_url).await?;
        sqlx::migrate!("./migrations").run(&pool).await?;
        let valkey = connect_valkey(&CONFIG.valkey_url).await?;
        Ok(Store {
            pg: pool,
            valkey,
            keys: keys::Keys::new(&CONFIG.valkey_prefix),
            dirty: flush::Dirty::default(),
            buffering: tokio::sync::RwLock::new(false),
            origins: origin::OriginCache::default(),
            http: reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(30))
                .user_agent(concat!("busuanzi-rs/", env!("CARGO_PKG_VERSION")))
                .build()
                .map_err(|e| e.to_string())?,
            sync_upstream: std::env::var("BUSUANZI_UPSTREAM")
                .ok()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| crate::sync_engine::DEFAULT_UPSTREAM.to_string()),
            started_at: std::time::Instant::now(),
        })
    }

    pub fn today(&self) -> String {
        day::today(CONFIG.tz_offset)
    }

    /// Append an operation log entry. Best effort: logging never fails a request.
    pub async fn log(&self, action: &'static str, detail: String, ip: String) {
        if let Err(e) = pg::insert_log(&self.pg, action, &detail, &ip).await {
            tracing::warn!("failed to write operation log: {e}");
        }
    }

    /// Delete every Valkey key of this deployment (used when importing a snapshot).
    pub async fn clear_valkey(&self) -> Result<(), AppError> {
        let mut con = self.valkey.clone();
        let pattern = self.keys.all_pattern();
        let mut cursor: u64 = 0;
        let mut removed = 0usize;
        loop {
            let (next, batch): (u64, Vec<String>) = redis::cmd("SCAN")
                .arg(cursor)
                .arg("MATCH")
                .arg(&pattern)
                .arg("COUNT")
                .arg(1000)
                .query_async(&mut con)
                .await?;
            if !batch.is_empty() {
                redis::cmd("DEL")
                    .arg(&batch)
                    .query_async::<i64>(&mut con)
                    .await?;
                removed += batch.len();
            }
            cursor = next;
            if cursor == 0 {
                break;
            }
        }
        tracing::info!("cleared {removed} valkey keys matching {pattern}");
        Ok(())
    }
}

async fn connect_postgres(url: &str) -> Result<PgPool, Box<dyn std::error::Error + Send + Sync>> {
    let mut last_err = None;
    for attempt in 1..=30 {
        match sqlx::postgres::PgPoolOptions::new()
            .max_connections(10)
            .acquire_timeout(std::time::Duration::from_secs(5))
            .connect(url)
            .await
        {
            Ok(pool) => return Ok(pool),
            Err(e) => {
                tracing::warn!("postgres not ready (attempt {attempt}): {e}");
                last_err = Some(e.to_string());
                tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            }
        }
    }
    Err(format!(
        "could not connect to postgres: {}",
        last_err.unwrap_or_default()
    )
    .into())
}

async fn connect_valkey(
    url: &str,
) -> Result<ConnectionManager, Box<dyn std::error::Error + Send + Sync>> {
    let mut last_err = None;
    for attempt in 1..=30 {
        match ConnectionManager::new(redis::Client::open(url)?).await {
            Ok(con) => return Ok(con),
            Err(e) => {
                tracing::warn!("valkey not ready (attempt {attempt}): {e}");
                last_err = Some(e.to_string());
                tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            }
        }
    }
    Err(format!(
        "could not connect to valkey: {}",
        last_err.unwrap_or_default()
    )
    .into())
}
