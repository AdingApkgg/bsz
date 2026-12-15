import type { DailyPoint } from "./api";

export type DateRange = { from: string; to: string };
export type AnalyticsPage = {
  page_key: string;
  path: string;
  pv: number;
  previous_pv: number;
  delta: number;
  newly_active: boolean;
};
export type AnalyticsData = DateRange & {
  previous_from: string;
  previous_to: string;
  stats_tz: string;
  coverage_from: string | null;
  comparison_available: boolean;
  period_uv: number | null;
  previous_uv: number | null;
  daily: DailyPoint[];
  previous: DailyPoint[];
  pages: AnalyticsPage[];
  page_pv: number;
  previous_page_pv: number;
};

const DAY = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** /info supplies a UTC instant and a signed fixed offset, not the browser's time zone. */
export function statsDay(now: string, offset: string): string {
  const match = /^([+-])([01]\d|2[0-3]):([0-5]\d)$/.exec(offset);
  if (!match) throw new Error("Invalid stats_tz");
  const minutes = (Number(match[2]) * 60 + Number(match[3])) * (match[1] === "-" ? -1 : 1);
  return isoDay(Date.parse(now) + minutes * 60_000);
}

export function fullDays(today: string, days: 7 | 30): DateRange {
  const end = Date.parse(today);
  return { from: isoDay(end - days * DAY), to: isoDay(end - DAY) };
}

function validDay(day: string): boolean {
  const time = Date.parse(day);
  return (
    !day.startsWith("0000") &&
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(time) &&
    isoDay(time) === day
  );
}

export function validRange({ from, to }: DateRange, today: string): boolean {
  return (
    validDay(from) &&
    validDay(to) &&
    from <= to &&
    to <= today &&
    Date.parse(to) - Date.parse(from) < 365 * DAY
  );
}

export function hasAllDays({ from, to }: DateRange, points: DailyPoint[]): boolean {
  return points.length === (Date.parse(to) - Date.parse(from)) / DAY + 1;
}

export function analyticsPath({ from, to }: DateRange, siteKey?: string, csv = false): string {
  const query = new URLSearchParams({ from, to });
  if (siteKey !== undefined) query.set("site_key", siteKey);
  if (csv) query.set("format", "csv");
  return `/analytics?${query}`;
}

function totals(points: DailyPoint[]) {
  const pv = points.reduce((sum, point) => sum + point.pv, 0);
  const dailyUv = points.reduce((sum, point) => sum + point.uv, 0);
  return { pv, dailyUv };
}

export function metrics(points: DailyPoint[], pagePv: number) {
  const counts = totals(points);
  return { ...counts, pagePv, gap: counts.pv - pagePv };
}

/** Legacy trend endpoints return two consecutive windows ending today. */
export function windowStats(points: DailyPoint[], days: number) {
  const current = points.slice(-days);
  const counts = totals(current);
  return {
    current,
    ...counts,
    avgPv: current.length ? Math.round(counts.pv / current.length) : 0,
    previous: points.length === days * 2 ? totals(points.slice(0, days)) : null,
  };
}

export function change(value: number, previous: number | null): string | null {
  if (previous === null) return null;
  if (previous === 0) return "zero";
  const pct = Number((((value - previous) / previous) * 100).toFixed(1));
  return `${pct > 0 ? "+" : ""}${pct}%`;
}

export function pageShare(pv: number, pagePv: number): string {
  return pagePv > 0 ? `${((pv / pagePv) * 100).toFixed(1)}%` : "—";
}

export const RANKINGS = ["popular", "rising", "falling", "new"] as const;
export type Ranking = (typeof RANKINGS)[number];

export function rankedPages(pages: AnalyticsPage[], ranking: Ranking): AnalyticsPage[] {
  switch (ranking) {
    case "popular":
      return pages.filter((p) => p.pv > 0).sort((a, b) => b.pv - a.pv);
    case "rising":
      return pages.filter((p) => p.delta > 0).sort((a, b) => b.delta - a.delta);
    case "falling":
      return pages.filter((p) => p.delta < 0).sort((a, b) => a.delta - b.delta);
    case "new":
      return pages.filter((p) => p.newly_active).sort((a, b) => b.pv - a.pv);
  }
}
