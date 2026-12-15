//! `/api/admin/stats`: totals and daily trend.

use std::sync::Arc;

use axum::{
    extract::{Path, Query, State},
    response::IntoResponse,
};
use chrono::{FixedOffset, NaiveDate, SecondsFormat};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::config::CONFIG;
use crate::error::AppResult;
use crate::store::{day, pg, Store};

use super::{ok, settle};

/// GET /stats
pub async fn stats(State(st): State<Arc<Store>>) -> AppResult<impl IntoResponse> {
    settle(&st).await?;
    let (total_sites, total_pages, total_site_pv, total_site_uv) = pg::stats(&st.pg).await?;
    Ok(ok(json!({
        "success": true,
        "data": {
            "total_sites": total_sites,
            "total_pages": total_pages,
            "total_site_pv": total_site_pv,
            "total_site_uv": total_site_uv
        }
    })))
}

#[derive(Deserialize)]
pub struct DailyParams {
    pub days: Option<i64>,
}

/// GET /stats/daily?days=30 → `[{day, pv, uv}]`, oldest first, ending today.
pub async fn daily(
    State(st): State<Arc<Store>>,
    Query(p): Query<DailyParams>,
) -> AppResult<impl IntoResponse> {
    settle(&st).await?;
    let days = p.days.unwrap_or(30).clamp(1, 365);
    let series = fill(
        &pg::daily_totals(&st.pg, since(&st, days)).await?,
        &st,
        days,
    );
    Ok(ok(json!({ "success": true, "data": series })))
}

/// GET /sites/{site_key}/daily?days=30
pub async fn site_daily(
    State(st): State<Arc<Store>>,
    Path(site_key): Path<String>,
    Query(p): Query<DailyParams>,
) -> AppResult<impl IntoResponse> {
    settle(&st).await?;
    let days = p.days.unwrap_or(30).clamp(1, 365);
    let series = fill(
        &pg::daily_site(&st.pg, &site_key, since(&st, days)).await?,
        &st,
        days,
    );
    Ok(ok(json!({ "success": true, "data": series })))
}

#[derive(Deserialize)]
pub struct SitesDailyParams {
    pub days: Option<i64>,
    pub limit: Option<i64>,
}

/// GET /stats/sites/daily?days=7&limit=100 → `[{site_key, pv: […]}]`, PV-desc order.
pub async fn sites_daily(
    State(st): State<Arc<Store>>,
    Query(p): Query<SitesDailyParams>,
) -> AppResult<impl IntoResponse> {
    settle(&st).await?;
    let days = p.days.unwrap_or(7).clamp(1, 90);
    let limit = p.limit.unwrap_or(100).clamp(1, 500);
    let today = st.today();
    let axis: Vec<NaiveDate> = (0..days)
        .rev()
        .filter_map(|i| day::shift_days(&today, -i).and_then(|d| d.parse().ok()))
        .collect();
    let day_index: std::collections::HashMap<NaiveDate, usize> =
        axis.iter().enumerate().map(|(idx, d)| (*d, idx)).collect();
    let start = axis
        .first()
        .copied()
        .unwrap_or_else(|| chrono::Utc::now().date_naive());
    let rows = pg::top_sites_daily(&st.pg, start, limit).await?;

    let mut order: Vec<String> = Vec::new();
    let mut series: std::collections::HashMap<String, Vec<i64>> = std::collections::HashMap::new();
    for (site_key, maybe_day, pv) in rows {
        let entry = series.entry(site_key.clone()).or_insert_with(|| {
            order.push(site_key);
            vec![0; axis.len()]
        });
        if let Some(d) = maybe_day {
            if let Some(&idx) = day_index.get(&d) {
                entry[idx] = pv;
            }
        }
    }
    let data: Vec<Value> = order
        .into_iter()
        .map(|site_key| {
            let pv = series.remove(&site_key).unwrap_or_default();
            json!({ "site_key": site_key, "pv": pv })
        })
        .collect();
    Ok(ok(json!({ "success": true, "data": data })))
}

/// GET /info — non-secret runtime info.
pub async fn info(State(st): State<Arc<Store>>) -> AppResult<impl IntoResponse> {
    Ok(ok(json!({
        "success": true,
        "data": {
            "name": env!("CARGO_PKG_NAME"),
            "version": env!("CARGO_PKG_VERSION"),
            "uptime_secs": st.started_at.elapsed().as_secs(),
            "now": chrono::Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true),
            "stats_tz": format_tz(CONFIG.tz_offset),
            "flush_interval_ms": CONFIG.flush_interval.as_millis() as u64,
            "reconcile_interval_secs": CONFIG.reconcile_interval.as_secs(),
            "rate_limit_per_10s": CONFIG.rate_limit_per_10s,
            "max_body_size": CONFIG.max_body_size,
            "log_retention_days": CONFIG.log_retention_days,
            "valkey_prefix": CONFIG.valkey_prefix,
        }
    })))
}

fn format_tz(offset: FixedOffset) -> String {
    let secs = offset.local_minus_utc();
    let sign = if secs < 0 { '-' } else { '+' };
    let abs = secs.unsigned_abs();
    let hours = abs / 3600;
    let mins = (abs % 3600) / 60;
    format!("{sign}{hours:02}:{mins:02}")
}

pub(super) fn since(st: &Store, days: i64) -> NaiveDate {
    day::shift_days(&st.today(), -(days - 1))
        .and_then(|d| d.parse().ok())
        .unwrap_or_else(|| chrono::Utc::now().date_naive())
}

/// Zero-fill a sparse `{(day, pv, uv)}` series over `days` days.
pub(super) fn fill(rows: &[(NaiveDate, i64, i64)], st: &Store, days: i64) -> Vec<Value> {
    let mut by_day = std::collections::HashMap::new();
    for (d, pv, uv) in rows {
        by_day.insert(*d, (*pv, *uv));
    }
    let mut out = Vec::with_capacity(days as usize);
    for i in (0..days).rev() {
        let date = day::shift_days(&st.today(), -i).and_then(|d| d.parse().ok());
        let (pv, uv) = date.and_then(|d| by_day.get(&d).copied()).unwrap_or((0, 0));
        let label = date.map(|d| d.to_string()).unwrap_or_default();
        out.push(json!({ "day": label, "pv": pv, "uv": uv }));
    }
    out
}
