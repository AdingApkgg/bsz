//! Flushing live Valkey counters into PostgreSQL.
//!
//! Invariants the flush relies on:
//! - Valkey is the source of truth for lifetime counters; PostgreSQL lags at most one
//!   flush interval. Admin edits write both sides at once, so in steady state
//!   `valkey >= postgres` for every counter.
//! - A restored Valkey counter may overlap the durable snapshot. Only hits marked since
//!   the last checkpoint are additive; never add the entire old counter again.
//! - Daily rows are written with absolute values, so replaying a flush is harmless.

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::Instant;

use chrono::{DateTime, NaiveDate, Utc};
use redis::Value;

use crate::config::CONFIG;
use crate::error::{AppError, AppResult};

use super::{keys, pg, Store};

/// PV plus the last Valkey hit already included in it.
#[derive(Clone, Copy, Default)]
struct Pv {
    count: i64,
    watermark: i64,
}

type PgSite = (Pv, i64, i64, Option<Vec<u8>>);

#[derive(Clone, Copy)]
struct Mark {
    since: Instant,
    generation: u64,
}

#[derive(Default, Clone)]
struct Batch {
    sites: HashMap<String, Mark>,
    pages: HashMap<String, Mark>,
}

#[derive(Default)]
struct Pending {
    batches: HashMap<String, Batch>,
    generation: u64,
    last_flush: Option<DateTime<Utc>>,
    last_snapshot: Option<DateTime<Utc>>,
}

#[derive(serde::Serialize)]
pub struct FlushStatus {
    dirty_sites: usize,
    dirty_pages: usize,
    oldest_dirty_secs: Option<u64>,
    last_flush: Option<DateTime<Utc>>,
    last_snapshot: Option<DateTime<Utc>>,
}

#[derive(Default)]
pub struct Dirty {
    pending: Mutex<Pending>,
    writer: tokio::sync::Mutex<()>,
}

impl Dirty {
    fn mark(&self, site: &str, page: Option<&str>, day: &str) {
        let mut pending = self.pending.lock().unwrap();
        let generation = pending.generation;
        let batch = pending.batches.entry(day.to_owned()).or_default();
        let touch = |map: &mut HashMap<String, Mark>, key: &str| {
            if let Some(mark) = map.get_mut(key) {
                if mark.generation != generation {
                    *mark = Mark {
                        since: Instant::now(),
                        generation,
                    };
                }
            } else {
                map.insert(
                    key.to_owned(),
                    Mark {
                        since: Instant::now(),
                        generation,
                    },
                );
            }
        };
        touch(&mut batch.sites, site);
        if let Some(page) = page {
            touch(&mut batch.pages, page);
        }
    }

    pub fn mark_site(&self, site: &str) {
        self.mark(site, None, &super::day::today(CONFIG.tz_offset));
    }

    pub fn mark_page(&self, site: &str, page_key: &str) {
        self.mark_page_on(site, page_key, &super::day::today(CONFIG.tz_offset));
    }

    pub fn mark_page_on(&self, site: &str, page_key: &str, day: &str) {
        self.mark(site, Some(page_key), day);
    }

    pub fn status(&self) -> FlushStatus {
        let pending = self.pending.lock().unwrap();
        let mut sites = HashSet::new();
        let mut pages = HashSet::new();
        let mut oldest = None;
        for batch in pending.batches.values() {
            sites.extend(batch.sites.keys());
            pages.extend(batch.pages.keys());
            for mark in batch.sites.values().chain(batch.pages.values()) {
                oldest = Some(oldest.unwrap_or(mark.since).min(mark.since));
            }
        }
        FlushStatus {
            dirty_sites: sites.len(),
            dirty_pages: pages.len(),
            oldest_dirty_secs: oldest.map(|at| at.elapsed().as_secs()),
            last_flush: pending.last_flush,
            last_snapshot: pending.last_snapshot,
        }
    }
}

