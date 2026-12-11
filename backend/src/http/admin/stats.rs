//! `/api/admin/stats`: totals and daily trend.

use std::sync::Arc;

use axum::{
    extract::{Path, Query, State},
    response::IntoResponse,
};
use chrono::NaiveDate;
use serde::Deserialize;
use serde_json::{json, Value};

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

fn since(st: &Store, days: i64) -> NaiveDate {
    day::shift_days(&st.today(), -(days - 1))
        .and_then(|d| d.parse().ok())
        .unwrap_or_else(|| chrono::Utc::now().date_naive())
}

/// Zero-fill a sparse `{(day, pv, uv)}` series over `days` days.
fn fill(rows: &[(NaiveDate, i64, i64)], st: &Store, days: i64) -> Vec<Value> {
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
