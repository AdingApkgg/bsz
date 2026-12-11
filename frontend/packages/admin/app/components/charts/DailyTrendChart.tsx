import { ChartPalette } from "@cloudflare/kumo/components/chart";
import { useMemo } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartTooltip, formatCount } from "~/components/charts/ChartTooltip";
import { useChartMode } from "~/components/charts/theme";
import type { DailyPoint } from "~/lib/api";

type Datum = { day: string; shortDay: string; pv: number; uv: number };

function shortLabel(day: string): string {
  // "YYYY-MM-DD" -> "MM-DD"
  return day.length >= 10 ? day.slice(5, 10) : day;
}

/** Daily PV & UV trend chart, coloured with the Kumo chart palette. */
export function DailyTrendChart({ points, label }: { points: DailyPoint[]; label: string }) {
  const dark = useChartMode() === "dark";
  const data = useMemo<Datum[]>(
    () => points.map((p) => ({ day: p.day, shortDay: shortLabel(p.day), pv: p.pv, uv: p.uv })),
    [points],
  );

  const pvColor = ChartPalette.categorical(0, dark);
  const uvColor = ChartPalette.categorical(1, dark);
  const text = ChartPalette.text("secondary", dark);

  return (
    <div role="img" aria-label={label} className="h-[240px] w-full">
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
                  rows={[
                    { color: pvColor, name: "PV", value: formatCount(datum.pv) },
                    { color: uvColor, name: "UV", value: formatCount(datum.uv) },
                  ]}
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
          <Area
            type="monotone"
            dataKey="uv"
            stroke={uvColor}
            strokeWidth={2}
            fill={uvColor}
            fillOpacity={0.1}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
