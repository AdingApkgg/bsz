import type { ReactNode } from "react";

export type TooltipRow = { color: string; name: ReactNode; value: ReactNode };

/** Chart tooltip in the same style as Kumo's own chart tooltips. */
export function ChartTooltip({ title, rows }: { title?: ReactNode; rows: TooltipRow[] }) {
  return (
    <div className="max-w-xs rounded-lg border border-kumo-line bg-kumo-base px-2 py-1.5 text-xs text-kumo-default shadow-lg">
      {title != null && <div className="mb-1 font-semibold">{title}</div>}
      <div className="space-y-1">
        {rows.map((row, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows have no stable identity
          <div key={index} className="flex items-center gap-2">
            <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: row.color }} />
            <span className="min-w-0 flex-1 truncate text-kumo-subtle">{row.name}</span>
            <span className="font-medium tabular">{row.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function formatCount(value: unknown): string {
  return typeof value === "number" ? value.toLocaleString() : String(value ?? "");
}
