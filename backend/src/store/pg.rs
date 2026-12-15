//! PostgreSQL queries. Rows are plain tuples (the sqlx derive feature is not enabled).

use chrono::{DateTime, NaiveDate, Utc};
use sqlx::PgPool;

pub const LAST_ROLLOVER: &str = "last_rollover_day";

/// site_key, pv, uv, uv_base, allowed_origin, uv_hll
pub type SiteRow = (String, i64, i64, i64, Option<String>, Option<Vec<u8>>);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SiteSort {
    Pv,
    Uv,
    Pages,
    Key,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PageSort {
    Pv,
    Path,
    Key,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SortOrder {
    Asc,
    Desc,
}

pub struct SiteList {
    pub site_key: String,
    pub site_pv: i64,
    pub site_uv: i64,
    pub page_count: i64,
    pub allowed_origin: Option<String>,
}

pub struct PageRow {
    pub site_key: String,
    pub page_key: String,
    pub path: String,
    pub pv: i64,
}

pub async fn list_sites(
    pool: &PgPool,
    cursor: i64,
    count: i64,
) -> Result<Vec<SiteList>, sqlx::Error> {
    list_sites_filtered(pool, None, SiteSort::Pv, SortOrder::Desc, cursor, count).await
}

pub async fn list_sites_filtered(
    pool: &PgPool,
    search: Option<&str>,
    sort: SiteSort,
    order: SortOrder,
    cursor: i64,
    count: i64,
) -> Result<Vec<SiteList>, sqlx::Error> {
    let sql: &'static str = match (sort, order) {
        (SiteSort::Pv, SortOrder::Desc) => {
            "SELECT s.site_key, s.pv, s.uv,
                    (SELECT count(*) FROM pages p WHERE p.site_key = s.site_key)::bigint AS page_count,
                    s.allowed_origin
             FROM sites s
             WHERE ($1::text IS NULL OR strpos(lower(s.site_key), lower($1)) > 0)
             ORDER BY s.pv DESC, s.site_key ASC LIMIT $2 OFFSET $3"
        }
        (SiteSort::Pv, SortOrder::Asc) => {
            "SELECT s.site_key, s.pv, s.uv,
                    (SELECT count(*) FROM pages p WHERE p.site_key = s.site_key)::bigint AS page_count,
                    s.allowed_origin
             FROM sites s
             WHERE ($1::text IS NULL OR strpos(lower(s.site_key), lower($1)) > 0)
             ORDER BY s.pv ASC, s.site_key ASC LIMIT $2 OFFSET $3"
        }
        (SiteSort::Uv, SortOrder::Desc) => {
            "SELECT s.site_key, s.pv, s.uv,
                    (SELECT count(*) FROM pages p WHERE p.site_key = s.site_key)::bigint AS page_count,
                    s.allowed_origin
             FROM sites s
             WHERE ($1::text IS NULL OR strpos(lower(s.site_key), lower($1)) > 0)
             ORDER BY s.uv DESC, s.site_key ASC LIMIT $2 OFFSET $3"
        }
        (SiteSort::Uv, SortOrder::Asc) => {
            "SELECT s.site_key, s.pv, s.uv,
                    (SELECT count(*) FROM pages p WHERE p.site_key = s.site_key)::bigint AS page_count,
                    s.allowed_origin
             FROM sites s
             WHERE ($1::text IS NULL OR strpos(lower(s.site_key), lower($1)) > 0)
             ORDER BY s.uv ASC, s.site_key ASC LIMIT $2 OFFSET $3"
        }
        (SiteSort::Pages, SortOrder::Desc) => {
            "SELECT s.site_key, s.pv, s.uv,
                    (SELECT count(*) FROM pages p WHERE p.site_key = s.site_key)::bigint AS page_count,
                    s.allowed_origin
             FROM sites s
             WHERE ($1::text IS NULL OR strpos(lower(s.site_key), lower($1)) > 0)
             ORDER BY page_count DESC, s.site_key ASC LIMIT $2 OFFSET $3"
        }
        (SiteSort::Pages, SortOrder::Asc) => {
            "SELECT s.site_key, s.pv, s.uv,
                    (SELECT count(*) FROM pages p WHERE p.site_key = s.site_key)::bigint AS page_count,
                    s.allowed_origin
             FROM sites s
             WHERE ($1::text IS NULL OR strpos(lower(s.site_key), lower($1)) > 0)
             ORDER BY page_count ASC, s.site_key ASC LIMIT $2 OFFSET $3"
        }
        (SiteSort::Key, SortOrder::Desc) => {
            "SELECT s.site_key, s.pv, s.uv,
                    (SELECT count(*) FROM pages p WHERE p.site_key = s.site_key)::bigint AS page_count,
                    s.allowed_origin
             FROM sites s
             WHERE ($1::text IS NULL OR strpos(lower(s.site_key), lower($1)) > 0)
             ORDER BY s.site_key DESC LIMIT $2 OFFSET $3"
        }
        (SiteSort::Key, SortOrder::Asc) => {
            "SELECT s.site_key, s.pv, s.uv,
                    (SELECT count(*) FROM pages p WHERE p.site_key = s.site_key)::bigint AS page_count,
                    s.allowed_origin
             FROM sites s
             WHERE ($1::text IS NULL OR strpos(lower(s.site_key), lower($1)) > 0)
             ORDER BY s.site_key ASC LIMIT $2 OFFSET $3"
        }
    };
    let rows: Vec<(String, i64, i64, i64, Option<String>)> = sqlx::query_as(sql)
        .bind(search)
        .bind(count)
        .bind(cursor)
        .fetch_all(pool)
        .await?;
    Ok(rows
        .into_iter()
        .map(
            |(site_key, site_pv, site_uv, page_count, allowed_origin)| SiteList {
                site_key,
                site_pv,
                site_uv,
                page_count,
                allowed_origin,
            },
        )
        .collect())
}

pub async fn count_sites(pool: &PgPool) -> Result<i64, sqlx::Error> {
    count_sites_filtered(pool, None).await
}

pub async fn count_sites_filtered(pool: &PgPool, search: Option<&str>) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT count(*) FROM sites s
         WHERE ($1::text IS NULL OR strpos(lower(s.site_key), lower($1)) > 0)",
    )
    .bind(search)
    .fetch_one(pool)
    .await
}

