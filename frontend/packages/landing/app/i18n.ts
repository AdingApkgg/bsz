// Tiny i18n for the landing page — separate dict from admin (much smaller).
// Strings are few enough that a plain dict lookup beats pulling in an i18n lib.
//
// Source of truth for the active locale is the URL path: `/` is zh (the
// project's primary audience), each other locale lives at `/<code>`. Each
// locale is prerendered with its own <head>, so everything locale-dependent
// (title, description, canonical, hreflang, og:*) is derived from the URL
// instead of being patched in after hydration.
export type Locale = "zh" | "en" | "ja";

export const dict = {
  zh: {
    brand: "不蒜子.rs",
    meta_title: "不蒜子 · 自托管的网站访客计数器",
    meta_description:
      "不蒜子是一个简洁的网站访客统计服务，基于 Rust、PostgreSQL 与 Valkey，兼容原版 busuanzi。支持 site_pv、site_uv、page_pv 实时统计、每日趋势与 Docker Compose 一键部署。",
    subtitle: "网站访客统计 · 自托管 · Rust + PostgreSQL + Valkey",
    features_title: "特性",
    features: [
      "Rust 高性能后端",
      "Valkey 实时计数与 HLL 去重",
      "PostgreSQL 持久化与按日趋势",
      "Docker Compose 一键部署",
      "兼容原版 busuanzi",
      "可插拔控制台",
    ],
    api_title: "API",
    api_post: "统计并返回 PV/UV",
    api_get: "仅获取（不计数）",
    api_put: "仅上报（不返回）",
    api_ping: "健康检查",
    api_header_hint: "请求头",
    api_header_text: "x-bsz-referer 传当前页面的来源和路径，不传查询参数或片段",
    api_cookie_hint: "访客识别",
    api_cookie_text: "Cookie busuanziId，跟原版兼容",
    stats_site_pv: "站点访问 (PV)",
    stats_site_uv: "站点访客 (UV)",
    stats_page_pv: "本页访问",
    stats_loading: "加载中…",
    comments_title: "评论",
    response_title: "响应格式",
    response_hint: "POST /api 与 GET /api 返回 200 时的结构：",
    response_field_site_pv: "站点总访问量",
    response_field_site_uv: "站点独立访客数",
    response_field_page_pv: "当前页面访问量",
    quickstart_title: "一行脚本接入",
    quickstart_hint:
      "把 bsz.example.com 换成你的自托管域名。确保 /bsz.js 返回脚本、/api 指向后端；纯静态站需另配 API 反代。",
    quickstart_step1: "在页面里引入一次",
    quickstart_step1_text:
      "移除旧计数脚本或手写上报。页面加载时向脚本同目录的 api 发送一次 POST，只传来源和路径，不含查询参数和片段。路径中不要放敏感信息。",
    quickstart_step2: "可选：显示统计数字",
    quickstart_step2_text:
      "按需放置下方占位符。旧版 busuanzi_value_* 和 busuanzi_container_* 可保留。不放占位符也会计数。",
    quickstart_step3: "验证首次访问",
    quickstart_step3_text:
      "在浏览器网络面板查看 POST /api：200 且 success 为 true 表示成功。403 检查允许的来源，429 表示限流，202 buffered 表示已排队、尚未确认入账。不要重发。",
    variants: "仅计数和 SPA 接入",
    variants_hint:
      "以下任一脚本替换第 1 步，不能叠加。SPA 自动与手动模式二选一；连续相同路径只计一次，仅查询参数或锚点变化不计。",
    silent_script: "仅计数：PUT 不修改页面。204 也可能表示已排队。",
    spa_auto: "自动：计首屏，再监听 pushState、replaceState 和 popstate 引起的路径变化。",
    spa_manual: "手动：不自动计首屏，不监听路由。脚本加载后，在首屏和每次路由提交后调用 window.bsz.track()。",
    example_title: "直接调用 API（替代脚本）",
    example_hint: "已有客户端可以继续使用。下面的 POST 和 PUT 都会计数，别与脚本同时用：",
    get_title: "仅获取（不计数）",
    get_hint: "用 GET 只读取计数，不增加 PV/UV — 适合仪表盘场景：",
    put_title: "静默上报",
    put_hint: "用 PUT 只提交访问记录、不返回 body — 适合无需展示的场景：",
    code_label: "示例代码",
    error_title: "页面出了点问题",
    error_body: "刷新一下，或者回到首页。",
    error_home: "回到首页",
    copy_code: "复制代码",
    copied: "已复制",
    footer_tagline: "Powered by Rust · Frontend by React",
  },
  en: {
    brand: "bsz.rs",
    meta_title: "Busuanzi · self-hosted visitor counter",
    meta_description:
      "Self-hosted visitor counter powered by Rust, PostgreSQL, and Valkey. Drop-in for the original busuanzi script with real-time PV/UV, daily trends, and Docker Compose deployment.",
    subtitle: "Self-hosted visitor counter · Rust + PostgreSQL + Valkey",
    features_title: "Features",
    features: [
      "Fast Rust backend",
      "Valkey real-time counters & HLL UV",
      "PostgreSQL storage & daily trends",
      "Docker Compose ready",
      "Drop-in for busuanzi",
      "Pluggable dashboard",
    ],
    api_title: "API",
    api_post: "Count + return PV/UV",
    api_get: "Read only (no count)",
    api_put: "Write only (no body)",
    api_ping: "Health check",
    api_header_hint: "Headers",
    api_header_text: "Send the page origin and path in x-bsz-referer, without query or fragment",
    api_cookie_hint: "Visitor id",
    api_cookie_text: "Cookie `busuanziId`, compatible with original",
    stats_site_pv: "Site views (PV)",
    stats_site_uv: "Site visitors (UV)",
    stats_page_pv: "This page",
    stats_loading: "Loading…",
    comments_title: "Comments",
    response_title: "Response shape",
    response_hint: "HTTP 200 responses from POST /api and GET /api:",
    response_field_site_pv: "Total site page views",
    response_field_site_uv: "Unique site visitors",
    response_field_page_pv: "Views for the current page",
    quickstart_title: "One-line setup",
    quickstart_hint:
      "Replace bsz.example.com with your own host. Serve the script at /bsz.js and the backend at /api. Static-only hosting needs an API proxy.",
    quickstart_step1: "Include once per page",
    quickstart_step1_text:
      "Remove previous counting scripts or write calls. On load, the script sends one POST to api in its own directory. It sends the origin and path without the query or fragment. Avoid sensitive paths.",
    quickstart_step2: "Optional: show counts",
    quickstart_step2_text:
      "Add any placeholders below, or keep legacy busuanzi_value_* and busuanzi_container_* IDs. Counting works without placeholders too.",
    quickstart_step3: "Verify your first visit",
    quickstart_step3_text:
      "Inspect POST /api in the browser Network panel. Look for 200 with success: true. For 403 check allowed origin; 429 means rate limited; 202 buffered means queued, not yet confirmed. Do not resend.",
    variants: "Count only and SPA options",
    variants_hint:
      "Replace step 1 with one alternative. Choose auto or manual, never both. Consecutive identical paths count once; query or fragment changes do not count.",
    silent_script: "Count only: PUT leaves the DOM untouched. 204 can also mean queued.",
    spa_auto: "Auto: counts the initial page and each path change via pushState, replaceState or popstate.",
    spa_manual:
      "Manual: no initial request or listeners. Once loaded, call window.bsz.track() on first render and after each route commit.",
    example_title: "Direct API alternative",
    example_hint:
      "Existing clients still work. POST and PUT both count visits; do not combine them with the script:",
    get_title: "Read only (no counting)",
    get_hint: "Use GET to read counts without incrementing — ideal for dashboards:",
    put_title: "Silent submit",
    put_hint: "Use PUT to record a hit without reading the response body:",
    code_label: "Snippet",
    error_title: "Something went wrong",
    error_body: "Try refreshing, or head back to the home page.",
    error_home: "Back to home",
    copy_code: "Copy code",
    copied: "Copied",
    footer_tagline: "Powered by Rust · Frontend by React",
  },
  ja: {
    brand: "bsz.rs",
    meta_title: "Busuanzi · セルフホスト型訪問カウンター",
    meta_description:
      "Rust・PostgreSQL・Valkey で動くセルフホスト型の訪問カウンター。本家 busuanzi 互換、リアルタイム PV/UV、日別推移、Docker Compose デプロイに対応。",
    subtitle: "セルフホスト型訪問カウンター・Rust + PostgreSQL + Valkey",
    features_title: "特徴",
    features: [
      "高速な Rust バックエンド",
      "Valkey リアルタイム集計・HLL 重複排除",
      "PostgreSQL 永続化・日別推移",
      "Docker Compose 対応",
      "busuanzi 互換",
      "プラガブルなダッシュボード",
    ],
    api_title: "API",
    api_post: "カウント + PV/UV を返す",
    api_get: "取得のみ（カウントなし）",
    api_put: "送信のみ（返却なし）",
    api_ping: "ヘルスチェック",
    api_header_hint: "ヘッダー",
    api_header_text: "x-bsz-referer にオリジンとパスを指定。クエリとフラグメントは除く",
    api_cookie_hint: "訪問者ID",
    api_cookie_text: "Cookie `busuanziId` — 本家互換",
    stats_site_pv: "サイト PV",
    stats_site_uv: "サイト UV",
    stats_page_pv: "ページ PV",
    stats_loading: "読み込み中…",
    comments_title: "コメント",
    response_title: "レスポンス形式",
    response_hint: "POST /api と GET /api が 200 を返す場合：",
    response_field_site_pv: "サイト全体の PV",
    response_field_site_uv: "サイト全体の UV",
    response_field_page_pv: "現在ページの PV",
    quickstart_title: "1 行で導入",
    quickstart_hint:
      "bsz.example.com を自分のホスト名に変更し、/bsz.js でスクリプトを、/api でバックエンドを提供してください。静的ホスティングのみの場合は API プロキシが必要です。",
    quickstart_step1: "ページに一度だけ追加",
    quickstart_step1_text:
      "既存の計測スクリプトや送信処理は削除してください。読み込み時に同じ階層の api へ 1 回 POST。オリジンとパスのみを送り、クエリとフラグメントは除きます。機密情報を含むパスは避けてください。",
    quickstart_step2: "任意：数値を表示",
    quickstart_step2_text:
      "必要な要素だけ追加できます。従来の busuanzi_value_* と busuanzi_container_* も使用可能。要素がなくても計測します。",
    quickstart_step3: "初回アクセスを確認",
    quickstart_step3_text:
      "ブラウザのネットワークパネルで POST /api が 200 かつ success: true なら成功です。403 は許可オリジンを確認、429 はレート制限、202 buffered はキュー待ちで未確定です。再送しないでください。",
    variants: "計測のみ・SPA の設定",
    variants_hint:
      "手順 1 をいずれか一つで置き換えます。自動と手動は併用できません。連続する同一パスは 1 回だけ計測し、クエリやフラグメントのみの変更は無視します。",
    silent_script: "計測のみ：PUT で送信し、DOM は変更しません。204 はキュー待ちの場合もあります。",
    spa_auto: "自動：初回と pushState、replaceState、popstate によるパス変更を計測します。",
    spa_manual:
      "手動：初回の自動送信もルートの監視も行いません。読み込み後、初回表示とルート確定ごとに window.bsz.track() を呼びます。",
    example_title: "API を直接呼び出す場合",
    example_hint:
      "既存のクライアントも使用可能です。POST と PUT はどちらも計測するため、スクリプトと併用しないでください：",
    get_title: "取得のみ（カウントなし）",
    get_hint: "GET でカウントを増やさず取得 — ダッシュボード向け：",
    put_title: "サイレント送信",
    put_hint: "PUT で本文を返さずアクセス記録のみ送信：",
    code_label: "サンプル",
    error_title: "問題が発生しました",
    error_body: "再読み込みするか、トップへお戻りください。",
    error_home: "トップへ戻る",
    copy_code: "コードをコピー",
    copied: "コピーしました",
    footer_tagline: "Powered by Rust · Frontend by React",
  },
} as const;

