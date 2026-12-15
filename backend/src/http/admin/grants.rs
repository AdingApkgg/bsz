//! Short-lived, single-site bearer capabilities. The two public handlers only
//! read committed snapshots. Keep authorization and each read in one PG snapshot
//! so deletion + reuse of a hostname cannot expose a different site.
use super::{settle, stats};
use crate::{
    config::CONFIG,
    error::{AppError, AppResult},
    http::client_ip,
    store::{pg, Store},
};
use axum::{
    extract::{Query, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::Arc;

fn success(data: Value) -> Response {
    (
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({"success":true,"data":data})),
    )
        .into_response()
}

#[derive(Deserialize)]
pub struct Site {
    site_key: String,
}

pub async fn list(State(st): State<Arc<Store>>, Query(q): Query<Site>) -> AppResult<Response> {
    let rows:Vec<(i64,String,DateTime<Utc>,DateTime<Utc>)>=sqlx::query_as("SELECT id,kind,created_at,expires_at FROM report_grants WHERE site_key=$1 ORDER BY id DESC")
        .bind(&q.site_key).fetch_all(&st.pg).await?;
    let data:Vec<_>=rows.into_iter().map(|(id,kind,created_at,expires_at)|json!({"id":id,"kind":kind,"site_key":q.site_key,"created_at":created_at,"expires_at":expires_at})).collect();
    Ok(success(Value::Array(data)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Grant {
    site_key: String,
    kind: String,
    days: i32,
}

pub async fn issue(
    State(st): State<Arc<Store>>,
    headers: HeaderMap,
    Json(q): Json<Grant>,
) -> AppResult<Response> {
    if !matches!(q.kind.as_str(), "read" | "share") || !(1..=365).contains(&q.days) {
        return Err(AppError::BadRequest(
            "expected read/share, 1..365 days".into(),
        ));
    }
    settle(&st).await?;
    let token = URL_SAFE_NO_PAD.encode(rand::random::<[u8; 32]>());
    let (id,expires_at):(i64,DateTime<Utc>)=sqlx::query_as("INSERT INTO report_grants(site_key,kind,digest,expires_at)
        SELECT site_key,$2,$3,now()+make_interval(days=>$4) FROM sites WHERE site_key=$1 RETURNING id,expires_at")
        .bind(&q.site_key).bind(&q.kind).bind(Sha256::digest(token.as_bytes()).to_vec()).bind(q.days)
        .fetch_optional(&st.pg).await?.ok_or_else(||AppError::NotFound("site not found".into()))?;
    st.log(
        "grant_create",
        format!("{} {} #{id}", q.site_key, q.kind),
        client_ip(&headers, None),
    )
    .await;
    Ok(success(
        json!({"id":id,"token":token,"expires_at":expires_at}),
    ))
}

#[derive(Deserialize)]
pub struct Id {
    id: i64,
}

pub async fn revoke(
    State(st): State<Arc<Store>>,
    headers: HeaderMap,
    Query(q): Query<Id>,
) -> AppResult<Response> {
    let site: String =
        sqlx::query_scalar("DELETE FROM report_grants WHERE id=$1 RETURNING site_key")
            .bind(q.id)
            .fetch_optional(&st.pg)
            .await?
            .ok_or_else(|| AppError::NotFound("grant not found".into()))?;
    st.log(
        "grant_revoke",
        format!("{site} #{}", q.id),
        client_ip(&headers, None),
    )
    .await;
    Ok(success(json!({"id":q.id})))
}

pub(in crate::http) fn reports(st: Arc<Store>) -> Router {
    Router::new()
        .route("/api/report", get(report))
        .route("/api/report/pages", get(pages))
        .layer(axum::middleware::from_fn(
            crate::http::rate_limit::rate_limit,
        ))
        .with_state(st)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Days {
    days: Option<i64>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Limit {
    limit: Option<i64>,
}

async fn report(
    State(st): State<Arc<Store>>,
    headers: HeaderMap,
    Query(q): Query<Days>,
) -> AppResult<Response> {
    read(&st, &headers, q.days.unwrap_or(30), false).await
}
async fn pages(
    State(st): State<Arc<Store>>,
    headers: HeaderMap,
    Query(q): Query<Limit>,
) -> AppResult<Response> {
    read(&st, &headers, q.limit.unwrap_or(20), true).await
}

async fn read(st: &Store, headers: &HeaderMap, n: i64, pages: bool) -> AppResult<Response> {
    if !(1..=90).contains(&n) {
        return Err(AppError::BadRequest("expected 1..90".into()));
    }
    let Some(token) = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .filter(|s| s.len() == 43)
    else {
        return Ok(StatusCode::UNAUTHORIZED.into_response());
    };
    if *st.buffering.read().await {
        return Ok(StatusCode::SERVICE_UNAVAILABLE.into_response());
    }
    let mut tx = st.pg.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        .execute(&mut *tx)
        .await?;
    let row:Option<(String,String,i64,i64)>=sqlx::query_as("SELECT site_key,kind,pv,uv FROM report_grants JOIN sites USING(site_key) WHERE digest=$1 AND expires_at>now()")
        .bind(Sha256::digest(token.as_bytes()).to_vec()).fetch_optional(&mut *tx).await?;
    let Some((site, kind, pv, uv)) = row else {
        return Ok(StatusCode::UNAUTHORIZED.into_response());
    };
    let data = if pages {
        if kind != "read" {
            return Ok(StatusCode::FORBIDDEN.into_response());
        }
        let rows: Vec<(String, i64)> = sqlx::query_as(
            "SELECT path,pv FROM pages WHERE site_key=$1 ORDER BY pv DESC,path LIMIT $2",
        )
        .bind(&site)
        .bind(n)
        .fetch_all(&mut *tx)
        .await?;
        Value::Array(
            rows.into_iter()
                .map(|(path, pv)| json!({"path":path,"pv":pv}))
                .collect(),
        )
    } else {
        let rows = pg::daily_site(&mut *tx, &site, stats::since(st, n)).await?;
        json!({"site_key":site,"pv":pv,"uv":uv,"stats_tz":CONFIG.tz_offset.to_string(),"daily":stats::fill(&rows,st,n)})
    };
    tx.commit().await?;
    Ok(success(data))
}