pub async fn create_site(
    pool: &PgPool,
    site_key: &str,
    allowed_origin: Option<&str>,
) -> Result<bool, sqlx::Error> {
    let res = sqlx::query(
        "INSERT INTO sites (site_key, pv, uv, uv_base, allowed_origin)
         VALUES ($1, 0, 0, 0, NULLIF($2, ''))
         ON CONFLICT (site_key) DO NOTHING",
    )
    .bind(site_key)
    .bind(allowed_origin.unwrap_or(""))
    .execute(pool)
    .await?;
    Ok(res.rows_affected() > 0)
}

pub async fn list_pages(
    pool: &PgPool,
    site: &str,
    cursor: i64,
    count: i64,
) -> Result<Vec<PageRow>, sqlx::Error> {
    list_pages_filtered(
        pool,
        site,
        None,
        PageSort::Pv,
        SortOrder::Desc,
        cursor,
        count,
    )
    .await
}

pub async fn list_pages_filtered(
    pool: &PgPool,
    site_key: &str,
    search: Option<&str>,
    sort: PageSort,
    order: SortOrder,
    cursor: i64,
    count: i64,
) -> Result<Vec<PageRow>, sqlx::Error> {
    let sql: &'static str = match (sort, order) {
        (PageSort::Pv, SortOrder::Desc) => {
            "SELECT site_key, page_key, path, pv FROM pages
             WHERE site_key = $1
               AND ($2::text IS NULL OR strpos(lower(path), lower($2)) > 0 OR strpos(lower(page_key), lower($2)) > 0)
             ORDER BY pv DESC, page_key ASC LIMIT $3 OFFSET $4"
        }
        (PageSort::Pv, SortOrder::Asc) => {
            "SELECT site_key, page_key, path, pv FROM pages
             WHERE site_key = $1
               AND ($2::text IS NULL OR strpos(lower(path), lower($2)) > 0 OR strpos(lower(page_key), lower($2)) > 0)
             ORDER BY pv ASC, page_key ASC LIMIT $3 OFFSET $4"
        }
        (PageSort::Path, SortOrder::Desc) => {
            "SELECT site_key, page_key, path, pv FROM pages
             WHERE site_key = $1
               AND ($2::text IS NULL OR strpos(lower(path), lower($2)) > 0 OR strpos(lower(page_key), lower($2)) > 0)
             ORDER BY path DESC, page_key ASC LIMIT $3 OFFSET $4"
        }
        (PageSort::Path, SortOrder::Asc) => {
            "SELECT site_key, page_key, path, pv FROM pages
             WHERE site_key = $1
               AND ($2::text IS NULL OR strpos(lower(path), lower($2)) > 0 OR strpos(lower(page_key), lower($2)) > 0)
             ORDER BY path ASC, page_key ASC LIMIT $3 OFFSET $4"
        }
        (PageSort::Key, SortOrder::Desc) => {
            "SELECT site_key, page_key, path, pv FROM pages
             WHERE site_key = $1
               AND ($2::text IS NULL OR strpos(lower(path), lower($2)) > 0 OR strpos(lower(page_key), lower($2)) > 0)
             ORDER BY page_key DESC LIMIT $3 OFFSET $4"
        }
        (PageSort::Key, SortOrder::Asc) => {
            "SELECT site_key, page_key, path, pv FROM pages
             WHERE site_key = $1
               AND ($2::text IS NULL OR strpos(lower(path), lower($2)) > 0 OR strpos(lower(page_key), lower($2)) > 0)
             ORDER BY page_key ASC LIMIT $3 OFFSET $4"
        }
    };
    let rows: Vec<(String, String, String, i64)> = sqlx::query_as(sql)
        .bind(site_key)
        .bind(search)
        .bind(count)
        .bind(cursor)
        .fetch_all(pool)
        .await?;
    Ok(rows
        .into_iter()
        .map(|(site_key, page_key, path, pv)| PageRow {
            site_key,
            page_key,
            path,
            pv,
        })
        .collect())
}

