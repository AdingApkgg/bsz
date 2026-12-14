//! Import an immutable v0.2 audit archive independently of the counters.

use chrono::NaiveDateTime;
use rusqlite::{Connection, OpenFlags};
use sqlx::PgPool;

use super::pg::LogRow;

type Error = Box<dyn std::error::Error + Send + Sync>;

fn read(path: &str) -> Result<Vec<LogRow>, Error> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let mut stmt =
        db.prepare("SELECT id, timestamp, action, detail, ip FROM operation_logs ORDER BY id")?;
    let mut rows = stmt.query([])?;
    let mut archive = Vec::new();
    while let Some(row) = rows.next()? {
        let id: i64 = row.get(0)?;
        // The old writer formatted Utc::now() without a zone suffix.
        let ts = NaiveDateTime::parse_from_str(&row.get::<_, String>(1)?, "%Y-%m-%d %H:%M:%S")
            .map_err(|_| format!("invalid UTC timestamp for legacy log {id}"))?;
        archive.push((id, ts.and_utc(), row.get(2)?, row.get(3)?, row.get(4)?));
    }
    Ok(archive)
}

/// Only an already-upgraded PostgreSQL database is required. No migrations,
/// counter replacement, Valkey connection or permission to overwrite an archive.
pub async fn import(url: &str, path: String, dry_run: bool) -> Result<(), Error> {
    let archive = tokio::task::spawn_blocking(move || read(&path)).await??;
    let pool = PgPool::connect(url).await?;
    let mut tx = pool.begin().await?;
    if !dry_run {
        sqlx::query("SET LOCAL lock_timeout = '3s'")
            .execute(&mut *tx)
            .await?;
        sqlx::query("LOCK TABLE operation_logs IN SHARE ROW EXCLUSIVE MODE")
            .execute(&mut *tx)
            .await?;
    }
    let existing = sqlx::query_as::<_, LogRow>(
        "SELECT legacy_id, ts, action, detail, ip FROM operation_logs
         WHERE legacy_id IS NOT NULL ORDER BY legacy_id",
    )
    .fetch_all(&mut *tx)
    .await?;
    if !existing.is_empty() && existing != archive {
        return Err("a different legacy audit archive exists; nothing imported".into());
    }
    println!(
        "SQLite logs: {}, already archived: {}",
        archive.len(),
        existing.len()
    );
    if dry_run || !existing.is_empty() {
        tx.rollback().await?;
        return Ok(());
    }
    for (id, ts, action, detail, ip) in &archive {
        sqlx::query(
            "INSERT INTO operation_logs (legacy_id, ts, action, detail, ip)
             VALUES ($1, $2, $3, $4, $5)",
        )
        .bind(id)
        .bind(ts)
        .bind(action)
        .bind(detail)
        .bind(ip)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    println!("archived {} operation logs", archive.len());
    Ok(())
}
