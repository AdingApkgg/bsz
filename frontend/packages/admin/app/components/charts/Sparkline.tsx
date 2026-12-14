import { ChartPalette } from "@cloudflare/kumo/components/chart";
import { useId } from "react";
import { useChartMode } from "~/components/charts/theme";

type Props = {
  values: readonly number[];
  width?: number;
  height?: number;
  label?: string;
  className?: string;
};

/** Compact inline SVG sparkline for dense tables and overview cards. */
export function Sparkline({ values, width = 84, height = 22, label, className }: Props) {
  const dark = useChartMode() === "dark";
  const gradId = useId();
  const color = ChartPalette.categorical(0, dark);
  const muted = ChartPalette.text("secondary", dark);

  const padY = 2;
  const max = values.length > 0 ? Math.max(...values) : 0;

  if (values.length < 2 || max <= 0) {
    const y = height - padY - 1;
    return (
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role={label ? "img" : undefined}
        aria-label={label}
        aria-hidden={label ? undefined : true}
        className={className}
      >
        <line
          x1={0}
          y1={y}
          x2={width}
          y2={y}
          stroke={muted}
          strokeOpacity={0.35}
          strokeWidth={1.25}
          strokeDasharray="2 2"
        />
      </svg>
    );
  }

  const usableH = height - padY * 2;
  const stepX = width / (values.length - 1);
  const points = values.map((v, i) => {
    const x = Number((i * stepX).toFixed(2));
    const y = Number((height - padY - (Math.max(0, v) / max) * usableH).toFixed(2));
    return `${x},${y}`;
  });
  const line = points.join(" ");
  const area = `0,${height} ${line} ${width},${height}`;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={className}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.28} />
          <stop offset="100%" stopColor={color} stopOpacity={0.0} />
        </linearGradient>
      </defs>
      <polygon points={area} fill={`url(#${gradId})`} />
      <polyline
        points={line}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