pub async fn count_pages_filtered(
    pool: &PgPool,
    site_key: &str,
    search: Option<&str>,
) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT count(*) FROM pages
         WHERE site_key = $1
           AND ($2::text IS NULL OR strpos(lower(path), lower($2)) > 0 OR strpos(lower(page_key), lower($2)) > 0)",
    )
    .bind(site_key)
    .bind(search)
    .fetch_one(pool)
    .await
}

pub async fn count_pages(pool: &PgPool, site: Option<&str>) -> Result<i64, sqlx::Error> {
    match site {
        Some(site) => {
            sqlx::query_scalar("SELECT count(*) FROM pages WHERE site_key = $1")
                .bind(site)
                .fetch_one(pool)
                .await
        }
        None => {
            sqlx::query_scalar("SELECT count(*) FROM pages")
                .fetch_one(pool)
                .await
        }
    }
}

/// total_sites, total_pages, total_site_pv, total_site_uv
pub async fn stats(pool: &PgPool) -> Result<(i64, i64, i64, i64), sqlx::Error> {
    sqlx::query_as(
        "SELECT (SELECT count(*) FROM sites)::bigint,
                (SELECT count(*) FROM pages)::bigint,
                COALESCE((SELECT sum(pv) FROM sites), 0)::bigint,
                COALESCE((SELECT sum(uv) FROM sites), 0)::bigint",
    )
    .fetch_one(pool)
    .await
}

/// day, pv, uv
pub async fn daily_totals(
    pool: &PgPool,
    since: NaiveDate,
) -> Result<Vec<(NaiveDate, i64, i64)>, sqlx::Error> {
    sqlx::query_as(
        "SELECT day, sum(pv)::bigint, sum(uv)::bigint FROM site_daily
         WHERE day >= $1 GROUP BY day ORDER BY day",
    )
    .bind(since)
    .fetch_all(pool)
    .await
}

/// day, pv, uv
pub async fn daily_site<'e>(
    pool: impl sqlx::Executor<'e, Database = sqlx::Postgres>,
    site: &str,
    since: NaiveDate,
) -> Result<Vec<(NaiveDate, i64, i64)>, sqlx::Error> {
    sqlx::query_as(
        "SELECT day, pv, uv FROM site_daily WHERE site_key = $1 AND day >= $2 ORDER BY day",
    )
    .bind(site)
    .bind(since)
    .fetch_all(pool)
    .await
}

/// day, pv
pub async fn daily_page(
    pool: &PgPool,
    page_key: &str,
    since: NaiveDate,
) -> Result<Vec<(NaiveDate, i64)>, sqlx::Error> {
    sqlx::query_as("SELECT day, pv FROM page_daily WHERE page_key = $1 AND day >= $2 ORDER BY day")
        .bind(page_key)
        .bind(since)
        .fetch_all(pool)
        .await
}

