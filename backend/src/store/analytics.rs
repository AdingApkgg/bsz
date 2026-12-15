//! Durable daily sketches. Only Valkey reads or merges its native HLL strings;
//! PostgreSQL stores opaque bytes. Neither side needs a visitor log.

use chrono::{Duration, NaiveDate};
use serde::Serialize;

use super::{keys, Store};
use crate::error::{AppError, AppResult};

/// The old daily UV numbers cannot be turned back into sets. On upgrade, even
/// today's live sketch may be partial (e.g. after an import). Never move this
/// boundary backwards on restart, or infer it from a zero-filled reconciliation.
pub async fn init(st: &Store) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO meta (key, value)
         SELECT 'analytics_hll_from', to_char($1::date + CASE WHEN EXISTS (
             SELECT FROM site_daily WHERE day=$1 AND (pv<>0 OR uv<>0)
         ) THEN 1 ELSE 0 END, 'YYYY-MM-DD') ON CONFLICT (key) DO NOTHING",
    )
    .bind(parse_date(&st.today())?)
    .execute(&st.pg)
    .await?;
    Ok(())
}

pub(crate) fn parse_date(s: &str) -> AppResult<NaiveDate> {
    s.parse::<NaiveDate>()
        .ok()
        .filter(|d| s.len() == 10 && !s.starts_with("0000") && d.to_string() == s)
        .ok_or_else(|| AppError::BadRequest("expected YYYY-MM-DD".into()))
}

// A cache restart can leave *new* hits in the daily key before the next flush.
// Union the old sketch into the live one, never replace those hits. If a new hit
// raced the parent's PG write, defer to the next flush rather than attaching
// a newer count to the wrong snapshot. Temp keys share
// the site's hash slot and have a failsafe TTL even if PFMERGE errors.
const SNAPSHOT: &str = r#"
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return nil end
local live = redis.call('GET', KEYS[2])
if #ARGV[2] > 0 and live ~= ARGV[2] then
    if live then
        redis.call('SET', KEYS[3], ARGV[2], 'EX', 60)
        redis.call('PFMERGE', KEYS[2], KEYS[2], KEYS[3])
        redis.call('DEL', KEYS[3])
    elseif ARGV[3] == '1' then
        redis.call('SET', KEYS[2], ARGV[2])
    else
        -- PG advanced without a complete snapshot, then the live key was
        -- lost. The old set alone can no longer prove coverage.
        return nil
    end
elseif not live then return nil end
return {redis.call('PFCOUNT', KEYS[2]), redis.call('GET', KEYS[2])}
"#;

/// Called after upsert_site_daily, including at rollover before daily key GC.
pub async fn snapshot_days(st: &Store, sites: &[String], days: &[String]) -> AppResult<()> {
    if sites.is_empty() {
        return Ok(());
    }
    let mut con = st.valkey.clone();
    let nonce = rand::random::<u128>();
    for day in days {
        let date = parse_date(day)?;
        let rows: Vec<(String, i64, Option<Vec<u8>>, bool)> = sqlx::query_as(
            "SELECT site_key, pv, uv_hll, uv_hll_pv IS NOT DISTINCT FROM pv FROM site_daily
             WHERE day=$1 AND site_key=ANY($2) AND pv>0
             AND day >= (SELECT value::date FROM meta WHERE key='analytics_hll_from')",
        )
        .bind(date)
        .bind(sites)
        .fetch_all(&st.pg)
        .await?;
        for chunk in rows.chunks(128) {
            let mut pipe = redis::pipe();
            for (site, pv, old, complete) in chunk {
                let key = st.keys.site_day_uv(site, day);
                pipe.cmd("EVAL")
                    .arg(SNAPSHOT)
                    .arg(3)
                    .arg(st.keys.site_day_pv(site, day))
                    .arg(&key)
                    .arg(format!("{key}:restore:{nonce:x}"))
                    .arg(*pv)
                    .arg(old.as_deref().unwrap_or_default())
                    .arg(u8::from(*complete));
            }
            let results: Vec<Option<(i64, Vec<u8>)>> = pipe.query_async(&mut con).await?;
            let mut names = Vec::new();
            let mut pvs = Vec::new();
            let mut uvs = Vec::new();
            let mut sketches = Vec::new();
            for ((site, pv, ..), result) in chunk.iter().zip(results) {
                if let Some((uv, bytes)) = result {
                    names.push(site.as_str());
                    pvs.push(*pv);
                    uvs.push(uv);
                    sketches.push(bytes);
                }
            }
            if names.is_empty() {
                continue;
            }
            // A regressed estimate isn't proof of coverage. Keep the previous
            // good snapshot; its watermark will fail closed if PV advanced.
            sqlx::query(
                "UPDATE site_daily d SET uv_hll=s.hll, uv_hll_pv=s.pv, uv=s.uv
                 FROM unnest($2::text[], $3::bigint[], $4::bigint[], $5::bytea[]) AS s(site,pv,uv,hll)
                 WHERE d.day=$1 AND d.site_key=s.site AND d.pv=s.pv AND s.uv>=d.uv
                 AND (d.uv_hll_pv IS DISTINCT FROM s.pv OR d.uv_hll IS DISTINCT FROM s.hll)",
            ).bind(date).bind(names).bind(pvs).bind(uvs).bind(sketches).execute(&st.pg).await?;
        }
    }
    Ok(())
}

