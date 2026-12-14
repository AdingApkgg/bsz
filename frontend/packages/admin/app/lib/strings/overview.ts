// Feature-scoped strings for the overview route, spread into `app/lib/i18n.ts`.
// Keep `en` and `ja` keys identical to `zh`.

const zh = {
  "overview.period_window": "近 {{days}} 天 {{value}}",
  "overview.window_pv": "窗口 PV {{value}}",
  "overview.window_uv": "窗口 UV {{value}}",
  "overview.daily_avg_pv": "日均 PV {{value}}",
  "overview.view_chart": "图表",
  "overview.view_table": "表格",
  "overview.col_day": "日期",
  "overview.col_pv": "PV",
  "overview.col_uv": "UV",
  "overview.active_sites_7d": "近 7 天活跃站点",
  "overview.active_sites_empty": "近 7 天暂无流量",
  "overview.pv_7d": "7 天 PV",
} as const;
type Key = keyof typeof zh;

const en = {
  "overview.period_window": "Last {{days}}d {{value}}",
  "overview.window_pv": "Window PV {{value}}",
  "overview.window_uv": "Window UV {{value}}",
  "overview.daily_avg_pv": "Avg PV/d {{value}}",
  "overview.view_chart": "Chart",
  "overview.view_table": "Table",
  "overview.col_day": "Date",
  "overview.col_pv": "PV",
  "overview.col_uv": "UV",
  "overview.active_sites_7d": "Active sites (7d)",
  "overview.active_sites_empty": "No traffic in the last 7 days",
  "overview.pv_7d": "7d PV",
} as const satisfies Record<Key, string>;

const ja = {
  "overview.period_window": "直近 {{days}} 日 {{value}}",
  "overview.window_pv": "期間 PV {{value}}",
  "overview.window_uv": "期間 UV {{value}}",
  "overview.daily_avg_pv": "日平均 PV {{value}}",
  "overview.view_chart": "グラフ",
  "overview.view_table": "表",
  "overview.col_day": "日付",
  "overview.col_pv": "PV",
  "overview.col_uv": "UV",
  "overview.active_sites_7d": "アクティブサイト（7日）",
  "overview.active_sites_empty": "直近 7 日間のトラフィックはありません",
  "overview.pv_7d": "7日 PV",
} as const satisfies Record<Key, string>;

export const overviewStrings = { zh, en, ja } as const;