/// site_key, day (None when a top site has no daily rows in range), pv
pub async fn top_sites_daily(
    pool: &PgPool,
    since: NaiveDate,
    limit: i64,
) -> Result<Vec<(String, Option<NaiveDate>, i64)>, sqlx::Error> {
    sqlx::query_as(
        "WITH top AS (
             SELECT site_key, pv FROM sites ORDER BY pv DESC, site_key ASC LIMIT $2
         )
         SELECT t.site_key, d.day, COALESCE(d.pv, 0)::bigint
         FROM top t
         LEFT JOIN site_daily d ON d.site_key = t.site_key AND d.day >= $1
         ORDER BY t.pv DESC, t.site_key ASC, d.day ASC",
    )
    .bind(since)
    .bind(limit)
    .fetch_all(pool)
    .await
}

/// id, ts, action, detail, ip
pub type LogRow = (i64, DateTime<Utc>, String, String, String);

pub async fn logs(pool: &PgPool, page: i64, size: i64) -> Result<(Vec<LogRow>, i64), sqlx::Error> {
    let (total, rows) = logs_filtered(pool, page, size, None, None).await?;
    Ok((rows, total))
}

pub async fn logs_filtered(
    pool: &PgPool,
    page: i64,
    size: i64,
    action: Option<&str>,
    search: Option<&str>,
) -> Result<(i64, Vec<LogRow>), sqlx::Error> {
    let offset = (page - 1).max(0) * size;
    let total: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM operation_logs
         WHERE ($1::text IS NULL OR action = $1)
           AND ($2::text IS NULL
                OR strpos(lower(detail), lower($2)) > 0
                OR strpos(lower(ip), lower($2)) > 0
                OR strpos(lower(action), lower($2)) > 0)",
    )
    .bind(action)
    .bind(search)
    .fetch_one(pool)
    .await?;
    let rows = sqlx::query_as::<_, LogRow>(
        "SELECT id, ts, action, detail, ip FROM operation_logs
         WHERE ($1::text IS NULL OR action = $1)
           AND ($2::text IS NULL
                OR strpos(lower(detail), lower($2)) > 0
                OR strpos(lower(ip), lower($2)) > 0
                OR strpos(lower(action), lower($2)) > 0)
         ORDER BY ts DESC, id DESC LIMIT $3 OFFSET $4",
    )
    .bind(action)
    .bind(search)
    .bind(size)
    .bind(offset)
    .fetch_all(pool)
    .await?;
    Ok((total, rows))
}

pub async fn log_actions(pool: &PgPool) -> Result<Vec<String>, sqlx::Error> {
    sqlx::query_scalar("SELECT DISTINCT action FROM operation_logs ORDER BY action")
        .fetch_all(pool)
        .await
}

/// site_key, pv, uv, page_count, allowed_origin, created_at
pub type CsvSiteRow = (String, i64, i64, i64, Option<String>, DateTime<Utc>);

pub async fn list_all_sites_for_csv(pool: &PgPool) -> Result<Vec<CsvSiteRow>, sqlx::Error> {
    sqlx::query_as(
        "SELECT s.site_key, s.pv, s.uv,
                (SELECT count(*) FROM pages p WHERE p.site_key = s.site_key)::bigint AS page_count,
                s.allowed_origin, s.created_at
         FROM sites s
         ORDER BY s.pv DESC, s.site_key ASC",
    )
    .fetch_all(pool)
    .await
}

/// page_key, path, pv
pub async fn list_site_pages_for_csv(
    pool: &PgPool,
    site_key: &str,
) -> Result<Vec<(String, String, i64)>, sqlx::Error> {
    sqlx::query_as(
        "SELECT page_key, path, pv FROM pages WHERE site_key = $1 ORDER BY pv DESC, page_key ASC",
    )
    .bind(site_key)
    .fetch_all(pool)
    .await
}

