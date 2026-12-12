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
    api_header_text: "需带 x-bsz-referer 为当前页 URL",
    api_cookie_hint: "访客识别",
    api_cookie_text: "Cookie busuanziId，跟原版兼容",
    stats_site_pv: "站点访问 (PV)",
    stats_site_uv: "站点访客 (UV)",
    stats_page_pv: "本页访问",
    stats_loading: "加载中…",
    comments_title: "评论",
    response_title: "响应格式",
    response_hint: "POST /api 与 GET /api 都返回如下结构：",
    response_field_site_pv: "站点总访问量",
    response_field_site_uv: "站点独立访客数",
    response_field_page_pv: "当前页面访问量",
    quickstart_title: "快速接入",
    quickstart_hint: "几行代码即可为网站加上访客统计：",
    quickstart_step1: "发送请求",
    quickstart_step1_text: '向后端 /api 发 POST 请求，带 credentials: "include" 与 x-bsz-referer 头。',
    quickstart_step2: "解析响应",
    quickstart_step2_text: "await res.json() 取出 { success, data: { site_pv, site_uv, page_pv } }。",
    quickstart_step3: "展示数据",
    quickstart_step3_text: "把 data.site_pv 等字段写入页面对应的 DOM 元素。",
    example_title: "完整示例",
    example_hint: "复制到 HTML 页面，把 URL 替换成你的后端：",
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
    api_header_text: "Send `x-bsz-referer` with the page URL",
    api_cookie_hint: "Visitor id",
    api_cookie_text: "Cookie `busuanziId`, compatible with original",
    stats_site_pv: "Site views (PV)",
    stats_site_uv: "Site visitors (UV)",
    stats_page_pv: "This page",
    stats_loading: "Loading…",
    comments_title: "Comments",
    response_title: "Response shape",
    response_hint: "Both POST /api and GET /api return this structure:",
    response_field_site_pv: "Total site page views",
    response_field_site_uv: "Unique site visitors",
    response_field_page_pv: "Views for the current page",
    quickstart_title: "Quick start",
    quickstart_hint: "Add visitor stats to your site in a few lines:",
    quickstart_step1: "Send the request",
    quickstart_step1_text:
      'POST to your backend /api with credentials: "include" and an x-bsz-referer header.',
    quickstart_step2: "Parse the response",
    quickstart_step2_text: "await res.json() to read { success, data: { site_pv, site_uv, page_pv } }.",
    quickstart_step3: "Render",
    quickstart_step3_text: "Write data.site_pv (and friends) into your DOM where you want the counts shown.",
    example_title: "Full example",
    example_hint: "Paste into your HTML, swap the URL for your backend:",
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
    api_header_text: "現在のページ URL を `x-bsz-referer` で送る",
    api_cookie_hint: "訪問者ID",
    api_cookie_text: "Cookie `busuanziId` — 本家互換",
    stats_site_pv: "サイト PV",
    stats_site_uv: "サイト UV",
    stats_page_pv: "ページ PV",
    stats_loading: "読み込み中…",
    comments_title: "コメント",
    response_title: "レスポンス形式",
    response_hint: "POST /api と GET /api は次の形を返します：",
    response_field_site_pv: "サイト全体の PV",
    response_field_site_uv: "サイト全体の UV",
    response_field_page_pv: "現在ページの PV",
    quickstart_title: "クイックスタート",
    quickstart_hint: "数行で訪問統計を追加できます：",
    quickstart_step1: "リクエスト送信",
    quickstart_step1_text:
      'バックエンドの /api に POST。credentials: "include" と x-bsz-referer ヘッダー必須。',
    quickstart_step2: "レスポンス解析",
    quickstart_step2_text: "await res.json() で { success, data: { site_pv, site_uv, page_pv } } を取得。",
    quickstart_step3: "表示",
    quickstart_step3_text: "data.site_pv などを表示したい DOM 要素に書き込みます。",
    example_title: "完全な例",
    example_hint: "HTML に貼り付け、URL をあなたのバックエンドに差し替えてください：",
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
