-- Keep the native Valkey HLL string, not individual visitors or a daily UV sum.
-- Sparse sketches start at a few bytes; dense ones cost ~12 KiB per active
-- site-day (~4.3 MiB/site/year before compression). Retention follows site_daily:
-- no sketch for idle days, no second history to rename, delete or truncate.
-- The PV watermark prevents serving a stale sketch between the two flush steps.
ALTER TABLE site_daily
    ADD COLUMN uv_hll bytea,
    ADD COLUMN uv_hll_pv bigint;

-- The existing primary keys start with site_key (and page_key for pages).
CREATE INDEX site_daily_day_idx ON site_daily (day);
CREATE INDEX page_daily_active_day_idx ON page_daily (day, site_key) WHERE pv <> 0;