pub async fn insert_log(
    pool: &PgPool,
    action: &str,
    detail: &str,
    ip: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO operation_logs (action, detail, ip) VALUES ($1, $2, $3)")
        .bind(action)
        .bind(detail)
        .bind(ip)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn prune_logs(pool: &PgPool, days: i64) -> Result<u64, sqlx::Error> {
    let cutoff = Utc::now() - chrono::Duration::days(days);
    let done = sqlx::query("DELETE FROM operation_logs WHERE legacy_id IS NULL AND ts < $1")
        .bind(cutoff)
        .execute(pool)
        .await?;
    Ok(done.rows_affected())
}

pub async fn get_site(pool: &PgPool, key: &str) -> Result<Option<SiteRow>, sqlx::Error> {
    sqlx::query_as::<_, SiteRow>(
        "SELECT site_key, pv, uv, uv_base, allowed_origin, uv_hll FROM sites WHERE site_key = $1",
    )
    .bind(key)
    .fetch_optional(pool)
    .await
}

pub async fn set_origin(pool: &PgPool, key: &str, origin: Option<&str>) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO sites (site_key, allowed_origin) VALUES ($1, NULLIF($2, ''))
         ON CONFLICT (site_key) DO UPDATE SET allowed_origin = NULLIF($2, '')",
    )
    .bind(key)
    .bind(origin.unwrap_or(""))
    .execute(pool)
    .await?;
    Ok(())
}

/// rows: site_key, pv, uv, uv_base
pub async fn upsert_sites(
    pool: &PgPool,
    rows: &[(String, i64, i64, i64)],
) -> Result<(), sqlx::Error> {
    if rows.is_empty() {
        return Ok(());
    }
    let keys: Vec<String> = rows.iter().map(|r| r.0.clone()).collect();
    let pv: Vec<i64> = rows.iter().map(|r| r.1).collect();
    let uv: Vec<i64> = rows.iter().map(|r| r.2).collect();
    let uv_base: Vec<i64> = rows.iter().map(|r| r.3).collect();
    sqlx::query(
        "INSERT INTO sites (site_key, pv, uv, uv_base)
         SELECT * FROM UNNEST($1::text[], $2::bigint[], $3::bigint[], $4::bigint[])
         ON CONFLICT (site_key) DO UPDATE SET pv = EXCLUDED.pv, uv = EXCLUDED.uv, uv_base = EXCLUDED.uv_base",
    )
    .bind(&keys)
    .bind(&pv)
    .bind(&uv)
    .bind(&uv_base)
    .execute(pool)
    .await?;
    Ok(())
}

/// rows: site_key, day, pv, uv
pub async fn upsert_site_daily(
    pool: &PgPool,
    rows: &[(String, NaiveDate, i64, i64)],
) -> Result<(), sqlx::Error> {
    if rows.is_empty() {
        return Ok(());
    }
    let keys: Vec<String> = rows.iter().map(|r| r.0.clone()).collect();
    let days: Vec<NaiveDate> = rows.iter().map(|r| r.1).collect();
    let pv: Vec<i64> = rows.iter().map(|r| r.2).collect();
    let uv: Vec<i64> = rows.iter().map(|r| r.3).collect();
    sqlx::query(
        "INSERT INTO site_daily (site_key, day, pv, uv)
         SELECT * FROM UNNEST($1::text[], $2::date[], $3::bigint[], $4::bigint[])
         ON CONFLICT (site_key, day) DO UPDATE SET pv = EXCLUDED.pv, uv = EXCLUDED.uv",
    )
    .bind(&keys)
    .bind(&days)
    .bind(&pv)
    .bind(&uv)
    .execute(pool)
    .await?;
    Ok(())
}

/// rows: site_key, page_key, path, pv
pub async fn upsert_pages(
    pool: &PgPool,
    rows: &[(String, String, String, i64)],
) -> Result<(), sqlx::Error> {
    if rows.is_empty() {
        return Ok(());
    }
    let sites: Vec<String> = rows.iter().map(|r| r.0.clone()).collect();
    let page_keys: Vec<String> = rows.iter().map(|r| r.1.clone()).collect();
    let paths: Vec<String> = rows.iter().map(|r| r.2.clone()).collect();
    let pv: Vec<i64> = rows.iter().map(|r| r.3).collect();
    sqlx::query(
        "INSERT INTO pages (site_key, page_key, path, pv)
         SELECT * FROM UNNEST($1::text[], $2::text[], $3::text[], $4::bigint[])
         ON CONFLICT (site_key, page_key) DO UPDATE SET pv = EXCLUDED.pv",
    )
    .bind(&sites)
    .bind(&page_keys)
    .bind(&paths)
    .bind(&pv)
    .execute(pool)
    .await?;
    Ok(())
}

