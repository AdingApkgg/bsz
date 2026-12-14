// Console strings for zh / en / ja.
//
// Shape: `dict[locale][dot.notation.key] = string`. Strings can contain
// `{{var}}` placeholders. Missing keys fall back to the `zh` source dict, then
// to the key itself — so a typo is loud but doesn't blow up the UI.
//
// `useT()` is the reactive entry point for components (re-renders on locale
// change); plain `t()` reads the current locale and is for code outside the
// render tree (api helpers, event handlers).

import { useCallback, useSyncExternalStore } from "react";
import { logsStrings } from "./strings/logs";
import { overviewStrings } from "./strings/overview";
import { siteStrings } from "./strings/site";
import { sitesStrings } from "./strings/sites";

export const dict = {
  zh: {
    // navigation
    "nav.overview": "总览",
    "nav.sites": "站点",
    "nav.logs": "日志",
    "nav.settings": "设置",

    // top bar
    "top.search": "搜索 / 命令",
    "top.theme": "主题",
    "top.language": "语言",
    "top.no_connection": "未选择连接",
    "top.add_connection": "添加连接",

    // theme
    "theme.system": "跟随系统",
    "theme.light": "亮色",
    "theme.dark": "暗色",

    // welcome
    "welcome.title": "Busuanzi",
    "welcome.subtitle": "网站访客统计 · 自托管",
    "welcome.no_conn_title": "添加第一个后端连接",
    "welcome.no_conn_body":
      "前端纯静态，需要指向你的 busuanzi 后端地址。后端 ADMIN_TOKEN 设了之后才能管理数据。",
    "welcome.continue": "进入控制台",
    "welcome.test_no_token": "可达（token 未填，admin 不可用）",
    "welcome.deploy_hint": "前端纯静态，可部署到 GitHub Pages / Cloudflare Pages / 任意静态托管。",
    "welcome.backend_docs": "后端文档",

    // overview
    "overview.title": "总览",
    "overview.sites": "站点",
    "overview.pages": "页面",
    "overview.total_pv": "总 PV",
    "overview.total_uv": "总 UV",
    "overview.top_sites": "站点 PV 排行",
    "overview.pv_share": "PV 分布",
    "overview.recent_activity": "最近活动",
    "overview.no_activity": "暂无日志",
    "overview.other": "其他",
    "overview.no_admin_token": "当前连接未配置 admin token，无法查看统计数据。",
    "overview.daily_trend": "每日趋势",
    "trend.days_7": "7 天",
    "trend.days_30": "30 天",
    "trend.days_90": "90 天",

    // sites
    "sites.title": "站点",
    "sites.search_placeholder": "搜索站点…",
    "sites.col_site": "站点",
    "sites.col_pv": "PV",
    "sites.col_uv": "UV",
    "sites.col_pages": "页面",
    "sites.empty": "暂无数据",
    "sites.batch_delete": "批量删除",
    "sites.selected": "已选",
    "sites.sort": "排序",
    "sites.select_all": "全选",
    "sites.select_site": "选择 {{site}}",
    "sites.open": "打开站点",
    "sites.batch_delete_hint": "将删除所选站点及其全部页面，不可撤销。",

    // site detail
    "site.back": "返回站点列表",
    "site.edit_pv": "编辑 PV",
    "site.edit_uv": "编辑 UV",
    "site.rename": "重命名",
    "site.merge": "合并到…",
    "site.delete": "删除站点",
    "site.pages": "页面",
    "site.danger": "危险操作",
    "site.danger_hint": "重命名/合并/删除不可撤销（仅编辑 PV/UV 可 undo）",
    "site.new_key": "新域名",
    "site.merge_target": "目标站点",
    "site.col_path": "路径",
    "site.not_found": "站点不存在：可能已被删除或重命名。",
    "site.daily_trend": "每日趋势",
    "site.origin_title": "来源限制（Allowed Origin）",
    "site.origin_hint": "设置后仅接受来自该 Origin 的计数写入（留空不限制）。",
    "site.origin_placeholder": "https://example.com",
    "site.origin_clear": "清除限制",
    "site.origin_saved": "已保存来源限制",
    "site.origin_cleared": "已清除来源限制",

    // logs
    "logs.title": "操作日志",
    "logs.col_time": "时间",
    "logs.col_action": "操作",
    "logs.col_detail": "详情",
    "logs.col_ip": "IP",
    "logs.empty": "暂无日志",
    "logs.filter_action": "全部操作",
    "logs.no_admin_token": "当前连接未配置 admin token，无法查看操作日志。",

    // settings
    "settings.title": "设置",
    "settings.connections": "连接",
    "settings.appearance": "外观",
    "settings.data": "数据",
    "settings.add": "新增",
    "settings.import_db": "导入快照或 data.db",
    "settings.export_db": "导出快照",
    "settings.sitemap_sync": "Sitemap 同步",
    "settings.connections_hint": "管理你要连接的 busuanzi 后端。",
    "settings.no_connections": "暂无连接",
    "settings.no_admin_token_hint": "在当前连接配置 ADMIN_TOKEN 之后才能使用数据工具。",
    "settings.export_hint": "下载 JSON 数据快照",
    "settings.import_warn": "⚠ 将覆盖现有数据",
    "settings.import_btn": "导入",
    "settings.sync_hint": "从 sitemap 拉取 busuanzi.ibruce.info 历史数据（增量合并，不覆盖）。",
    "settings.sync_btn": "同步",
    "settings.parsing_xml": "正在解析上传的 XML…",
    "settings.found_urls": "发现 {{n}} 个 URL",
    "settings.fetching_sitemap": "正在获取 sitemap…",
    "settings.sync_error": "同步错误",
    "settings.connection_lost": "连接已断开",
    "settings.download": "下载",
    "settings.choose_file": "选择文件",
    "settings.clear_file": "清除已选文件",
    "settings.no_file": "未选择文件",
    "settings.sitemap_url": "Sitemap 地址",
    "settings.concurrency": "并发数",

    // connection form
    "conn.name": "名称",
    "conn.base_url": "后端 URL",
    "conn.token": "Admin Token",
    "conn.token_optional": "（可选，用于 admin API）",
    "conn.test": "测试",
    "conn.verify_token": "验证 token",
    "conn.delete": "删除连接",
    "conn.delete_hint": "仅从此列表移除，不影响后端数据。",
    "conn.delete_confirm": "确定删除「{{name}}」？保存的 token 也会一并移除。",
    "conn.activate": "切换到此连接",
    "conn.active": "当前",
    "conn.save": "保存",
    "conn.cancel": "取消",
    "conn.test_ok": "可达",
    "conn.test_unreachable": "无法连接",
    "conn.test_token_empty": "token 为空",
    "conn.test_token_invalid": "token 无效",
    "conn.test_admin_not_mounted": "后端未启用 admin（ADMIN_TOKEN 为空？）",

    // common
    "common.save": "保存",
    "common.cancel": "取消",
    "common.delete": "删除",
    "common.confirm": "确认",
    "common.loading": "加载中…",
    "common.error": "出错了",
    "common.success": "成功",
    "common.undo": "撤销",
    "common.search": "搜索",
    "common.prev": "上一页",
    "common.next": "下一页",
    "common.refresh": "刷新",
    "common.edit": "编辑",
    "common.actions": "操作",
    "nav.menu": "打开菜单",
    "cmd.hint_navigate": "移动",
    "cmd.hint_select": "选择",
    "kumo.close": "关闭",
    "kumo.optional": "可选",
    "kumo.optional_hint": "留空也可以",
    "top.refresh": "立即刷新",
    "top.auto_refresh": "自动刷新",
    "top.auto_refresh_on": "每 30 秒自动刷新，切到后台时暂停",
    "top.auto_refresh_off": "自动刷新已关闭",
    "top.updated": "{{n}} 秒前更新",
    "top.updated_now": "刚刚更新",
    "top.refreshing": "刷新中…",
    "error.title": "页面出了点问题",
    "error.body": "刷新一下，或者回到总览。",
    "error.back": "回到总览",
    "error.not_found": "页面不存在",
    "error.unauthorized": "token 无效或已失效，去设置里更新连接。",
    "common.required": "必填",
    "common.url_required": "请输入 URL",
    "common.file_required": "请选择文件",
    "common.url_or_file_required": "请输入 URL 或选择文件",
    "common.save_failed": "保存失败",
    "common.delete_failed": "删除失败",
    "common.rename_failed": "重命名失败",
    "common.merge_failed": "合并失败",
    "common.import_failed": "导入失败",
    "common.upload_failed": "上传失败",

    // delete confirmation, inline copy & pagination
    "del.title": "删除 {{name}}",
    "del.body": "确定永久删除 {{name}} 及其全部页面数据？此操作不可撤销。",
    "del.type_to_confirm": "输入 {{name}} 以确认：",
    "del.copy": "复制 {{name}} 到剪贴板",
    "del.input_label": "输入 {{name}} 以确认删除",
    "copy.action": "复制到剪贴板",
    "copy.copied": "已复制",
    "pager.nav": "分页",
    "pager.first": "第一页",
    "pager.last": "最后一页",
    "pager.page": "页码",

    // log action labels
    "log.action.delete_site": "删除站点",
    "log.action.delete_page": "删除页面",
    "log.action.edit_site": "编辑站点",
    "log.action.edit_page": "编辑页面",
    "log.action.rename_site": "重命名",
    "log.action.merge_site": "合并站点",
    "log.action.import": "导入",
    "log.action.export": "导出",
    "log.action.batch_delete_sites": "批量删除站点",
    "log.action.batch_delete_pages": "批量删除页面",
    "log.action.set_origin": "来源限制",
    "log.action.sync_upload": "上传 Sitemap",
    "log.action.create_site": "新建站点",

    // refresh interval & shared actions
    "top.refresh_interval": "刷新间隔",
    "top.refresh_sec": "每 {{n}} 秒",
    "top.refresh_min": "每 {{n}} 分钟",
    "common.page_size": "每页 {{n}} 条",
    "common.export_csv": "导出 CSV",

    // settings: system status & csv
    "settings.export_csv": "导出站点 CSV",
    "settings.system_title": "运行状态",
    "settings.system_hint": "当前连接后端的非敏感运行参数。",
    "settings.system_version": "后端版本",
    "settings.system_uptime": "已运行",
    "settings.system_tz": "统计时区",
    "settings.system_flush": "落盘间隔",
    "settings.system_reconcile": "对账间隔",
    "settings.system_rate_limit": "接口限流",
    "settings.system_rate_limit_value": "{{n}} 次 / 10 秒",
    "settings.system_max_body": "最大请求体",
    "settings.system_log_retention": "日志保留",
    "settings.system_log_retention_value": "{{n}} 天",
    "settings.system_valkey_prefix": "Valkey 前缀",
    "settings.system_error": "无法读取后端运行信息",

    // command palette
    "cmd.title": "命令",
    "cmd.placeholder": "输入命令或搜索站点…",
    "cmd.no_results": "无匹配",
    "cmd.go_overview": "前往总览",
    "cmd.go_sites": "前往站点列表",
    "cmd.go_logs": "前往日志",
    "cmd.go_settings": "前往设置",
    "cmd.toggle_theme": "切换主题",
    "cmd.toggle_lang": "切换语言",
    "cmd.export": "导出数据快照",
    "cmd.export_csv": "导出站点 CSV",

    ...overviewStrings.zh,
    ...sitesStrings.zh,
    ...siteStrings.zh,
    ...logsStrings.zh,
  },
  en: {
    "nav.overview": "Overview",
    "nav.sites": "Sites",
    "nav.logs": "Logs",
    "nav.settings": "Settings",

    "top.search": "Search / commands",
    "top.theme": "Theme",
    "top.language": "Language",
    "top.no_connection": "No connection",
    "top.add_connection": "Add connection",

    "theme.system": "System",
    "theme.light": "Light",
    "theme.dark": "Dark",

    "welcome.title": "Busuanzi",
    "welcome.subtitle": "Self-hosted visitor counter",
    "welcome.no_conn_title": "Add your first backend",
    "welcome.no_conn_body":
      "This is a static frontend — it needs to know where your backend is. Backend must have ADMIN_TOKEN set for admin features.",
    "welcome.continue": "Open dashboard",
    "welcome.test_no_token": "Reachable (admin disabled without token)",
    "welcome.deploy_hint":
      "Pure static frontend — deploy to GitHub Pages, Cloudflare Pages, or any static host.",
    "welcome.backend_docs": "Backend docs",

    "overview.title": "Overview",
    "overview.sites": "Sites",
    "overview.pages": "Pages",
    "overview.total_pv": "Total PV",
    "overview.total_uv": "Total UV",
    "overview.top_sites": "Top sites",
    "overview.pv_share": "PV share",
    "overview.recent_activity": "Recent activity",
    "overview.no_activity": "No activity yet",
    "overview.other": "Other",
    "overview.no_admin_token": "This connection has no admin token — stats unavailable.",
    "overview.daily_trend": "Daily trend",
    "trend.days_7": "7d",
    "trend.days_30": "30d",
    "trend.days_90": "90d",

    "sites.title": "Sites",
    "sites.search_placeholder": "Filter sites…",
    "sites.col_site": "Site",
    "sites.col_pv": "PV",
    "sites.col_uv": "UV",
    "sites.col_pages": "Pages",
    "sites.empty": "No data",
    "sites.batch_delete": "Batch delete",
    "sites.selected": "selected",
    "sites.sort": "Sort",
    "sites.select_all": "Select all",
    "sites.select_site": "Select {{site}}",
    "sites.open": "Open site",
    "sites.batch_delete_hint": "Deletes the selected sites and all their pages. This cannot be undone.",

    "site.back": "Back to sites",
    "site.edit_pv": "Edit PV",
    "site.edit_uv": "Edit UV",
    "site.rename": "Rename",
    "site.merge": "Merge into…",
    "site.delete": "Delete site",
    "site.pages": "Pages",
    "site.danger": "Danger zone",
    "site.danger_hint": "Rename/merge/delete are irreversible (only PV/UV edits support undo)",
    "site.new_key": "New site key",
    "site.merge_target": "Target site",
    "site.col_path": "Path",
    "site.not_found": "Site not found: it may have been deleted or renamed.",
    "site.daily_trend": "Daily trend",
    "site.origin_title": "Allowed origin",
    "site.origin_hint":
      "When set, only counting writes from this Origin are accepted (blank = unrestricted).",
    "site.origin_placeholder": "https://example.com",
    "site.origin_clear": "Clear",
    "site.origin_saved": "Allowed origin saved",
    "site.origin_cleared": "Allowed origin cleared",

    "logs.title": "Activity log",
    "logs.col_time": "Time",
    "logs.col_action": "Action",
    "logs.col_detail": "Detail",
    "logs.col_ip": "IP",
    "logs.empty": "No logs",
    "logs.filter_action": "All actions",
    "logs.no_admin_token": "The current connection has no admin token, so logs are unavailable.",

    "settings.title": "Settings",
    "settings.connections": "Connections",
    "settings.appearance": "Appearance",
    "settings.data": "Data",
    "settings.add": "Add",
    "settings.import_db": "Import snapshot or data.db",
    "settings.export_db": "Export snapshot",
    "settings.sitemap_sync": "Sitemap sync",
    "settings.connections_hint": "Manage which busuanzi backends you connect to.",
    "settings.no_connections": "No connections yet",
    "settings.no_admin_token_hint": "Configure ADMIN_TOKEN on the active connection to enable data tools.",
    "settings.export_hint": "Download a JSON snapshot",
    "settings.import_warn": "⚠ Overwrites existing data",
    "settings.import_btn": "Import",
    "settings.sync_hint":
      "Pull historical stats from busuanzi.ibruce.info using a sitemap (incremental merge).",
    "settings.sync_btn": "Sync",
    "settings.parsing_xml": "Parsing uploaded XML…",
    "settings.found_urls": "Found {{n}} URLs",
    "settings.fetching_sitemap": "Fetching sitemap…",
    "settings.sync_error": "sync error",
    "settings.connection_lost": "connection lost",
    "settings.download": "Download",
    "settings.choose_file": "Choose file",
    "settings.clear_file": "Clear selected file",
    "settings.no_file": "No file selected",
    "settings.sitemap_url": "Sitemap URL",
    "settings.concurrency": "Concurrency",

    "conn.name": "Name",
    "conn.base_url": "Backend URL",
    "conn.token": "Admin token",
    "conn.token_optional": "(optional, for admin API)",
    "conn.test": "Test",
    "conn.verify_token": "Verify token",
    "conn.delete": "Delete",
    "conn.delete_hint": "Removes it from this list only; backend data is untouched.",
    "conn.delete_confirm": 'Delete "{{name}}"? Its saved token is removed too.',
    "conn.activate": "Use this",
    "conn.active": "active",
    "conn.save": "Save",
    "conn.cancel": "Cancel",
    "conn.test_ok": "Reachable",
    "conn.test_unreachable": "Unreachable",
    "conn.test_token_empty": "Token is empty",
    "conn.test_token_invalid": "Token is invalid",
    "conn.test_admin_not_mounted": "Admin disabled on backend (ADMIN_TOKEN empty?)",

    "common.save": "Save",
    "common.cancel": "Cancel",
    "common.delete": "Delete",
    "common.confirm": "Confirm",
    "common.loading": "Loading…",
    "common.error": "Error",
    "common.success": "Success",
    "common.undo": "Undo",
    "common.search": "Search",
    "common.prev": "Prev",
    "common.next": "Next",
    "common.refresh": "Refresh",
    "common.edit": "Edit",
    "common.actions": "Actions",
    "nav.menu": "Open menu",
    "cmd.hint_navigate": "Navigate",
    "cmd.hint_select": "Select",
    "kumo.close": "Close",
    "kumo.optional": "Optional",
    "kumo.optional_hint": "Can be left blank",
    "top.refresh": "Refresh now",
    "top.auto_refresh": "Auto-refresh",
    "top.auto_refresh_on": "Refreshes every 30 s; pauses while the tab is hidden",
    "top.auto_refresh_off": "Auto-refresh is off",
    "top.updated": "Updated {{n}}s ago",
    "top.updated_now": "Just updated",
    "top.refreshing": "Refreshing…",
    "error.title": "Something went wrong",
    "error.body": "Try refreshing, or head back to the overview.",
    "error.back": "Back to overview",
    "error.not_found": "Page not found",
    "error.unauthorized": "The token is invalid or expired — update the connection in Settings.",
    "common.required": "Required",
    "common.url_required": "URL required",
    "common.file_required": "File required",
    "common.url_or_file_required": "URL or file required",
    "common.save_failed": "Save failed",
    "common.delete_failed": "Delete failed",
    "common.rename_failed": "Rename failed",
    "common.merge_failed": "Merge failed",
    "common.import_failed": "Import failed",
    "common.upload_failed": "Upload failed",

    // delete confirmation, inline copy & pagination
    "del.title": "Delete {{name}}",
    "del.body": "Permanently delete {{name}} and all of its pages? This cannot be undone.",
    "del.type_to_confirm": "Type {{name}} to confirm:",
    "del.copy": "Copy {{name}} to clipboard",
    "del.input_label": "Type {{name}} to confirm deletion",
    "copy.action": "Copy to clipboard",
    "copy.copied": "Copied",
    "pager.nav": "Pagination",
    "pager.first": "First page",
    "pager.last": "Last page",
    "pager.page": "Page number",

    "log.action.delete_site": "Delete site",
    "log.action.delete_page": "Delete page",
    "log.action.edit_site": "Edit site",
    "log.action.edit_page": "Edit page",
    "log.action.rename_site": "Rename",
    "log.action.merge_site": "Merge",
    "log.action.import": "Import",
    "log.action.export": "Export",
    "log.action.batch_delete_sites": "Batch delete sites",
    "log.action.batch_delete_pages": "Batch delete pages",
    "log.action.set_origin": "Allowed origin",
    "log.action.sync_upload": "Sitemap upload",
    "log.action.create_site": "Create site",

    "top.refresh_interval": "Refresh interval",
    "top.refresh_sec": "Every {{n}}s",
    "top.refresh_min": "Every {{n}}m",
    "common.page_size": "{{n}} / page",
    "common.export_csv": "Export CSV",

    "settings.export_csv": "Export sites CSV",
    "settings.system_title": "Server status",
    "settings.system_hint": "Non-secret runtime parameters reported by the connected backend.",
    "settings.system_version": "Backend version",
    "settings.system_uptime": "Uptime",
    "settings.system_tz": "Stats timezone",
    "settings.system_flush": "Flush interval",
    "settings.system_reconcile": "Reconcile interval",
    "settings.system_rate_limit": "Rate limit",
    "settings.system_rate_limit_value": "{{n}} req / 10s",
    "settings.system_max_body": "Max body size",
    "settings.system_log_retention": "Log retention",
    "settings.system_log_retention_value": "{{n}} days",
    "settings.system_valkey_prefix": "Valkey prefix",
    "settings.system_error": "Could not load server status",

    "cmd.title": "Commands",
    "cmd.placeholder": "Type a command or search sites…",
    "cmd.no_results": "No matches",
    "cmd.go_overview": "Go to overview",
    "cmd.go_sites": "Go to sites",
    "cmd.go_logs": "Go to logs",
    "cmd.go_settings": "Go to settings",
    "cmd.toggle_theme": "Toggle theme",
    "cmd.toggle_lang": "Toggle language",
    "cmd.export": "Export snapshot",
    "cmd.export_csv": "Export sites CSV",

    ...overviewStrings.en,
    ...sitesStrings.en,
    ...siteStrings.en,
    ...logsStrings.en,
  },
  ja: {
    "nav.overview": "概要",
    "nav.sites": "サイト",
    "nav.logs": "ログ",
    "nav.settings": "設定",

    "top.search": "検索・コマンド",
    "top.theme": "テーマ",
    "top.language": "言語",
    "top.no_connection": "接続なし",
    "top.add_connection": "接続を追加",

    "theme.system": "システム",
    "theme.light": "ライト",
    "theme.dark": "ダーク",

    "welcome.title": "Busuanzi",
    "welcome.subtitle": "セルフホスト型訪問カウンター",
    "welcome.no_conn_title": "最初のバックエンド接続を追加",
    "welcome.no_conn_body":
      "これは静的フロントエンドです — バックエンドのURLを指定する必要があります。管理機能にはバックエンドで ADMIN_TOKEN を設定してください。",
    "welcome.continue": "ダッシュボードを開く",
    "welcome.test_no_token": "到達可能（トークン未設定、管理機能無効）",
    "welcome.deploy_hint":
      "純粋な静的フロントエンド — GitHub Pages / Cloudflare Pages など任意の静的ホスティングへデプロイ可能。",
    "welcome.backend_docs": "バックエンドドキュメント",

    "overview.title": "概要",
    "overview.sites": "サイト",
    "overview.pages": "ページ",
    "overview.total_pv": "合計 PV",
    "overview.total_uv": "合計 UV",
    "overview.top_sites": "トップサイト",
    "overview.pv_share": "PV シェア",
    "overview.recent_activity": "最近のアクティビティ",
    "overview.no_activity": "アクティビティがありません",
    "overview.other": "その他",
    "overview.no_admin_token": "この接続には管理トークンが設定されていません — 統計を表示できません。",
    "overview.daily_trend": "日別推移",
    "trend.days_7": "7日",
    "trend.days_30": "30日",
    "trend.days_90": "90日",

    "sites.title": "サイト",
    "sites.search_placeholder": "サイトをフィルタ…",
    "sites.col_site": "サイト",
    "sites.col_pv": "PV",
    "sites.col_uv": "UV",
    "sites.col_pages": "ページ",
    "sites.empty": "データがありません",
    "sites.batch_delete": "一括削除",
    "sites.selected": "選択中",
    "sites.sort": "並び順",
    "sites.select_all": "すべて選択",
    "sites.select_site": "{{site}} を選択",
    "sites.open": "サイトを開く",
    "sites.batch_delete_hint": "選択したサイトとそのすべてのページが削除されます。元に戻せません。",

    "site.back": "サイト一覧に戻る",
    "site.edit_pv": "PV を編集",
    "site.edit_uv": "UV を編集",
    "site.rename": "名前を変更",
    "site.merge": "マージ先…",
    "site.delete": "サイトを削除",
    "site.pages": "ページ",
    "site.danger": "危険な操作",
    "site.danger_hint": "名前変更・マージ・削除は元に戻せません（PV/UV 編集のみ undo 可）",
    "site.new_key": "新しいサイトキー",
    "site.merge_target": "マージ先サイト",
    "site.col_path": "パス",
    "site.not_found": "サイトが見つかりません。削除または名前変更された可能性があります。",
    "site.daily_trend": "日別推移",
    "site.origin_title": "許可オリジン（Allowed Origin）",
    "site.origin_hint": "設定するとこの Origin からのカウント書き込みのみを受け付けます（空欄で制限なし）。",
    "site.origin_placeholder": "https://example.com",
    "site.origin_clear": "制限を解除",
    "site.origin_saved": "許可オリジンを保存しました",
    "site.origin_cleared": "許可オリジンを解除しました",

    "logs.title": "アクティビティログ",
    "logs.col_time": "時刻",
    "logs.col_action": "操作",
    "logs.col_detail": "詳細",
    "logs.col_ip": "IP",
    "logs.empty": "ログがありません",
    "logs.filter_action": "すべての操作",
    "logs.no_admin_token": "現在の接続に管理トークンがないため、ログを表示できません。",

    "settings.title": "設定",
    "settings.connections": "接続",
    "settings.appearance": "外観",
    "settings.data": "データ",
    "settings.add": "追加",
    "settings.import_db": "スナップショット / data.db をインポート",
    "settings.export_db": "スナップショットをエクスポート",
    "settings.sitemap_sync": "サイトマップ同期",
    "settings.connections_hint": "接続する busuanzi バックエンドを管理します。",
    "settings.no_connections": "接続がありません",
    "settings.no_admin_token_hint": "データツールを使うには、現在の接続に ADMIN_TOKEN を設定してください。",
    "settings.export_hint": "JSON スナップショットをダウンロード",
    "settings.import_warn": "⚠ 既存データを上書きします",
    "settings.import_btn": "インポート",
    "settings.sync_hint":
      "sitemap から busuanzi.ibruce.info の履歴データを取得（増分マージ、上書きしない）。",
    "settings.sync_btn": "同期",
    "settings.parsing_xml": "アップロードされた XML を解析中…",
    "settings.found_urls": "{{n}} 件の URL を検出",
    "settings.fetching_sitemap": "sitemap を取得中…",
    "settings.sync_error": "同期エラー",
    "settings.connection_lost": "接続が切断されました",
    "settings.download": "ダウンロード",
    "settings.choose_file": "ファイルを選択",
    "settings.clear_file": "選択を解除",
    "settings.no_file": "ファイルが選択されていません",
    "settings.sitemap_url": "Sitemap URL",
    "settings.concurrency": "同時実行数",

    "conn.name": "名前",
    "conn.base_url": "バックエンド URL",
    "conn.token": "管理トークン",
    "conn.token_optional": "（任意、管理 API 用）",
    "conn.test": "テスト",
    "conn.verify_token": "トークンを検証",
    "conn.delete": "接続を削除",
    "conn.delete_hint": "このリストから削除するだけで、バックエンドのデータには影響しません。",
    "conn.delete_confirm": "「{{name}}」を削除しますか？保存したトークンも削除されます。",
    "conn.activate": "これを使用",
    "conn.active": "現在",
    "conn.save": "保存",
    "conn.cancel": "キャンセル",
    "conn.test_ok": "到達可能",
    "conn.test_unreachable": "到達不可",
    "conn.test_token_empty": "トークンが空です",
    "conn.test_token_invalid": "トークンが無効です",
    "conn.test_admin_not_mounted": "バックエンドで admin が無効です（ADMIN_TOKEN が空？）",

    "common.save": "保存",
    "common.cancel": "キャンセル",
    "common.delete": "削除",
    "common.confirm": "確認",
    "common.loading": "読み込み中…",
    "common.error": "エラー",
    "common.success": "成功",
    "common.undo": "元に戻す",
    "common.search": "検索",
    "common.prev": "前へ",
    "common.next": "次へ",
    "common.refresh": "更新",
    "common.edit": "編集",
    "common.actions": "操作",
    "nav.menu": "メニューを開く",
    "cmd.hint_navigate": "移動",
    "cmd.hint_select": "選択",
    "kumo.close": "閉じる",
    "kumo.optional": "任意",
    "kumo.optional_hint": "空欄でも可",
    "top.refresh": "今すぐ更新",
    "top.auto_refresh": "自動更新",
    "top.auto_refresh_on": "30 秒ごとに自動更新（タブが非表示の間は停止）",
    "top.auto_refresh_off": "自動更新はオフです",
    "top.updated": "{{n}} 秒前に更新",
    "top.updated_now": "たった今更新",
    "top.refreshing": "更新中…",
    "error.title": "問題が発生しました",
    "error.body": "再読み込みするか、総覧に戻ってください。",
    "error.back": "総覧へ戻る",
    "error.not_found": "ページが見つかりません",
    "error.unauthorized": "トークンが無効か期限切れです。設定で接続を更新してください。",
    "common.required": "必須",
    "common.url_required": "URL を入力してください",
    "common.file_required": "ファイルを選択してください",
    "common.url_or_file_required": "URL またはファイルを指定してください",
    "common.save_failed": "保存に失敗しました",
    "common.delete_failed": "削除に失敗しました",
    "common.rename_failed": "名前変更に失敗しました",
    "common.merge_failed": "マージに失敗しました",
    "common.import_failed": "インポートに失敗しました",
    "common.upload_failed": "アップロードに失敗しました",

    // delete confirmation, inline copy & pagination
    "del.title": "{{name}} を削除",
    "del.body": "{{name}} とそのすべてのページデータを完全に削除しますか？この操作は取り消せません。",
    "del.type_to_confirm": "{{name}} を入力して確認：",
    "del.copy": "{{name}} をクリップボードにコピー",
    "del.input_label": "{{name}} を入力して削除を確認",
    "copy.action": "クリップボードにコピー",
    "copy.copied": "コピーしました",
    "pager.nav": "ページ送り",
    "pager.first": "最初のページ",
    "pager.last": "最後のページ",
    "pager.page": "ページ番号",

    "log.action.delete_site": "サイトを削除",
    "log.action.delete_page": "ページを削除",
    "log.action.edit_site": "サイトを編集",
    "log.action.edit_page": "ページを編集",
    "log.action.rename_site": "名前を変更",
    "log.action.merge_site": "マージ",
    "log.action.import": "インポート",
    "log.action.export": "エクスポート",
    "log.action.batch_delete_sites": "サイトを一括削除",
    "log.action.batch_delete_pages": "ページを一括削除",
    "log.action.set_origin": "許可オリジン",
    "log.action.sync_upload": "Sitemap アップロード",
    "log.action.create_site": "サイトを作成",

    "top.refresh_interval": "更新間隔",
    "top.refresh_sec": "{{n}} 秒ごと",
    "top.refresh_min": "{{n}} 分ごと",
    "common.page_size": "{{n}} 件/頁",
    "common.export_csv": "CSV エクスポート",

    "settings.export_csv": "サイト CSV を出力",
    "settings.system_title": "サーバー状態",
    "settings.system_hint": "接続中バックエンドの非機密ランタイム設定です。",
    "settings.system_version": "バックエンド版",
    "settings.system_uptime": "稼働時間",
    "settings.system_tz": "集計タイムゾーン",
    "settings.system_flush": "フラッシュ間隔",
    "settings.system_reconcile": "整合チェック間隔",
    "settings.system_rate_limit": "レート制限",
    "settings.system_rate_limit_value": "{{n}} 回 / 10 秒",
    "settings.system_max_body": "最大リクエストサイズ",
    "settings.system_log_retention": "ログ保持期間",
    "settings.system_log_retention_value": "{{n}} 日",
    "settings.system_valkey_prefix": "Valkey プレフィックス",
    "settings.system_error": "サーバー状態を読み込めませんでした",

    "cmd.title": "コマンド",
    "cmd.placeholder": "コマンドを入力またはサイトを検索…",
    "cmd.no_results": "該当なし",
    "cmd.go_overview": "概要へ",
    "cmd.go_sites": "サイト一覧へ",
    "cmd.go_logs": "ログへ",
    "cmd.go_settings": "設定へ",
    "cmd.toggle_theme": "テーマを切り替え",
    "cmd.toggle_lang": "言語を切り替え",
    "cmd.export": "スナップショットをエクスポート",
    "cmd.export_csv": "サイト CSV をエクスポート",

    ...overviewStrings.ja,
    ...sitesStrings.ja,
    ...siteStrings.ja,
    ...logsStrings.ja,
  },
} as const;
export type Locale = keyof typeof dict;
export type DictKey = keyof (typeof dict)["zh"];