export type DictKey = keyof (typeof dict)["zh"];
export const LOCALE_LIST: readonly Locale[] = ["zh", "en", "ja"] as const;

export const HTML_LANG: Record<Locale, string> = {
  zh: "zh-CN",
  en: "en",
  ja: "ja",
};

// Open Graph wants underscore-separated language_REGION codes.
export const OG_LOCALE: Record<Locale, string> = {
  zh: "zh_CN",
  en: "en_US",
  ja: "ja_JP",
};

const SHORT: Record<Locale, string> = {
  zh: "中",
  en: "EN",
  ja: "日",
};
const FULL: Record<Locale, string> = {
  zh: "中文",
  en: "English",
  ja: "日本語",
};
export const localeShortLabel = (l: Locale) => SHORT[l];
export const localeFullLabel = (l: Locale) => FULL[l];

export const GITHUB_URL = "https://github.com/AdingApkgg/bsz";

/**
 * Canonical origin of the deployment, without a trailing slash. Set
 * `VITE_SITE_URL` at build time so canonical / og:url / hreflang / sitemap
 * entries are absolute. The placeholder matches the one postbuild stamps
 * into the public text assets, so an unset variable yields one visible
 * placeholder origin everywhere instead of a mix of relative and fake URLs.
 */
const SITE_URL = (import.meta.env.VITE_SITE_URL ?? "https://your-domain.example").replace(/\/+$/, "");
export function siteUrl(path: string): string {
  return `${SITE_URL}${path}`;
}