/// rows: site_key, page_key, day, pv
pub async fn upsert_page_daily(
    pool: &PgPool,
    rows: &[(String, String, NaiveDate, i64)],
) -> Result<(), sqlx::Error> {
    if rows.is_empty() {
        return Ok(());
    }
    let sites: Vec<String> = rows.iter().map(|r| r.0.clone()).collect();
    let page_keys: Vec<String> = rows.iter().map(|r| r.1.clone()).collect();
    let days: Vec<NaiveDate> = rows.iter().map(|r| r.2).collect();
    let pv: Vec<i64> = rows.iter().map(|r| r.3).collect();
    sqlx::query(
        "INSERT INTO page_daily (site_key, page_key, day, pv)
         SELECT * FROM UNNEST($1::text[], $2::text[], $3::date[], $4::bigint[])
         ON CONFLICT (site_key, page_key, day) DO UPDATE SET pv = EXCLUDED.pv",
    )
    .bind(&sites)
    .bind(&page_keys)
    .bind(&days)
    .bind(&pv)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn sites_by_keys(pool: &PgPool, keys: &[String]) -> Result<Vec<SiteRow>, sqlx::Error> {
    if keys.is_empty() {
        return Ok(Vec::new());
    }
    sqlx::query_as::<_, SiteRow>(
        "SELECT site_key, pv, uv, uv_base, allowed_origin, uv_hll FROM sites WHERE site_key = ANY($1)",
    )
    .bind(keys.to_vec())
    .fetch_all(pool)
    .await
}

/// site_key, page_key, pv
pub async fn pages_by_keys(
    pool: &PgPool,
    page_keys: &[String],
) -> Result<Vec<(String, String, i64)>, sqlx::Error> {
    if page_keys.is_empty() {
        return Ok(Vec::new());
    }
    sqlx::query_as::<_, (String, String, i64)>(
        "SELECT site_key, page_key, pv FROM pages WHERE page_key = ANY($1)",
    )
    .bind(page_keys.to_vec())
    .fetch_all(pool)
    .await
}

/// site_key, day, pv, uv
pub async fn site_daily_by(
    pool: &PgPool,
    site_keys: &[String],
    days: &[NaiveDate],
) -> Result<Vec<(String, NaiveDate, i64, i64)>, sqlx::Error> {
    if site_keys.is_empty() || days.is_empty() {
        return Ok(Vec::new());
    }
    sqlx::query_as::<_, (String, NaiveDate, i64, i64)>(
        "SELECT site_key, day, pv, uv FROM site_daily WHERE site_key = ANY($1) AND day = ANY($2)",
    )
    .bind(site_keys.to_vec())
    .bind(days.to_vec())
    .fetch_all(pool)
    .await
}

/// page_key, day, pv
pub async fn page_daily_by(
    pool: &PgPool,
    page_keys: &[String],
    days: &[NaiveDate],
) -> Result<Vec<(String, NaiveDate, i64)>, sqlx::Error> {
    if page_keys.is_empty() || days.is_empty() {
        return Ok(Vec::new());
    }
    sqlx::query_as::<_, (String, NaiveDate, i64)>(
        "SELECT page_key, day, pv FROM page_daily WHERE page_key = ANY($1) AND day = ANY($2)",
    )
    .bind(page_keys.to_vec())
    .bind(days.to_vec())
    .fetch_all(pool)
    .await
}

pub async fn all_site_keys(pool: &PgPool) -> Result<Vec<String>, sqlx::Error> {
    sqlx::query_scalar("SELECT site_key FROM sites ORDER BY site_key")
        .fetch_all(pool)
        .await
}

pub async fn all_page_keys(pool: &PgPool) -> Result<Vec<(String, String)>, sqlx::Error> {
    sqlx::query_as("SELECT site_key, page_key FROM pages ORDER BY site_key, page_key")
        .fetch_all(pool)
        .await
}

pub async fn site_page_keys(pool: &PgPool, site: &str) -> Result<Vec<String>, sqlx::Error> {
    // Ordered on purpose: without it the planner may pick a bitmap scan whose row order
    // depends on dead tuple versions (i.e. on physical heap layout), not on page_key.
    sqlx::query_scalar("SELECT page_key FROM pages WHERE site_key = $1 ORDER BY page_key")
        .bind(site)
        .fetch_all(pool)
        .await
}

/// Deletes a site with its pages and aggregates. Returns the number of site rows removed.
pub async fn delete_site(pool: &PgPool, key: &str) -> Result<u64, sqlx::Error> {
    let mut tx = pool.begin().await?;
    sqlx::query("DELETE FROM page_daily WHERE site_key = $1")
        .bind(key)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM site_daily WHERE site_key = $1")
        .bind(key)
        .execute(&mut *tx)
        .await?;
    let done = sqlx::query("DELETE FROM sites WHERE site_key = $1")
        .bind(key)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(done.rows_affected())
}

/// Deletes one page and its aggregates. Returns the number of page rows removed.
pub async fn delete_page(pool: &PgPool, site: &str, page_key: &str) -> Result<u64, sqlx::Error> {
    let mut tx = pool.begin().await?;
    sqlx::query("DELETE FROM page_daily WHERE site_key = $1 AND page_key = $2")
        .bind(site)
        .bind(page_key)
        .execute(&mut *tx)
        .await?;
    let done = sqlx::query("DELETE FROM pages WHERE site_key = $1 AND page_key = $2")
        .bind(site)
        .bind(page_key)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(done.rows_affected())
}

/// Moves a site and everything under it to a new key. `pages.site_key` follows through the
/// foreign key's ON UPDATE CASCADE; page keys are rewritten by prefix.
pub async fn rename_site(pool: &PgPool, old: &str, new: &str) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin().await?;
    sqlx::query("UPDATE sites SET site_key = $2 WHERE site_key = $1")
        .bind(old)
        .bind(new)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "UPDATE pages SET page_key = $2 || substr(page_key, length($1) + 1) \
         WHERE site_key = $2 AND page_key LIKE $1 || ':%'",
    )
    .bind(old)
    .bind(new)
    .execute(&mut *tx)
    .await?;
    sqlx::query("UPDATE site_daily SET site_key = $2 WHERE site_key = $1")
        .bind(old)
        .bind(new)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "UPDATE page_daily SET site_key = $2, page_key = $2 || substr(page_key, length($1) + 1) \
         WHERE site_key = $1",
    )
    .bind(old)
    .bind(new)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Folds `source` into `target`: page and daily numbers are summed (daily UV takes the max),
