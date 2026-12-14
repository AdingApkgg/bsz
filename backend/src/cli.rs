//! Command-line entry points. No arguments starts the server.

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use crate::store::{snapshot, Store};

#[derive(Debug)]
pub enum Command {
    Serve,
    CutoverSqlite(String),
    MigrateSqliteLogs {
        path: String,
        dry_run: bool,
    },
    Version,
    Healthcheck,
    MigrateSqlite {
        path: String,
        skip_visitors: bool,
        dry_run: bool,
    },
}

pub fn parse(args: &[String]) -> Result<Command, String> {
    match args.first().map(String::as_str) {
        None => Ok(Command::Serve),
        Some("--version" | "-V" | "version") => Ok(Command::Version),
        Some("healthcheck") => Ok(Command::Healthcheck),
        Some("cutover-sqlite") => match &args[1..] {
            [path] if !path.is_empty() && !path.starts_with('-') => {
                Ok(Command::CutoverSqlite(path.clone()))
            }
            _ => Err("usage: busuanzi-rs cutover-sqlite <final.db>".into()),
        },
        Some("migrate-sqlite-logs") => match &args[1..] {
            [path] | [path, _]
                if !path.is_empty()
                    && !path.starts_with('-')
                    && args.get(2).is_none_or(|s| s == "--dry-run") =>
            {
                Ok(Command::MigrateSqliteLogs {
                    path: path.clone(),
                    dry_run: args.len() == 3,
                })
            }
            _ => Err("usage: busuanzi-rs migrate-sqlite-logs <data.db> [--dry-run]".into()),
        },
        Some("migrate-sqlite") => {
            let mut path = None;
            let mut skip_visitors = false;
            let mut dry_run = false;
            for arg in &args[1..] {
                match arg.as_str() {
                    "--skip-visitors" => skip_visitors = true,
                    "--dry-run" => dry_run = true,
                    other if other.starts_with('-') => {
                        return Err(format!("unknown flag: {other}"));
                    }
                    other => path = Some(other.to_string()),
                }
            }
            let path = path.ok_or(
                "usage: busuanzi-rs migrate-sqlite <data.db> [--skip-visitors] [--dry-run]",
            )?;
            Ok(Command::MigrateSqlite {
                path,
                skip_visitors,
                dry_run,
            })
        }
        Some(other) => Err(format!("unknown command: {other}")),
    }
}

/// Probe `/ping` on the configured local listen port for container health checks.
pub async fn healthcheck() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let url = healthcheck_url();
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(3))
        .no_proxy()
        .build()?;
    let res = client.get(&url).send().await?;
    if !res.status().is_success() {
        return Err(format!("{url} returned HTTP {}", res.status()).into());
    }
    let body = res.text().await?;
    if body.trim() != "pong" {
        return Err(format!("{url} returned unexpected body: {body:?}").into());
    }
    Ok(())
}

fn healthcheck_url() -> String {
    if let Ok(bind) = std::env::var("BIND") {
        if let Ok(addr) = bind.parse::<SocketAddr>() {
            let host = if addr.ip().is_unspecified() {
                "127.0.0.1".to_string()
            } else if addr.is_ipv6() {
                format!("[{}]", addr.ip())
            } else {
                addr.ip().to_string()
            };
            return format!("http://{host}:{}/ping", addr.port());
        }
    }
    let port = std::env::var("PORT").unwrap_or_else(|_| "12700".to_string());
    format!("http://127.0.0.1:{}/ping", port.trim())
}

/// Import a legacy SQLite `data.db` into the configured PostgreSQL + Valkey.
pub async fn migrate_sqlite(
    st: Arc<Store>,
    path: String,
    skip_visitors: bool,
    dry_run: bool,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let for_task = path.clone();
    let data = tokio::task::spawn_blocking(move || snapshot::read_sqlite(&for_task, skip_visitors))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    let visitor_rows: usize = data.visitors.values().map(Vec::len).sum();
    println!(
        "{}: {} sites, {} pages, {} visitors{}",
        path,
        data.sites.len(),
        data.pages.len(),
        visitor_rows,
        if skip_visitors {
            " (visitors skipped)"
        } else {
            ""
        }
    );
    if dry_run {
        println!("dry run: nothing was written");
        return Ok(());
    }
    crate::store::cutover::prepare(&st, None).await?;
    let (snap, visitors) = snapshot::from_sqlite(data);
    let counts = snapshot::apply(
        &st,
        &snap,
        if skip_visitors { None } else { Some(&visitors) },
    )
    .await?;
    println!(
        "migrated: {} sites, {} pages, estimated HLL cardinality {}",
        counts.sites, counts.pages, counts.visitors
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args<const N: usize>(list: [&str; N]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn serve_without_arguments() {
        assert!(matches!(parse(&[]), Ok(Command::Serve)));
        assert!(matches!(parse(&args(["--version"])), Ok(Command::Version)));
        assert!(matches!(
            parse(&args(["healthcheck"])),
            Ok(Command::Healthcheck)
        ));
    }

    #[test]
    fn migrate_needs_a_path() {
        assert!(parse(&args(["migrate-sqlite"])).is_err());
        match parse(&args([
            "migrate-sqlite",
            "a.db",
            "--skip-visitors",
            "--dry-run",
        ])) {
            Ok(Command::MigrateSqlite {
                path,
                skip_visitors,
                dry_run,
            }) => {
                assert_eq!(path, "a.db");
                assert!(skip_visitors && dry_run);
            }
            other => panic!("unexpected: {other:?}"),
        }
        assert!(parse(&args(["nonsense"])).is_err());
    }
}
