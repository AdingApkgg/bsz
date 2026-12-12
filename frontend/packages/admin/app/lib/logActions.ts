// Shared presentation of operation-log action codes (used by the logs and overview pages).
import type { DictKey } from "./i18n";

/** Every action the backend writes to `operation_logs`; used as the filter fallback. */
export const KNOWN_ACTIONS = [
  "create_site",
  "delete_site",
  "delete_page",
  "edit_site",
  "edit_page",
  "rename_site",
  "merge_site",
  "import",
  "export",
  "batch_delete_sites",
  "batch_delete_pages",
  "set_origin",
  "sync_upload",
] as const;

const KNOWN_ACTION_SET = new Set<string>(KNOWN_ACTIONS);

/** Localized label for a known action; unknown codes are shown verbatim. */
export function actionLabel(action: string, translate: (key: DictKey) => string): string {
  if (!KNOWN_ACTION_SET.has(action)) return action;
  return translate(`log.action.${action}` as DictKey);
}

export type ActionVariant = "destructive" | "warning" | "info" | "primary" | "secondary";

/** Badge tone per action. */
export function actionVariant(action: string): ActionVariant {
  if (action.includes("delete")) return "destructive";
  if (action.includes("import") || action.includes("merge") || action.includes("rename")) {
    return "warning";
  }
  if (action.includes("edit") || action === "set_origin") return "info";
  if (action === "create_site") return "primary";
  return "secondary";
}
