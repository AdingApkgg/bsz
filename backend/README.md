# Busuanzi Backend

**简体中文** · [English](README.en.md) · [日本語](README.ja.md)

Rust + Axum 后端，使用 **Valkey** 承担实时计数与 HyperLogLog UV 去重、**PostgreSQL** 承担持久化、按日趋势与操作日志，提供：

- 公开统计 API（`POST /api`, `GET /api`, `PUT /api`, `GET /ping`, `GET /`）
- 可选 Admin API（`/api/admin/*`），仅当 `ADMIN_TOKEN` 非空时挂载
- 内置 CLI：`migrate-sqlite`（迁移旧版 `data.db`）与 `healthcheck`（容器健康探针）

## 快速开始

```bash
# 启动依赖（PostgreSQL + Valkey）
docker run -d --name bsz-pg -e POSTGRES_USER=bsz -e POSTGRES_PASSWORD=bsz -e POSTGRES_DB=bsz -p 5432:5432 postgres:19-alpine
docker run -d --name bsz-valkey -p 6379:6379 valkey/valkey:9-alpine valkey-server --appendonly yes --appendfsync everysec

# 仅启用统计 API
DATABASE_URL=postgres://bsz:bsz@127.0.0.1:5432/bsz \
VALKEY_URL=valkey://127.0.0.1:6379 \
  cargo run

# 启用 Admin API
DATABASE_URL=postgres://bsz:bsz@127.0.0.1:5432/bsz \
VALKEY_URL=valkey://127.0.0.1:6379 \
ADMIN_TOKEN=$(openssl rand -hex 16) \
  cargo run
```

启动时会自动执行 `migrations/` 中的 PostgreSQL 建表迁移，并从数据库向 Valkey 补齐当天计数器。

## 环境变量

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `BIND` | 完整监听地址（如 `127.0.0.1:12700`）；设了就优先于 `PORT` | `0.0.0.0:<PORT>` |
| `PORT` | 监听端口 | `12700` |
| `DATABASE_URL` | PostgreSQL 连接串 | **必填** |
| `VALKEY_URL` | Valkey 连接串 | `valkey://127.0.0.1:6379` |
| `VALKEY_PREFIX` | Valkey 键名前缀（多实例共用 Valkey 时隔离） | `bsz` |
| `ADMIN_TOKEN` | 非空时挂载 `/api/admin/*`（恒定时间比对） | _（空 → 不挂载）_ |
| `FLUSH_INTERVAL_MS` | 脏计数刷写回 PostgreSQL 的周期（毫秒） | `2000` |
| `RECONCILE_INTERVAL_SECS` | Valkey ↔ PostgreSQL 周期对账间隔（秒） | `3600` |
| `STATS_TZ` | 按日统计分界时区（固定偏移，如 `+08:00` / `Z`） | `+08:00` |
| `RATE_LIMIT` | 公开 `/api` 单 IP 每 10 秒最大请求数（`0` 关闭） | `120` |
| `MAX_BODY_SIZE` | 导入 / 上传体积上限（如 `100MB`） | `100MB` |
| `LOG_RETENTION_DAYS` | 新版操作日志保留天数（跨日清理，`0` 不清理） | `90` |
| `SITE_ALIASES` | 可选，逗号分隔的站点别名（如 `www.example.org=example.org`），读写均归并到规范站点键 | _空_ |
| `NORMALIZE_PATHS` | 可选，归一化页面路径（`/index.html` → `/`、末尾斜杠） | `false` |
| `FILTER_BOTS` | 可选，按 User-Agent 过滤爬虫/机器人访问 | `false` |
| `TRAFFIC_SPIKE_THRESHOLD` | 单进程 60 秒内接受的写入数达到该值即标记流量异常（`0` 关闭） | `0` |

配置样例见 [`example/env.example`](example/env.example)。

## ADMIN_TOKEN 行为

| `ADMIN_TOKEN` 值 | 行为 |
|---|---|
| 未设置 / 空字符串 | `/api/admin/*` 路由不挂载，请求得到 404 |
| 任意非空字符串 | `/api/admin/*` 挂载；需要 `Authorization: Bearer <token>` 或 `X-Admin-Token: <token>` |

所有管理接口都只接受请求头鉴权，不再支持 URL 查询参数传 token；SSE 同步通过一次性 ticket 换取。

## 公开 API

```bash
# 计一次并返回数据
curl -X POST http://localhost:12700/api \
  -H "x-bsz-referer: https://example.com/page" \
  -c cookies.txt -b cookies.txt

# 仅查询，不计数
curl http://localhost:12700/api -H "x-bsz-referer: https://example.com/page"

# 仅上报，不返回（204）
curl -X PUT http://localhost:12700/api -H "x-bsz-referer: https://example.com/page"

# 健康检查
curl http://localhost:12700/ping
# 进程存活 / 依赖就绪（公开，不鉴权）
curl http://localhost:12700/health
curl http://localhost:12700/ready
```

