# Busuanzi Backend

[简体中文](README.md) · **English** · [日本語](README.ja.md)

Rust + Axum backend backed by **Valkey** (real-time counters & HyperLogLog UV deduplication) and **PostgreSQL** (durable persistence, daily aggregates & audit logs), providing:

- Public stats API (`POST /api`, `GET /api`, `PUT /api`, `GET /ping`, `GET /`)
- Optional Admin API (`/api/admin/*`), mounted only when `ADMIN_TOKEN` is non-empty
- Built-in CLI: `migrate-sqlite` (legacy `data.db` importer) and `healthcheck` (container probe)

## Quick start

```bash
# Start dependencies (PostgreSQL + Valkey)
docker run -d --name bsz-pg -e POSTGRES_USER=bsz -e POSTGRES_PASSWORD=bsz -e POSTGRES_DB=bsz -p 5432:5432 postgres:19-alpine
docker run -d --name bsz-valkey -p 6379:6379 valkey/valkey:9-alpine valkey-server --appendonly yes --appendfsync everysec

# Stats API only
DATABASE_URL=postgres://bsz:bsz@127.0.0.1:5432/bsz \
VALKEY_URL=valkey://127.0.0.1:6379 \
  cargo run

# Enable the Admin API
DATABASE_URL=postgres://bsz:bsz@127.0.0.1:5432/bsz \
VALKEY_URL=valkey://127.0.0.1:6379 \
ADMIN_TOKEN=$(openssl rand -hex 16) \
  cargo run
```

On startup, SQL migrations in `migrations/` run automatically and today's Valkey counters are reconciled from PostgreSQL.

## Environment variables

| Variable | Description | Default |
|------|------|--------|
| `BIND` | Full listen address (e.g. `127.0.0.1:12700`); overrides `PORT` | `0.0.0.0:<PORT>` |
| `PORT` | Listen port | `12700` |
| `DATABASE_URL` | PostgreSQL connection URL | **required** |
| `VALKEY_URL` | Valkey connection URL | `valkey://127.0.0.1:6379` |
| `VALKEY_PREFIX` | Valkey key prefix | `bsz` |
| `ADMIN_TOKEN` | When non-empty, mounts `/api/admin/*` (constant-time compare) | _(empty → not mounted)_ |
| `FLUSH_INTERVAL_MS` | Dirty-counter flush cadence to PostgreSQL (ms) | `2000` |
| `RECONCILE_INTERVAL_SECS` | Periodic Valkey ↔ PostgreSQL reconcile interval (s) | `3600` |
| `STATS_TZ` | Day boundary fixed timezone offset (e.g. `+08:00` / `Z`) | `+08:00` |
| `RATE_LIMIT` | Public `/api` requests per IP per 10s (`0` disables) | `120` |
| `MAX_BODY_SIZE` | Upload size limit (e.g. `100MB`) | `100MB` |
| `LOG_RETENTION_DAYS` | Native audit log retention days (`0` keeps forever) | `90` |
| `SITE_ALIASES` | Opt-in comma-separated site aliases (e.g. `www.example.org=example.org`); reads and writes map to the canonical site key | _(empty)_ |
| `NORMALIZE_PATHS` | Opt-in path normalization (`/index.html` → `/`, trailing slash) | `false` |
| `FILTER_BOTS` | Opt-in User-Agent bot filtering | `false` |
| `TRAFFIC_SPIKE_THRESHOLD` | Per-process accepted writes in 60s that flag anomalous traffic (`0` disables) | `0` |

See [`example/env.example`](example/env.example) for a template.

## ADMIN_TOKEN behavior

| `ADMIN_TOKEN` value | Behavior |
|---|---|
| Unset / empty string | `/api/admin/*` routes are not mounted; requests get 404 |
| Any non-empty string | `/api/admin/*` is mounted; requires `Authorization: Bearer <token>` or `X-Admin-Token: <token>` |

Query-string token authentication has been removed. SSE sync exchanges the header token for a single-use ticket.

## Public API

