import { ChartLegend, ChartPalette } from "@cloudflare/kumo/components/chart";
import { useMemo, useState } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { ChartTooltip, formatCount } from "~/components/charts/ChartTooltip";
import { useChartMode } from "~/components/charts/theme";

export type Slice = { key: string; name: string; pv: number; other?: boolean };
type Colored = Slice & { color: string };

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

const HEIGHT = 240;

/** Doughnut chart of PV per site with a Kumo legend; hover highlights one slice. */
export function PvShareDonut({
  slices,
  centerLabel,
  label,
}: {
  slices: Slice[];
  centerLabel: string;
  label: string;
}) {
  const dark = useChartMode() === "dark";
  const [active, setActive] = useState<number | null>(null);

  const colored = useMemo<Colored[]>(
    () =>
      slices.map((slice, index) => ({
        ...slice,
        color: slice.other ? ChartPalette.semantic("Neutral", dark) : ChartPalette.categorical(index, dark),
      })),
    [slices, dark],
  );
  const total = slices.reduce((sum, slice) => sum + slice.pv, 0);

  return (
    <div className="flex flex-col gap-3">
      <div className="relative" role="img" aria-label={label} style={{ height: HEIGHT }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={colored}
              dataKey="pv"
              nameKey="name"
              cx="50%"
              cy="50%"
              innerRadius="64%"
              outerRadius="94%"
              paddingAngle={colored.length > 1 ? 1.5 : 0}
              cornerRadius={3}
              stroke="none"
              startAngle={90}
              endAngle={-270}
              isAnimationActive={false}
              onMouseEnter={(_, index) => setActive(index)}
              onMouseLeave={() => setActive(null)}
            >
              {colored.map((slice, index) => (
                <Cell
                  key={slice.key}
                  fill={slice.color}
                  fillOpacity={active == null || active === index ? 1 : 0.3}
                />
              ))}
            </Pie>
            <Tooltip
              content={({ active: visible, payload }) => {
                const slice = payload[0]?.payload as Colored | undefined;
                if (!visible || !slice) return null;
                return (
                  <ChartTooltip
                    title={slice.key}
                    rows={[{ color: slice.color, name: "PV", value: formatCount(slice.pv) }]}
                  />
                );
              }}
            />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-semibold text-kumo-strong tabular">{total.toLocaleString()}</span>
          <span className="text-xs text-kumo-subtle">{centerLabel}</span>
        </div>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
        {colored.map((slice, index) => (
          <ChartLegend.SmallItem
            key={slice.key}
            name={truncate(slice.name, 22)}
            color={slice.color}
            value={formatCount(slice.pv)}
            inactive={active != null && active !== index}
            onPointerEnter={() => setActive(index)}
            onPointerLeave={() => setActive(null)}
          />
        ))}
      </div>
    </div>
  );
}
