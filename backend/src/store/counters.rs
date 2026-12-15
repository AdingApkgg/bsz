//! The hot path and the small Valkey operations behind admin edits.

use std::collections::HashMap;

use redis::Value;
use serde::Serialize;

use super::{day, hash::visitor_hash, pg, Store};
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Copy, Serialize)]
pub struct Counts {
    pub site_pv: u64,
    pub site_uv: u64,
    pub page_pv: u64,
}

fn non_neg(v: i64) -> u64 {
    v.max(0) as u64
}

fn opt_int(v: &Value) -> AppResult<Option<i64>> {
    Ok(redis::from_redis_value::<Option<i64>>(v.clone())?)
}

fn int(v: &Value) -> AppResult<i64> {
    Ok(redis::from_redis_value::<i64>(v.clone())?)
}

/// Live writes and replay use exactly the same keys and unsigned hash encoding.
pub(super) fn append_hit(
    pipe: &mut redis::Pipeline,
    ks: &super::keys::Keys,
    site: &str,
    page_key: &str,
    day: &str,
    hash: u64,
) {
    let visitor = hash.to_string();
    pipe.cmd("INCR")
        .arg(ks.site_pv(site))
        .cmd("INCR")
        .arg(ks.site_day_pv(site, day))
        .cmd("PFADD")
        .arg(ks.site_uv(site))
        .arg(&visitor)
        .cmd("PFADD")
        .arg(ks.site_day_uv(site, day))
        .arg(&visitor)
        .cmd("INCR")
        .arg(ks.page_pv(site, page_key))
        .cmd("INCR")
        .arg(ks.page_day_pv(site, page_key, day));
    super::flush::append_hit_markers(pipe, ks, site, page_key, day);
}

/// Count one visit (POST /api): PV for site + page, UV for site (lifetime + today).
pub async fn record(
    st: &Store,
    site: &str,
    page_key: &str,
    identity: &str,
) -> Result<Counts, AppError> {
    let day = st.today();
    let ks = &st.keys;
    let mut con = st.valkey.clone();
    let mut pipe = redis::pipe();
    append_hit(
        pipe.atomic(),
        ks,
        site,
        page_key,
        &day,
        visitor_hash(identity),
    );
    let vals: Vec<Value> = pipe
        .cmd("GET")
        .arg(ks.site_uvb(site))
        .cmd("PFCOUNT")
        .arg(ks.site_uv(site))
        .query_async(&mut con)
        .await?;

    st.dirty.mark_page_on(site, page_key, &day);

    Ok(Counts {
        site_pv: non_neg(int(&vals[0])?),
        site_uv: non_neg(opt_int(&vals[6])?.unwrap_or(0) + int(&vals[7])?),
        page_pv: non_neg(int(&vals[4])?),
    })
}

/// Read counts without incrementing (GET /api). Falls back to the PostgreSQL snapshot
/// while Valkey is unreachable.
pub async fn get(st: &Store, site: &str, page_key: &str) -> Result<Counts, AppError> {
    match get_valkey(st, site, page_key).await {
        Ok(c) => Ok(c),
        Err(AppError::Valkey(e)) => {
            tracing::warn!("valkey unavailable for read, using postgres snapshot: {e}");
            get_pg(st, site, page_key).await
        }
        Err(e) => Err(e),
    }
}

async fn get_valkey(st: &Store, site: &str, page_key: &str) -> Result<Counts, AppError> {
    let ks = &st.keys;
    let mut con = st.valkey.clone();
    let vals: Vec<Value> = redis::pipe()
        .cmd("GET")
        .arg(ks.site_pv(site))
        .cmd("GET")
        .arg(ks.site_uvb(site))
        .cmd("PFCOUNT")
        .arg(ks.site_uv(site))
        .cmd("GET")
        .arg(ks.page_pv(site, page_key))
        .query_async(&mut con)
        .await?;
    Ok(Counts {
        site_pv: non_neg(opt_int(&vals[0])?.unwrap_or(0)),
        site_uv: non_neg(opt_int(&vals[1])?.unwrap_or(0) + int(&vals[2])?),
        page_pv: non_neg(opt_int(&vals[3])?.unwrap_or(0)),
    })
}

