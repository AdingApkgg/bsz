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
- **landing**：纯介绍页 + API 接入文档 + 一键嵌入脚本（`bsz.js`，自动识别 SPA、静默模式与旧版 data 属性）+「进入控制台」入口。不部署 admin 也能独立运行
- **admin**：管理后台（总览、日期范围分析与对比、站点与页面编辑、来源限制、快照导入预览/导出、Sitemap 同步、分享报表、操作日志、依赖健康），仅当后端配置了 `ADMIN_TOKEN` 时挂载

## Docker Compose 一键部署（推荐）

`deploy/` 打包了 PostgreSQL 19 + Valkey 9（AOF everysec）+ Rust 后端 + Caddy（同时承载介绍页、`/dash/` 管理后台与 `/api` 反代）：

```bash
cd deploy
cp env.example .env            # 填入 POSTGRES_PASSWORD、ADMIN_TOKEN 和站点域名
docker compose up -d --build   # 默认监听 127.0.0.1:8873（供 Cloudflare Tunnel 或外层反代接入）
```

如需让 Caddy 直接对外签发 HTTPS 证书，在 `.env` 设置 `CADDY_SITE=bsz.example.com` 并开放 80/443 端口即可。

### 从旧版 SQLite (`data.db`) 迁移

以下为**离线替换**，导入时必须停止目标端写入。迁移站点、页面和历史访客哈希，用有符号的 `uv_base = 旧 UV − PFCOUNT` 保留切换时的总 UV，后续 UV 仍是 HLL 估算。默认不导入旧操作日志；如需单独归档，见下方说明，日趋势从新系统接收访问开始。

```bash
# 先试跑（不写入）
docker compose run --rm -v /path/to/data.db:/tmp/data.db:ro \
  busuanzi migrate-sqlite /tmp/data.db --dry-run

# 正式导入
docker compose run --rm -v /path/to/data.db:/tmp/data.db:ro \
  busuanzi migrate-sqlite /tmp/data.db
```

也可以在管理后台的「设置 → 数据管理」直接上传 JSON 快照或旧版 `data.db`。

#### 切换期间继续接收计数（可选，替代离线导入）

1. 先配好 `deploy/` 下的部署参数，**不要先按上面的方式启动**。使用全新 Compose 项目、空 PostgreSQL、独占的空 Valkey 前缀（AOF、noeviction）和单个后端。创建仓库外的私有目录，容器 UID 10001 须可进入并读取快照，首次启动时目录必须为空。

```bash
cd deploy
export CUTOVER_DIR=/srv/bsz-cutover
docker compose -p bsz -f docker-compose.yml -f compose.cutover.yml up -d --build
```

2. 确认日志出现 `cutover buffering`、`/ping` 正常、跨域预检通过。保持域名和路径不变，核对可信代理转发的客户端 IP 与 Cookie，再把入口一次性指向新 Caddy，禁止双写。排空旧请求，确认旧进程按该版本要求保存并退出（仅捕获 SIGINT 的版本不要用默认 SIGTERM），确认没有自动重启。**只从最后一次成功落盘的库**生成快照：

```bash
sqlite3 -readonly /path/to/data.db ".backup '$CUTOVER_DIR/pending.db'"
sqlite3 -readonly "$CUTOVER_DIR/pending.db" 'PRAGMA integrity_check;'
```

3. 仅在检查返回 `ok`、核对来源与数量且确认 UID 10001 能读取文件后，才在同一目录原子改名。不要直接向 `final.db` 写入或替换它。

```bash
mv -T "$CUTOVER_DIR/pending.db" "$CUTOVER_DIR/final.db"
docker compose -p bsz -f docker-compose.yml -f compose.cutover.yml logs -f busuanzi
```

4. 确认日志 `cutover live; queued visits replayed`、PG 的 `meta` 表中 `sqlite_cutover` 值为 `live`、`cutover_events` 为空，并核对旧值与新增 PV。失败时保留原卷、前缀、时区和快照，排障后用同一配置重启后端。不要重跑离线导入、清卷或直接切回旧库。进入 live 后重启不会重复导入；后续常规部署保持项目名 `-p bsz`。

缓冲期间 POST 返回 202（已入队，暂不展示数字），PUT 返回 204；GET 计数和管理接口暂时返回 503。只保证已提交的队列事件可恢复，未送达、限流、客户端重复提交不在此范围内。详见[后端说明](backend/README.md)。

#### 单独迁入旧操作日志（可选）

计数迁移完成、新版后端已启动并完成数据库升级后，仅从可信的最终快照执行。命令保留原 UTC 时间、操作、详情和 IP。**这批归档不参与 `LOG_RETENTION_DAYS` 清理**，请先确认允许长期保留 IP。只导入一个来源；重复执行同一份快照不会新增记录，内容不同则拒绝。

```bash
docker compose -p bsz run --rm --no-deps -v /path/to/data.db:/tmp/data.db:ro \
  busuanzi migrate-sqlite-logs /tmp/data.db --dry-run
docker compose -p bsz run --rm --no-deps -v /path/to/data.db:/tmp/data.db:ro \
  busuanzi migrate-sqlite-logs /tmp/data.db
```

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

运维脚本（备份校验、隔离恢复演练、告警、版本检查与升级）见 [deploy/ops/README.md](deploy/ops/README.md)。

详见：
- [后端文档](backend/README.md) — 环境变量、PostgreSQL/Valkey 数据模型、API 契约、Caddy、systemd
- [Landing 文档](frontend/packages/landing/README.md) — 静态站构建与 SEO
- [Admin 文档](frontend/packages/admin/README.md) — 控制台部署与连接管理

## License

MIT