/// Appended to the same MULTI as the PV increments. Ignore replies so record's
/// existing response indices don't change. Markers are shared by all instances.
pub fn append_hit_markers(
    pipe: &mut redis::Pipeline,
    ks: &keys::Keys,
    site: &str,
    page_key: &str,
    day: &str,
) {
    // One server clock for all writers. A restored list can have both an old
    // prefix and fresh hits, so a single timestamp for the batch isn't enough.
    // A legacy integer has no identity: keep its absolute PV, not its delta.
    const MARK: &str = r#"
        local t = redis.call('TIME')
        local stamp = t[1] .. string.format('%06d', t[2])
        for _, k in ipairs(KEYS) do
            if redis.call('TYPE', k).ok == 'string' then redis.call('DEL', k) end
            redis.call('RPUSH', k, stamp)
        end
        return 1
    "#;
    pipe.cmd("EVAL").arg(MARK).arg(4);
    for key in [
        ks.site_pv(site),
        ks.site_day_pv(site, day),
        ks.page_pv(site, page_key),
        ks.page_day_pv(site, page_key, day),
    ] {
        pipe.arg(format!("{key}:pending"));
    }
    pipe.ignore();
}

enum Write {
    Set(String, i64),
    Restore(String, Vec<u8>),
}

struct SitePlan {
    site: String,
    pv: Pv,
    uv_base: i64,
    uv_count: i64,
    daily: Vec<(NaiveDate, Pv, i64)>,
    restored: bool,
}

