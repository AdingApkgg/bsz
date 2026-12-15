# Busuanzi (不蒜子)

[![Release](https://img.shields.io/github/v/release/AdingApkgg/bsz?style=flat-square)](https://github.com/AdingApkgg/bsz/releases)
[![License](https://img.shields.io/github/license/AdingApkgg/bsz?style=flat-square)](LICENSE)

[简体中文](README.md) · **English** · [日本語](README.ja.md)

A minimal self-hosted website visitor counter, drop-in compatible with the original busuanzi script. The Rust + Axum backend uses Valkey for real-time counters and HyperLogLog UV deduplication, and PostgreSQL for durable storage and daily aggregates. The frontend is split into an independent landing page and admin dashboard, shipped with a ready-to-run Docker Compose + Caddy stack.

![screenshot](screenshot.avif)

## Structure

```
.
├── backend/                    Rust backend — stats API + optional Admin API + SQLite migration CLI
├── deploy/                     Docker Compose + Caddy all-in-one deployment
└── frontend/                   bun workspaces
    └── packages/
        ├── landing/            landing page (React Router 8 prerendered static site)
        └── admin/              admin dashboard SPA (optional, mounts at /dash or its own domain)
```

backend / landing / admin are **fully decoupled**:
- **backend**: JSON API backed by PostgreSQL and Valkey; horizontally scalable
- **landing**: static showcase + API integration guide + drop-in embed script (`bsz.js` with SPA detection, silent mode and legacy data attributes) + link to the console. Works without admin
- **admin**: management console (overview, date-range analytics and comparisons, site/page editing, Allowed-Origin rules, snapshot import preview/export, sitemap sync, shared reports, audit logs, dependency health), only mounted when `ADMIN_TOKEN` is set

## Docker Compose deployment (recommended)

`deploy/` bundles PostgreSQL 19 + Valkey 9 (AOF everysec) + the Rust backend + Caddy (serving the landing page, `/dash/` admin SPA, and proxying `/api`):

```bash
cd deploy
cp env.example .env            # fill in POSTGRES_PASSWORD, ADMIN_TOKEN, and your site URL
docker compose up -d --build   # listens on 127.0.0.1:8873 by default (for Cloudflare Tunnel / reverse proxy)
```

To let Caddy terminate HTTPS directly, set `CADDY_SITE=bsz.example.com` in `.env` and publish ports 80/443.

### Migrating from legacy SQLite (`data.db`)

This is an **offline replacement**: stop target writes first. Sites, pages and visitor hashes are imported. A signed `uv_base = legacy UV − PFCOUNT` preserves the initial UV total; subsequent UV is an HLL estimate. Legacy audit logs are a separate opt-in import (see below). Daily series begin with visits received by the new service.

```bash
# Dry run first (writes nothing)
docker compose run --rm -v /path/to/data.db:/tmp/data.db:ro \
  busuanzi migrate-sqlite /tmp/data.db --dry-run

# Actual import
docker compose run --rm -v /path/to/data.db:/tmp/data.db:ro \
  busuanzi migrate-sqlite /tmp/data.db
```

You can also upload a JSON snapshot or legacy `data.db` from the admin console under Settings → Data tools.

#### Keep accepting visits during handoff (optional alternative to offline import)

1. Configure `deploy/` but **do not start the normal stack first**. Use a new Compose project, fresh PostgreSQL, an exclusive empty Valkey prefix (AOF, noeviction) and one backend. Create a private empty directory outside the repo. Container UID 10001 needs directory access and read access to the snapshot.

```bash
cd deploy
export CUTOVER_DIR=/srv/bsz-cutover
docker compose -p bsz -f docker-compose.yml -f compose.cutover.yml up -d --build
```

2. Check for `cutover buffering`, a healthy `/ping` and a successful CORS preflight. Keep the public host and path, verify trusted client IP forwarding and cookies, then route ingress to the new Caddy without dual writes. Drain old requests, verify a successful final save and exit (use SIGINT, not default SIGTERM, on SIGINT-only versions), and ensure the old process stays down. Back up **only the final saved database**:

```bash
sqlite3 -readonly /path/to/data.db ".backup '$CUTOVER_DIR/pending.db'"
sqlite3 -readonly "$CUTOVER_DIR/pending.db" 'PRAGMA integrity_check;'
```

3. Require `ok`, verify the source and counts, and confirm UID 10001 can read the file. Rename atomically in the same directory. Never write directly to or replace `final.db`.

```bash
mv -T "$CUTOVER_DIR/pending.db" "$CUTOVER_DIR/final.db"
docker compose -p bsz -f docker-compose.yml -f compose.cutover.yml logs -f busuanzi
```

4. Verify `cutover live; queued visits replayed`, the `sqlite_cutover` key in PG table `meta` is `live`, `cutover_events` is empty, and PV agrees with the old totals plus new visits. On failure preserve the volumes, prefix, time zone and snapshot; fix the cause and restart the backend with the same settings. Do not run the offline importer, clear volumes or switch straight back to SQLite. Live restarts skip import; keep `-p bsz` for future deployments.

While buffering, POST returns 202 (queued, no counts yet), PUT 204, count GET and admin routes 503. Recovery covers committed queue entries, not undelivered requests, rate limiting or duplicate submissions. See the [backend notes](backend/README.en.md).

#### Archive legacy audit logs separately (optional)

Run only against a trusted final snapshot after counter migration and the upgraded backend’s first startup. Preserves UTC timestamps, actions, details and IP addresses. **The archive is exempt from `LOG_RETENTION_DAYS`**; confirm long-term IP retention is permitted. One source only: repeating the same archive adds nothing and a different archive is rejected.

```bash
docker compose -p bsz run --rm --no-deps -v /path/to/data.db:/tmp/data.db:ro \
  busuanzi migrate-sqlite-logs /tmp/data.db --dry-run
docker compose -p bsz run --rm --no-deps -v /path/to/data.db:/tmp/data.db:ro \
  busuanzi migrate-sqlite-logs /tmp/data.db
```

## Local development

```bash
# 1. Start PostgreSQL and Valkey (e.g. via Docker)
docker run -d --name bsz-pg -e POSTGRES_USER=bsz -e POSTGRES_PASSWORD=bsz -e POSTGRES_DB=bsz -p 5432:5432 postgres:19-alpine
docker run -d --name bsz-valkey -p 6379:6379 valkey/valkey:9-alpine valkey-server --appendonly yes --appendfsync everysec

# 2. Start the backend
cd backend && \
  DATABASE_URL=postgres://bsz:bsz@127.0.0.1:5432/bsz \
  VALKEY_URL=valkey://127.0.0.1:6379 \
  ADMIN_TOKEN=test-token cargo run

# 3. Start landing
cd frontend && bun install
bun run dev:landing        # http://localhost:12702

# 4. Start admin
bun run dev:admin          # http://localhost:12705
```

## Admin control flow

By default the backend does **not** mount `/api/admin/*`. To enable the admin dashboard:

1. Set a non-empty `ADMIN_TOKEN` env var (or in `deploy/.env`)
2. Start / restart the backend
3. Open `/dash/` (or your standalone admin domain) and enter the backend URL + the same token

When the token is empty, `/api/admin/*` routes do not exist (404, not 401). All admin endpoints authenticate via headers; SSE sync exchanges the token for a short-lived single-use ticket (`POST /api/admin/sync/ticket`) instead of putting tokens in URLs.

## Separate deployment (optional)

Besides the all-in-one Caddy stack, you can deploy each piece independently:

| Piece | Build command | Typical host |
|---|---|---|
| landing | `cd frontend && bun run build:landing` | Cloudflare Pages / GitHub Pages |
| admin | `cd frontend && VITE_API_BASE_URL=https://bsz.example.com bun run build:admin` | Cloudflare Pages / GitHub Pages (sub-path: `BASE_PATH=/dash`) |
| backend | `ghcr.io/adingapkgg/bsz` or Release binary | Docker Compose / VPS + Caddy |

Ops tooling (backup verification, isolated restore drills, alerts, version checks and upgrades) is documented in [deploy/ops/README.en.md](deploy/ops/README.en.md).

See also:
- [Backend docs](backend/README.en.md) — env vars, PostgreSQL/Valkey model, API contract, Caddy, systemd
- [Landing docs](frontend/packages/landing/README.md) — static build & SEO
- [Admin docs](frontend/packages/admin/README.md) — dashboard deployment & connections

## License

MIT
