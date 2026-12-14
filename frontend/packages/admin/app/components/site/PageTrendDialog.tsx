import { Button } from "@cloudflare/kumo/components/button";
import { ChartPalette } from "@cloudflare/kumo/components/chart";
import { Empty } from "@cloudflare/kumo/components/empty";
import { LayerDialog } from "@cloudflare/kumo/components/layer-dialog";
import { SkeletonLine } from "@cloudflare/kumo/components/loader";
import { useEffect, useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartTooltip, formatCount } from "~/components/charts/ChartTooltip";
import { useChartMode } from "~/components/charts/theme";
import { type DailyPvPoint, type PageInfo, pageDaily } from "~/lib/api";
import { useT } from "~/lib/i18n";

const RANGE_OPTIONS = [7, 30, 90] as const;
type DayRange = (typeof RANGE_OPTIONS)[number];

type Datum = { day: string; shortDay: string; pv: number };

function shortLabel(day: string): string {
  return day.length >= 10 ? day.slice(5, 10) : day;
}

type Props = {
  open: boolean;
  page: PageInfo | null;
  onOpenChange: (open: boolean) => void;
};

/** Always-mounted dialog displaying a single page's daily PV series. */
export function PageTrendDialog({ open, page, onOpenChange }: Props) {
  const t = useT();
  const dark = useChartMode() === "dark";
  const [days, setDays] = useState<DayRange>(30);
  const [points, setPoints] = useState<DailyPvPoint[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pageKey = page?.page_key ?? "";

  useEffect(() => {
    if (!open || !pageKey) return;
    let cancelled = false;
    setPoints(null);
    setError(null);
    pageDaily({ page_key: pageKey, days })
      .then((rows) => {
        if (!cancelled) setPoints(rows);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : t("common.error"));
          setPoints([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, pageKey, days, t]);

  const data = useMemo<Datum[]>(
    () => (points ?? []).map((p) => ({ day: p.day, shortDay: shortLabel(p.day), pv: p.pv })),
    [points],
  );

  const summary = useMemo(() => {
    const list = points ?? [];
    let total = 0;
    let peak: DailyPvPoint | null = null;
    for (const p of list) {
      total += p.pv;
      if (!peak || p.pv > peak.pv) peak = p;
    }
    const avg = list.length > 0 ? Math.round(total / list.length) : 0;
    return { total, avg, peak: peak && peak.pv > 0 ? peak : null };
  }, [points]);

  const pvColor = ChartPalette.categorical(0, dark);
  const text = ChartPalette.text("secondary", dark);

  return (
    <LayerDialog.Root open={open} onOpenChange={onOpenChange}>
      <LayerDialog.Content size="lg">
        <LayerDialog.Title>{t("site.page_trend_title")}</LayerDialog.Title>
        <LayerDialog.Description>
          <span className="break-all font-mono text-xs">{page?.path ?? ""}</span>
        </LayerDialog.Description>
        <LayerDialog.Body>
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <div>
                  <span className="text-kumo-subtle">{t("site.page_trend_total")}: </span>
                  <span className="font-medium text-kumo-default tabular">
                    {summary.total.toLocaleString()}
                  </span>
                </div>
                <div>
                  <span className="text-kumo-subtle">{t("site.page_trend_avg")}: </span>
                  <span className="font-medium text-kumo-default tabular">
                    {summary.avg.toLocaleString()}
                  </span>
                </div>
                {summary.peak && (
                  <div>
                    <span className="text-kumo-subtle">{t("site.page_trend_peak")}: </span>
                    <span className="font-mono font-medium text-kumo-default tabular">
                      {summary.peak.day} ({summary.peak.pv.toLocaleString()})
                    </span>
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1">
                {RANGE_OPTIONS.map((n) => (
                  <Button
                    key={n}
                    size="sm"
                    variant={days === n ? "secondary" : "ghost"}
                    onClick={() => setDays(n)}
                  >
                    {t(`trend.days_${n}` as const)}
                  </Button>
                ))}
              </div>
            </div>

            {points === null ? (
              <div className="flex h-[220px] flex-col justify-center gap-3">
                <SkeletonLine className="h-5 w-full" />
                <SkeletonLine className="h-5 w-4/5" />
                <SkeletonLine className="h-5 w-3/5" />
              </div>
            ) : error ? (
              <div className="flex h-[220px] items-center justify-center text-sm text-kumo-danger">
                {error}
              </div>
            ) : summary.total === 0 ? (
              <div className="py-6">
                <Empty size="sm" title={t("site.page_trend_empty")} />
              </div>
            ) : (
              <div role="img" aria-label={t("site.page_trend_title")} className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke={text} strokeOpacity={0.16} />
                    <XAxis
                      dataKey="shortDay"
                      axisLine={false}
                      tickLine={false}
                      minTickGap={24}
                      tick={{ fill: text, fontSize: 12 }}
                    />
                    <YAxis
                      width={48}
                      axisLine={false}
                      tickLine={false}
                      allowDecimals={false}
                      tick={{ fill: text, fontSize: 12 }}
                      tickFormatter={(v: number) => v.toLocaleString()}
                    />
                    <Tooltip
                      cursor={{ stroke: text, strokeOpacity: 0.25 }}
                      content={({ active, payload }) => {
                        const datum = payload?.[0]?.payload as Datum | undefined;
                        if (!active || !datum) return null;
                        return (
                          <ChartTooltip
                            title={datum.day}
                            rows={[{ color: pvColor, name: "PV", value: formatCount(datum.pv) }]}
                          />
                        );
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="pv"
                      stroke={pvColor}
                      strokeWidth={2}
                      fill={pvColor}
                      fillOpacity={0.14}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </LayerDialog.Body>
      </LayerDialog.Content>
    </LayerDialog.Root>
  );
}
