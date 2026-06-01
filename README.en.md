# Busuanzi (不蒜子)

[![Release](https://img.shields.io/github/v/release/AdingApkgg/bsz?style=flat-square)](https://github.com/AdingApkgg/bsz/releases)
[![License](https://img.shields.io/github/license/AdingApkgg/bsz?style=flat-square)](LICENSE)

[简体中文](README.md) · **English** · [日本語](README.ja.md)

A minimal website visitor counter. The backend is a single binary with zero external dependencies; the frontend is split into a landing page and an admin dashboard — two independent apps you can deploy separately.

![screenshot](screenshot.avif)

## Structure

```
.
├── backend/                    Rust backend — stats API + optional Admin API
└── frontend/                   bun workspaces
    └── packages/
        ├── shared/             shared UI components + theme + tailwind preset
        ├── landing/            apex domain (landing page, fully static)
        └── admin/              dash domain (admin dashboard SPA, optional)
```

backend / landing / admin are **fully decoupled**:
- **backend**: JSON API, deployable on its own
- **landing**: landing page + backend doc links + "Enter Console" entry (points to the dash domain). Works even if you never deploy admin
- **admin**: admin dashboard, only meaningful when the backend has `ADMIN_TOKEN` configured

## Run it in 5 minutes

```bash
# Terminal 1 — backend
cd backend && ADMIN_TOKEN=test-token cargo run

# Terminal 2 — landing
cd frontend && bun install
bun run dev:landing        # http://localhost:12702

# Terminal 3 — admin
bun run dev:admin          # http://localhost:12705
```

## Admin control flow

By default the backend does **not** mount `/api/admin/*`. To enable the admin dashboard:

1. Set a non-empty `ADMIN_TOKEN` in `backend/.env` (or as an env var)
2. Restart the backend — the log shows `Admin API mounted at /api/admin/*`
3. In the admin frontend's welcome page, enter the backend URL + the same token

When the token is empty, the entire `/api/admin/*` route does not exist (404, not 401).

## Domain suggestion: apex + dash

A typical two-domain deployment:

| Domain | Content | Deploy to |
|---|---|---|
| `bsz.example.com` (apex) | landing | GitHub Pages / Cloudflare Pages |
| `dash.bsz.example.com` (dash) | admin | GitHub Pages / Cloudflare Pages |
| `api.bsz.example.com` or `bsz.example.com/api` | backend | VPS + nginx |

Build commands:

```bash
# landing → apex
bun run build:landing
# output in frontend/packages/landing/dist/

# admin → dash
VITE_API_BASE_URL=https://bsz.example.com \
  bun run build:admin
# output in frontend/packages/admin/dist/
```

Deploying only the landing page (no admin) is perfectly fine — admin is optional.

See also:
- [Backend docs](backend/README.md) — config, systemd, API contract, nginx
- [Landing docs](frontend/packages/landing/README.md) — apex deployment
- [Admin docs](frontend/packages/admin/README.md) — dash deployment, connection management

## License

MIT
