//! Portable JSON snapshots (export/import) and the one-off import of a legacy
//! SQLite `data.db`. A snapshot replaces everything: PostgreSQL rows and Valkey keys.

use std::collections::{HashMap, HashSet};

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

use super::{counters, flush, keys, origin, pg, Store};

pub const FORMAT: &str = "busuanzi-rs";
const VERSION: u32 = 3;

#[derive(Debug, Serialize, Deserialize)]
pub struct Snapshot {
    pub format: String,
    pub version: u32,
    pub exported_at: DateTime<Utc>,
    pub sites: Vec<SiteOut>,
    pub pages: Vec<PageOut>,
    /// Missing in snapshots written before daily aggregates existed.
    #[serde(default)]
    pub site_daily: Vec<SiteDailyOut>,
    #[serde(default)]
    pub page_daily: Vec<PageDailyOut>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct SiteOut {
    pub site_key: String,
    pub pv: i64,
    /// Signed calibration: lifetime UV = uv_base + PFCOUNT(uv_hll).
    pub uv_base: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub allowed_origin: Option<String>,
    /// `DUMP` of the lifetime HyperLogLog as seen at the last day rollover.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub uv_hll: Option<String>,
}

impl SiteOut {
    fn uv_with_hll(&self, count: i64) -> AppResult<i64> {
        self.uv_base
            .checked_add(count)
            .filter(|uv| *uv >= 0)
            .ok_or_else(|| AppError::BadRequest(format!("invalid UV for {}", self.site_key)))
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PageOut {
    pub site_key: String,
    pub page_key: String,
    pub path: String,
    pub pv: i64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct SiteDailyOut {
    pub site_key: String,
    pub day: NaiveDate,
    pub pv: i64,
    pub uv: i64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PageDailyOut {
    pub site_key: String,
    pub page_key: String,
    pub day: NaiveDate,
    pub pv: i64,
}

#[derive(Debug, Default)]
pub struct ImportCounts {
    pub sites: usize,
    pub pages: usize,
    pub visitors: usize,
}

/// Shared preflight. Never settle dirty counters or write persistent data here.
async fn validate(
    st: &Store,
    snap: &Snapshot,
    visitors: Option<&HashMap<String, Vec<u64>>>,
) -> AppResult<()> {
    if snap.format != FORMAT {
        return Err(AppError::BadRequest(format!(
            "unsupported snapshot format: {}",
            snap.format
        )));
    }
    if snap.version != VERSION {
        return Err(AppError::BadRequest(format!(
            "unsupported snapshot version: {}",
            snap.version
        )));
    }
    let mut site_set: HashSet<&str> = HashSet::with_capacity(snap.sites.len());
    for s in &snap.sites {
        let legacy = visitors.is_some_and(|v| v.contains_key(&s.site_key));
        if !keys::valid_site_key(&s.site_key)
            || s.pv < 0
            || s.allowed_origin
                .as_deref()
                .is_some_and(|o| o.contains('\0') || origin::parse_allowed_origin(o).is_err())
            || (s.uv_base < 0 && (legacy || s.uv_hll.is_none()))
        {
            return Err(AppError::BadRequest(format!(
                "invalid site in snapshot: {}",
                s.site_key
            )));
        }
        if !site_set.insert(s.site_key.as_str()) {
            return Err(AppError::BadRequest(format!(
                "duplicate site in snapshot: {}",
                s.site_key
            )));
        }
    }
    if visitors.is_some_and(|v| v.keys().any(|k| !site_set.contains(k.as_str()))) {
        return Err(AppError::BadRequest("orphan visitor in snapshot".into()));
    }
    let mut pages = HashSet::with_capacity(snap.pages.len());
    for p in &snap.pages {
        if !site_set.contains(p.site_key.as_str())
            || p.pv < 0
            || p.path.contains('\0')
            || keys::split_page_key(&p.page_key) != Some((&p.site_key, &p.path))
            || !pages.insert((p.site_key.as_str(), p.page_key.as_str()))
        {
            return Err(AppError::BadRequest(format!(
                "invalid page in snapshot: {}",
                p.page_key
            )));
        }
    }

    let mut site_days = HashSet::with_capacity(snap.site_daily.len());
    for r in &snap.site_daily {
        if r.pv < 0
            || r.uv < 0
            || !site_set.contains(r.site_key.as_str())
            || !site_days.insert((r.site_key.as_str(), r.day))
        {
            return Err(AppError::BadRequest(format!(
                "invalid or duplicate site_daily: {} {}",
                r.site_key, r.day
            )));
        }
    }
    let mut page_days = HashSet::with_capacity(snap.page_daily.len());
    for r in &snap.page_daily {
        let page = (r.site_key.as_str(), r.page_key.as_str());
        if r.pv < 0 || !pages.contains(&page) || !page_days.insert((page, r.day)) {
            return Err(AppError::BadRequest(format!(
                "invalid or duplicate page_daily: {} {}",
                r.page_key, r.day
            )));
        }
    }
    for s in &snap.sites {
        if let Some(h) = &s.uv_hll {
            let dump = B64
                .decode(h)
                .map_err(|_| AppError::BadRequest(format!("invalid uv_hll for {}", s.site_key)))?;
            validate_hll(st, s, &dump).await?;
        }
    }
    Ok(())
}

#[derive(Serialize)]
pub struct Changes {
    added: usize,
    overwritten: usize,
    removed: usize,
}

#[derive(Serialize)]
pub struct Preview {
    sites: Changes,
    pages: Changes,
    days: usize,
    warnings: Vec<&'static str>,
}

/// Compare against persisted keys only. Both counts use the same PG statement snapshot;
/// an admin preview must never drain the dirty queue to make its estimate more current.
pub async fn preview(
    st: &Store,
    snap: &Snapshot,
    visitors: Option<&HashMap<String, Vec<u64>>>,
) -> AppResult<Preview> {
    validate(st, snap, visitors).await?;
    let sites: Vec<&str> = snap.sites.iter().map(|s| s.site_key.as_str()).collect();
    let owners: Vec<&str> = snap.pages.iter().map(|p| p.site_key.as_str()).collect();
    let pages: Vec<&str> = snap.pages.iter().map(|p| p.page_key.as_str()).collect();
    let (old_sites, same_sites, old_pages, same_pages): (i64, i64, i64, i64) = sqlx::query_as(
        "SELECT * FROM
           (SELECT count(*), count(incoming.site_key) FROM sites
            LEFT JOIN unnest($1::text[]) AS incoming(site_key) USING (site_key)) s
         CROSS JOIN
           (SELECT count(*), count(incoming.page_key) FROM pages
            LEFT JOIN unnest($2::text[], $3::text[]) AS incoming(site_key, page_key)
            USING (site_key, page_key)) p",
    )
    .bind(&sites)
    .bind(&owners)
    .bind(&pages)
    .fetch_one(&st.pg)
    .await?;
    let changes = |incoming: usize, old: i64, same: i64| Changes {
        added: incoming - same as usize,
        overwritten: same as usize,
        removed: (old - same) as usize,
    };
    let days = snap
        .site_daily
        .iter()
        .map(|r| r.day)
        .chain(snap.page_daily.iter().map(|r| r.day))
        .collect::<HashSet<_>>()
        .len();
    let mut warnings = vec!["full_replacement", "persisted_only"];
    if visitors.is_some() {
        warnings.push("legacy_sqlite");
    }
    if sites.is_empty() {
        warnings.push("empty_snapshot");
    }
    if days == 0 {
        warnings.push("no_daily_data");
    }
    Ok(Preview {
        sites: changes(sites.len(), old_sites, same_sites),
        pages: changes(pages.len(), old_pages, same_pages),
        days,
        warnings,
    })
}

/// Replace the whole dataset with `snap`. `visitors` (legacy SQLite hashes) are seeded
/// into each site's HyperLogLog before its base UV is computed, so the displayed UV stays
/// exactly where the old installation left it. Writers must be quiescent throughout.
pub async fn apply(
    st: &Store,
    snap: &Snapshot,
    visitors: Option<&HashMap<String, Vec<u64>>>,
) -> AppResult<ImportCounts> {
    validate(st, snap, visitors).await?;
    flush::flush_dirty(st).await?;
    replace_pg(st, snap).await?;

    st.clear_valkey().await?;
    seed_valkey(st, snap, visitors).await?;

    let mut counts = ImportCounts {
        sites: snap.sites.len(),
        pages: snap.pages.len(),
        visitors: 0,
    };

    // Final UV per site = base + |HLL|.
    let keys_list: Vec<String> = snap.sites.iter().map(|s| s.site_key.clone()).collect();
    let hll_counts = counters::site_hll_counts(st, &keys_list).await?;
    let mut rows = Vec::with_capacity(snap.sites.len());
    for site in &snap.sites {
        let hll_count = hll_counts.get(&site.site_key).copied().unwrap_or(0);
        let (base, uv) = match visitors {
            // SQLite supplies the old total, not an offset. HLL can overestimate it.
            Some(v) if v.contains_key(&site.site_key) => (site.uv_base - hll_count, site.uv_base),
            _ => (site.uv_base, site.uv_with_hll(hll_count)?),
        };
        if base < 0 || base != site.uv_base {
            counters::set_site_uv_base(st, &site.site_key, base).await?;
        }
        // Sum of HLL estimates, not the number of input visitor rows.
        counts.visitors += hll_count as usize;
        rows.push((site.site_key.clone(), site.pv, uv, base));
    }
    pg::upsert_sites(&st.pg, &rows).await?;
    if visitors.is_some_and(|v| !v.is_empty()) {
        flush::snapshot_hlls(st).await?;
    }
    st.origins.clear();
    Ok(counts)
}

/// Check every dump, even for unsigned offsets. EXEC also runs DEL on command errors.
async fn validate_hll(st: &Store, site: &SiteOut, dump: &[u8]) -> AppResult<()> {
    let key = format!(
        "{}:check:{:032x}",
        st.keys.site_uv(&site.site_key),
        rand::random::<u128>()
    );
    let mut con = st.valkey.clone();
    let (_, count, _): ((), i64, ()) = redis::pipe()
        .atomic()
        .cmd("RESTORE")
        .arg(&key)
        .arg(60_000)
        .arg(dump)
        .cmd("PFCOUNT")
        .arg(&key)
        .cmd("DEL")
        .arg(&key)
        .query_async(&mut con)
        .await
        .map_err(|e| {
            if e.clone()
                .into_server_errors()
                .iter()
                .flat_map(|errors| errors.iter())
                .any(|(_, err)| matches!(err.code(), "ERR" | "WRONGTYPE" | "INVALIDOBJ"))
            {
                AppError::BadRequest(format!("invalid uv_hll for {}", site.site_key))
            } else {
                AppError::Valkey(e)
            }
        })?;
    site.uv_with_hll(count)?;
    Ok(())
}

async fn replace_pg(st: &Store, snap: &Snapshot) -> AppResult<()> {
    let mut tx = st.pg.begin().await?;
    for sql in [
        "DELETE FROM page_daily",
        "DELETE FROM site_daily",
        "DELETE FROM pages",
        "DELETE FROM sites",
    ] {
        sqlx::query(sql).execute(&mut *tx).await?;
    }
    if !snap.sites.is_empty() {
        let site_key: Vec<String> = snap.sites.iter().map(|s| s.site_key.clone()).collect();
        let pv: Vec<i64> = snap.sites.iter().map(|s| s.pv).collect();
        let uv_base: Vec<i64> = snap.sites.iter().map(|s| s.uv_base).collect();
        let origin: Vec<Option<String>> = snap
            .sites
            .iter()
            .map(|s| s.allowed_origin.clone())
            .collect();
        let hll: Vec<Option<Vec<u8>>> = snap
            .sites
            .iter()
            .map(|s| s.uv_hll.as_ref().map(|h| B64.decode(h).unwrap_or_default()))
            .collect();
        sqlx::query(
            "INSERT INTO sites (site_key, pv, uv, uv_base, allowed_origin, uv_hll)
             SELECT site_key, pv, GREATEST(uv_base, 0), uv_base, allowed_origin, uv_hll
             FROM UNNEST($1::text[], $2::bigint[], $3::bigint[], $4::text[], $5::bytea[])
             AS t(site_key, pv, uv_base, allowed_origin, uv_hll)",
        )
        .bind(&site_key)
        .bind(&pv)
        .bind(&uv_base)
        .bind(&origin)
        .bind(&hll)
        .execute(&mut *tx)
        .await?;
    }
    if !snap.pages.is_empty() {
        let site: Vec<String> = snap.pages.iter().map(|p| p.site_key.clone()).collect();
        let page_key: Vec<String> = snap.pages.iter().map(|p| p.page_key.clone()).collect();
        let path: Vec<String> = snap.pages.iter().map(|p| p.path.clone()).collect();
        let pv: Vec<i64> = snap.pages.iter().map(|p| p.pv).collect();
        sqlx::query(
            "INSERT INTO pages (site_key, page_key, path, pv)
             SELECT * FROM UNNEST($1::text[], $2::text[], $3::text[], $4::bigint[])",
        )
        .bind(&site)
        .bind(&page_key)
        .bind(&path)
        .bind(&pv)
        .execute(&mut *tx)
        .await?;
    }
    if !snap.site_daily.is_empty() {
        let site: Vec<String> = snap.site_daily.iter().map(|r| r.site_key.clone()).collect();
        let day: Vec<NaiveDate> = snap.site_daily.iter().map(|r| r.day).collect();
        let pv: Vec<i64> = snap.site_daily.iter().map(|r| r.pv).collect();
        let uv: Vec<i64> = snap.site_daily.iter().map(|r| r.uv).collect();
        sqlx::query(
            "INSERT INTO site_daily (site_key, day, pv, uv)
             SELECT * FROM UNNEST($1::text[], $2::date[], $3::bigint[], $4::bigint[])",
        )
        .bind(&site)
        .bind(&day)
        .bind(&pv)
        .bind(&uv)
        .execute(&mut *tx)
        .await?;
    }
    if !snap.page_daily.is_empty() {
        let site: Vec<String> = snap.page_daily.iter().map(|r| r.site_key.clone()).collect();
        let page_key: Vec<String> = snap.page_daily.iter().map(|r| r.page_key.clone()).collect();
        let day: Vec<NaiveDate> = snap.page_daily.iter().map(|r| r.day).collect();
        let pv: Vec<i64> = snap.page_daily.iter().map(|r| r.pv).collect();
        sqlx::query(
            "INSERT INTO page_daily (site_key, page_key, day, pv)
             SELECT * FROM UNNEST($1::text[], $2::text[], $3::date[], $4::bigint[])",
        )
        .bind(&site)
        .bind(&page_key)
        .bind(&day)
        .bind(&pv)
        .execute(&mut *tx)
        .await?;
    }
    // JSON stores daily estimates, not the underlying visitor sets. Never
    // present a partial live HLL as a complete day after a replacement.
    let today = super::analytics::parse_date(&st.today())?;
    let partial = snap
        .site_daily
        .iter()
        .any(|r| r.day == today && (r.pv != 0 || r.uv != 0));
    let from = if partial {
        today + chrono::Duration::days(1)
    } else {
        today
    };
    sqlx::query(
        "INSERT INTO meta (key,value) VALUES ('analytics_hll_from',$1)
                 ON CONFLICT (key) DO UPDATE SET value=excluded.value",
    )
    .bind(from.to_string())
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

async fn seed_valkey(
    st: &Store,
    snap: &Snapshot,
    visitors: Option<&HashMap<String, Vec<u64>>>,
) -> AppResult<()> {
    let ks = &st.keys;
    let today = st.today();
    let today_pv: HashMap<&str, i64> = snap
        .site_daily
        .iter()
        .filter(|r| r.day.to_string() == today)
        .map(|r| (r.site_key.as_str(), r.pv))
        .collect();
    let today_page_pv: HashMap<&str, i64> = snap
        .page_daily
        .iter()
        .filter(|r| r.day.to_string() == today)
        .map(|r| (r.page_key.as_str(), r.pv))
        .collect();

    for chunk in snap.sites.chunks(200) {
        let mut pipe = redis::pipe();
        for site in chunk {
            pipe.cmd("SET").arg(ks.site_pv(&site.site_key)).arg(site.pv);
            // Install a negative offset only after the actual RESTORE and PFCOUNT succeed.
            if site.uv_base >= 0 {
                pipe.cmd("SET")
                    .arg(ks.site_uvb(&site.site_key))
                    .arg(site.uv_base);
            }
            if site.uv_hll.is_none() {
                pipe.cmd("DEL").arg(ks.site_uv(&site.site_key));
            }
            if let Some(pv) = today_pv.get(site.site_key.as_str()) {
                pipe.cmd("SET")
                    .arg(ks.site_day_pv(&site.site_key, &today))
                    .arg(*pv);
            }
        }
        let mut con = st.valkey.clone();
        pipe.query_async::<()>(&mut con).await?;
    }
    for chunk in snap.pages.chunks(200) {
        let mut pipe = redis::pipe();
        for page in chunk {
            pipe.cmd("SET")
                .arg(ks.page_pv(&page.site_key, &page.page_key))
                .arg(page.pv);
            if let Some(pv) = today_page_pv.get(page.page_key.as_str()) {
                pipe.cmd("SET")
                    .arg(ks.page_day_pv(&page.site_key, &page.page_key, &today))
                    .arg(*pv);
            }
        }
        let mut con = st.valkey.clone();
        pipe.query_async::<()>(&mut con).await?;
    }

    // Never report success after losing a site's visitor set, even with a positive offset.
    for site in snap.sites.iter().filter(|s| s.uv_hll.is_some()) {
        let bytes = B64
            .decode(site.uv_hll.as_deref().unwrap_or_default())
            .map_err(|_| AppError::BadRequest(format!("invalid uv_hll for {}", site.site_key)))?;
        let mut con = st.valkey.clone();
        redis::cmd("RESTORE")
            .arg(ks.site_uv(&site.site_key))
            .arg(0i64)
            .arg(bytes.as_slice())
            .query_async::<()>(&mut con)
            .await?;
    }

    if let Some(visitors) = visitors {
        for (site, hashes) in visitors {
            if !snap.sites.iter().any(|s| &s.site_key == site) {
                continue;
            }
            for chunk in hashes.chunks(1000) {
                let args: Vec<String> = chunk.iter().map(|h| h.to_string()).collect();
                let mut con = st.valkey.clone();
                let mut cmd = redis::cmd("PFADD");
                cmd.arg(ks.site_uv(site)).arg(&args);
                cmd.query_async::<i64>(&mut con).await?;
            }
        }
    }
    Ok(())
}

/// Read the whole dataset into a snapshot, pulling live HLLs from Valkey so
/// visitors seen since the last day rollover are preserved.
pub async fn export(st: &Store) -> AppResult<Snapshot> {
    let sites = pg::export_sites(&st.pg).await?;
    let pages = pg::export_pages(&st.pg).await?;
    let site_daily = pg::export_site_daily(&st.pg).await?;
    let page_daily = pg::export_page_daily(&st.pg).await?;

    let mut live_hlls: Vec<Option<Vec<u8>>> = Vec::with_capacity(sites.len());
    for chunk in sites.chunks(200) {
        let mut pipe = redis::pipe();
        for (site_key, ..) in chunk {
            pipe.cmd("DUMP").arg(st.keys.site_uv(site_key));
        }
        let mut con = st.valkey.clone();
        let dumps: Vec<Option<Vec<u8>>> = pipe.query_async(&mut con).await?;
        live_hlls.extend(dumps);
    }

    Ok(Snapshot {
        format: FORMAT.to_string(),
        version: VERSION,
        exported_at: Utc::now(),
        sites: sites
            .into_iter()
            .zip(live_hlls)
            .map(
                |((site_key, pv, uv, uv_base, allowed_origin, pg_hll), live_hll)| {
                    let hll = live_hll.filter(|b| !b.is_empty()).or(pg_hll);
                    let uv_base = if hll.is_some() {
                        uv_base
                    } else {
                        uv_base.max(uv)
                    };
                    SiteOut {
                        site_key,
                        pv,
                        uv_base,
                        allowed_origin,
                        uv_hll: hll.map(|b| B64.encode(b)),
                    }
                },
            )
            .collect(),
        pages: pages
            .into_iter()
            .map(|(site_key, page_key, path, pv)| PageOut {
                site_key,
                page_key,
                path,
                pv,
            })
            .collect(),
        site_daily: site_daily
            .into_iter()
            .map(|(site_key, day, pv, uv)| SiteDailyOut {
                site_key,
                day,
                pv,
                uv,
            })
            .collect(),
        page_daily: page_daily
            .into_iter()
            .map(|(site_key, page_key, day, pv)| PageDailyOut {
                site_key,
                page_key,
                day,
                pv,
            })
            .collect(),
    })
}

/// Turn a legacy SQLite dump into a snapshot plus its visitor hashes.
pub fn from_sqlite(data: SqliteData) -> (Snapshot, HashMap<String, Vec<u64>>) {
    let mut sites: Vec<SiteOut> = data
        .sites
        .iter()
        .map(|(key, pv, uv)| SiteOut {
            site_key: key.clone(),
            pv: *pv,
            uv_base: *uv,
            allowed_origin: None,
            uv_hll: None,
        })
        .collect();
    // Pages whose site row went missing get an empty site row so the FK holds.
    let mut known: HashSet<String> = sites.iter().map(|s| s.site_key.clone()).collect();
    for (site, _, _, _) in &data.pages {
        if known.insert(site.clone()) {
            sites.push(SiteOut {
                site_key: site.clone(),
                pv: 0,
                uv_base: 0,
                allowed_origin: None,
                uv_hll: None,
            });
        }
    }
    let snap = Snapshot {
        format: FORMAT.to_string(),
        version: VERSION,
        exported_at: Utc::now(),
        sites,
        pages: data
            .pages
            .iter()
            .map(|(site, page_key, path, pv)| PageOut {
                site_key: site.clone(),
                page_key: page_key.clone(),
                path: path.clone(),
                pv: *pv,
            })
            .collect(),
        site_daily: Vec::new(),
        page_daily: Vec::new(),
    };
    (snap, data.visitors)
}

/// What `read_sqlite` extracts from a legacy `data.db`.
#[derive(Debug, Default)]
pub struct SqliteData {
    /// site_key, pv, uv
    pub sites: Vec<(String, i64, i64)>,
    /// site_key, page_key, path, pv
    pub pages: Vec<(String, String, String, i64)>,
    pub visitors: HashMap<String, Vec<u64>>,
}

/// Read a legacy SQLite `data.db` (the storage format before 0.3).
pub fn read_sqlite(path: &str, skip_visitors: bool) -> Result<SqliteData, String> {
    read_legacy(path, skip_visitors, false)
}

/// An automatic handoff must not silently skip or clamp legacy data.
pub(super) fn read_cutover(path: &str) -> Result<SqliteData, String> {
    read_legacy(path, false, true)
}

fn read_legacy(path: &str, skip_visitors: bool, strict: bool) -> Result<SqliteData, String> {
    use rusqlite::OpenFlags;

    let conn = rusqlite::Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| format!("无法打开 data.db: {e}"))?;
    read_rows(&conn, skip_visitors, strict)
}

/// Read an uploaded, standalone data.db without creating shared temp files or sidecars.
pub(crate) fn read_upload(mut data: Vec<u8>) -> Result<SqliteData, String> {
    use rusqlite::ffi;
    if data.len() < 100 {
        return Err("invalid SQLite header".into());
    }
    // SQLite's in-memory VFS cannot read WAL mode. Use only the uploaded main
    // file's checkpoint, just like a standalone copy opened without its WAL.
    if data[18..20] == [2, 2] {
        data[18..20].fill(1);
    }
    let conn = rusqlite::Connection::open_in_memory().map_err(|e| e.to_string())?;
    let len = data.len() as i64;
    // SAFETY: bundled SQLite borrows this buffer read-only (no FREEONCLOSE).
    // The Vec stays alive and untouched until conn and all statements drop.
    let rc = unsafe {
        ffi::sqlite3_deserialize(
            conn.handle(),
            c"main".as_ptr(),
            data.as_mut_ptr(),
            len,
            len,
            ffi::SQLITE_DESERIALIZE_READONLY,
        )
    };
    if rc != ffi::SQLITE_OK {
        return Err("invalid SQLite database".into());
    }
    conn.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY;")
        .map_err(|e| e.to_string())?;
    read_rows(&conn, false, true)
}

fn read_rows(
    conn: &rusqlite::Connection,
    skip_visitors: bool,
    strict: bool,
) -> Result<SqliteData, String> {
    conn.pragma_update(None, "query_only", true)
        .map_err(|e| e.to_string())?;

    let has: i64 = conn
        .query_row(
            "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'sites'",
            [],
            |r| r.get(0),
        )
        .map_err(|_| "不是 busuanzi 的 data.db".to_string())?;
    if has == 0 {
        return Err("不是 busuanzi 的 data.db：缺少 sites 表".to_string());
    }

    let mut out = SqliteData::default();
    let mut stmt = conn
        .prepare("SELECT key, pv, uv FROM sites")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)?,
            ))
        })
        .map_err(|e| e.to_string())?;
    for row in rows {
        let (key, pv, uv) = row.map_err(|e| e.to_string())?;
        if strict && (!keys::valid_site_key(&key) || pv < 0 || uv < 0) {
            return Err("invalid site in cutover snapshot".into());
        }
        if keys::valid_site_key(&key) {
            out.sites.push((key, pv.max(0), uv.max(0)));
        } else {
            tracing::warn!("skipping invalid site key {key:?}");
        }
    }

