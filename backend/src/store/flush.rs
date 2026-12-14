//! Flushing live Valkey counters into PostgreSQL.
//!
//! Invariants the flush relies on:
//! - Valkey is the source of truth for lifetime counters; PostgreSQL lags at most one
//!   flush interval. Admin edits write both sides at once, so in steady state
//!   `valkey >= postgres` for every counter.
//! - A key that is missing or *below* its PostgreSQL snapshot therefore means Valkey lost
//!   data; the flush repairs it (`valkey = pg + valkey`) instead of overwriting the snapshot.
//! - Daily rows are written with absolute values, so replaying a flush is harmless.

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

use chrono::NaiveDate;
use redis::Value;

use crate::config::CONFIG;
use crate::error::{AppError, AppResult};

use super::{keys, pg, Store};

/// Keys touched since the last flush (single-instance bookkeeping: each app instance
/// flushes what it saw).
/// pv, uv, uv_base, uv_hll as stored in PostgreSQL.
pub type PgSite = (i64, i64, i64, Option<Vec<u8>>);

#[derive(Default)]
pub struct Dirty {
    sites: Mutex<HashSet<String>>,
    pages: Mutex<HashSet<String>>,
}

impl Dirty {
    pub fn mark_site(&self, site: &str) {
        if let Ok(mut set) = self.sites.lock() {
            set.insert(site.to_string());
        }
    }

    pub fn mark_page(&self, site: &str, page_key: &str) {
        self.mark_site(site);
        if let Ok(mut set) = self.pages.lock() {
            set.insert(page_key.to_string());
        }
    }
}

enum Write {
    Set(String, i64),
    Restore(String, Vec<u8>),
}

struct SitePlan {
    site: String,
    pv: i64,
    uv_base: i64,
    uv_count: i64,
    daily: Vec<(NaiveDate, i64, i64)>,
    restored: bool,
}

struct PagePlan {
    site: String,
    page_key: String,
    pv: i64,
    daily: Vec<(NaiveDate, i64)>,
}

fn opt(v: &Value) -> AppResult<Option<i64>> {
    Ok(redis::from_redis_value::<Option<i64>>(v.clone())?)
}

fn int(v: &Value) -> AppResult<i64> {
    Ok(redis::from_redis_value::<i64>(v.clone())?)
}

fn parse_day(d: &str) -> AppResult<NaiveDate> {
    NaiveDate::parse_from_str(d, "%Y-%m-%d")
        .map_err(|_| AppError::BadRequest(format!("invalid day {d}")))
}

fn dates(days: &[String]) -> AppResult<Vec<NaiveDate>> {
    days.iter().map(|d| parse_day(d)).collect()
}

/// Valkey value vs. its PostgreSQL snapshot: repair when Valkey forgot part of the count.
fn merge(live: Option<i64>, pg_value: i64, key: &str, writes: &mut Vec<Write>) -> i64 {
    match live {
        Some(r) if r >= pg_value => r,
        Some(r) => {
            let merged = pg_value + r;
            writes.push(Write::Set(key.to_string(), merged));
            merged
        }
        None => {
            writes.push(Write::Set(key.to_string(), pg_value));
            pg_value
        }
    }
}

/// Apply the repairs in one atomic pipeline; returns the PFCOUNT of every restored HLL
/// (in the order the sites were given).
async fn run_writes(
    st: &Store,
    writes: &[Write],
    restored_sites: &[String],
) -> AppResult<Vec<i64>> {
    if writes.is_empty() && restored_sites.is_empty() {
        return Ok(Vec::new());
    }
    let mut con = st.valkey.clone();
    let mut pipe = redis::pipe();
    pipe.atomic();
    for w in writes {
        match w {
            Write::Set(k, v) => {
                pipe.cmd("SET").arg(k).arg(*v);
            }
            Write::Restore(k, bytes) => {
                pipe.cmd("RESTORE").arg(k).arg(0i64).arg(bytes.as_slice());
            }
        }
    }
    for site in restored_sites {
        pipe.cmd("PFCOUNT").arg(st.keys.site_uv(site));
    }
    let res: Vec<Value> = pipe.query_async(&mut con).await?;
    res[res.len() - restored_sites.len()..]
        .iter()
        .map(int)
        .collect()
}