// Compile-time guard: en and ja must cover every key in zh.
type _CheckEn = (typeof dict)["en"] extends Record<DictKey, string> ? true : never;
type _CheckJa = (typeof dict)["ja"] extends Record<DictKey, string> ? true : never;
const _parity: [_CheckEn, _CheckJa] = [true, true];
void _parity;

export const LOCALE_LIST: readonly Locale[] = ["zh", "en", "ja"] as const;

const KEY = "bsz.locale";

export const HTML_LANG: Record<Locale, string> = {
  zh: "zh-CN",
  en: "en",
  ja: "ja",
};

function read(): Locale {
  if (typeof localStorage === "undefined") return "zh";
  const v = localStorage.getItem(KEY);
  return LOCALE_LIST.includes(v as Locale) ? (v as Locale) : "zh";
}

let current: Locale = read();
const listeners = new Set<() => void>();

export function getLocale(): Locale {
  return current;
}

export function setLocale(l: Locale): void {
  if (l === current) return;
  current = l;
  if (typeof localStorage !== "undefined") localStorage.setItem(KEY, l);
  if (typeof document !== "undefined") document.documentElement.lang = HTML_LANG[l];
  for (const notify of listeners) notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Active locale, re-renders the caller when it changes. */
export function useLocale(): Locale {
  return useSyncExternalStore(subscribe, getLocale, () => "zh");
}

/** Translate with an explicit locale. */
export function translate(locale: Locale, key: DictKey, params?: Record<string, string | number>): string {
  const table = dict[locale] as Record<string, string>;
  let text = table[key] ?? (dict.zh as Record<string, string>)[key] ?? key;
  if (params) {
    text = text.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
      params[name] === undefined ? match : String(params[name]),
    );
  }
  return text;
}

/** Translate with the current locale — for code outside the render tree. */
export function t(key: DictKey, params?: Record<string, string | number>): string {
  return translate(current, key, params);
}

/** Translator bound to the active locale. Use this in components. */
export function useT(): (key: DictKey, params?: Record<string, string | number>) => string {
  const locale = useLocale();
  return useCallback(
    (key: DictKey, params?: Record<string, string | number>) => translate(locale, key, params),
    [locale],
  );
}

/** Cycle through locales: zh → en → ja → zh */
export function toggleLocale(): void {
  const i = LOCALE_LIST.indexOf(current);
  setLocale(LOCALE_LIST[(i + 1) % LOCALE_LIST.length] ?? "zh");
}

const SHORT_LABELS: Record<Locale, string> = {
  zh: "中",
  en: "EN",
  ja: "日",
};
export function localeShortLabel(l: Locale = current): string {
  return SHORT_LABELS[l];
}

const FULL_LABELS: Record<Locale, string> = {
  zh: "中文",
  en: "English",
  ja: "日本語",
};
export function localeFullLabel(l: Locale): string {
  return FULL_LABELS[l];
}
