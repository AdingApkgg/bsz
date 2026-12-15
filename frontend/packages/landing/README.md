# @bsz/landing

介绍页 — 预渲染的静态站点，**不依赖任何后端**。设计上挂在 apex 域名（如 `bsz.example.com`）。落地页有意**不暴露管理后台入口** — admin 是单独的应用，部署到 dash 子域，普通访客不需要看到。

## 内容

- Hero（项目名 + 一句话定位）
- 特性卡片、API 方法列表 + 注意事项、HTML 嵌入示例代码
- 右上角：GitHub 链接 + 语言切换（zh / en / ja）
- 主题跟随系统（light / dark），没有手动开关
- SEO：每个语言一份独立的 `<title>` / canonical / hreflang / og:* / JSON-LD，构建时就写进 HTML

## 自托管接入

构建产物 `dist/bsz.js` 来自 `public/bsz.js`，不依赖框架。让同一目录的 `api` 指向后端（根目录部署即 `/api`）。完整 Caddy 部署已包含静态文件和 API 路由；纯静态托管或只运行后端不会同时提供二者。把下面域名换成自己的，在目标页面引入一次，移除其他计数脚本或手写 POST / PUT：

```html
<script defer src="https://bsz.example.com/bsz.js"></script>
```

默认加载时 POST 一次，即使没有占位符也计数。需要展示时按需添加：

```html
站点访问 <span id="bsz_site_pv">-</span>
站点访客 <span id="bsz_site_uv">-</span>
本页访问 <span id="bsz_page_pv">-</span>
```

- 兼容 `busuanzi_value_site_pv`、`busuanzi_value_site_uv`、`busuanzi_value_page_pv` 和对应 `busuanzi_container_*`。不需要数字时也可在脚本标签加 `data-display="none"`，改用 PUT，不触碰 DOM。204 也可能表示已排队。
- SPA 二选一：加 `data-spa="auto"` 自动计首屏和 `pushState`、`replaceState`、`popstate` 引起的路径变化；或加 `data-spa="manual"`，脚本加载后由路由器在首屏和每次路由提交后调用 `window.bsz.track()`，不自动计首屏、不挂监听器。手动模式需保留 `window.bsz` 名称。重复引入以第一次为准，连续相同路径只计一次，返回旧路径会重新计数。仅查询参数或哈希变化不计。
- 计数请求带 `credentials: "include"`；`x-bsz-referer` 只含来源与路径，路径不要放敏感信息。脚本文件本身的加载遵循页面的 Referrer-Policy，必要时给标签加 `referrerpolicy="no-referrer"`。CSP 需允许相应的 `script-src` 和 `connect-src`。
- 首次验证：先用 GET /api 读取目标路径的 `page_pv` 基线，再真实访问该页，检查 `page_pv` 是否增加。GET 不校验写入来源，增长也可能来自其他访问。目标页的 POST 返回 403 时检查允许的 Origin（协议、主机、端口），429 表示限流，202 buffered 表示排队中。脚本不自动重试，切勿补发。

离线回归：在本包运行 `bun test tests`（模拟 DOM、History 和 fetch，不发真实请求）。

## 路由

| 路径 | 语言 |
|---|---|
| `/` | 简体中文 |
| `/en` | English |
| `/ja` | 日本語 |

三个路径共用同一个页面组件，切换语言只换 URL 和文案，不重新挂载。其它路径（如 `/foo`）由 splat 路由接住并重定向回 `/`。

## 环境变量

全部可选，构建时注入：

| 变量 | 作用 |
|---|---|
| `VITE_SITE_URL` | 站点的正式地址，用于 canonical / og:image / sitemap / robots，以及替换 `public/` 里的 `__SITE_URL__` 占位符 |
| `VITE_DEMO_API` | 设了就在 Hero 下面显示实时统计（总 PV / 总 UV / 本页 PV），请求 `POST <url>/api` |
| `VITE_ARTALK_SERVER` | 设了就在页尾嵌入 Artalk 评论 |
| `VITE_ARTALK_SITE_NAME` | Artalk 的 site 名，默认 `Busuanzi` |

仓库里的 `.env.production` 记录了正式站的取值；本地想避开它，在命令前显式传空值即可。

## 开发

```bash
bun run dev          # http://localhost:12702
```

## 构建

```bash
bun run build
# → dist/：index.html、en/index.html、ja/index.html + 静态资源
```

`dist/` 里同时包含 `404.html`、`_redirects`、`.nojekyll`，可直接丢任何静态托管。
`scripts/postbuild.ts` 在 `react-router build` 之后负责：把 `build/client/` 整理成 `dist/`、替换 `__SITE_URL__`、生成兜底文件。

类型检查：`bun run typecheck`（先跑 `react-router typegen` 再 `tsc`）。

## 部署到 apex 域

### GitHub Pages (项目根路径)

仓库设置 → Pages → 自定义域名 `bsz.example.com`，Branch 选 `gh-pages` 或 Actions 发布。最小 workflow：

```yaml
name: Deploy landing
on:
  push:
    branches: [main]
    paths: ["frontend/packages/landing/**"]
jobs:
  deploy:
    runs-on: ubuntu-latest
    permissions: { contents: read, pages: write, id-token: write }
    steps:
      - uses: actions/checkout@v4
      - uses: oven-sh/setup-bun@v2
      - run: bun install
        working-directory: frontend
      - run: bun run build:landing
        working-directory: frontend
      - uses: actions/configure-pages@v5
      - uses: actions/upload-pages-artifact@v3
        with: { path: frontend/packages/landing/dist }
      - uses: actions/deploy-pages@v4
```

### Cloudflare Pages

Build command：`cd frontend && bun install && bun run build:landing`
Output directory：`frontend/packages/landing/dist`

### Caddy (自托管)

```caddyfile
bsz.example.com {
  root * /var/www/landing
  encode zstd gzip
  try_files {path} {path}/ /index.html
  file_server
}
```

完整一体化配置见 [`deploy/Caddyfile`](../../../deploy/Caddyfile)。

## 技术栈

- [React Router](https://reactrouter.com/) 8（framework 模式，`prerender` 三语页面）
- [Vite](https://vitejs.dev/) 8 + [Tailwind CSS](https://tailwindcss.com/) 4
- [Kumo UI](https://kumo-ui.com/)（`@cloudflare/kumo`）组件与主题，`data-mode="dark"` 切暗色
- [Motion](https://motion.dev/)（数字滚动等客户端动效）+ CSS keyframes 做入场动画
- [Artalk](https://artalk.js.org/) 评论（可选）
- [Biome](https://biomejs.dev/) lint + format

## 跟 admin 的关系

零耦合。访客知道 admin 在哪里只能靠链接外传 / 你在自己的文档里写 dash 子域。landing 本身不会提及 admin 的存在。
