//! One-shot, single-instance handoff from SQLite. Only two durable states:
//! buffering (always rebuild from the immutable file + the whole queue) and live
//! (never import again). The queue survives every intermediate snapshot write.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::time::Duration;

use crate::error::{AppError, AppResult};

use super::{counters, flush, hash::visitor_hash, pg, snapshot, Store};

const STATE: &str = "sqlite_cutover";
const PREFIX: &str = "sqlite_cutover_prefix";
const BUFFERING: &str = "buffering";
const LIVE: &str = "live";

/// Refuse an ordinary start/import during an unfinished cutover, and never
/// implicitly replace an existing deployment just because a file appeared.
pub async fn prepare(st: &Store, path: Option<&str>) -> AppResult<bool> {
    let state = pg::meta_get(&st.pg, STATE).await?;
    match (state.as_deref(), path) {
        (Some(LIVE), _) | (None, None) => return Ok(false),
        (Some(BUFFERING), Some(_)) => {
            if pg::meta_get(&st.pg, PREFIX).await? != Some(st.keys.all_pattern()) {
                return Err(AppError::BadRequest("cutover Valkey prefix changed".into()));
            }
            aof_barrier(st).await?;
        }
        (None, Some(path)) => {
            if !matches!(Path::new(path).try_exists(), Ok(false)) {
                return Err(AppError::BadRequest(
                    "final snapshot must be absent on first start".into(),
                ));
            }
            let pattern = st.keys.all_pattern();
            if pattern == ":*" || pattern[..pattern.len() - 1].contains(['*', '?', '[', '\\']) {
                return Err(AppError::BadRequest("unsafe Valkey prefix".into()));
            }
            let mut con = st.valkey.clone();
            let mut cursor = 0u64;
            loop {
                let (next, keys): (u64, Vec<String>) = redis::cmd("SCAN")
                    .arg(cursor)
                    .arg("MATCH")
                    .arg(&pattern)
                    .arg("COUNT")
                    .arg(1000)
                    .query_async(&mut con)
                    .await?;
                if !keys.is_empty() {
                    return Err(AppError::BadRequest(
                        "cutover needs an empty Valkey prefix".into(),
                    ));
                }
                if next == 0 {
                    break;
                }
                cursor = next;
            }
            let mut tx = st.pg.begin().await?;
            let inserted = sqlx::query("INSERT INTO meta (key,value) SELECT $1,$2
                WHERE NOT EXISTS (SELECT FROM sites) AND NOT EXISTS (SELECT FROM site_daily)
                  AND NOT EXISTS (SELECT FROM page_daily) AND NOT EXISTS (SELECT FROM cutover_events)
                  AND NOT EXISTS (SELECT FROM meta) AND NOT EXISTS (SELECT FROM operation_logs)")
                .bind(STATE).bind(BUFFERING).execute(&mut *tx).await?;
            if inserted.rows_affected() != 1 {
                return Err(AppError::BadRequest(
                    "cutover needs a fresh PostgreSQL database".into(),
                ));
            }
            sqlx::query("INSERT INTO meta (key,value) VALUES ($1,$2)")
                .bind(PREFIX)
                .bind(&pattern)
                .execute(&mut *tx)
                .await?;
            aof_barrier(st).await?;
            tx.commit().await?;
        }
        _ => {
            return Err(AppError::BadRequest(
                "unfinished cutover: resume with cutover-sqlite".into(),
            ))
        }
    }
    *st.buffering.write().await = true;
    Ok(true)
}

/// Acknowledge only after the INSERT commits. The row lock also fences a
/// still-running SQL statement whose HTTP future was cancelled by a disconnect.
pub async fn enqueue(st: &Store, site: &str, page: &str, identity: &str) -> AppResult<bool> {
    let active = st.buffering.read().await;
    if !*active {
        return Ok(false);
    }
    let result = sqlx::query(
        "INSERT INTO cutover_events (day,site_key,page_key,visitor_hash)
        SELECT $1::text::date, $2, $3, $4 FROM meta WHERE key=$5 AND value=$6 FOR SHARE",
    )
    .bind(st.today())
    .bind(site)
    .bind(page)
    .bind(visitor_hash(identity) as i64)
    .bind(STATE)
    .bind(BUFFERING)
    .execute(&st.pg)
    .await?;
    if result.rows_affected() != 1 {
        return Err(AppError::Pg(sqlx::Error::RowNotFound));
    }
    Ok(true)
}

/// A write on the same connection gives WAITAOF a replication offset even
/// after a reconnect. Never mark a partial AOF durable on the PostgreSQL side.
async fn aof_barrier(st: &Store) -> AppResult<()> {
    let mut con = st.valkey.clone();
    let ((), (local, _)): ((), (i64, i64)) = redis::pipe()
        .cmd("SET")
        .arg(st.keys.cutover_sync())
        .arg("1")
        .arg("EX")
        .arg(10)
        .cmd("WAITAOF")
        .arg(1)
        .arg(0)
        .arg(4000)
        .query_async(&mut con)
        .await?;
    if local != 1 {
        return Err(AppError::BadRequest("Valkey AOF did not sync".into()));
    }
    Ok(())
}

// ConnectionManager can reconnect transparently between batches. A different
// server may have lost the un-fsynced tail even if the final WAITAOF succeeds.
async fn valkey_run_id(st: &Store) -> AppResult<String> {
    let info: String = redis::cmd("INFO")
        .arg("server")
        .query_async(&mut st.valkey.clone())
        .await?;
    info.lines()
        .find_map(|line| line.strip_prefix("run_id:"))
        .map(str::to_owned)
        .ok_or_else(|| AppError::BadRequest("missing Valkey run_id".into()))
}

pub async fn run(st: &Store, path: String) -> AppResult<()> {
    tracing::info!("cutover buffering; waiting for final SQLite snapshot");
    while !Path::new(&path).is_file() {
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    let data = tokio::task::spawn_blocking(move || snapshot::read_cutover(&path))
        .await
        .map_err(|e| AppError::BadRequest(e.to_string()))?
        .map_err(AppError::BadRequest)?;
    if data.sites.is_empty() {
        return Err(AppError::BadRequest("empty cutover snapshot".into()));
    }
    let (snap, visitors) = snapshot::from_sqlite(data);
    let mut tx = st.pg.begin().await?;
    // Serialize rebuilds without blocking ingress during the expensive import.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(STATE)
        .execute(&mut *tx)
        .await?;
    let state: String = sqlx::query_scalar("SELECT value FROM meta WHERE key=$1")
        .bind(STATE)
        .fetch_one(&mut *tx)
        .await?;
    if state != BUFFERING {
        return Err(AppError::BadRequest("cutover is not buffering".into()));
    }
    let run_id = valkey_run_id(st).await?;
    snapshot::apply(st, &snap, Some(&visitors)).await?;
    tracing::info!(
        sites = snap.sites.len(),
        pages = snap.pages.len(),
        "cutover snapshot installed"
    );

    // While draining, new writes wait here, not on a scarce PG connection.
    // Do not use a high-water id while inserts can still commit out of order.
    let mut active = st.buffering.write().await;
    sqlx::query("SELECT FROM meta WHERE key=$1 AND value=$2 FOR UPDATE")
        .bind(STATE)
        .bind(BUFFERING)
        .fetch_one(&mut *tx)
        .await?;
    let count = replay(st).await?;
    // Legacy SQLite has no daily rows: each queued visit must contribute one
    // site PV and one page PV before we discard the only copy of the queue.
    let totals: (i64, i64) = sqlx::query_as(
        "SELECT (SELECT COALESCE(sum(pv),0)::bigint FROM site_daily),
                (SELECT COALESCE(sum(pv),0)::bigint FROM page_daily)",
    )
    .fetch_one(&mut *tx)
    .await?;
    if totals != (count as i64, count as i64) {
        return Err(AppError::BadRequest(
            "cutover PV reconciliation failed".into(),
        ));
    }
    aof_barrier(st).await?;
    if valkey_run_id(st).await? != run_id {
        return Err(AppError::BadRequest(
            "Valkey restarted during cutover".into(),
        ));
    }
    let removed = sqlx::query("DELETE FROM cutover_events")
        .execute(&mut *tx)
        .await?;
    if removed.rows_affected() != count {
        return Err(AppError::BadRequest(
            "cutover queue changed during replay".into(),
        ));
    }
    sqlx::query("UPDATE meta SET value=$1 WHERE key=$2")
        .bind(LIVE)
        .bind(STATE)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    *active = false;
    tracing::info!(count, "cutover live; queued visits replayed");
    Ok(())
}

async fn replay(st: &Store) -> AppResult<u64> {
    let mut last = 0i64;
    let mut count = 0u64;
    let mut touched = HashMap::<String, HashSet<(String, String)>>::new();
    let mut con = st.valkey.clone();
    loop {
        let rows: Vec<(i64, String, String, String, i64)> = sqlx::query_as(
            "SELECT id, to_char(day, 'YYYY-MM-DD'), site_key, page_key, visitor_hash
             FROM cutover_events WHERE id > $1 ORDER BY id LIMIT 500",
        )
        .bind(last)
        .fetch_all(&st.pg)
        .await?;
        if rows.is_empty() {
            break;
        }
        let mut pipe = redis::pipe();
        for (id, day, site, page, hash) in rows {
            counters::append_hit(&mut pipe, &st.keys, &site, &page, &day, hash as u64);
            touched.entry(day).or_default().insert((site, page));
            last = id;
            count += 1;
        }
        pipe.query_async::<()>(&mut con).await?;
    }
    // A normal dirty flush only covers today. Also persist yesterday and any
    // previously unseen sites/pages before the queue can be removed.
    for (day, pages) in touched {
        let sites: HashSet<_> = pages.iter().map(|(site, _)| site.clone()).collect();
        let days = [day];
        for chunk in Vec::from_iter(sites).chunks(500) {
            flush::sync_sites(st, chunk, &days).await?;
        }
        for chunk in Vec::from_iter(pages).chunks(500) {
            flush::sync_pages(st, chunk, &days).await?;
        }
    }
    if count > 0 {
        flush::snapshot_hlls(st).await?;
    }
    Ok(count)
}
