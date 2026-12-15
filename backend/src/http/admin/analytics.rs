//! GET /api/admin/analytics — both formats use the same two-window report.

use std::sync::Arc;

use axum::{
    extract::{Query, State},
    http::header,
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use serde_json::json;

use super::{data::csv_escape, ok, settle};
use crate::{
    error::{AppError, AppResult},
    store::{
        analytics::{self, Report},
        keys, Store,
    },
};

#[derive(Deserialize)]
pub struct Params {
    from: Option<String>,
    to: Option<String>,
    site_key: Option<String>,
    format: Option<String>,
}

pub async fn report(State(st): State<Arc<Store>>, Query(p): Query<Params>) -> AppResult<Response> {
    let site = p.site_key.as_deref();
    if site.is_some_and(|s| !keys::valid_site_key(s)) {
        return Err(AppError::BadRequest("invalid site_key".into()));
    }
    let csv = match p.format.as_deref() {
        None | Some("json") => false,
        Some("csv") => true,
        _ => return Err(AppError::BadRequest("expected json or csv".into())),
    };
    let from = analytics::parse_date(p.from.as_deref().unwrap_or_default())?;
    let to = analytics::parse_date(p.to.as_deref().unwrap_or_default())?;
    settle(&st).await?;
    let data = analytics::report(&st, site, from, to).await?;
    if csv {
        let disposition = format!("attachment; filename=\"analytics-{from}-{to}.csv\"");
        return Ok((
            [
                (header::CONTENT_TYPE, "text/csv; charset=utf-8"),
                (header::CONTENT_DISPOSITION, &disposition),
            ],
            render_csv(&data, site.unwrap_or_default()),
        )
            .into_response());
    }
    Ok(ok(json!({"success":true,"data":data})).into_response())
}

// Quoting alone doesn't stop spreadsheets interpreting an untrusted name as a formula.
fn text(s: &str) -> String {
    if s.trim_start().starts_with(['=', '+', '-', '@']) || s.starts_with(['\t', '\r', '\n']) {
        csv_escape(&format!("'{s}"))
    } else {
        csv_escape(s)
    }
}

fn render_csv(r: &Report, site: &str) -> String {
    let mut out = String::from("kind,site_key,from,to,stats_tz,coverage_from,comparison_available,period_uv,page_pv,day,pv,uv,page_key,path,previous_pv,delta,newly_active,share\r\n");
    let scope = text(site);
    for (kind, from, to, uv, page_pv, series) in [
        ("current", r.from, r.to, r.period_uv, r.page_pv, &r.daily),
        (
            "previous",
            r.previous_from,
            r.previous_to,
            r.previous_uv,
            r.previous_page_pv,
            &r.previous,
        ),
    ] {
        let coverage = r.coverage_from.map(|v| v.to_string()).unwrap_or_default();
        let uv = uv.map(|v| v.to_string()).unwrap_or_default();
        out.push_str(&format!(
            "{kind},{scope},{from},{to},{},{coverage},{},{uv},{page_pv},,,,,,,,,\r\n",
            r.stats_tz, r.comparison_available
        ));
        for p in series {
            out.push_str(&format!(
                "{kind}_day,{scope},,,,,,,,{},{},{},,,,,,\r\n",
                p.day, p.pv, p.uv
            ));
        }
    }
    for p in &r.pages {
        let share = if r.page_pv > 0 {
            (p.pv as f64 / r.page_pv as f64).to_string()
        } else {
            String::new()
        };
        let comparison = if r.comparison_available {
            format!("{},{},{}", p.previous_pv, p.delta, p.newly_active)
        } else {
            ",,".into()
        };
        out.push_str(&format!(
            "page,{scope},,,,,,,,,{},,{},{},{comparison},{share}\r\n",
            p.pv,
            text(&p.page_key),
            text(&p.path)
        ));
    }
    out
}