响应格式：

```json
{ "success": true, "message": "ok", "data": { "site_pv": 1234, "site_uv": 567, "page_pv": 89 } }
```

若站点在后台配置了 `allowed_origin`，带有不匹配 `Origin` 的写入请求会返回 `403`。

## Admin API

所有 admin 端点都在 `/api/admin/` 前缀下，需 `Authorization: Bearer <ADMIN_TOKEN>`（或 `X-Admin-Token`）：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/admin/stats` | 总览统计 |
| GET | `/api/admin/stats/daily?days=30` | 全站每日 PV / UV 趋势（自动补零，最多 365 天） |
| GET | `/api/admin/sites/{site_key}/daily?days=30` | 单站点每日 PV / UV 趋势 |
| GET | `/api/admin/stats/sites/daily?days=7&limit=10` | 多个站点的每日 PV（活跃站点排行） |
| GET | `/api/admin/keys?search=&sort=&order=&cursor=&count=N` | 列出站点（`search` 模糊匹配站点 key；`sort` 取 `pv` / `uv` / `page_count` / `key`，`order` 取 `asc` / `desc`；含 `page_count` 与 `allowed_origin`） |
| POST | `/api/admin/keys/create` | 新建站点（`site_key` + 可选 `allowed_origin`） |
| POST | `/api/admin/keys/update` | 编辑站点 PV / UV |
| POST | `/api/admin/keys/origin` | 设置或清除站点 `allowed_origin` |
| POST | `/api/admin/keys/rename` | 重命名站点 |
| POST | `/api/admin/keys/merge` | 合并站点（Valkey HLL + 页面 + 日汇总） |
| DELETE | `/api/admin/keys?site_key=...` | 删除站点（带 `page_key` 时仅删除页面） |
| POST | `/api/admin/keys/batch-delete` | 批量删除站点 |
| GET | `/api/admin/pages?site_key=...&search=&sort=&order=&cursor=&count=N` | 列出页面（`search` 匹配路径；`sort` 取 `pv` / `path`） |
| GET | `/api/admin/pages/daily?page_key=...&days=30` | 单页面每日 PV 趋势（自动补零） |
| POST | `/api/admin/pages/update` | 编辑页面 PV |
| POST | `/api/admin/pages/batch-delete` | 批量删除页面 |
| GET | `/api/admin/logs?page=N&size=M&action=&search=` | 操作日志（RFC 3339 UTC 时间戳；`action` 按操作过滤，`search` 匹配详情 / IP / 操作） |
| GET | `/api/admin/logs/actions` | 出现过的操作类型列表 |
| GET | `/api/admin/info` | 运行参数（版本、运行时长、时区、限流等，不含密钥） |
| GET | `/api/admin/export` | 导出 JSON 快照（`busuanzi-YYYYMMDD-HHMMSS.json`） |
| GET | `/api/admin/export/csv?site_key=` | 导出 CSV（不带参数：全站汇总；带 `site_key`：该站页面） |
| POST | `/api/admin/import` | 上传 JSON 快照或旧版 SQLite `data.db` 替换数据 |
| POST | `/api/admin/import/preview` | 预览 JSON / SQLite 导入结果（数量、冲突、HLL 重置）而不写入 |
| GET | `/api/admin/status` | 依赖健康与运行状态（PostgreSQL、Valkey、来源缓存降级、切换缓冲、最老脏数据、流量信号） |
| GET | `/api/admin/traffic` | 单进程 60 秒流量窗口、过滤的机器人数量与最近异常 |
| GET | `/api/admin/analytics?from=&to=[&site_key=][&format=csv]` | 日期范围报表：PV/UV、环比、热门/上升/下降/新页面、占比与每日 HLL 覆盖 |
| GET/POST/DELETE | `/api/admin/grants` | 管理只读/分享报表令牌；持令牌访问 `/api/report` 与 `/api/report/pages`（仅 Bearer，不泄露路径） |
| POST | `/api/admin/sync/upload` | 上传 sitemap XML（返回 `sync_id`） |
| POST | `/api/admin/sync/ticket` | 换取 60 秒一次性 SSE ticket |
| GET | `/api/admin/sync?ticket=...&sitemap_url=...` | SSE：从老 busuanzi 同步历史统计 |

防爆破：连续鉴权失败 5 次的 IP 锁定 5 分钟（`backend/src/http/admin_auth.rs`）。

## 数据架构与持久化

- **Valkey（热路径）**：单次 `POST /api` 用原子 pipeline 完成 `INCR` + `PFADD`（访客标识用固定密钥 `SipHasher13(0, 0)` 哈希），以及当天按日计数；展示 UV = `uv_base + PFCOUNT(hll)`。推荐开启 `appendonly yes --appendfsync everysec`。
- **PostgreSQL（冷存储与查询）**：后台每 `FLUSH_INTERVAL_MS`（默认 2 秒）批量 UPSERT 脏站点/页面及当日汇总，优雅停机（SIGINT/SIGTERM）会先刷完最后一轮；每小时对账一次，跨日时把 HLL `DUMP` 落入 `sites.uv_hll` 并清理过期日键与旧日志。
- **Valkey 重启或丢数据恢复**：启动与周期对账会自动从 PostgreSQL 恢复计数基线和 `uv_hll`；若 Valkey 已有更高值则保留较大值。
- **客户端**：Rust 侧用的是 `redis` crate（RESP 协议，原生识别 `valkey://` 连接串）。Redis 7.2+ 也能连，但默认镜像、Compose 与文档都以 Valkey 为准。

