# Busuanzi (不蒜子)

[![Release](https://img.shields.io/github/v/release/AdingApkgg/bsz?style=flat-square)](https://github.com/AdingApkgg/bsz/releases)
[![License](https://img.shields.io/github/license/AdingApkgg/bsz?style=flat-square)](LICENSE)

**简体中文** · [English](README.en.md) · [日本語](README.ja.md)

简洁的自托管网站访客统计服务，兼容原版 busuanzi。后端基于 Rust + Axum，使用 Valkey 做实时计数与 HyperLogLog UV 去重、PostgreSQL 做持久化与按日趋势汇总；前端拆成介绍页和管理后台两个独立应用，内置 Docker Compose + Caddy 一键部署。

![截图](screenshot.avif)

## 结构

```
.
├── backend/                    Rust 后端 — 统计 API + 可选 Admin API + SQLite 迁移 CLI
├── deploy/                     Docker Compose + Caddy 一体化部署编排
└── frontend/                   bun workspaces
    └── packages/
        ├── landing/            介绍页（React Router 8 预渲染静态站）
        └── admin/              管理后台 SPA（可选部署，可挂在 /dash 或独立域名）
```

后端 / landing / admin 三者**完全解耦**：
- **backend**：JSON API，依赖 PostgreSQL 和 Valkey，支持多实例部署
- **landing**：纯介绍页 + API 接入文档 + 「进入控制台」入口。不部署 admin 也能独立运行
- **admin**：管理后台（总览、每日趋势、站点与页面编辑、来源限制、快照导入导出、Sitemap 同步、操作日志），仅当后端配置了 `ADMIN_TOKEN` 时挂载

## Docker Compose 一键部署（推荐）

`deploy/` 打包了 PostgreSQL 19 + Valkey 9（AOF everysec）+ Rust 后端 + Caddy（同时承载介绍页、`/dash/` 管理后台与 `/api` 反代）：

```bash
cd deploy
cp env.example .env            # 填入 POSTGRES_PASSWORD、ADMIN_TOKEN 和站点域名
docker compose up -d --build   # 默认监听 127.0.0.1:8873（供 Cloudflare Tunnel 或外层反代接入）
```

如需让 Caddy 直接对外签发 HTTPS 证书，在 `.env` 设置 `CADDY_SITE=bsz.example.com` 并开放 80/443 端口即可。

### 从旧版 SQLite (`data.db`) 迁移

v0.3 内置迁移命令，导入站点、页面及历史访客哈希（写入 Valkey HLL 并计算 `uv_base`，保证老访客不重复计入、总 UV 连续不断崖）：

```bash
# 先试跑（不写入）
docker compose run --rm -v /path/to/data.db:/tmp/data.db:ro \
  busuanzi migrate-sqlite /tmp/data.db --dry-run

# 正式导入
docker compose run --rm -v /path/to/data.db:/tmp/data.db:ro \
  busuanzi migrate-sqlite /tmp/data.db
```

也可以在管理后台的「设置 → 数据管理」直接上传 JSON 快照或旧版 `data.db`。

## 本地开发

```bash
# 1. 启动 PostgreSQL 和 Valkey（例如使用 docker）
docker run -d --name bsz-pg -e POSTGRES_USER=bsz -e POSTGRES_PASSWORD=bsz -e POSTGRES_DB=bsz -p 5432:5432 postgres:19-alpine
docker run -d --name bsz-valkey -p 6379:6379 valkey/valkey:9-alpine valkey-server --appendonly yes --appendfsync everysec

# 2. 启动后端
cd backend && \
  DATABASE_URL=postgres://bsz:bsz@127.0.0.1:5432/bsz \
  VALKEY_URL=valkey://127.0.0.1:6379 \
  ADMIN_TOKEN=test-token cargo run

# 3. 启动 landing
cd frontend && bun install
bun run dev:landing        # http://localhost:12702

# 4. 启动 admin
bun run dev:admin          # http://localhost:12705
```

## Admin 控制流

后端默认**不**挂载 `/api/admin/*`。要启用管理后台：

1. 设置非空的 `ADMIN_TOKEN` 环境变量（或在 `deploy/.env` 中填写）
2. 启动/重启后端
3. 打开 `/dash/`（或独立部署的 admin 域），填入后端 URL + 同一份 token

token 为空时，整个 `/api/admin/*` 路由不存在（404，不是 401）。所有后台接口均通过请求头鉴权；SSE 同步通过一次性 ticket（`POST /api/admin/sync/ticket`）换取，不再把 token 放进 URL。

## 分离部署（可选）

除了单域名 Caddy 一体化部署外，也可以把三个模块分开部署：

| 模块 | 构建命令 | 典型托管 |
|---|---|---|
| landing | `cd frontend && bun run build:landing` | Cloudflare Pages / GitHub Pages |
| admin | `cd frontend && VITE_API_BASE_URL=https://bsz.example.com bun run build:admin` | Cloudflare Pages / GitHub Pages（子路径用 `BASE_PATH=/dash`） |
| backend | `ghcr.io/adingapkgg/bsz` 或 Release 二进制 | Docker Compose / VPS + Caddy |

详见：
- [后端文档](backend/README.md) — 环境变量、PostgreSQL/Valkey 数据模型、API 契约、Caddy、systemd
- [Landing 文档](frontend/packages/landing/README.md) — 静态站构建与 SEO
- [Admin 文档](frontend/packages/admin/README.md) — 控制台部署与连接管理

## License

MIT
