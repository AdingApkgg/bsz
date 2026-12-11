import { ChartPalette } from "@cloudflare/kumo/components/chart";
import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChartTooltip, formatCount } from "~/components/charts/ChartTooltip";
import { useChartMode } from "~/components/charts/theme";

type Row = { site_key: string; site_pv: number };
type Datum = { name: string; siteKey: string; pv: number };

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

const LABEL_WIDTH = 148;
const ROW_HEIGHT = 32;

/** Horizontal bar chart of the busiest sites, coloured with the Kumo chart palette. */
export function TopSitesBar({ sites, label }: { sites: Row[]; label: string }) {
  const dark = useChartMode() === "dark";
  const [active, setActive] = useState<number | null>(null);
  const data = useMemo<Datum[]>(
    () =>
      sites.map((site) => ({ name: truncate(site.site_key, 18), siteKey: site.site_key, pv: site.site_pv })),
    [sites],
  );

  const blue = ChartPalette.categorical(0, dark);
  const text = ChartPalette.text("secondary", dark);
  // Keeps the card the same height as the doughnut card next to it when there are few rows.
  const height = Math.max(data.length * ROW_HEIGHT + 12, 280);

  return (
    <div role="img" aria-label={label} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 0, right: 44, left: 0, bottom: 0 }}>
          <CartesianGrid horizontal={false} stroke={text} strokeOpacity={0.16} />
          <XAxis
            type="number"
            axisLine={false}
            tickLine={false}
            tick={{ fill: text, fontSize: 12 }}
            tickFormatter={(value: number) => value.toLocaleString()}
          />
          <YAxis
            type="category"
            dataKey="name"
            width={LABEL_WIDTH}
            axisLine={false}
            tickLine={false}
            tick={{ fill: text, fontSize: 12 }}
          />
          <Bar
            dataKey="pv"
            barSize={18}
            radius={[0, 4, 4, 0]}
            isAnimationActive={false}
            onMouseEnter={(_, index) => setActive(index)}
            onMouseLeave={() => setActive(null)}
          >
            {data.map((datum, index) => (
              <Cell
                key={datum.siteKey}
                fill={blue}
                fillOpacity={active == null || active === index ? 1 : 0.45}
              />
            ))}
            <LabelList dataKey="pv" position="right" fill={text} fontSize={12} />
          </Bar>
          <Tooltip
            cursor={{ fill: text, fillOpacity: 0.08 }}
            content={({ active: visible, payload }) => {
              const datum = payload[0]?.payload as Datum | undefined;
              if (!visible || !datum) return null;
              return (
                <ChartTooltip
                  title={datum.siteKey}
                  rows={[{ color: blue, name: "PV", value: formatCount(datum.pv) }]}
                />
              );
            }}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
