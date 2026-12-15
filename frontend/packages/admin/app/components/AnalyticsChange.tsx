import { change } from "~/lib/analytics";
import { useT } from "~/lib/i18n";

export function AnalyticsChange({ value, previous }: { value: number; previous: number | null }) {
  const t = useT();
  const delta = change(value, previous);
  if (!delta) return null;
  if (delta === "zero") return <span className="text-kumo-subtle">{t("analytics.zero")}</span>;
  const tone = delta.startsWith("+")
    ? "text-kumo-success"
    : delta.startsWith("-")
      ? "text-kumo-danger"
      : "text-kumo-subtle";
  return <span className={`font-medium tabular ${tone}`}>{t("site.delta_vs_prev", { delta })}</span>;
}
