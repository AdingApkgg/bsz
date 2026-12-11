# @bsz/landing

介绍页 — 预渲染的静态站点，**不依赖任何后端**。设计上挂在 apex 域名（如 `bsz.example.com`）。落地页有意**不暴露管理后台入口** — admin 是单独的应用，部署到 dash 子域，普通访客不需要看到。

## 内容

- Hero（项目名 + 一句话定位）
- 特性卡片、API 方法列表 + 注意事项、HTML 嵌入示例代码
- 右上角：GitHub 链接 + 语言切换（zh / en / ja）
- 主题跟随系统（light / dark），没有手动开关
- SEO：每个语言一份独立的 `<title>` / canonical / hreflang / og:* / JSON-LD，构建时就写进 HTML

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