/// Flush everything touched since the last call.
pub async fn flush_dirty(st: &Store) -> AppResult<usize> {
    let sites: HashSet<String> = st
        .dirty
        .sites
        .lock()
        .map(|mut s| s.drain().collect())
        .unwrap_or_default();
    let page_keys: HashSet<String> = st
        .dirty
        .pages
        .lock()
        .map(|mut s| s.drain().collect())
        .unwrap_or_default();
    let mut sites: Vec<String> = sites.into_iter().collect();
    let mut pages: Vec<(String, String)> = Vec::with_capacity(page_keys.len());
    for page_key in page_keys {
        if let Some((site, _)) = keys::split_page_key(&page_key) {
            if !sites.iter().any(|s| s == site) {
                sites.push(site.to_string());
            }
            pages.push((site.to_string(), page_key));
        }
    }
    sync(st, &sites, &pages).await
}

/// Flush the given keys right away (used after admin edits).
pub async fn flush_keys(
    st: &Store,
    sites: &[String],
    pages: &[(String, String)],
) -> AppResult<usize> {
    sync(st, sites, pages).await
}

async fn sync(st: &Store, sites: &[String], pages: &[(String, String)]) -> AppResult<usize> {
    let days = [st.today()];
    let n = sync_sites(st, sites, &days).await?;
    Ok(n + sync_pages(st, pages, &days).await?)
}

/// Walk every PostgreSQL row once (startup, hourly, and at day rollover).
pub async fn reconcile(st: &Store, days: &[String]) -> AppResult<usize> {
    let sites = pg::all_site_keys(&st.pg).await?;
    let pages = pg::all_page_keys(&st.pg).await?;
    let mut n = 0;
    for chunk in sites.chunks(500) {
        n += sync_sites(st, chunk, days).await?;
    }
    for chunk in pages.chunks(500) {
        n += sync_pages(st, chunk, days).await?;
    }
    Ok(n)
}

pub(super) async fn sync_sites(st: &Store, sites: &[String], days: &[String]) -> AppResult<usize> {
    if sites.is_empty() {
        return Ok(0);
    }
    let ks = &st.keys;
    let dates = dates(days)?;
    let pg_rows = pg::sites_by_keys(&st.pg, sites).await?;
    let pg_map: HashMap<&str, PgSite> = pg_rows
        .iter()
        .map(|r| (r.0.as_str(), (r.1, r.2, r.3, r.5.clone())))
        .collect();
    let daily_rows = pg::site_daily_by(&st.pg, sites, &dates).await?;
    let daily_map: HashMap<(&str, NaiveDate), (i64, i64)> = daily_rows
        .iter()
        .map(|(s, d, pv, uv)| ((s.as_str(), *d), (*pv, *uv)))
        .collect();

    let stride = 4 + 2 * days.len();
    let mut pipe = redis::pipe();
    for site in sites {
        pipe.cmd("EXISTS")
            .arg(ks.site_uv(site))
            .cmd("PFCOUNT")
            .arg(ks.site_uv(site))
            .cmd("GET")
            .arg(ks.site_uvb(site))
            .cmd("GET")
            .arg(ks.site_pv(site));
        for d in days {
            pipe.cmd("GET")
                .arg(ks.site_day_pv(site, d))
                .cmd("PFCOUNT")
                .arg(ks.site_day_uv(site, d));
        }
    }
    let mut con = st.valkey.clone();
    let vals: Vec<Value> = pipe.query_async(&mut con).await?;

    let mut writes = Vec::new();
    let mut plans: Vec<SitePlan> = Vec::with_capacity(sites.len());
    for (i, site) in sites.iter().enumerate() {
        let base = i * stride;
        let row = pg_map.get(site.as_str());
        let (pg_pv, pg_uv, pg_uvb, pg_hll) = match row {
            Some((pv, uv, uvb, hll)) => (*pv, *uv, *uvb, hll.as_ref()),
            None => (0, 0, 0, None),
        };

        let pv = merge(opt(&vals[base + 3])?, pg_pv, &ks.site_pv(site), &mut writes);

        let mut uv_base = match opt(&vals[base + 2])? {
            Some(v) => v,
            None => {
                writes.push(Write::Set(ks.site_uvb(site), pg_uvb));
                pg_uvb
            }
        };

        // A missing HLL is restored from the last day-rollover snapshot; without one the
        // snapshot UV becomes the base so the displayed number stays continuous.
        let mut uv_count = int(&vals[base + 1])?;
        let mut restored = false;
        if int(&vals[base])? == 0 {
            match pg_hll.filter(|b| !b.is_empty()) {
                Some(bytes) => {
                    writes.push(Write::Restore(ks.site_uv(site), bytes.to_vec()));
                    restored = true;
                    uv_count = 0;
                }
                None => {
                    if uv_base < pg_uv {
                        uv_base = pg_uv;
                        writes.push(Write::Set(ks.site_uvb(site), pg_uv));
                    }
                }
            }
        }

        let mut daily = Vec::with_capacity(days.len());
        for (di, d) in days.iter().enumerate() {
            let date = dates[di];
            let (pg_dpv, pg_duv) = daily_map
                .get(&(site.as_str(), date))
                .copied()
                .unwrap_or((0, 0));
            let dpv = merge(
                opt(&vals[base + 4 + di * 2])?,
                pg_dpv,
                &ks.site_day_pv(site, d),
                &mut writes,
            );
            let duv = int(&vals[base + 5 + di * 2])?;
            daily.push((date, dpv, duv.max(pg_duv)));
        }

        plans.push(SitePlan {
            site: site.clone(),
            pv,
            uv_base,
            uv_count,
            daily,
            restored,
        });
    }

    let restored_sites: Vec<String> = plans
        .iter()
        .filter(|p| p.restored)
        .map(|p| p.site.clone())
        .collect();
    let counts = run_writes(st, &writes, &restored_sites).await?;
    let mut counts = counts.into_iter();
    for plan in plans.iter_mut() {
        if plan.restored {
            plan.uv_count = counts.next().unwrap_or(0);
        }
    }

    let site_rows: Vec<(String, i64, i64, i64)> = plans
        .iter()
        .map(|p| (p.site.clone(), p.pv, p.uv_base + p.uv_count, p.uv_base))
        .collect();
    pg::upsert_sites(&st.pg, &site_rows).await?;

    let daily_rows: Vec<(String, NaiveDate, i64, i64)> = plans
        .iter()
        .flat_map(|p| {
            p.daily
                .iter()
                .map(move |(d, pv, uv)| (p.site.clone(), *d, *pv, *uv))
        })
        .collect();
    pg::upsert_site_daily(&st.pg, &daily_rows).await?;
    Ok(plans.len())
}

