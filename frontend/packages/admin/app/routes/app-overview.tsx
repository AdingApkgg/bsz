import { Badge } from "@cloudflare/kumo/components/badge";
import { Banner } from "@cloudflare/kumo/components/banner";
import { Button, LinkButton } from "@cloudflare/kumo/components/button";
import { Empty } from "@cloudflare/kumo/components/empty";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { SkeletonLine } from "@cloudflare/kumo/components/loader";
import { Table } from "@cloudflare/kumo/components/table";
import { Text } from "@cloudflare/kumo/components/text";
import { type DependencyList, type ReactNode, useEffect, useMemo, useState } from "react";
import { Link, type MetaDescriptor } from "react-router";
import { PageHeader } from "~/components/app-shell/PageHeader";
import { DailyTrendChart } from "~/components/charts/DailyTrendChart";
import { PvShareDonut, type Slice } from "~/components/charts/PvShareDonut";
import { Sparkline } from "~/components/charts/Sparkline";
import { TopSitesBar } from "~/components/charts/TopSitesBar";
import {
  api,
  type DailyPoint,
  formatTimestamp,
  type LogEntry,
  type SiteKey,
  type SiteTrend,
  type Stats,
  siteTrends,
} from "~/lib/api";
import { useActiveConnection } from "~/lib/connections";
import { t, useT } from "~/lib/i18n";
import { actionLabel, actionVariant } from "~/lib/logActions";
import { useAutoRefresh } from "~/lib/refresh";

export function meta(): MetaDescriptor[] {
  return [{ title: `${t("overview.title")} · Busuanzi` }];
}

const TOP_N = 10;
const ACTIVE_SITES_LIMIT = 6;
const RANGE_OPTIONS = [7, 30, 90] as const;
type DayRange = (typeof RANGE_OPTIONS)[number];
type TrendView = "chart" | "table";

function pctDelta(cur: number, prev: number): number | null {
  if (prev <= 0) return null;
  return ((cur - prev) / prev) * 100;
}

function formatDelta(delta: number): string {
  const rounded = Math.abs(delta) < 0.05 ? 0 : delta;
  const sign = rounded > 0 ? "+" : "";
  return `${sign}${rounded.toFixed(1)}%`;
}