async fn get_pg(st: &Store, site: &str, page_key: &str) -> Result<Counts, AppError> {
    let site_row = pg::get_site(&st.pg, site).await?;
    let page_pv = pg::pages_by_keys(&st.pg, &[page_key.to_string()])
        .await?
        .into_iter()
        .find(|(_, k, _)| k == page_key)
        .map(|(_, _, pv)| pv)
        .unwrap_or(0);
    let (site_pv, site_uv) = site_row
        .map(|(_, pv, uv, _, _, _)| (pv, uv))
        .unwrap_or((0, 0));
    Ok(Counts {
        site_pv: non_neg(site_pv),
        site_uv: non_neg(site_uv),
        page_pv: non_neg(page_pv),
    })
}

/// Count one visit without needing the numbers back (PUT /api).
pub async fn put(st: &Store, site: &str, page_key: &str, identity: &str) -> Result<(), AppError> {
    let mut con = st.valkey.clone();
    let mut pipe = redis::pipe();
    let day = st.today();
    append_hit(
        pipe.atomic(),
        &st.keys,
        site,
        page_key,
        &day,
        visitor_hash(identity),
    );
    pipe.query_async::<()>(&mut con).await?;
    st.dirty.mark_page_on(site, page_key, &day);
    Ok(())
}

/// Today and the two days before it: the days whose daily keys may still exist.
pub fn recent_days(st: &Store) -> Vec<String> {
    let today = st.today();
    (0..3)
        .map(|i| day::shift_days(&today, -i).unwrap_or_else(|| today.clone()))
        .collect()
}

/// Lifetime PV and UV of many sites, straight from Valkey (missing keys count as 0).
pub async fn site_totals(st: &Store, sites: &[String]) -> AppResult<HashMap<String, (u64, u64)>> {
    if sites.is_empty() {
        return Ok(HashMap::new());
    }
    let ks = &st.keys;
    let mut pipe = redis::pipe();
    for site in sites {
        pipe.cmd("GET")
            .arg(ks.site_pv(site))
            .cmd("GET")
            .arg(ks.site_uvb(site))
            .cmd("PFCOUNT")
            .arg(ks.site_uv(site));
    }
    let mut con = st.valkey.clone();
    let vals: Vec<Value> = pipe.query_async(&mut con).await?;
    let mut out = HashMap::with_capacity(sites.len());
    for (i, site) in sites.iter().enumerate() {
        out.insert(
            site.clone(),
            (
                non_neg(opt_int(&vals[i * 3])?.unwrap_or(0)),
                non_neg(opt_int(&vals[i * 3 + 1])?.unwrap_or(0) + int(&vals[i * 3 + 2])?),
            ),
        );
    }
    Ok(out)
}

/// Set the lifetime PV of a site in Valkey.
pub async fn set_site_pv(st: &Store, site: &str, pv: i64) -> AppResult<()> {
    let mut con = st.valkey.clone();
    redis::cmd("SET")
        .arg(st.keys.site_pv(site))
        .arg(pv)
        .query_async::<()>(&mut con)
        .await?;
    Ok(())
}

/// Unique-visitor HyperLogLog count of many sites (without `uv_base`).
pub async fn site_hll_counts(st: &Store, sites: &[String]) -> AppResult<HashMap<String, i64>> {
    if sites.is_empty() {
        return Ok(HashMap::new());
    }
    let ks = &st.keys;
    let mut pipe = redis::pipe();
    for site in sites {
        pipe.cmd("PFCOUNT").arg(ks.site_uv(site));
    }
    let mut con = st.valkey.clone();
    let vals: Vec<Value> = pipe.query_async(&mut con).await?;
    let mut out = HashMap::with_capacity(sites.len());
    for (site, val) in sites.iter().zip(vals.iter()) {
        out.insert(site.clone(), int(val)?);
    }
    Ok(out)
}

/// Set lifetime UV to an exact number: sets `uv_base` and drops the HyperLogLog so the
/// displayed UV equals `uv` immediately.
pub async fn set_site_uv(st: &Store, site: &str, uv: i64) -> AppResult<()> {
    let ks = &st.keys;
    let mut con = st.valkey.clone();
    let mut pipe = redis::pipe();
    pipe.atomic();
    pipe.cmd("SET").arg(ks.site_uvb(site)).arg(uv);
    pipe.cmd("DEL").arg(ks.site_uv(site));
    pipe.query_async::<()>(&mut con).await?;
    Ok(())
}