/// then the source rows are removed. The target's own totals are left to the next flush.
pub async fn merge_site(pool: &PgPool, source: &str, target: &str) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin().await?;
    sqlx::query(
        "INSERT INTO sites (site_key, pv, uv, uv_base, created_at) VALUES ($1, 0, 0, 0, now()) \
         ON CONFLICT (site_key) DO NOTHING",
    )
    .bind(target)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO pages (site_key, page_key, path, pv) \
         SELECT $2, $2 || substr(page_key, length($1) + 1), path, pv FROM pages WHERE site_key = $1 \
         ON CONFLICT (site_key, page_key) DO UPDATE SET pv = pages.pv + EXCLUDED.pv",
    )
    .bind(source)
    .bind(target)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO site_daily (site_key, day, pv, uv) \
         SELECT $2, day, pv, uv FROM site_daily WHERE site_key = $1 \
         ON CONFLICT (site_key, day) DO UPDATE SET pv = site_daily.pv + EXCLUDED.pv, uv = GREATEST(site_daily.uv, EXCLUDED.uv), uv_hll = NULL, uv_hll_pv = NULL",
    )
    .bind(source)
    .bind(target)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO page_daily (site_key, page_key, day, pv) \
         SELECT $2, $2 || substr(page_key, length($1) + 1), day, pv FROM page_daily WHERE site_key = $1 \
         ON CONFLICT (site_key, page_key, day) DO UPDATE SET pv = page_daily.pv + EXCLUDED.pv",
    )
    .bind(source)
    .bind(target)
    .execute(&mut *tx)
    .await?;
    for sql in [
        "DELETE FROM page_daily WHERE site_key = $1",
        "DELETE FROM site_daily WHERE site_key = $1",
        "DELETE FROM pages WHERE site_key = $1",
        "DELETE FROM sites WHERE site_key = $1",
    ] {
        sqlx::query(sql).bind(source).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Sets the page views of a site (creating the row when needed).
pub async fn set_site_pv(pool: &PgPool, key: &str, pv: i64) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO sites (site_key, pv, uv, uv_base, created_at) VALUES ($1, $2, 0, 0, now()) \
         ON CONFLICT (site_key) DO UPDATE SET pv = EXCLUDED.pv",
    )
    .bind(key)
    .bind(pv)
    .execute(pool)
    .await?;
    Ok(())
}