export default function Overview() {
  const t = useT();
  const conn = useActiveConnection();
  const { tick } = useAutoRefresh();
  const hasToken = Boolean(conn?.token);
  const [days, setDays] = useState<DayRange>(30);
  const [trendView, setTrendView] = useState<TrendView>("chart");

  const stats = useRemote(
    () => (hasToken ? api.get<Stats>("/stats").then((r) => r.data ?? null) : Promise.resolve(null)),
    [conn?.id, conn?.baseUrl, hasToken, tick],
  );
  const daily = useRemote(
    () =>
      hasToken
        ? api.get<DailyPoint[]>(`/stats/daily?days=${days * 2}`).then((r) => r.data ?? [])
        : Promise.resolve([]),
    [conn?.id, conn?.baseUrl, hasToken, days, tick],
  );
  const keys = useRemote(
    () => (hasToken ? api.get<SiteKey[]>("/keys?count=500").then((r) => r.data ?? []) : Promise.resolve([])),
    [conn?.id, conn?.baseUrl, hasToken, tick],
  );
  const logs = useRemote(
    () =>
      hasToken ? api.get<LogEntry[]>("/logs?page=1&size=8").then((r) => r.data ?? []) : Promise.resolve([]),
    [conn?.id, conn?.baseUrl, hasToken, tick],
  );
  const trends = useRemote<SiteTrend[]>(
    () => (hasToken ? siteTrends(7, 10) : Promise.resolve([])),
    [conn?.id, conn?.baseUrl, hasToken, tick],
  );

  const period = useMemo(() => {
    const all = daily.data ?? [];
    const splitIndex = Math.max(0, all.length - days);
    const previous = all.slice(0, splitIndex);
    const current = all.slice(splitIndex);
    const currentPv = current.reduce((sum, p) => sum + p.pv, 0);
    const currentUv = current.reduce((sum, p) => sum + p.uv, 0);
    const prevPv = previous.reduce((sum, p) => sum + p.pv, 0);
    const prevUv = previous.reduce((sum, p) => sum + p.uv, 0);
    const avgDailyPv = current.length > 0 ? Math.round(currentPv / current.length) : 0;
    return {
      current,
      currentReversed: [...current].reverse(),
      currentPv,
      currentUv,
      avgDailyPv,
      pvDelta: pctDelta(currentPv, prevPv),
      uvDelta: pctDelta(currentUv, prevUv),
    };
  }, [daily.data, days]);

  const activeSites = useMemo(() => {
    return (trends.data ?? [])
      .map((row) => ({
        ...row,
        pv7d: row.pv.reduce((sum, v) => sum + v, 0),
      }))
      .filter((row) => row.pv7d > 0)
      .sort((a, b) => b.pv7d - a.pv7d)
      .slice(0, ACTIVE_SITES_LIMIT);
  }, [trends.data]);

  const top = useMemo(
    () => [...(keys.data ?? [])].sort((a, b) => b.site_pv - a.site_pv).slice(0, TOP_N),
    [keys.data],
  );
  const share = useMemo<Slice[]>(() => {
    const slices: Slice[] = top.map((site) => ({
      key: site.site_key,
      name: site.site_key,
      pv: site.site_pv,
    }));
    const othersPv =
      (keys.data ?? []).reduce((sum, site) => sum + site.site_pv, 0) -
      slices.reduce((sum, s) => sum + s.pv, 0);
    if (othersPv > 0) slices.push({ key: "other", name: t("overview.other"), pv: othersPv, other: true });
    return slices;
  }, [top, keys.data, t]);

  return (
    <div className="page flex flex-col gap-6">
      <PageHeader
        title={t("overview.title")}
        crumbs={[{ label: t("overview.title") }]}
        description={
          conn && (
            <>
              {conn.name} · <Text as="code">{conn.baseUrl}</Text>
            </>
          )
        }
      />

      {!hasToken && (
        <Banner
          variant="alert"
          title={t("overview.no_admin_token")}
          action={
            <LinkButton variant="secondary" size="sm" href="/app/settings">
              {t("settings.connections")}
            </LinkButton>
          }
        />
      )}

      {stats.error && (
        <Banner
          variant="error"
          title={t("common.error")}
          description={stats.error}
          action={
            <Button variant="secondary" size="sm" onClick={stats.reload}>
              {t("common.refresh")}
            </Button>
          }
        />
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile label={t("overview.sites")} value={stats.data?.total_sites} loading={stats.loading} />
        <StatTile label={t("overview.pages")} value={stats.data?.total_pages} loading={stats.loading} />
        <StatTile
          label={t("overview.total_pv")}
          value={stats.data?.total_site_pv}
          loading={stats.loading}
          period={
            !daily.loading && period.current.length > 0 ? (
              <PeriodContext
                label={t("overview.period_window", {
                  days,
                  value: period.currentPv.toLocaleString(),
                })}
                delta={period.pvDelta}
              />
            ) : undefined
          }
        />
        <StatTile
          label={t("overview.total_uv")}
          value={stats.data?.total_site_uv}
          loading={stats.loading}
          period={
            !daily.loading && period.current.length > 0 ? (
              <PeriodContext
                label={t("overview.period_window", {
                  days,
                  value: period.currentUv.toLocaleString(),
                })}
                delta={period.uvDelta}
              />
            ) : undefined
          }
        />
      </div>

      <LayerCard className="px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <Text variant="heading" as="h2">
              {t("overview.daily_trend")}
            </Text>
            {!daily.loading && period.current.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-kumo-subtle tabular">
                <span>{t("overview.window_pv", { value: period.currentPv.toLocaleString() })}</span>
                <span>{t("overview.window_uv", { value: period.currentUv.toLocaleString() })}</span>
                <span>{t("overview.daily_avg_pv", { value: period.avgDailyPv.toLocaleString() })}</span>
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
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
            <div className="h-4 w-px bg-kumo-line" aria-hidden="true" />
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant={trendView === "chart" ? "secondary" : "ghost"}
                onClick={() => setTrendView("chart")}
              >
                {t("overview.view_chart")}
              </Button>
              <Button
                size="sm"
                variant={trendView === "table" ? "secondary" : "ghost"}
                onClick={() => setTrendView("table")}
              >
                {t("overview.view_table")}
              </Button>
            </div>
          </div>
        </div>
        <div className="mt-4">
          {period.current.length > 0 ? (
            trendView === "chart" ? (
              <DailyTrendChart points={period.current} label={t("overview.daily_trend")} />
            ) : (
              <div className="max-h-[260px] overflow-y-auto rounded-md border border-kumo-line">
                <Table>
                  <Table.Header className="sticky top-0 z-10 bg-kumo-base">
                    <Table.Row>
                      <Table.Head className="whitespace-nowrap">{t("overview.col_day")}</Table.Head>
                      <Table.Head className="whitespace-nowrap text-right">{t("overview.col_pv")}</Table.Head>
                      <Table.Head className="whitespace-nowrap text-right">{t("overview.col_uv")}</Table.Head>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {period.currentReversed.map((point) => (
                      <Table.Row key={point.day}>
                        <Table.Cell className="whitespace-nowrap font-mono text-xs text-kumo-default tabular">
                          {point.day}
                        </Table.Cell>
                        <Table.Cell className="whitespace-nowrap text-right text-sm text-kumo-default tabular">
                          {point.pv.toLocaleString()}
                        </Table.Cell>
                        <Table.Cell className="whitespace-nowrap text-right text-sm text-kumo-subtle tabular">
                          {point.uv.toLocaleString()}
                        </Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              </div>
            )
          ) : (
            <ChartPlaceholder loading={daily.loading} />
          )}
        </div>
      </LayerCard>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <ChartCard title={t("overview.top_sites")} className="lg:col-span-2">
          {top.length > 0 ? (
            <TopSitesBar sites={top} label={t("overview.top_sites")} />
          ) : (
            <ChartPlaceholder loading={keys.loading} />
          )}
        </ChartCard>
        <ChartCard title={t("overview.pv_share")}>
          {share.length > 0 ? (
            <PvShareDonut slices={share} centerLabel="PV" label={t("overview.pv_share")} />
          ) : (
            <ChartPlaceholder loading={keys.loading} />
          )}
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <LayerCard className="px-5 py-4">
          <div className="flex items-baseline justify-between gap-2">
            <Text variant="heading" as="h2">
              {t("overview.active_sites_7d")}
            </Text>
            <span className="text-xs text-kumo-subtle">{t("overview.pv_7d")}</span>
          </div>
          <div className="mt-3">
            {trends.loading ? (
              <div className="flex flex-col gap-3">
                <SkeletonLine className="h-5 w-full" />
                <SkeletonLine className="h-5 w-5/6" />
                <SkeletonLine className="h-5 w-2/3" />
              </div>
            ) : trends.error ? (
              <Text variant="error" as="p">
                {trends.error}
              </Text>
            ) : activeSites.length > 0 ? (
              <ul className="divide-y divide-kumo-hairline">
                {activeSites.map((row) => (
                  <li key={row.site_key} className="flex items-center gap-3 py-2 text-sm">
                    <Link
                      to={`/app/sites/${encodeURIComponent(row.site_key)}`}
                      className="min-w-0 flex-1 truncate font-mono text-xs text-kumo-default hover:underline"
                      title={row.site_key}
                    >
                      {row.site_key}
                    </Link>
                    <Sparkline
                      values={row.pv}
                      width={84}
                      height={22}
                      label={`${row.site_key} ${t("overview.pv_7d")}`}
                      className="shrink-0"
                    />
                    <span className="w-16 shrink-0 text-right text-xs font-medium text-kumo-default tabular">
                      {row.pv7d.toLocaleString()}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty size="sm" title={t("overview.active_sites_empty")} />
            )}
          </div>
        </LayerCard>

        <LayerCard className="px-5 py-4">
          <Text variant="heading" as="h2">
            {t("overview.recent_activity")}
          </Text>
          <div className="mt-3">
            {logs.loading ? (
              <div className="flex flex-col gap-3">
                <SkeletonLine className="h-5 w-full" />
                <SkeletonLine className="h-5 w-2/3" />
              </div>
            ) : logs.error ? (
              <Text variant="error" as="p">
                {logs.error}
              </Text>
            ) : logs.data && logs.data.length > 0 ? (
              <ul className="divide-y divide-kumo-hairline">
                {logs.data.map((log) => (
                  <li key={log.id} className="flex items-center gap-3 py-2 text-sm">
                    <Badge variant={actionVariant(log.action)}>{actionLabel(log.action, t)}</Badge>
                    <span
                      className="min-w-0 flex-1 truncate font-mono text-xs text-kumo-subtle"
                      title={log.detail}
                    >
                      {log.detail}
                    </span>
                    <span className="text-xs text-kumo-subtle tabular" title={log.timestamp}>
                      {formatTimestamp(log.timestamp)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="py-4 text-center">
                <Text variant="secondary" as="p">
                  {t("overview.no_activity")}
                </Text>
              </div>
            )}
          </div>
        </LayerCard>
      </div>
    </div>
  );
}

function PeriodContext({ label, delta }: { label: string; delta: number | null }) {
  const deltaClass =
    delta == null || Math.abs(delta) < 0.05
      ? "text-kumo-subtle"
      : delta > 0
        ? "text-kumo-success"
        : "text-kumo-danger";
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs tabular">
      <span className="text-kumo-subtle">{label}</span>
      {delta != null && <span className={`font-medium ${deltaClass}`}>{formatDelta(delta)}</span>}
    </div>
  );
}

function StatTile({
  label,
  value,
  loading,
  period,
}: {
  label: string;
  value: number | undefined;
  loading: boolean;
  period?: ReactNode;
}) {
  return (
    <LayerCard className="px-4 py-3">
      {loading ? (
        <SkeletonLine className="h-8 w-20" />
      ) : (
        <div className="text-2xl font-semibold text-kumo-info tabular">
          {value != null ? value.toLocaleString() : "-"}
        </div>
      )}
      <div className="mt-1">
        <Text variant="secondary" size="sm" as="span">
          {label}
        </Text>
      </div>
      {period}
    </LayerCard>
  );
}

function ChartCard({
  title,
  className,
  children,
}: {
  title: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <LayerCard className={`px-5 py-4 ${className ?? ""}`}>
      <Text variant="heading" as="h2">
        {title}
      </Text>
      <div className="mt-4">{children}</div>
    </LayerCard>
  );
}

function ChartPlaceholder({ loading }: { loading: boolean }) {
  return loading ? (
    <div className="flex h-[280px] flex-col justify-center gap-3">
      <SkeletonLine className="h-5 w-full" />
      <SkeletonLine className="h-5 w-4/5" />
      <SkeletonLine className="h-5 w-3/5" />
    </div>
  ) : (
    <div className="flex h-[280px] items-center justify-center text-kumo-subtle">—</div>
  );
}

type Remote<T> = { data: T | null; error: string | null; loading: boolean; reload: () => void };

// Tiny data loader: re-runs whenever a dependency changes (connection, refresh
// tick), keeps the previous data while reloading, and never sets state after
// unmount or when a newer request has superseded this one.
function useRemote<T>(load: () => Promise<T>, deps: DependencyList): Remote<T> {
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    load().then(
      (data) => {
        if (!cancelled) setState({ data, error: null });
      },
      (err: unknown) => {
        if (!cancelled)
          setState((prev) => ({ ...prev, error: err instanceof Error ? err.message : String(err) }));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [...deps, nonce]);

  return {
    data: state.data,
    error: state.error,
    loading: state.data === null && state.error === null,
    reload: () => setNonce((n) => n + 1),
  };
}
