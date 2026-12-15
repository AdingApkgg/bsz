-- Capabilities are never exported. Deleting or replacing the site revokes them.
CREATE TABLE report_grants (
    id bigserial PRIMARY KEY,
    site_key text NOT NULL REFERENCES sites(site_key) ON DELETE CASCADE ON UPDATE CASCADE,
    kind text NOT NULL CHECK (kind IN ('share', 'read')),
    digest bytea NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
);
CREATE INDEX report_grants_site_idx ON report_grants(site_key, id DESC);