    let known: HashSet<String> = out.sites.iter().map(|(k, _, _)| k.clone()).collect();
    let mut stmt = conn
        .prepare("SELECT key, pv FROM pages")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        })
        .map_err(|e| e.to_string())?;
    for row in rows {
        let (key, pv) = row.map_err(|e| e.to_string())?;
        match keys::split_page_key(&key) {
            Some((site, path)) if known.contains(site) && (!strict || pv >= 0) => {
                let (site, path) = (site.to_string(), path.to_string());
                out.pages.push((site, key, path, pv.max(0)));
            }
            _ if strict => return Err("invalid or orphan page in cutover snapshot".into()),
            _ => {}
        }
    }

    if !skip_visitors {
        let mut stmt = conn
            .prepare("SELECT site_key, hash FROM visitors")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
            })
            .map_err(|e| e.to_string())?;
        for row in rows {
            let (site, hash) = row.map_err(|e| e.to_string())?;
            if known.contains(&site) {
                out.visitors.entry(site).or_default().push(hash as u64);
            } else if strict {
                return Err("orphan visitor in cutover snapshot".into());
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshot_roundtrips() {
        let snap = Snapshot {
            format: FORMAT.into(),
            version: 3,
            exported_at: Utc::now(),
            sites: vec![SiteOut {
                site_key: "a.com".into(),
                pv: 5,
                uv_base: 2,
                allowed_origin: None,
                uv_hll: Some(B64.encode([1, 2, 3])),
            }],
            pages: vec![],
            site_daily: vec![],
            page_daily: vec![],
        };
        let json = serde_json::to_string(&snap).unwrap();
        let back: Snapshot = serde_json::from_str(&json).unwrap();
        assert_eq!(back.sites[0].pv, 5);
        assert_eq!(
            back.sites[0].uv_hll.as_deref(),
            Some(B64.encode([1, 2, 3]).as_str())
        );
        // Older snapshots without the daily arrays still load.
        let old = r#"{"format":"busuanzi-rs","version":3,"exported_at":"2026-01-01T00:00:00Z","sites":[],"pages":[]}"#;
        assert!(serde_json::from_str::<Snapshot>(old).is_ok());
    }
}