pub(super) async fn sync_pages(
    st: &Store,
    pages: &[(String, String)],
    days: &[String],
) -> AppResult<usize> {
    if pages.is_empty() {
        return Ok(0);
    }
    let ks = &st.keys;
    let dates = dates(days)?;
    let page_keys: Vec<String> = pages.iter().map(|(_, k)| k.clone()).collect();
    let pg_rows = pg::pages_by_keys(&st.pg, &page_keys).await?;
    let pg_map: HashMap<&str, (&str, i64)> = pg_rows
        .iter()
        .map(|(s, k, pv)| (k.as_str(), (s.as_str(), *pv)))
        .collect();
    let daily_rows = pg::page_daily_by(&st.pg, &page_keys, &dates).await?;
    let daily_map: HashMap<(&str, NaiveDate), i64> = daily_rows
        .iter()
        .map(|(k, d, pv)| ((k.as_str(), *d), *pv))
        .collect();

    let stride = 1 + days.len();
    let mut pipe = redis::pipe();
    for (site, page_key) in pages {
        pipe.cmd("GET").arg(ks.page_pv(site, page_key));
        for d in days {
            pipe.cmd("GET").arg(ks.page_day_pv(site, page_key, d));
        }
    }
    let mut con = st.valkey.clone();
    let vals: Vec<Value> = pipe.query_async(&mut con).await?;

    let mut writes = Vec::new();
    let mut plans: Vec<PagePlan> = Vec::with_capacity(pages.len());
    for (i, (site, page_key)) in pages.iter().enumerate() {
        let base = i * stride;
        let (pg_site, pg_pv) = pg_map
            .get(page_key.as_str())
            .map(|(s, pv)| (*s, *pv))
            .unwrap_or((site.as_str(), 0));
        let pv = merge(
            opt(&vals[base])?,
            pg_pv,
            &ks.page_pv(site, page_key),
            &mut writes,
        );
        let mut daily = Vec::with_capacity(days.len());
        for (di, d) in days.iter().enumerate() {
            let date = dates[di];
            let pg_dpv = daily_map
                .get(&(page_key.as_str(), date))
                .copied()
                .unwrap_or(0);
            let dpv = merge(
                opt(&vals[base + 1 + di])?,
                pg_dpv,
                &ks.page_day_pv(site, page_key, d),
                &mut writes,
            );
            daily.push((date, dpv));
        }
        plans.push(PagePlan {
            site: pg_site.to_string(),
            page_key: page_key.clone(),
            pv,
            daily,
        });
    }
    run_writes(st, &writes, &[]).await?;

    let page_path = |page_key: &str| {
        keys::split_page_key(page_key)
            .map(|(_, p)| p)
            .unwrap_or_default()
            .to_string()
    };
    let page_rows: Vec<(String, String, String, i64)> = plans
        .iter()
        .map(|p| {
            (
                p.site.clone(),
                p.page_key.clone(),
                page_path(&p.page_key),
                p.pv,
            )
        })
        .collect();
    pg::upsert_pages(&st.pg, &page_rows).await?;

    let daily_out: Vec<(String, String, NaiveDate, i64)> = plans
        .iter()
        .flat_map(|p| {
            p.daily
                .iter()
                .map(move |(d, pv)| (p.site.clone(), p.page_key.clone(), *d, *pv))
        })
        .collect();
    pg::upsert_page_daily(&st.pg, &daily_out).await?;
    Ok(plans.len())
}