## 从旧版 SQLite (`data.db`) 迁移

```bash
# 先试跑检查数据量与摘要
busuanzi-rs migrate-sqlite /path/to/data.db --dry-run

# 导入站点、页面与访客哈希（写入 Valkey HLL 并计算 uv_base，保持老访客去重与总 UV 连续）
busuanzi-rs migrate-sqlite /path/to/data.db

# 如不需要导入访客哈希，可跳过（仅迁移计数）
busuanzi-rs migrate-sqlite /path/to/data.db --skip-visitors
```

以上是离线替换命令，导入前停止目标端写入。保留访客哈希时，`uv_base = 旧 UV − PFCOUNT` 可以为负，保证迁移时显示的 UV 不跳变。后续 UV 仍为 HLL 估算。计数导入不包含旧操作日志。

### 单独迁入旧操作日志（可选）

计数迁移完成、新版后端已启动并完成数据库升级后，仅从可信的最终快照执行。命令保留原 UTC 时间、操作、详情和 IP。**这批归档不参与 `LOG_RETENTION_DAYS` 清理**，请先确认允许长期保留 IP。只导入一个来源；重复执行同一份快照不会新增记录，内容不同则拒绝。

```bash
busuanzi-rs migrate-sqlite-logs /path/to/data.db --dry-run
busuanzi-rs migrate-sqlite-logs /path/to/data.db
```

### 切换期间接收访问

用 `busuanzi-rs cutover-sqlite /cutover/final.db` **代替**离线导入。仅支持单实例、全新 PostgreSQL 和独占的空 Valkey 前缀（启用 AOF、noeviction，支持 `WAITAOF`）。首次启动时文件必须不存在。完整步骤见[根目录迁移说明](../README.md)和 [Compose 覆盖配置](../deploy/compose.cutover.yml)。

- **缓冲**：`/ping` 仅表示进程可达。通过校验的写请求在 PostgreSQL 提交后才应答，POST 返回 202 和 `{"success":false,"buffered":true,"message":"count queued"}`，PUT 返回 204。不要重发已入队的请求。计数 GET 和已启用的管理接口暂时返回 503。队列只保存序号、统计日、站点键、页面键和访客哈希，不保存请求头。
- **回放**：旧版完成最后一次保存后，原子放入只读快照。导入期间继续入队；最终回放时新写入短暂等待。按序号和原统计日回放，核对日 PV 并等待 AOF 落盘后，在同一 PG 事务中清空队列并标记 `live`。
- **中断**：若 `meta` 中的 `sqlite_cutover` 仍为 `buffering`，保留原快照、数据库、前缀和 `STATS_TZ`，修复故障后用原命令重启，重新从快照和完整队列构建。若为 `live`，重启不再导入。不要将普通导入命令用作重试。

## 部署

推荐使用根目录的 [`deploy/`](../deploy) Docker Compose + Caddy 一体化编排。如需裸机运行：

- **systemd**：参考 [`example/bsz.service`](example/bsz.service) 与 [`example/env.example`](example/env.example)
- **Caddy**：参考 [`example/Caddyfile`](example/Caddyfile)（已包含 HTTP/3、`flush_interval -1` SSE 透传、`100MB` 上传上限与安全响应头）

## 测试

```bash
# 单测（不依赖外部服务）
cargo test --lib

# 全量测试（Valkey 需启用 AOF；会 TRUNCATE 测试库）
TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/bsz_test \
TEST_VALKEY_URL=valkey://127.0.0.1:6379 \
  cargo test --locked
```
