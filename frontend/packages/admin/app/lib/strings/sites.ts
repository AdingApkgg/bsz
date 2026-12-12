// Feature-scoped strings for the sites list route, spread into `app/lib/i18n.ts`.
// Keep `en` and `ja` keys identical to `zh`.

const zh = {
  "sites.col_trend": "近 7 天",
  "sites.new_site": "新建站点",
  "sites.create_title": "新建站点",
  "sites.create_desc": "在产生真实流量前预先登记域名，可同时配置来源白名单。",
  "sites.create_key_label": "站点标识（域名或主机）",
  "sites.create_key_placeholder": "blog.example.com",
  "sites.create_origin_label": "允许的 Origin（可选）",
  "sites.create_origin_placeholder": "https://blog.example.com",
  "sites.create_origin_hint": "留空则不限制来源；填写后仅接受匹配的 Origin / Referer。",
  "sites.create_submit": "创建",
  "sites.create_success": "站点 {{site}} 已创建",
  "sites.create_key_required": "请填写站点标识",
  "sites.origin_locked": "已限制来源：{{origin}}",
  "sites.empty_search": "没有匹配的站点",
  "sites.clear_search": "清除搜索",
} as const;

type Key = keyof typeof zh;

const en = {
  "sites.col_trend": "7d trend",
  "sites.new_site": "New site",
  "sites.create_title": "Create site",
  "sites.create_desc": "Pre-register a domain before traffic arrives, optionally locking its allowed origin.",
  "sites.create_key_label": "Site key (domain or host)",
  "sites.create_key_placeholder": "blog.example.com",
  "sites.create_origin_label": "Allowed origin (optional)",
  "sites.create_origin_placeholder": "https://blog.example.com",
  "sites.create_origin_hint":
    "Leave blank to allow any origin; otherwise only matching Origin / Referer headers are counted.",
  "sites.create_submit": "Create",
  "sites.create_success": "Created site {{site}}",
  "sites.create_key_required": "Enter a site key",
  "sites.origin_locked": "Origin restricted: {{origin}}",
  "sites.empty_search": "No matching sites",
  "sites.clear_search": "Clear search",
} as const satisfies Record<Key, string>;

const ja = {
  "sites.col_trend": "7 日間推移",
  "sites.new_site": "サイトを作成",
  "sites.create_title": "サイトを作成",
  "sites.create_desc": "アクセスが届く前にドメインを事前登録し、必要に応じて許可オリジンを設定します。",
  "sites.create_key_label": "サイトキー（ドメインまたはホスト）",
  "sites.create_key_placeholder": "blog.example.com",
  "sites.create_origin_label": "許可オリジン（任意）",
  "sites.create_origin_placeholder": "https://blog.example.com",
  "sites.create_origin_hint": "空欄の場合は制限なし。設定すると一致する Origin / Referer のみ集計します。",
  "sites.create_submit": "作成",
  "sites.create_success": "サイト {{site}} を作成しました",
  "sites.create_key_required": "サイトキーを入力してください",
  "sites.origin_locked": "オリジン制限: {{origin}}",
  "sites.empty_search": "一致するサイトがありません",
  "sites.clear_search": "検索をクリア",
} as const satisfies Record<Key, string>;

export const sitesStrings = { zh, en, ja } as const;
