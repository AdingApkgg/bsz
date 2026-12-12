-- busuanzi-rs v0.3 storage: PostgreSQL is the durable snapshot, Valkey holds live counters.
--
-- sites.pv / sites.uv are snapshots of the Valkey counters (flushed every FLUSH_INTERVAL_MS).
-- sites.uv_base is the admin-adjustable part of UV; the unique-visitor part lives in a Valkey
-- HyperLogLog whose last dump is cached in sites.uv_hll so a lost Valkey can be rebuilt.
-- site_daily / page_daily hold per-day aggregates in the configured STATS_TZ day.

CREATE TABLE sites (
    site_key       text PRIMARY KEY,
    pv             bigint NOT NULL DEFAULT 0,
    uv             bigint NOT NULL DEFAULT 0,
    uv_base        bigint NOT NULL DEFAULT 0,
    allowed_origin text,
    uv_hll         bytea,
    created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE pages (
    site_key text NOT NULL REFERENCES sites (site_key) ON DELETE CASCADE ON UPDATE CASCADE,
    page_key text NOT NULL,
    path     text NOT NULL,
    pv       bigint NOT NULL DEFAULT 0,
    PRIMARY KEY (site_key, page_key)
);

CREATE INDEX pages_site_pv_idx ON pages (site_key, pv DESC);

CREATE TABLE site_daily (
    site_key text   NOT NULL,
    day      date   NOT NULL,
    pv       bigint NOT NULL DEFAULT 0,
    uv       bigint NOT NULL DEFAULT 0,
    PRIMARY KEY (site_key, day)
);

CREATE TABLE page_daily (
    site_key text   NOT NULL,
    page_key text   NOT NULL,
    day      date   NOT NULL,
    pv       bigint NOT NULL DEFAULT 0,
    PRIMARY KEY (site_key, page_key, day)
);

CREATE TABLE operation_logs (
    id     bigserial PRIMARY KEY,
    ts     timestamptz NOT NULL DEFAULT now(),
    action text        NOT NULL,
    detail text        NOT NULL DEFAULT '',
    ip     text        NOT NULL DEFAULT ''
);

CREATE INDEX operation_logs_ts_idx ON operation_logs (ts DESC);

CREATE TABLE meta (
    key   text PRIMARY KEY,
    value text NOT NULL
);