/// Adjust only `uv_base`, leaving the site's HyperLogLog untouched.
pub async fn set_site_uv_base(st: &Store, site: &str, base: i64) -> AppResult<()> {
    let mut con = st.valkey.clone();
    redis::cmd("SET")
        .arg(st.keys.site_uvb(site))
        .arg(base)
        .query_async::<()>(&mut con)
        .await?;
    Ok(())
}

/// Set the lifetime PV of one page in Valkey.
pub async fn set_page_pv(st: &Store, site: &str, page_key: &str, pv: i64) -> AppResult<()> {
    let mut con = st.valkey.clone();
    redis::cmd("SET")
        .arg(st.keys.page_pv(site, page_key))
        .arg(pv)
        .query_async::<()>(&mut con)
        .await?;
    Ok(())
}

/// Remove every Valkey key of one page.
pub async fn delete_page_keys(st: &Store, site: &str, page_key: &str) -> AppResult<()> {
    let ks = &st.keys;
    let mut keys = vec![ks.page_pv(site, page_key)];
    keys.extend(
        recent_days(st)
            .iter()
            .map(|d| ks.page_day_pv(site, page_key, d)),
    );
    delete_keys(st, keys).await
}

/// Remove every Valkey key of one site and its pages.
pub async fn delete_site_keys(st: &Store, site: &str, pages: &[String]) -> AppResult<()> {
    let ks = &st.keys;
    let days = recent_days(st);
    let mut keys = vec![ks.site_pv(site), ks.site_uv(site), ks.site_uvb(site)];
    keys.extend(days.iter().map(|d| ks.site_day_pv(site, d)));
    keys.extend(days.iter().map(|d| ks.site_day_uv(site, d)));
    for page_key in pages {
        keys.push(ks.page_pv(site, page_key));
        keys.extend(days.iter().map(|d| ks.page_day_pv(site, page_key, d)));
    }
    delete_keys(st, keys).await
}

async fn delete_keys(st: &Store, keys: Vec<String>) -> AppResult<()> {
    let mut con = st.valkey.clone();
    redis::cmd("DEL")
        .arg(&keys)
        .query_async::<i64>(&mut con)
        .await?;
    Ok(())
}

/// Move every Valkey key of a site (and the given page key pairs) from `old` to `new`.
pub async fn move_site(
    st: &Store,
    old: &str,
    new: &str,
    pages: &[(String, String)],
) -> AppResult<()> {
    let ks = &st.keys;
    let days = recent_days(st);
    let mut pairs: Vec<(String, String)> = vec![
        (ks.site_pv(old), ks.site_pv(new)),
        (ks.site_uv(old), ks.site_uv(new)),
        (ks.site_uvb(old), ks.site_uvb(new)),
    ];
    for d in &days {
        pairs.push((ks.site_day_pv(old, d), ks.site_day_pv(new, d)));
        pairs.push((ks.site_day_uv(old, d), ks.site_day_uv(new, d)));
    }
    for (old_page, new_page) in pages {
        pairs.push((ks.page_pv(old, old_page), ks.page_pv(new, new_page)));
        for d in &days {
            pairs.push((
                ks.page_day_pv(old, old_page, d),
                ks.page_day_pv(new, new_page, d),
            ));
        }
    }

    let mut con = st.valkey.clone();
    let mut pipe = redis::pipe();
    for (from, _) in &pairs {
        pipe.cmd("DUMP").arg(from).cmd("PTTL").arg(from);
    }
    let vals: Vec<Value> = pipe.query_async(&mut con).await?;

    let mut pipe = redis::pipe();
    pipe.atomic();
    for (i, (from, to)) in pairs.iter().enumerate() {
        let dump: Option<Vec<u8>> = redis::from_redis_value(vals[i * 2].clone())?;
        if let Some(bytes) = dump.filter(|b| !b.is_empty()) {
            let pttl: i64 = redis::from_redis_value(vals[i * 2 + 1].clone())?;
            pipe.cmd("RESTORE")
                .arg(to)
                .arg(pttl.max(0))
                .arg(bytes.as_slice())
                .arg("REPLACE")
                .cmd("DEL")
                .arg(from);
        }
    }
    pipe.query_async::<()>(&mut con).await?;
    Ok(())
}

