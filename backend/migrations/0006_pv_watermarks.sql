-- Last Valkey hit included in each absolute PV. The watermark and the count
-- must advance in the same upsert, even if acknowledging Valkey is interrupted.
ALTER TABLE sites ADD COLUMN pv_watermark bigint NOT NULL DEFAULT 0;
ALTER TABLE pages ADD COLUMN pv_watermark bigint NOT NULL DEFAULT 0;
ALTER TABLE site_daily ADD COLUMN pv_watermark bigint NOT NULL DEFAULT 0;
ALTER TABLE page_daily ADD COLUMN pv_watermark bigint NOT NULL DEFAULT 0;