struct PagePlan {
    site: String,
    page_key: String,
    pv: Pv,
    daily: Vec<(NaiveDate, Pv)>,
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

/// Read and repair atomically, but leave markers discoverable until PG commits.
/// Only a restored or unacknowledged prefix needs a search. Compare decimal
/// strings and use INCRBY so big PV values never round through a Lua double.
fn checkpoint(pipe: &mut redis::Pipeline, key: String, durable: Pv) {
    const SCRIPT: &str = r#"
        local live = redis.call('GET', KEYS[1])
        if live and not string.match(live, '^%d+$') then
            return redis.error_reply('invalid PV counter')
        end
        local k, watermark = KEYS[2], ARGV[2]
        local n, old, tail = 0, 0, '0'
        if redis.call('TYPE', k).ok == 'string' then
            n = -1
        else
            n = redis.call('LLEN', k)
            if n > 0 then
                tail = redis.call('LINDEX', k, -1)
                if tail <= watermark then
                    old = n
                else
                    if redis.call('LINDEX', k, 0) <= watermark then
                        local hi = n
                        while old < hi do
                            local mid = math.floor((old + hi) / 2)
                            if redis.call('LINDEX', k, mid) <= watermark then old = mid + 1
                            else hi = mid end
                        end
                    end
                    watermark = tail
                end
            end
        end
        local floor = ARGV[1]
        if n > old then
            redis.call('SET', KEYS[3], floor)
            redis.call('INCRBY', KEYS[3], n - old)
            floor = redis.call('GET', KEYS[3])
            redis.call('DEL', KEYS[3])
        end
        if not live or #live < #floor or (#live == #floor and live < floor) then
            redis.call('SET', KEYS[1], floor)
            live = floor
        end
        return {live, watermark, n, tail}
    "#;
    pipe.cmd("EVAL")
        .arg(SCRIPT)
        .arg(3)
        .arg(&key)
        .arg(format!("{key}:pending"))
        .arg(format!("{key}:floor"))
        .arg(durable.count)
        .arg(durable.watermark);
}

/// Trim only the prefix we read, never a concurrent hit or a replacement list.
/// Returns the counter and whether an ACK command was queued.
fn collect_pv(acks: &mut redis::Pipeline, key: String, value: &Value) -> AppResult<(Pv, bool)> {
    const ACK: &str = r#"
        local k, n = KEYS[1], tonumber(ARGV[1])
        local kind = redis.call('TYPE', k).ok
        if n == -1 and kind == 'string' then redis.call('DEL', k)
        elseif n > 0 and kind == 'list' and redis.call('LINDEX', k, n - 1) == ARGV[2] then
            redis.call('LTRIM', k, n, -1)
        end
        return 1
    "#;
    let (count, watermark, n, tail): (i64, i64, i64, i64) = redis::from_redis_value(value.clone())?;
    let mut queued = false;
    if n != 0 {
        acks.cmd("EVAL")
            .arg(ACK)
            .arg(1)
            .arg(format!("{key}:pending"))
            .arg(n)
            .arg(tail)
            .ignore();
        queued = true;
    }
    Ok((Pv { count, watermark }, queued))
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

/// Serialize the read/repair/upsert cycle across instances. The transaction
/// owns only the advisory lock; dropping a cancelled future releases it too.
async fn writer_lock(st: &Store) -> AppResult<sqlx::Transaction<'static, sqlx::Postgres>> {
    let mut tx = st.pg.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(1651730944, 1)")
        .execute(&mut *tx)
        .await?;
    Ok(tx)
}

/// Snapshot, do not drain. On error or cancellation nothing is acknowledged.
/// Hits arriving during I/O get a new generation and survive even on success.
pub async fn flush_dirty(st: &Store) -> AppResult<usize> {
    let _local = st.dirty.writer.lock().await;
    let (batches, generation) = {
        let mut pending = st.dirty.pending.lock().unwrap();
        if pending.batches.is_empty() {
            return Ok(0);
        }
        pending.generation += 1;
        (pending.batches.clone(), pending.generation)
    };
    let tx = writer_lock(st).await?;
    let mut n = 0;
    for (day, batch) in batches {
        let sites: Vec<_> = batch.sites.into_keys().collect();
        let pages: Vec<_> = batch
            .pages
            .into_keys()
            .filter_map(|key| {
                let site = keys::split_page_key(&key)?.0.to_owned();
                Some((site, key))
            })
            .collect();
        let days = [day];
        for chunk in sites.chunks(500) {
            n += sync_sites(st, chunk, &days).await?;
        }
        for chunk in pages.chunks(500) {
            n += sync_pages(st, chunk, &days).await?;
        }
    }
    tx.commit().await?;
    let mut pending = st.dirty.pending.lock().unwrap();
    pending.batches.retain(|_, batch| {
        batch.sites.retain(|_, mark| mark.generation == generation);
        batch.pages.retain(|_, mark| mark.generation == generation);
        !batch.sites.is_empty() || !batch.pages.is_empty()
    });
    pending.last_flush = Some(Utc::now());
    Ok(n)
}

/// Flush the given keys right away (used after admin edits).
pub async fn flush_keys(
    st: &Store,
    sites: &[String],
    pages: &[(String, String)],
) -> AppResult<usize> {
    let day = st.today();
    for site in sites {
        st.dirty.mark(site, None, &day);
    }
    for (site, page) in pages {
        st.dirty.mark_page_on(site, page, &day);
    }
    flush_dirty(st).await
}

/// Startup only. Each hit creates daily markers in the same MULTI as its PV.
/// Read the day from the right: page paths may themselves contain `:d:`.
/// Neither PG enumeration nor a fresh process's Dirty knows about new pages.
pub async fn recover_pending(st: &Store) -> AppResult<usize> {
    let pattern = st.keys.all_pattern();
    let prefix = pattern.trim_end_matches('*');
    let mut con = st.valkey.clone();
    let mut cursor = 0u64;
    loop {
        let (next, batch): (u64, Vec<String>) = redis::cmd("SCAN")
            .arg(cursor)
            .arg("MATCH")
            .arg(format!("{pattern}:d:*:pv:pending"))
            .arg("COUNT")
            .arg(1000)
            .query_async(&mut con)
            .await?;
        for key in batch {
            let Some((owner, day)) = key
                .strip_prefix(prefix)
                .and_then(|s| s.strip_suffix(":pv:pending"))
                .and_then(|s| s.rsplit_once(":d:"))
            else {
                continue;
            };
            if day.len() != 10 || parse_day(day).is_err() {
                continue;
            }
            if let Some(site) = owner.strip_prefix("s:{").and_then(|s| s.strip_suffix('}')) {
                if keys::valid_site_key(site) {
                    st.dirty.mark(site, None, day);
                }
            } else if let Some((site, page)) =
                owner.strip_prefix("p:{").and_then(|s| s.split_once("}:"))
            {
                if keys::valid_site_key(site)
                    && keys::split_page_key(page).is_some_and(|(s, _)| s == site)
                {
                    st.dirty.mark_page_on(site, page, day);
                }
            }
        }
        cursor = next;
        if cursor == 0 {
            break;
        }
    }
    flush_dirty(st).await
}

/// Walk every PostgreSQL row once (startup, hourly, and at day rollover).
pub async fn reconcile(st: &Store, days: &[String]) -> AppResult<usize> {
    let _local = st.dirty.writer.lock().await;
    let tx = writer_lock(st).await?;
    let sites = pg::all_site_keys(&st.pg).await?;
    let pages = pg::all_page_keys(&st.pg).await?;
    let mut n = 0;
    for chunk in sites.chunks(500) {
        n += sync_sites(st, chunk, days).await?;
    }
    for chunk in pages.chunks(500) {
        n += sync_pages(st, chunk, days).await?;
    }
    tx.commit().await?;
    Ok(n)
}

pub(super) async fn sync_sites(st: &Store, sites: &[String], days: &[String]) -> AppResult<usize> {
    if sites.is_empty() {
        return Ok(0);
    }
    let ks = &st.keys;
    let dates = dates(days)?;
    let pg_rows = sqlx::query_as::<_, (String, i64, i64, i64, Option<Vec<u8>>, i64)>(
        "SELECT site_key, pv, uv, uv_base, uv_hll, pv_watermark FROM sites WHERE site_key = ANY($1)"
    ).bind(sites).fetch_all(&st.pg).await?;
    let pg_map: HashMap<String, PgSite> = pg_rows
        .into_iter()
        .map(|(s, count, uv, base, hll, watermark)| (s, (Pv { count, watermark }, uv, base, hll)))
        .collect();
    let daily_rows = sqlx::query_as::<_, (String, NaiveDate, i64, i64, i64)>(
        "SELECT site_key, day, pv, uv, pv_watermark FROM site_daily WHERE site_key = ANY($1) AND day = ANY($2)"
    ).bind(sites).bind(&dates).fetch_all(&st.pg).await?;
    let daily_map: HashMap<(&str, NaiveDate), (Pv, i64)> = daily_rows
        .iter()
        .map(|(s, d, pv, uv, w)| {
            (
                (s.as_str(), *d),
                (
                    Pv {
                        count: *pv,
                        watermark: *w,
                    },
                    *uv,
                ),
            )
        })
        .collect();

    let stride = 4 + 2 * days.len();
    let mut pipe = redis::pipe();
    for site in sites {
        pipe.cmd("EXISTS")
            .arg(ks.site_uv(site))
            .cmd("PFCOUNT")
            .arg(ks.site_uv(site))
            .cmd("GET")
            .arg(ks.site_uvb(site));
        checkpoint(
            &mut pipe,
            ks.site_pv(site),
            pg_map.get(site.as_str()).map_or(Pv::default(), |row| row.0),
        );
        for (d, date) in days.iter().zip(&dates) {
            checkpoint(
                &mut pipe,
                ks.site_day_pv(site, d),
                daily_map
                    .get(&(site.as_str(), *date))
                    .map_or(Pv::default(), |r| r.0),
            );
            pipe.cmd("PFCOUNT").arg(ks.site_day_uv(site, d));
        }
    }
    let mut con = st.valkey.clone();
    let vals: Vec<Value> = pipe.query_async(&mut con).await?;

    let mut acks = redis::pipe();
    let mut acks_any = false;
    let mut writes = Vec::new();
    let mut plans: Vec<SitePlan> = Vec::with_capacity(sites.len());
    for (i, site) in sites.iter().enumerate() {
        let base = i * stride;
        let row = pg_map.get(site.as_str());
        let (pg_uv, pg_uvb, pg_hll) = match row {
            Some((_, uv, uvb, hll)) => (*uv, *uvb, hll.as_ref()),
            None => (0, 0, None),
        };

        let (pv, ack) = collect_pv(&mut acks, ks.site_pv(site), &vals[base + 3])?;
        acks_any |= ack;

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
        for (di, &date) in dates.iter().enumerate() {
            let pg_duv = daily_map.get(&(site.as_str(), date)).map_or(0, |r| r.1);
            let (dpv, ack) = collect_pv(
                &mut acks,
                ks.site_day_pv(site, &days[di]),
                &vals[base + 4 + di * 2],
            )?;
            acks_any |= ack;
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
    let mut offsets = Vec::new();
    for plan in plans.iter_mut() {
        if plan.restored {
            plan.uv_count = counts.next().unwrap_or(0);
        }
        // An old or partial HLL may predate the most recent durable UV.
        if let Some((_, uv, _, _)) = pg_map.get(plan.site.as_str()) {
            let floor = uv.saturating_sub(plan.uv_count);
            if plan.uv_base < floor {
                plan.uv_base = floor;
                offsets.push(Write::Set(ks.site_uvb(&plan.site), floor));
            }
        }
    }
    run_writes(st, &offsets, &[]).await?;

    sqlx::query(
        "INSERT INTO sites (site_key, pv, uv, uv_base, pv_watermark)
         SELECT * FROM UNNEST($1::text[], $2::bigint[], $3::bigint[], $4::bigint[], $5::bigint[])
         ON CONFLICT (site_key) DO UPDATE SET pv = EXCLUDED.pv, uv = EXCLUDED.uv,
             uv_base = EXCLUDED.uv_base, pv_watermark = EXCLUDED.pv_watermark",
    )
    .bind(sites)
    .bind(plans.iter().map(|p| p.pv.count).collect::<Vec<_>>())
    .bind(
        plans
            .iter()
            .map(|p| p.uv_base + p.uv_count)
            .collect::<Vec<_>>(),
    )
    .bind(plans.iter().map(|p| p.uv_base).collect::<Vec<_>>())
    .bind(plans.iter().map(|p| p.pv.watermark).collect::<Vec<_>>())
    .execute(&st.pg)
    .await?;

    let rows: Vec<_> = plans
        .iter()
        .flat_map(|p| {
            p.daily
                .iter()
                .map(move |&(d, pv, uv)| (p.site.as_str(), d, pv, uv))
        })
        .collect();
    sqlx::query(
        "INSERT INTO site_daily (site_key, day, pv, uv, pv_watermark)
         SELECT * FROM UNNEST($1::text[], $2::date[], $3::bigint[], $4::bigint[], $5::bigint[])
         ON CONFLICT (site_key, day) DO UPDATE SET pv = EXCLUDED.pv, uv = EXCLUDED.uv,
             pv_watermark = EXCLUDED.pv_watermark",
    )
    .bind(rows.iter().map(|r| r.0).collect::<Vec<_>>())
    .bind(rows.iter().map(|r| r.1).collect::<Vec<_>>())
    .bind(rows.iter().map(|r| r.2.count).collect::<Vec<_>>())
    .bind(rows.iter().map(|r| r.3).collect::<Vec<_>>())
    .bind(rows.iter().map(|r| r.2.watermark).collect::<Vec<_>>())
    .execute(&st.pg)
    .await?;
    super::analytics::snapshot_days(st, sites, days).await?;
    if acks_any {
        acks.query_async::<()>(&mut con).await?;
    }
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
    let pg_rows = sqlx::query_as::<_, (String, String, i64, i64)>(
        "SELECT site_key, page_key, pv, pv_watermark FROM pages WHERE page_key = ANY($1)",
    )
    .bind(&page_keys)
    .fetch_all(&st.pg)
    .await?;
    let pg_map: HashMap<&str, (&str, Pv)> = pg_rows
        .iter()
        .map(|(s, k, pv, w)| {
            (
                k.as_str(),
                (
                    s.as_str(),
                    Pv {
                        count: *pv,
                        watermark: *w,
                    },
                ),
            )
        })
        .collect();
    let daily_rows = sqlx::query_as::<_, (String, NaiveDate, i64, i64)>(
        "SELECT page_key, day, pv, pv_watermark FROM page_daily WHERE page_key = ANY($1) AND day = ANY($2)"
    ).bind(&page_keys).bind(&dates).fetch_all(&st.pg).await?;
    let daily_map: HashMap<(&str, NaiveDate), Pv> = daily_rows
        .iter()
        .map(|(k, d, pv, w)| {
            (
                (k.as_str(), *d),
                Pv {
                    count: *pv,
                    watermark: *w,
                },
            )
        })
        .collect();

    let stride = 1 + days.len();
    let mut pipe = redis::pipe();
    for (site, page_key) in pages {
        checkpoint(
            &mut pipe,
            ks.page_pv(site, page_key),
            pg_map.get(page_key.as_str()).map_or(Pv::default(), |r| r.1),
        );
        for (d, date) in days.iter().zip(&dates) {
            checkpoint(
                &mut pipe,
                ks.page_day_pv(site, page_key, d),
                daily_map
                    .get(&(page_key.as_str(), *date))
                    .copied()
                    .unwrap_or_default(),
            );
        }
    }
    let mut con = st.valkey.clone();
    let vals: Vec<Value> = pipe.query_async(&mut con).await?;

    let mut acks = redis::pipe();
    let mut acks_any = false;
    let mut plans: Vec<PagePlan> = Vec::with_capacity(pages.len());
    for (i, (site, page_key)) in pages.iter().enumerate() {
        let base = i * stride;
        let pg_site = pg_map.get(page_key.as_str()).map_or(site.as_str(), |r| r.0);
        let (pv, ack) = collect_pv(&mut acks, ks.page_pv(site, page_key), &vals[base])?;
        acks_any |= ack;
        let mut daily = Vec::with_capacity(days.len());
        for (di, &date) in dates.iter().enumerate() {
            let (dpv, ack) = collect_pv(
                &mut acks,
                ks.page_day_pv(site, page_key, &days[di]),
                &vals[base + 1 + di],
            )?;
            acks_any |= ack;
            daily.push((date, dpv));
        }
        plans.push(PagePlan {
            site: pg_site.to_string(),
            page_key: page_key.clone(),
            pv,
            daily,
        });
    }
    let page_path = |page_key: &str| {
        keys::split_page_key(page_key)
            .map(|(_, p)| p)
            .unwrap_or_default()
            .to_string()
    };
    sqlx::query(
        "INSERT INTO pages (site_key, page_key, path, pv, pv_watermark)
         SELECT * FROM UNNEST($1::text[], $2::text[], $3::text[], $4::bigint[], $5::bigint[])
         ON CONFLICT (site_key, page_key) DO UPDATE SET pv = EXCLUDED.pv, pv_watermark = EXCLUDED.pv_watermark"
    ).bind(plans.iter().map(|p| p.site.as_str()).collect::<Vec<_>>())
        .bind(&page_keys)
        .bind(page_keys.iter().map(|k| page_path(k)).collect::<Vec<_>>())
        .bind(plans.iter().map(|p| p.pv.count).collect::<Vec<_>>())
        .bind(plans.iter().map(|p| p.pv.watermark).collect::<Vec<_>>())
        .execute(&st.pg).await?;

    let rows: Vec<_> = plans
        .iter()
        .flat_map(|p| {
            p.daily
                .iter()
                .map(move |&(d, pv)| (p.site.as_str(), p.page_key.as_str(), d, pv))
        })
        .collect();
    sqlx::query(
        "INSERT INTO page_daily (site_key, page_key, day, pv, pv_watermark)
         SELECT * FROM UNNEST($1::text[], $2::text[], $3::date[], $4::bigint[], $5::bigint[])
         ON CONFLICT (site_key, page_key, day) DO UPDATE SET pv = EXCLUDED.pv, pv_watermark = EXCLUDED.pv_watermark"
    ).bind(rows.iter().map(|r| r.0).collect::<Vec<_>>())
        .bind(rows.iter().map(|r| r.1).collect::<Vec<_>>())
        .bind(rows.iter().map(|r| r.2).collect::<Vec<_>>())
        .bind(rows.iter().map(|r| r.3.count).collect::<Vec<_>>())
        .bind(rows.iter().map(|r| r.3.watermark).collect::<Vec<_>>())
        .execute(&st.pg).await?;
    if acks_any {
        acks.query_async::<()>(&mut con).await?;
    }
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
    // Include brand-new sites/pages before enumerating PG and pruning old keys.
    flush_dirty(st).await?;

    // Finalize every day that ended since the last rollover (normally just yesterday):
    // this copies the tail hits of that day into its daily rows before its keys go away.
    let mut d = last_date;
    while d < today_date {
        reconcile(st, &[d.to_string()]).await?;
        d += chrono::Duration::days(1);
    }

    snapshot_hlls(st).await?;
    cleanup_daily(st, today_date).await?;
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
    st.dirty.pending.lock().unwrap().last_snapshot = Some(Utc::now());
    Ok(())
}