// First path segment → locale. `/` (or anything unrecognised) is zh.
export function parseLocaleFromPath(pathname: string): Locale {
  const seg = pathname.replace(/^\/+|\/+$/g, "").split("/")[0] ?? "";
  return LOCALE_LIST.includes(seg as Locale) ? (seg as Locale) : "zh";
}

// Locale → URL path. zh is the apex (`/`), every other locale gets `/<code>`.
export function localePath(l: Locale): string {
  return l === "zh" ? "/" : `/${l}`;
}

// The whole site lives on one catch-all route (`/*`). Its splat param is ""
// at the apex and the locale code otherwise, so the locale never leaves the
// URL — `/` is zh, `/en` and `/ja` are the other two.
export function localeFromSplat(splat: string | undefined): Locale {
  return parseLocaleFromPath(`/${splat ?? ""}`);
}

// False for stray paths that fall into the splat (`/foo`, `/en/extra`) — the
// page redirects those back to the apex.
export function isLocaleSplat(splat: string | undefined): boolean {
  const seg = (splat ?? "").replace(/^\/+|\/+$/g, "");
  return seg === "" || LOCALE_LIST.includes(seg as Locale);
}

type Dict = (typeof dict)["zh"];

// en/ja fall back to zh for a key that somehow went missing.
export function t<K extends DictKey>(key: K, locale: Locale): Dict[K] {
  return (dict[locale][key] ?? dict.zh[key]) as Dict[K];
}

export function metaTitle(locale: Locale): string {
  return dict[locale].meta_title;
}

export function metaDescription(locale: Locale): string {
  return dict[locale].meta_description;
}
