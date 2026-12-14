# AGENTS.md

给在这个仓库里干活的 AI 代理看的速查。规则只写这里，各包的细节看各自的 README。

## 定位

- `backend/`：Rust / axum 后端，JSON API + Valkey（实时计数 & HyperLogLog UV 去重）+ PostgreSQL（持久化、按日趋势与操作日志）。
- `frontend/packages/landing/`：介绍页，React Router 8 预渲染静态站（`/`、`/en`、`/ja`）。
- `frontend/packages/admin/`：管理后台 SPA（React Router 8，`ssr: false`）。
- `deploy/`：Docker Compose 全栈部署（PostgreSQL 19 + Valkey 9 + busuanzi + Caddy）。
- 没有共享 UI 包：两个前端各自独立，组件都来自 `@cloudflare/kumo`。

## 工具与端口

- 包管理器是 **bun**（`cd frontend && bun install`），不要换成 npm / pnpm / yarn。
- 默认端口有固定含义，别改：后端 `12700`、landing `12702`、admin `12705`、Caddy 入口 `8873`。并发跑第二套实例时顺延（`12701` / `12703` / `12706` / `8874`）。
- 本地起后端：需要先有可用的 PostgreSQL 和 Valkey，然后：
  ```bash
  cd backend && DATABASE_URL=postgres://bsz:bsz@127.0.0.1:5432/bsz VALKEY_URL=valkey://127.0.0.1:6379 PORT=12700 ADMIN_TOKEN=dev-token cargo run
  ```
  空 token 时 `/api/admin/*` 整个不挂载（404）。
- 后端支持从旧版 SQLite 迁移：`busuanzi-rs migrate-sqlite <data.db> [--skip-visitors] [--dry-run]`。
- 前端本地开发：`bun run dev:landing`、`bun run dev:admin`（在 `frontend/` 下），产物都是 `dist/`。
- admin 部署在子路径时用 `BASE_PATH=/dash bun run build:admin`，它会同时设置 Vite `base` 和路由 `basename`。
- Node ≥ 22.12。
- 开发服务器如果报 `jsxDEV is not a function`，是 shell 里的 `NODE_ENV=production` 造成的，开发时去掉或设成 `development`。
- 同一个包同时起两个 dev server 会抢 `node_modules/.vite`（表现为 504 Outdated Optimize Dep），并发调试时给第二个 dev server 设 `BSZ_VITE_CACHE_DIR=<独立目录>`（两个包的 `vite.config.ts` 都读这个变量）。

## 提交前要跑的检查

和 `.github/workflows/check.yml` 保持一致：

```bash
cd frontend && bun install --frozen-lockfile && bun run check   # format:check + lint + typecheck
bun run build:admin && bun run build:landing                    # 入口仍在 frontend/
cd ../backend && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo build --locked
# 后端单测 + 集成测试（需要可连接的测试用 PG & Valkey，测试会 TRUNCATE 表与清空前缀）
TEST_DATABASE_URL=postgres://... TEST_VALKEY_URL=valkey://... cargo test --locked
```

- CI 用的是**最新 stable** 的 Rust，本机 stable 可能落后，新 lint 会让本地通过、CI 失败（2026-12 的 `clippy::question_mark` 就是这样）。本地落后时先 `rustup toolchain install <CI 版本> --component clippy`，再用 `cargo +<版本> clippy --all-targets -- -D warnings` 复核一遍。
- 格式化和 lint 只用 Biome（`bun run format` 自动修）。不要引入别的 formatter。
- 只改了几个文件时可以只跑 `bunx biome check <文件…>` 和对应包的 `bun run typecheck`。

## 前端约定

- 主题靠 `<html data-mode="light|dark">`，跟随系统，没有手动开关；样式只用 Kumo 的语义 token（`bg-kumo-base`、`text-kumo-subtle`、`border-kumo-line`…），不写 `dark:` 变体。
- Kumo 的 `Text` 组件没有 `className`；需要自定义样式时用原生标签 + token 类。
- 弹层必须一直渲染，用 `open` 控制；`LayerCard` 不要嵌套。
- Kumo `LayerDialog` 在运行时校验结构：`LayerDialog.Content` 的直接子元素只能是一个 `Title`、一个 `Body`、可选的 `Description` 和 `Actions`（表单放在 `Body` 里）；`LayerDialog.Actions` 里只能且必须是一个 `LayerDialog.Action`，取消 / 关闭按钮 Kumo 自己渲染。写错不是样式问题，是整页抛异常。
- 用户说「用某个 UI 库」时，指的是那个真实的库本身（装包、用它自带的组件/CLI），不是照着它的样式手搓一套。
- landing 的文案在 `app/i18n.ts`（zh / en / ja 三份都要补齐）；admin 的公共文案在 `app/lib/i18n.ts`，各页面自己的文案放在 `app/lib/strings/<page>.ts`（由 `i18n.ts` 展开进 `dict`，en / ja 的键必须和 zh 一一对应，缺键会在 typecheck 报错）。
- 环境变量一律 `VITE_` 前缀，构建期注入；admin 部署在子路径用 `BASE_PATH=/dash`。

## 文档

仓库里的文档给人读：中文为主，根目录和 `backend/` 各有 `README.en.md` / `README.ja.md` 对应翻译。改了命令、端口或部署方式时三份一起改。