/// Sets unique visitors to an exact number: the stored HLL snapshot is dropped, the count is
/// carried by `uv_base` alone.
pub async fn set_site_uv_base(pool: &PgPool, key: &str, uv_base: i64) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO sites (site_key, pv, uv, uv_base, created_at) VALUES ($1, 0, $2, $2, now()) \
         ON CONFLICT (site_key) DO UPDATE SET uv_base = EXCLUDED.uv_base, uv = EXCLUDED.uv, uv_hll = NULL",
    )
    .bind(key)
    .bind(uv_base)
    .execute(pool)
    .await?;
    Ok(())
}

/// Writes every lifetime number of a site at once (used by the flush).
pub async fn set_site_totals(
    pool: &PgPool,
    key: &str,
    pv: i64,
    uv: i64,
    uv_base: i64,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO sites (site_key, pv, uv, uv_base, created_at) VALUES ($1, $2, $3, $4, now()) \
         ON CONFLICT (site_key) DO UPDATE SET pv = EXCLUDED.pv, uv = EXCLUDED.uv, uv_base = EXCLUDED.uv_base",
    )
    .bind(key)
    .bind(pv)
    .bind(uv)
    .bind(uv_base)
    .execute(pool)
    .await?;
    Ok(())
}

/// Sets the page views of one page (creating the site and the page when needed).
pub async fn set_page_pv(
    pool: &PgPool,
    site: &str,
    page_key: &str,
    path: &str,
    pv: i64,
) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin().await?;
    sqlx::query(
        "INSERT INTO sites (site_key, pv, uv, uv_base, created_at) VALUES ($1, 0, 0, 0, now()) \
         ON CONFLICT (site_key) DO NOTHING",
    )
    .bind(site)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO pages (site_key, page_key, path, pv) VALUES ($1, $2, $3, $4) \
         ON CONFLICT (site_key, page_key) DO UPDATE SET pv = EXCLUDED.pv, path = EXCLUDED.path",
    )
    .bind(site)
    .bind(page_key)
    .bind(path)
    .bind(pv)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

pub async fn meta_get(pool: &PgPool, key: &str) -> Result<Option<String>, sqlx::Error> {
    sqlx::query_scalar::<_, String>("SELECT value FROM meta WHERE key = $1")
        .bind(key)
        .fetch_optional(pool)
        .await
}

pub async fn meta_set(pool: &PgPool, key: &str, value: &str) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    )
    .bind(key)
    .bind(value)
    .execute(pool)
    .await?;
    Ok(())
}

/// Stores (or clears) the HLL snapshot of a site's visitor set.
pub async fn save_hll(pool: &PgPool, key: &str, hll: Option<&[u8]>) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE sites SET uv_hll = $2 WHERE site_key = $1")
        .bind(key)
        .bind(hll)
        .execute(pool)
        .await?;
    Ok(())
}

/// site_key, pv, uv, uv_base, allowed_origin, uv_hll
pub async fn export_sites(pool: &PgPool) -> Result<Vec<SiteRow>, sqlx::Error> {
    sqlx::query_as::<_, SiteRow>(
        "SELECT site_key, pv, uv, uv_base, allowed_origin, uv_hll FROM sites ORDER BY site_key",
    )
    .fetch_all(pool)
    .await
}

/// site_key, page_key, path, pv
pub async fn export_pages(
    pool: &PgPool,
) -> Result<Vec<(String, String, String, i64)>, sqlx::Error> {
    sqlx::query_as("SELECT site_key, page_key, path, pv FROM pages ORDER BY site_key, page_key")
        .fetch_all(pool)
        .await
}

/// site_key, day, pv, uv
pub async fn export_site_daily(
    pool: &PgPool,
) -> Result<Vec<(String, NaiveDate, i64, i64)>, sqlx::Error> {
    sqlx::query_as("SELECT site_key, day, pv, uv FROM site_daily ORDER BY site_key, day")
        .fetch_all(pool)
        .await
}

/// site_key, page_key, day, pv
pub async fn export_page_daily(
    pool: &PgPool,
) -> Result<Vec<(String, String, NaiveDate, i64)>, sqlx::Error> {
    sqlx::query_as(
        "SELECT site_key, page_key, day, pv FROM page_daily ORDER BY site_key, page_key, day",
    )
    .fetch_all(pool)
    .await
}
