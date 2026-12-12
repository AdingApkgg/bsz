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
- **landing**: static showcase + API integration guide + link to the console. Works without admin
- **admin**: management console (overview, daily trends, site/page editing, Allowed-Origin rules, JSON snapshot export/import, sitemap sync, audit logs), only mounted when `ADMIN_TOKEN` is set

## Docker Compose deployment (recommended)

`deploy/` bundles PostgreSQL 19 + Valkey 9 (AOF everysec) + the Rust backend + Caddy (serving the landing page, `/dash/` admin SPA, and proxying `/api`):

```bash
cd deploy
cp env.example .env            # fill in POSTGRES_PASSWORD, ADMIN_TOKEN, and your site URL
docker compose up -d --build   # listens on 127.0.0.1:8873 by default (for Cloudflare Tunnel / reverse proxy)
```

To let Caddy terminate HTTPS directly, set `CADDY_SITE=bsz.example.com` in `.env` and publish ports 80/443.

### Migrating from legacy SQLite (`data.db`)

v0.3 ships a built-in migration CLI that imports sites, pages, and historical visitor hashes (seeding Valkey HLL + `uv_base` so returning visitors stay deduplicated and UV totals remain continuous):

```bash
# Dry run first (writes nothing)
docker compose run --rm -v /path/to/data.db:/tmp/data.db:ro \
  busuanzi migrate-sqlite /tmp/data.db --dry-run

# Actual import
docker compose run --rm -v /path/to/data.db:/tmp/data.db:ro \
  busuanzi migrate-sqlite /tmp/data.db
```

You can also upload a JSON snapshot or legacy `data.db` from the admin console under Settings → Data tools.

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

See also:
- [Backend docs](backend/README.en.md) — env vars, PostgreSQL/Valkey model, API contract, Caddy, systemd
- [Landing docs](frontend/packages/landing/README.md) — static build & SEO
- [Admin docs](frontend/packages/admin/README.md) — dashboard deployment & connections

## License

MIT
