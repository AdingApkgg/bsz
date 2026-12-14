// Feature-scoped strings for the logs route, spread into `app/lib/i18n.ts`.
// Keep `en` and `ja` keys identical to `zh`.

const zh = {
  "logs.search_placeholder": "搜索详情、IP 或操作…",
  "logs.all_actions": "全部操作",
  "logs.clear_filters": "清除筛选",
  "logs.empty_filtered": "没有符合当前筛选条件的日志",
  "logs.total_count": "共 {{n}} 条",
  "logs.filter_by_ip": "按此 IP 筛选",
  "logs.filter_by_action": "按此操作筛选",
} as const;

type Key = keyof typeof zh;

const en = {
  "logs.search_placeholder": "Search detail, IP or action…",
  "logs.all_actions": "All actions",
  "logs.clear_filters": "Clear filters",
  "logs.empty_filtered": "No logs match the current filters",
  "logs.total_count": "{{n}} entries",
  "logs.filter_by_ip": "Filter by this IP",
  "logs.filter_by_action": "Filter by this action",
} as const satisfies Record<Key, string>;

const ja = {
  "logs.search_placeholder": "詳細・IP・操作を検索…",
  "logs.all_actions": "すべての操作",
  "logs.clear_filters": "絞り込みを解除",
  "logs.empty_filtered": "現在の条件に一致するログはありません",
  "logs.total_count": "全 {{n}} 件",
  "logs.filter_by_ip": "この IP で絞り込む",
  "logs.filter_by_action": "この操作で絞り込む",
} as const satisfies Record<Key, string>;

export const logsStrings = { zh, en, ja } as const;
