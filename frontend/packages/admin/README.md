# @bsz/admin

Busuanzi 管理后台 SPA — 设计上挂在 dash 子域（如 `dash.bsz.example.com`），也可以挂在子路径（见下文的 `BASE_PATH`）。

只在后端配置了 `ADMIN_TOKEN` 时才有意义；空 token 时后端不挂载 `/api/admin/*`，前端会显示「未配置」提示。

## 路由

- `/welcome` — 首次添加后端连接
- `/app/overview` — 总览（统计卡带近 7/30/90 天环比 + 每日 PV/UV 趋势图或表格 + Top 站点柱状图 + PV 分布环形图 + 近 7 天活跃站点 + 最近活动）
- `/app/sites` — 站点列表（服务端搜索 / 排序 / 分页，7 天趋势迷你图，来源限制标记，新建站点，CSV 导出，批量删除）
- `/app/sites/:siteKey` — 站点详情（内联编辑 PV/UV 带环比 + 每日趋势图或表格 + 接入代码片段 + 允许来源限制 + 页面表（服务端搜索 / 排序 / 分页、单页趋势、批量删除）+ 危险区）
- `/app/logs` — 活动日志（服务端搜索 + 按操作筛选 + 分页，时间按本地时区显示）
- `/app/settings` — 连接管理 + 外观 + 运行状态（`/api/admin/info`）+ 数据工具（import / JSON 快照与 CSV 导出 / sitemap 同步）

⌘K / Ctrl+K 命令面板覆盖所有导航 + 语言切换 + 数据导出，输入时会实时搜索后端的站点并直接跳转。

## 自动刷新

总览、站点、日志这些只读页面默认每 30 秒自动重新拉一次数据，顶栏显示「N 秒前更新」和手动刷新按钮；计时器菜单里可以关掉或改成 10 秒 / 30 秒 / 1 分钟 / 5 分钟（都记在 localStorage）。标签页切到后台时暂停，回到前台立刻刷新一次。列表页的搜索、排序、分页条件都同步在 URL 上，刷新和分享链接不丢状态。

## 环境变量

| 变量 | 必需 | 作用 |
|---|---|---|
| `VITE_API_BASE_URL` | 否 | 预置第一条后端连接的地址。用户也可在 UI 里手动增删改 |
| `BASE_PATH` | 否 | 部署在子路径时设成 `/dash`，资源路径和路由 basename 一起跟着走 |

不设置 `VITE_API_BASE_URL` 也行 — 用户进入 `/welcome` 时手动填后端地址即可。

## 开发

```bash
bun run dev          # http://localhost:12705
```

后端默认 `http://localhost:12700`，需要先在后端设 `ADMIN_TOKEN` 并启动。

## 构建

```bash
VITE_API_BASE_URL=https://bsz.example.com bun run build
# → dist/
```

`dist/` 含 SPA 兜底：`404.html`、`_redirects`、`.nojekyll`。

## 部署

### GitHub Pages

```yaml
name: Deploy admin
on:
  push:
    branches: [main]
    paths:
      - "frontend/packages/admin/**"
jobs:
  deploy:
    runs-on: ubuntu-latest
    permissions: { contents: read, pages: write, id-token: write }
    steps:
      - uses: actions/checkout@v4
      - uses: oven-sh/setup-bun@v2
      - run: bun install
        working-directory: frontend
      - run: bun run build:admin
        working-directory: frontend
        env:
          VITE_API_BASE_URL: ${{ vars.API_BASE_URL }}
      - uses: actions/configure-pages@v5
      - uses: actions/upload-pages-artifact@v3
        with: { path: frontend/packages/admin/dist }
      - uses: actions/deploy-pages@v4
```

仓库 Settings → Variables → 加 `API_BASE_URL=https://bsz.example.com`。

⚠️ GitHub Pages 子域 (CNAME) 要在 Settings → Pages → Custom domain 填 `dash.bsz.example.com`，DNS 加 CNAME 指向 `<user>.github.io`。

### Cloudflare Pages

Build command：`cd frontend && bun install && bun run build:admin`
Output directory：`frontend/packages/admin/dist`
环境变量：`VITE_API_BASE_URL=https://bsz.example.com`

CF Pages → 项目 → Custom domains 加 `dash.bsz.example.com`。

### Caddy (自托管)

```caddyfile
dash.bsz.example.com {
  root * /var/www/admin
  encode zstd gzip
  try_files {path} /index.html
  file_server
}
```

挂在子路径（`https://bsz.example.com/dash/`）时用 `BASE_PATH=/dash bun run build`，完整一体化配置见 [`deploy/Caddyfile`](../../../deploy/Caddyfile) 与 [`backend/example/Caddyfile`](../../../backend/example/Caddyfile)。

## 与后端的契约

- `Authorization: Bearer <token>`（或 `X-Admin-Token`）header 做鉴权；不再使用 URL query 传 token
- SSE 端点（sitemap 同步）先调 `POST /api/admin/sync/ticket` 换取 60 秒一次性 ticket，再以 `?ticket=<ticket>` 建立 `EventSource`
- 导出接口返回 JSON 快照（`busuanzi-YYYYMMDD-HHMMSS.json`），导入同时兼容 JSON 快照和旧版 SQLite `data.db`
- 列表接口支持服务端 `search` / `sort` / `order`（`/keys`、`/pages`、`/logs`），趋势数据来自 `/stats/daily`、`/sites/{site_key}/daily`、`/pages/daily`、`/stats/sites/daily`

详见 [app/lib/api.ts](app/lib/api.ts)。

## 技术栈

- [React Router](https://reactrouter.com/) 8（SPA 模式：`ssr: false`，路由表整体打进首屏）
- [Vite](https://vitejs.dev/) 8 + [Tailwind CSS](https://tailwindcss.com/) 4
- [Kumo UI](https://kumo-ui.com/)（`@cloudflare/kumo`）：组件、主题、面包屑、工具栏、命令面板、Toast（撤销操作走 Toast action）；暗色靠 `<html data-mode="dark">`，跟随系统
- [Recharts](https://recharts.org/) 图表，配色和图例取自 Kumo 的 `ChartPalette` / `ChartLegend`
- [Motion](https://motion.dev/) 过渡动效 + [Phosphor Icons](https://phosphoricons.com/)
- [Biome](https://biomejs.dev/) lint + format