/// Day rollover and periodic upkeep. Called every minute; does real work at most once a day.
pub async fn housekeeping(st: &Store) -> AppResult<()> {
    let today = st.today();
    let last = match pg::meta_get(&st.pg, pg::LAST_ROLLOVER).await? {
        Some(v) => v,
        None => {
            pg::meta_set(&st.pg, pg::LAST_ROLLOVER, &today).await?;
            return Ok(());
        }
    };
    let (Ok(last_date), Ok(today_date)) = (parse_day(&last), parse_day(&today)) else {
        pg::meta_set(&st.pg, pg::LAST_ROLLOVER, &today).await?;
        return Ok(());
    };
    if last_date >= today_date {
        return Ok(());
    }
    tracing::info!("day rollover: {last} -> {today}");

    // Finalize every day that ended since the last rollover (normally just yesterday):
    // this copies the tail hits of that day into its daily rows before its keys go away.
    let mut d = last_date;
    while d < today_date {
        reconcile(st, &[d.to_string()]).await?;
        d += chrono::Duration::days(1);
    }

    if let Err(e) = cleanup_daily(st, today_date).await {
        tracing::error!("daily key cleanup failed: {e}");
    }
    if let Err(e) = snapshot_hlls(st).await {
        tracing::error!("hll snapshot failed: {e}");
    }
    if CONFIG.log_retention_days > 0 {
        match pg::prune_logs(&st.pg, CONFIG.log_retention_days).await {
            Ok(n) => tracing::info!("pruned {n} operation logs"),
            Err(e) => tracing::error!("log pruning failed: {e}"),
        }
    }
    pg::meta_set(&st.pg, pg::LAST_ROLLOVER, &today).await?;
    Ok(())
}

/// Delete daily keys that are older than yesterday. The day is read from the end of the
/// key so page paths containing ":d:" cannot confuse it.
async fn cleanup_daily(st: &Store, today: NaiveDate) -> AppResult<()> {
    let cutoff = today - chrono::Duration::days(2);
    let mut con = st.valkey.clone();
    let pattern = st.keys.daily_pattern();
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
        let stale: Vec<&String> = batch
            .iter()
            .filter(|k| {
                let mut parts = k.rsplit(':');
                parts.next();
                parts
                    .next()
                    .and_then(|day| NaiveDate::parse_from_str(day, "%Y-%m-%d").ok())
                    .is_some_and(|day| day <= cutoff)
            })
            .collect();
        if !stale.is_empty() {
            redis::cmd("DEL")
                .arg(&stale)
                .query_async::<i64>(&mut con)
                .await?;
            removed += stale.len();
        }
        cursor = next;
        if cursor == 0 {
            break;
        }
    }
    if removed > 0 {
        tracing::info!("removed {removed} daily keys older than {cutoff}");
    }
    Ok(())
}

/// Store a `DUMP` of every site's lifetime HLL so a wiped Valkey can be restored with
/// roughly the right unique-visitor count.
pub(crate) async fn snapshot_hlls(st: &Store) -> AppResult<()> {
    let sites = pg::all_site_keys(&st.pg).await?;
    for chunk in sites.chunks(200) {
        let mut pipe = redis::pipe();
        for site in chunk {
            pipe.cmd("DUMP").arg(st.keys.site_uv(site));
        }
        let mut con = st.valkey.clone();
        let dumps: Vec<Option<Vec<u8>>> = pipe.query_async(&mut con).await?;
        for (site, dump) in chunk.iter().zip(dumps) {
            pg::save_hll(&st.pg, site, dump.as_deref()).await?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merge_repairs_a_regressed_counter() {
        let mut writes = Vec::new();
        assert_eq!(merge(Some(10), 4, "k", &mut writes), 10);
        assert!(writes.is_empty());
        assert_eq!(merge(Some(3), 4, "k", &mut writes), 7);
        assert!(matches!(&writes[0], Write::Set(k, 7) if k == "k"));
        assert_eq!(merge(None, 9, "k2", &mut writes), 9);
        assert!(matches!(&writes[1], Write::Set(k, 9) if k == "k2"));
    }
}