#[derive(Serialize, sqlx::FromRow)]
pub(crate) struct Point {
    pub day: NaiveDate,
    pub pv: i64,
    pub uv: i64,
    #[serde(skip)]
    sketch: Option<Vec<u8>>,
}

#[derive(Serialize)]
pub(crate) struct Page {
    pub page_key: String,
    pub path: String,
    pub pv: i64,
    pub previous_pv: i64,
    pub delta: i64,
    pub newly_active: bool,
}

#[derive(Serialize)]
pub(crate) struct Report {
    pub from: NaiveDate,
    pub to: NaiveDate,
    pub previous_from: NaiveDate,
    pub previous_to: NaiveDate,
    pub stats_tz: String,
    pub coverage_from: Option<NaiveDate>,
    pub comparison_available: bool,
    pub period_uv: Option<i64>,
    pub previous_uv: Option<i64>,
    pub daily: Vec<Point>,
    pub previous: Vec<Point>,
    pub pages: Vec<Page>,
    pub page_pv: i64,
    pub previous_page_pv: i64,
}

/// A multi-key PFCOUNT is the cardinality of the union, not the sum. One
/// atomic pipeline per window (at most 365 sketches); no writes to live keys.
async fn union_uv(
    st: &Store,
    site: Option<&str>,
    start: NaiveDate,
    len: usize,
    boundary: Option<NaiveDate>,
    points: &[Point],
) -> AppResult<Option<i64>> {
    let Some(site) = site else {
        return Ok(None);
    };
    if boundary.is_none_or(|b| start < b) || points.len() != len {
        return Ok(None);
    }
    let mut pipe = redis::pipe();
    pipe.atomic();
    let mut keys = Vec::new();
    let nonce = rand::random::<u128>();
    for p in points {
        if p.pv == 0 && p.uv == 0 {
            continue;
        }
        let Some(bytes) = p.sketch.as_deref() else {
            return Ok(None);
        };
        let key = format!("{}:analytics:{nonce:x}:{}", st.keys.site_uv(site), p.day);
        pipe.cmd("SET")
            .arg(&key)
            .arg(bytes)
            .arg("EX")
            .arg(60)
            .ignore();
        keys.push(key);
    }
    if keys.is_empty() {
        return Ok(Some(0));
    }
    let (count,): (i64,) = pipe
        .cmd("PFCOUNT")
        .arg(&keys)
        .cmd("DEL")
        .arg(&keys)
        .ignore()
        .query_async(&mut st.valkey.clone())
        .await?;
    Ok(Some(count))
}