/// Fold `source` into `target`: PV adds up, UV sets merge, every source page is added to
/// the matching target page; the source keys are deleted afterwards.
pub async fn merge_site(
    st: &Store,
    source: &str,
    target: &str,
    pages: &[(String, String)],
) -> AppResult<()> {
    let ks = &st.keys;
    let days = recent_days(st);
    let mut con = st.valkey.clone();

    // Read everything the source has first (hits landing between here and the delete are lost).
    let mut read = redis::pipe();
    read.cmd("GET").arg(ks.site_pv(source));
    read.cmd("GET").arg(ks.site_uvb(source));
    read.cmd("GET").arg(ks.site_uvb(target));
    read.cmd("PFCOUNT")
        .arg(ks.site_uv(source))
        .arg(ks.site_uv(target));
    for d in &days {
        read.cmd("GET").arg(ks.site_day_pv(source, d));
    }
    for (source_page, _) in pages {
        read.cmd("GET").arg(ks.page_pv(source, source_page));
        for d in &days {
            read.cmd("GET").arg(ks.page_day_pv(source, source_page, d));
        }
    }
    let vals: Vec<Value> = read.query_async(&mut con).await?;
    let num = |v: &Value| -> AppResult<i64> { Ok(opt_int(v)?.unwrap_or(0)) };

    let source_pv = num(&vals[0])?;
    // Overlap can make the sum of two valid offsets too negative for the union.
    let target_uvb = num(&vals[2])?;
    let union_count = int(&vals[3])?;
    let uvb_delta = num(&vals[1])?.max((-union_count).saturating_sub(target_uvb));
    let mut idx = 4;

    let mut pipe = redis::pipe();
    pipe.atomic();
    let mut delete = vec![ks.site_pv(source), ks.site_uv(source), ks.site_uvb(source)];
    if source_pv > 0 {
        pipe.cmd("INCRBY").arg(ks.site_pv(target)).arg(source_pv);
    }
    pipe.cmd("PFMERGE")
        .arg(ks.site_uv(target))
        .arg(ks.site_uv(source));
    if uvb_delta != 0 {
        pipe.cmd("INCRBY").arg(ks.site_uvb(target)).arg(uvb_delta);
    }
    for d in &days {
        let v = num(&vals[idx])?;
        idx += 1;
        delete.push(ks.site_day_pv(source, d));
        delete.push(ks.site_day_uv(source, d));
        if v > 0 {
            pipe.cmd("INCRBY").arg(ks.site_day_pv(target, d)).arg(v);
        }
        pipe.cmd("PFMERGE")
            .arg(ks.site_day_uv(target, d))
            .arg(ks.site_day_uv(source, d));
    }
    for (source_page, target_page) in pages {
        let pv = num(&vals[idx])?;
        idx += 1;
        delete.push(ks.page_pv(source, source_page));
        if pv > 0 {
            pipe.cmd("INCRBY")
                .arg(ks.page_pv(target, target_page))
                .arg(pv);
        }
        for d in &days {
            let v = num(&vals[idx])?;
            idx += 1;
            delete.push(ks.page_day_pv(source, source_page, d));
            if v > 0 {
                pipe.cmd("INCRBY")
                    .arg(ks.page_day_pv(target, target_page, d))
                    .arg(v);
            }
        }
    }
    pipe.cmd("DEL").arg(&delete);
    pipe.query_async::<()>(&mut con).await?;
    st.dirty.mark_site(target);
    for (_, target_page) in pages {
        st.dirty.mark_page(target, target_page);
    }
    // The pre-merge HLL may be too small for the new offset if Valkey is lost
    // before the next day rollover. Keep the recovery snapshot in sync.
    if target_uvb.saturating_add(uvb_delta) < 0 {
        let dump: Vec<u8> = redis::cmd("DUMP")
            .arg(ks.site_uv(target))
            .query_async(&mut con)
            .await?;
        // The admin path calls pg::merge_site only afterwards; save_hll is UPDATE-only.
        pg::create_site(&st.pg, target, None).await?;
        pg::save_hll(&st.pg, target, Some(&dump)).await?;
    }
    Ok(())
}
