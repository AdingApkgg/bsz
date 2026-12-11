import { Banner } from "@cloudflare/kumo/components/banner";
import { Button } from "@cloudflare/kumo/components/button";
import { SkeletonLine } from "@cloudflare/kumo/components/loader";
import { type DependencyList, type ReactNode, useEffect, useMemo, useState } from "react";
import { Link, type MetaDescriptor } from "react-router";
import { ChartCanvas } from "~/components/charts/ChartCanvas";
import { useChartTheme } from "~/components/charts/theme";
import { api, type LogEntry, type SiteKey, type Stats } from "~/lib/api";
import { useActiveConnection } from "~/lib/connections";
import { t, useT } from "~/lib/i18n";
import { useAutoRefresh } from "~/lib/refresh";

export function meta(): MetaDescriptor[] {
  return [{ title: `${t("overview.title")} · Busuanzi` }];
}

const DONUT_COLORS = [
  "#3b82f6",
  "#22c55e",
  "#eab308",
  "#ef4444",
  "#a855f7",
  "#ec4899",
  "#14b8a6",
  "#f97316",
  "#06b6d4",
  "#8b5cf6",
];
const OTHER_COLOR = "#7c7c85";
const TOP_N = 10;

export default function Overview() {
  const t = useT();
  const conn = useActiveConnection();
  const { tick } = useAutoRefresh();
  const hasToken = Boolean(conn?.token);

  const stats = useRemote(
    () => (hasToken ? api.get<Stats>("/stats").then((r) => r.data ?? null) : Promise.resolve(null)),
    [conn?.id, conn?.baseUrl, hasToken, tick],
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

  const top = useMemo(
    () => [...(keys.data ?? [])].sort((a, b) => b.site_pv - a.site_pv).slice(0, TOP_N),
    [keys.data],
  );

  return (
    <div className="page flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold text-kumo-strong">{t("overview.title")}</h1>
        {conn && (
          <p className="mt-1 text-sm text-kumo-subtle">
            {conn.name} · <code className="font-mono">{conn.baseUrl}</code>
          </p>
        )}
      </div>

      {!hasToken && (
        <Banner
          variant="alert"
          title={t("overview.no_admin_token")}
          action={
            <Link
              to="/app/settings"
              className="text-sm font-medium text-kumo-warning underline underline-offset-4"
            >
              {t("settings.connections")}
            </Link>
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

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label={t("overview.sites")} value={stats.data?.total_sites} loading={stats.loading} />
        <StatTile label={t("overview.pages")} value={stats.data?.total_pages} loading={stats.loading} />
        <StatTile label={t("overview.total_pv")} value={stats.data?.total_site_pv} loading={stats.loading} />
        <StatTile label={t("overview.total_uv")} value={stats.data?.total_site_uv} loading={stats.loading} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <ChartCard title={t("overview.top_sites")} className="lg:col-span-2">
          {top.length > 0 ? <TopSitesBar sites={top} /> : <ChartPlaceholder loading={keys.loading} />}
        </ChartCard>
        <ChartCard title={t("overview.pv_share")}>
          {top.length > 0 ? (
            <PvShareDonut sites={top} others={(keys.data ?? []).slice(TOP_N)} />
          ) : (
            <ChartPlaceholder loading={keys.loading} />
          )}
        </ChartCard>
      </div>

      <section className="rounded-lg bg-kumo-base px-5 py-4 ring ring-kumo-line">
        <h2 className="text-base font-semibold text-kumo-strong">{t("overview.recent_activity")}</h2>
        <div className="mt-3">
          {logs.loading ? (
            <div className="flex flex-col gap-3">
              <SkeletonLine className="h-5 w-full" />
              <SkeletonLine className="h-5 w-2/3" />
            </div>
          ) : logs.error ? (
            <p className="py-2 text-sm text-kumo-danger">{logs.error}</p>
          ) : logs.data && logs.data.length > 0 ? (
            <ul className="divide-y divide-kumo-hairline">
              {logs.data.map((log) => (
                <li key={log.id} className="flex items-center gap-3 py-2 text-sm">
                  <span className="rounded bg-kumo-tint px-1.5 py-0.5 text-xs text-kumo-subtle">
                    {log.action}
                  </span>
                  <span
                    className="min-w-0 flex-1 truncate font-mono text-xs text-kumo-subtle"
                    title={log.detail}
                  >
                    {log.detail}
                  </span>
                  <span className="tabular text-xs text-kumo-subtle">{log.timestamp}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-4 text-center text-sm text-kumo-subtle">{t("overview.no_activity")}</p>
          )}
        </div>
      </section>
    </div>
  );
}

function StatTile({ label, value, loading }: { label: string; value: number | undefined; loading: boolean }) {
  return (
    <div className="rounded-lg bg-kumo-base px-4 py-3 ring ring-kumo-line">
      {loading ? (
        <SkeletonLine className="h-8 w-20" />
      ) : (
        <div className="text-2xl font-semibold text-kumo-info tabular">
          {value != null ? value.toLocaleString() : "-"}
        </div>
      )}
      <div className="mt-1 text-sm text-kumo-subtle">{label}</div>
    </div>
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
    <section className={`rounded-lg bg-kumo-base px-5 py-4 ring ring-kumo-line ${className ?? ""}`}>
      <h2 className="text-base font-semibold text-kumo-strong">{title}</h2>
      <div className="mt-4">{children}</div>
    </section>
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

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function TopSitesBar({ sites }: { sites: SiteKey[] }) {
  const t = useT();
  const theme = useChartTheme();
  const data = useMemo(
    () => ({
      labels: sites.map((site) => truncate(site.site_key, 18)),
      datasets: [
        {
          label: "PV",
          data: sites.map((site) => site.site_pv),
          backgroundColor: theme.brand,
          borderRadius: 4,
        },
      ],
    }),
    [sites, theme.brand],
  );

  return (
    <ChartCanvas
      aria-label={t("overview.top_sites")}
      config={{
        type: "bar",
        data,
        options: {
          indexAxis: "y",
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: (ctx) => `PV: ${Number(ctx.raw).toLocaleString()}`,
              },
            },
          },
          scales: {
            x: { grid: { color: "rgba(125,125,135,0.18)" }, ticks: { color: theme.text } },
            y: { grid: { display: false }, ticks: { color: theme.text } },
          },
        },
      }}
    />
  );
}

function PvShareDonut({ sites, others }: { sites: SiteKey[]; others: SiteKey[] }) {
  const t = useT();
  const theme = useChartTheme();
  const othersPv = others.reduce((sum, site) => sum + site.site_pv, 0);

  const data = useMemo(() => {
    const labels = sites.map((site) => truncate(site.site_key, 14));
    const values = sites.map((site) => site.site_pv);
    const colors = [...DONUT_COLORS];
    if (othersPv > 0) {
      labels.push(t("overview.other"));
      values.push(othersPv);
      colors.push(OTHER_COLOR);
    }
    return { labels, datasets: [{ data: values, backgroundColor: colors, borderWidth: 0 }] };
  }, [sites, othersPv, t]);

  return (
    <ChartCanvas
      aria-label={t("overview.pv_share")}
      config={{
        type: "doughnut",
        data,
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: {
              position: "right",
              labels: { boxWidth: 10, color: theme.text, font: { size: 11 } },
            },
            tooltip: {
              callbacks: {
                label: (ctx) => `${ctx.label}: ${Number(ctx.raw).toLocaleString()} PV`,
              },
            },
          },
        },
      }}
    />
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