pub(crate) async fn report(
    st: &Store,
    site: Option<&str>,
    from: NaiveDate,
    to: NaiveDate,
) -> AppResult<Report> {
    let len = (to - from).num_days() + 1;
    if !(1..=365).contains(&len) || to > parse_date(&st.today())? {
        return Err(AppError::BadRequest(
            "expected 1..365 days ending no later than today".into(),
        ));
    }
    let previous_from = from - Duration::days(len);
    let previous_to = from - Duration::days(1);
    let mut tx = st.pg.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    // A catch-up reconciliation may have inserted zero rows for old dates
    // before a site even existed. Don't use them to establish a baseline.
    let (coverage_from, boundary): (Option<NaiveDate>, Option<NaiveDate>) = sqlx::query_as(
        "WITH marker AS (SELECT value::date AS start FROM meta WHERE key='analytics_hll_from')
         SELECT min(day), (SELECT start FROM marker)
         FROM site_daily WHERE ($1::text IS NULL OR site_key=$1)
         AND (pv<>0 OR uv<>0 OR day >= (SELECT start FROM marker))",
    )
    .bind(site)
    .fetch_one(&mut *tx)
    .await?;
    // Do not synthesize missing history. Explicit zero rows (including idle
    // days finalized by rollover) are meaningful and stay in the series.
    let mut previous: Vec<Point> = match site {
        Some(site) => {
            sqlx::query_as(
                "SELECT day,pv,uv, CASE WHEN uv_hll_pv=pv THEN uv_hll END AS sketch
             FROM site_daily WHERE site_key=$1 AND day BETWEEN $2 AND $3 ORDER BY day",
            )
            .bind(site)
            .bind(previous_from)
            .bind(to)
            .fetch_all(&mut *tx)
            .await?
        }
        None => {
            sqlx::query_as(
                "SELECT day,sum(pv)::bigint AS pv,sum(uv)::bigint AS uv,NULL::bytea AS sketch
             FROM site_daily WHERE day BETWEEN $1 AND $2 GROUP BY day ORDER BY day",
            )
            .bind(previous_from)
            .bind(to)
            .fetch_all(&mut *tx)
            .await?
        }
    };
    previous.retain(|p| coverage_from.is_some_and(|start| p.day >= start));
    let daily = previous.split_off(previous.partition_point(|p| p.day < from));
    let comparison_available = previous.len() == len as usize && daily.len() == len as usize;
    let rows: Vec<(String, i64, i64)> = sqlx::query_as(
        "SELECT page_key, coalesce(sum(pv) FILTER (WHERE day>=$3),0)::bigint AS current_pv,
                coalesce(sum(pv) FILTER (WHERE day<$3),0)::bigint
         FROM page_daily WHERE day BETWEEN $2 AND $4 AND ($1::text IS NULL OR site_key=$1) AND pv<>0
         GROUP BY page_key ORDER BY current_pv DESC,page_key",
    )
    .bind(site)
    .bind(previous_from)
    .bind(from)
    .bind(to)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    let mut pages = Vec::with_capacity(rows.len());
    let mut page_pv = 0;
    let mut previous_page_pv = 0;
    for (page_key, pv, previous_pv) in rows {
        let path = keys::split_page_key(&page_key)
            .map_or("", |(_, p)| p)
            .to_owned();
        pages.push(Page {
            page_key,
            path,
            pv,
            previous_pv,
            delta: pv - previous_pv,
            newly_active: comparison_available && pv > 0 && previous_pv == 0,
        });
        page_pv += pv;
        previous_page_pv += previous_pv;
    }
    let period_uv = union_uv(st, site, from, len as usize, boundary, &daily).await?;
    let previous_uv = union_uv(st, site, previous_from, len as usize, boundary, &previous).await?;
    Ok(Report {
        from,
        to,
        previous_from,
        previous_to,
        stats_tz: crate::config::CONFIG.tz_offset.to_string(),
        coverage_from,
        comparison_available,
        period_uv,
        previous_uv,
        daily,
        previous,
        pages,
        page_pv,
        previous_page_pv,
    })
}
