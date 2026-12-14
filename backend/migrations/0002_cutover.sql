-- Transient, independent of the tables replaced by SQLite import. Never store
-- request headers or raw visitor identifiers. The live marker lives in meta.
CREATE TABLE cutover_events (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    day          date NOT NULL,
    site_key     text NOT NULL,
    page_key     text NOT NULL,
    visitor_hash bigint NOT NULL
);
