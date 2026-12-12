//! busuanzi-rs — self-hosted visitor counter. See `lib.rs` for the implementation.

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use busuanzi_rs::{
    cli::{self, Command},
    config::CONFIG,
    http,
    store::{flush, Store},
};

fn main() {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
        )
        .init();

    let args: Vec<String> = std::env::args().skip(1).collect();
    let command = cli::parse(&args).unwrap_or_else(|e| {
        eprintln!("{e}");
        std::process::exit(2);
    });

    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(async {
        match command {
            Command::Version => {
                println!("{} {}", env!("CARGO_PKG_NAME"), env!("CARGO_PKG_VERSION"))
            }
            Command::Healthcheck => {
                if let Err(e) = cli::healthcheck().await {
                    eprintln!("unhealthy: {e}");
                    std::process::exit(1);
                }
            }
            Command::MigrateSqlite {
                path,
                skip_visitors,
                dry_run,
            } => {
                let st = match Store::connect().await {
                    Ok(st) => Arc::new(st),
                    Err(e) => {
                        eprintln!("cannot connect: {e}");
                        std::process::exit(1);
                    }
                };
                if let Err(e) = cli::migrate_sqlite(st, path, skip_visitors, dry_run).await {
                    eprintln!("migration failed: {e}");
                    std::process::exit(1);
                }
            }
            Command::Serve => {
                if let Err(e) = serve().await {
                    eprintln!("fatal: {e}");
                    std::process::exit(1);
                }
            }
        }
    });
}

async fn serve() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let st = Arc::new(Store::connect().await?);
    tracing::info!(
        version = env!("CARGO_PKG_VERSION"),
        addr = %CONFIG.bind,
        "busuanzi-rs listening"
    );

    // Make Valkey whole before serving and on every tick: Valkey must never be behind PostgreSQL.
    if let Err(e) = flush::reconcile(&st, &[st.today()]).await {
        tracing::error!("startup reconcile failed: {e}");
    }
    if let Err(e) = flush::housekeeping(&st).await {
        tracing::error!("startup housekeeping failed: {e}");
    }

    tokio::spawn(flush_loop(st.clone()));
    tokio::spawn(reconcile_loop(st.clone()));
    tokio::spawn(housekeeping_loop(st.clone()));

    let listener = tokio::net::TcpListener::bind(CONFIG.bind).await?;
    axum::serve(
        listener,
        http::app(st.clone()).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown(st.clone()))
    .await?;
    Ok(())
}

async fn flush_loop(st: Arc<Store>) {
    let mut tick = tokio::time::interval(CONFIG.flush_interval);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tick.tick().await;
        if let Err(e) = flush::flush_dirty(&st).await {
            tracing::error!("flush failed: {e}");
        }
    }
}

async fn reconcile_loop(st: Arc<Store>) {
    let mut tick = tokio::time::interval(CONFIG.reconcile_interval);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tick.tick().await;
        if let Err(e) = flush::reconcile(&st, &[st.today()]).await {
            tracing::error!("reconcile failed: {e}");
        }
    }
}

async fn housekeeping_loop(st: Arc<Store>) {
    let mut tick = tokio::time::interval(Duration::from_secs(60));
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tick.tick().await;
        if let Err(e) = flush::housekeeping(&st).await {
            tracing::error!("housekeeping failed: {e}");
        }
    }
}

async fn shutdown(st: Arc<Store>) {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut sig) => {
                sig.recv().await;
            }
            Err(e) => {
                tracing::error!("Failed to install SIGTERM handler: {}", e);
                std::future::pending::<()>().await;
            }
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {}
        _ = terminate => {}
    }
    tracing::info!("Shutting down, flushing data...");
    if let Err(e) = flush::flush_dirty(&st).await {
        tracing::error!("Failed to flush on shutdown: {}", e);
    }
}
