# Busuanzi Backend

[简体中文](README.md) · **English** · [日本語](README.ja.md)

Rust backend, providing:

- Public stats API (`POST /api`, `GET /api`, `PUT /api`, `GET /ping`)
- Optional Admin API (`/api/admin/*`), mounted only when `ADMIN_TOKEN` is non-empty

## Quick start

```bash
# Compile and run
cargo run

# Stats API only (default)
PORT=12700 ./target/release/busuanzi-rs

# Enable the admin API
ADMIN_TOKEN=$(openssl rand -hex 16) cargo run
```

## Environment variables

| Variable | Description | Default |
|------|------|--------|
| `PORT` | Listen port | `12700` |
| `ADMIN_TOKEN` | When non-empty, mounts `/api/admin/*` and acts as the Bearer credential | _(empty → admin not mounted)_ |
| `SAVE_INTERVAL` | Persistence interval (seconds) | `30` |
| `MAX_BODY_SIZE` | Upload size limit | `100MB` |

Environment variables can also live in `.env`:

```bash
cp example/.env .env
```

## ADMIN_TOKEN behavior

| `ADMIN_TOKEN` value | Behavior |
|---|---|
| Unset / empty string | `/api/admin/*` routes are not mounted; requests get 404 |
| Any non-empty string | `/api/admin/*` is mounted; calls require `Authorization: Bearer <token>` |

There is no longer a "dev mode that allows access when no token is configured" — set a token if you want admin, leave it unset if you don't.

## Public API

```bash
# Count once and return data
curl -X POST http://localhost:12700/api \
  -H "x-bsz-referer: https://example.com/page" \
  -c cookies.txt -b cookies.txt

# Read only, no count
curl http://localhost:12700/api -H "x-bsz-referer: https://example.com/page"

# Report only, no response
curl -X PUT http://localhost:12700/api -H "x-bsz-referer: https://example.com/page"

# Health check
curl http://localhost:12700/ping
```

Response shape:

```json
{ "success": true, "data": { "site_pv": 1234, "site_uv": 567, "page_pv": 89 } }
```

## Admin API

All admin endpoints sit under the `/api/admin/` prefix and require `Authorization: Bearer <ADMIN_TOKEN>`.

| Method | Path | Description |
|---|---|---|
| GET | `/api/admin/stats` | Overview stats |
| GET | `/api/admin/keys?count=N` | List sites |
| POST | `/api/admin/keys/update` | Edit PV/UV |
| POST | `/api/admin/keys/rename` | Rename a site |
| POST | `/api/admin/keys/merge` | Merge sites |
| DELETE | `/api/admin/keys?site_key=...` | Delete a site |
| POST | `/api/admin/keys/batch-delete` | Batch-delete sites |
| GET | `/api/admin/pages?site_key=...&count=N` | List pages |
| POST | `/api/admin/pages/update` | Edit page PV |
| POST | `/api/admin/pages/batch-delete` | Batch-delete pages |
| GET | `/api/admin/logs?page=N&size=M` | Operation logs |
| GET | `/api/admin/export?token=...` | Download `data.db` (SSE-friendly query auth) |
| POST | `/api/admin/import` | Upload `data.db` to replace |
| GET | `/api/admin/sync?sitemap_url=...&token=...` | SSE: sync legacy busuanzi data from a sitemap |
| POST | `/api/admin/sync/upload` | Upload sitemap XML (paired with `/sync?sync_id=...`) |

Brute-force protection: an IP that fails 5 times in a row is locked out for 5 minutes (in the middleware layer, `backend/src/middleware/admin_auth.rs`).

## CORS

The backend mirrors the request origin + credentials, so the frontend can call it cross-origin. Allowed headers: `Content-Type`, `Authorization`, `X-Admin-Token`, `x-bsz-referer`.

## Deployment

### systemd

```bash
sudo mkdir -p /opt/bsz
sudo cp target/release/busuanzi-rs /opt/bsz/
sudo cp example/.env /opt/bsz/.env       # edit and fill in ADMIN_TOKEN
sudo cp example/bsz.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now bsz
```

### Nginx

Two examples — pick one based on your topology (both ship HTTP/3 + HTTP/2 + HSTS + SSL, and disable buffering for the `/api/admin/sync` SSE endpoint):

| File | Topology |
|---|---|
| [`example/nginx.conf`](example/nginx.conf) | **API reverse-proxy only** — the frontend is deployed separately on GitHub/Cloudflare Pages, nginx just forwards to the backend, cross-origin handled by axum CORS |
| [`example/nginx-all-in-one.conf`](example/nginx-all-in-one.conf) | **Single-domain all-in-one** — under one domain `/` serves landing, `/api` goes to the backend, `/dash` serves admin, all on one VPS |

## Data persistence

SQLite database `data.db` (loaded from the working directory at startup):

- Auto-saved every `SAVE_INTERVAL` seconds
- Also saved on SIGINT/SIGTERM
- Backup: just copy `data.db`

## Migrating from the old busuanzi

After enabling admin, open "Import → Sitemap sync" in the frontend and paste your sitemap URL; it pulls historical data from busuanzi.ibruce.info automatically (incremental merge, no overwrite).