```bash
# Count once and return data
curl -X POST http://localhost:12700/api \
  -H "x-bsz-referer: https://example.com/page" \
  -c cookies.txt -b cookies.txt

# Read only, no count
curl http://localhost:12700/api -H "x-bsz-referer: https://example.com/page"

# Report only, no response (204)
curl -X PUT http://localhost:12700/api -H "x-bsz-referer: https://example.com/page"

# Health check
curl http://localhost:12700/ping
# Liveness / dependency readiness (public, no auth)
curl http://localhost:12700/health
curl http://localhost:12700/ready
```

Response shape:

```json
{ "success": true, "message": "ok", "data": { "site_pv": 1234, "site_uv": 567, "page_pv": 89 } }
```

If a site configures `allowed_origin`, write requests carrying a mismatched `Origin` header are rejected with `403`.

## Admin API

All admin endpoints live under `/api/admin/` and require `Authorization: Bearer <ADMIN_TOKEN>` (or `X-Admin-Token`):

| Method | Path | Description |
|---|---|---|
| GET | `/api/admin/stats` | Overview stats |
| GET | `/api/admin/stats/daily?days=30` | Global daily PV / UV series (zero-filled, max 365 days) |
| GET | `/api/admin/sites/{site_key}/daily?days=30` | Per-site daily PV / UV series |
| GET | `/api/admin/stats/sites/daily?days=7&limit=10` | Daily PV for several sites (active-site ranking) |
| GET | `/api/admin/keys?search=&sort=&order=&cursor=&count=N` | List sites (`search` does a substring match on the site key; `sort` is `pv` / `uv` / `page_count` / `key`, `order` is `asc` / `desc`; includes `page_count` and `allowed_origin`) |
| POST | `/api/admin/keys/create` | Create a site (`site_key` + optional `allowed_origin`) |
| POST | `/api/admin/keys/update` | Edit site PV / UV |
| POST | `/api/admin/keys/origin` | Set or clear a site's `allowed_origin` |
| POST | `/api/admin/keys/rename` | Rename a site |
| POST | `/api/admin/keys/merge` | Merge two sites (Valkey HLL + pages + daily rows) |
| DELETE | `/api/admin/keys?site_key=...` | Delete a site (or one page when `page_key` is given) |
| POST | `/api/admin/keys/batch-delete` | Batch-delete sites |
| GET | `/api/admin/pages?site_key=...&search=&sort=&order=&cursor=&count=N` | List pages (`search` matches the path; `sort` is `pv` / `path`) |
| GET | `/api/admin/pages/daily?page_key=...&days=30` | Per-page daily PV series (zero-filled) |
| POST | `/api/admin/pages/update` | Edit page PV |
| POST | `/api/admin/pages/batch-delete` | Batch-delete pages |
| GET | `/api/admin/logs?page=N&size=M&action=&search=` | Audit logs (RFC 3339 UTC timestamps; `action` filters by action, `search` matches detail / IP / action) |
| GET | `/api/admin/logs/actions` | Distinct action types seen in the logs |
| GET | `/api/admin/info` | Runtime parameters (version, uptime, timezone, rate limit, …; no secrets) |
| GET | `/api/admin/export` | Download JSON snapshot (`busuanzi-YYYYMMDD-HHMMSS.json`) |
| GET | `/api/admin/export/csv?site_key=` | Download CSV (no parameter: all sites; with `site_key`: that site's pages) |
| POST | `/api/admin/import` | Upload JSON snapshot or legacy SQLite `data.db` to replace data |
| POST | `/api/admin/import/preview` | Preview a JSON / SQLite import (counts, conflicts, HLL reset) without writing |
| GET | `/api/admin/status` | Dependency health and runtime status (PostgreSQL, Valkey, origin-cache degradation, cutover buffer, oldest dirty age, traffic signal) |
| GET | `/api/admin/traffic` | Per-process 60s traffic window, filtered bot count and latest spike |
| GET | `/api/admin/analytics?from=&to=[&site_key=][&format=csv]` | Date-range report: PV/UV, comparison, popular/rising/falling/new pages, share and daily HLL coverage |
| GET/POST/DELETE | `/api/admin/grants` | Manage read/share report tokens; token holders call `/api/report` and `/api/report/pages` (Bearer only, no page paths) |
| POST | `/api/admin/sync/upload` | Upload sitemap XML (returns `sync_id`) |
| POST | `/api/admin/sync/ticket` | Issue a 60s single-use SSE ticket |
| GET | `/api/admin/sync?ticket=...&sitemap_url=...` | SSE: sync historical stats from legacy busuanzi |

Brute-force protection: 5 consecutive failed auth attempts lock out the IP for 5 minutes (`backend/src/http/admin_auth.rs`).

## Storage & persistence

- **Valkey (hot path)**: each `POST /api` runs one atomic pipeline for `INCR` + `PFADD` (visitor IDs hashed with pinned `SipHasher13(0, 0)`) plus today's daily counters; displayed UV = `uv_base + PFCOUNT(hll)`. Run Valkey with `appendonly yes --appendfsync everysec`.
- **PostgreSQL (durable store & queries)**: dirty sites/pages and daily totals flush every `FLUSH_INTERVAL_MS` (2s default) and on SIGINT/SIGTERM; hourly reconciliation and daily rollover dump HLLs into `sites.uv_hll` and prune old daily keys/logs.
- **Recovery**: if Valkey restarts empty, startup/reconcile restores baselines and `uv_hll` from PostgreSQL without losing counts.
- **Client**: the Rust side uses the `redis` crate (RESP, with native `valkey://` URL support). Redis 7.2+ also works, but the default image, Compose stack and docs target Valkey.

## Migrating from legacy SQLite (`data.db`)

```bash
# Dry run first
busuanzi-rs migrate-sqlite /path/to/data.db --dry-run

# Import sites, pages, and visitor hashes (seeds Valkey HLL + uv_base for continuous UV)
busuanzi-rs migrate-sqlite /path/to/data.db

# Counts only (skip visitor hashes)
busuanzi-rs migrate-sqlite /path/to/data.db --skip-visitors
```

These are offline replacements. Stop target writes first. With visitor hashes, `uv_base = legacy UV − PFCOUNT` may be negative to preserve the displayed UV at migration. Subsequent UV is an HLL estimate. These commands do not import audit logs.

### Archive legacy audit logs separately (optional)

Run only against a trusted final snapshot after counter migration and the upgraded backend’s first startup. Preserves UTC timestamps, actions, details and IP addresses. **The archive is exempt from `LOG_RETENTION_DAYS`**; confirm long-term IP retention is permitted. One source only: repeating the same archive adds nothing and a different archive is rejected.

```bash
busuanzi-rs migrate-sqlite-logs /path/to/data.db --dry-run
busuanzi-rs migrate-sqlite-logs /path/to/data.db
```

### Accept visits during cutover

Run `busuanzi-rs cutover-sqlite /cutover/final.db` **instead of** offline import. Use one instance, fresh PostgreSQL and an exclusive empty Valkey prefix (AOF, noeviction and `WAITAOF` support). The file must be absent at first boot. See the [migration steps](../README.en.md) and [Compose override](../deploy/compose.cutover.yml).

- **Buffering**: `/ping` indicates reachability only. Valid writes are acknowledged after PostgreSQL commits: POST returns 202 with `{"success":false,"buffered":true,"message":"count queued"}`, PUT returns 204. Do not resend queued requests. Count GET and enabled admin routes return 503. The queue stores only a sequence number, statistics day, site and page keys and visitor hash, never headers.
- **Replay**: after the legacy final save, atomically place the read-only snapshot. Writes queue during import and wait briefly during the final drain. Visits replay in sequence using the original day. After checking daily PV and waiting for AOF sync, a single PG transaction clears the queue and marks the service `live`.
- **Interruption**: if the `sqlite_cutover` key in `meta` still reads `buffering`, preserve the snapshot, databases, prefix and `STATS_TZ`. Fix the fault and restart with the same command to rebuild from the snapshot and entire queue. Once `live`, restarts skip import. Never retry with the offline importer.

## Deployment

Prefer the Docker Compose + Caddy stack in [`../deploy`](../deploy). For bare-metal setups:

- **systemd**: see [`example/bsz.service`](example/bsz.service) and [`example/env.example`](example/env.example)
- **Caddy**: see [`example/Caddyfile`](example/Caddyfile) (includes HTTP/3, `flush_interval -1` for SSE, `100MB` body limit, security headers)

## Testing

```bash
# Unit tests (no external services required)
cargo test --lib

# Full suite (requires Valkey AOF; truncates the test DB)
TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/bsz_test \
TEST_VALKEY_URL=valkey://127.0.0.1:6379 \
  cargo test --locked
```
