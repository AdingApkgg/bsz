import { Badge } from "@cloudflare/kumo/components/badge";
import { Banner } from "@cloudflare/kumo/components/banner";
import { Button } from "@cloudflare/kumo/components/button";
import { Empty } from "@cloudflare/kumo/components/empty";
import { InlineCopyText } from "@cloudflare/kumo/components/inline-copy-text";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { SkeletonLine } from "@cloudflare/kumo/components/loader";
import { Text } from "@cloudflare/kumo/components/text";
import { KeyIcon, PlusIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import type { MetaDescriptor } from "react-router";
import { PageHeader } from "~/components/app-shell/PageHeader";
import { ConnectionDialog } from "~/components/settings/ConnectionDialog";
import { ExportSection } from "~/components/settings/DataTools";
import { DependencyHealth } from "~/components/settings/DependencyHealth";
import { ImportPreview } from "~/components/settings/ImportPreview";
import { SitemapSync } from "~/components/settings/SitemapSync";
import { type SystemInfo, systemInfo } from "~/lib/api";
import { type Connection, setActive, useActiveConnection, useConnections } from "~/lib/connections";
import { LOCALE_LIST, localeFullLabel, setLocale, t, useLocale, useT } from "~/lib/i18n";
import { useAutoRefresh } from "~/lib/refresh";

export function meta(): MetaDescriptor[] {
  return [{ title: `${t("settings.title")} · Busuanzi` }];
}

export default function Settings() {
  const t = useT();
  const conn = useActiveConnection();

  return (
    <div className="page flex flex-col gap-6">
      <PageHeader
        title={t("settings.title")}
        crumbs={[{ label: t("settings.title") }]}
        description={
          conn && (
            <>
              {conn.name} · <Text as="code">{conn.baseUrl}</Text>
            </>
          )
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <ConnectionsCard />
          <DataCard />
        </div>
        <div className="space-y-6">
          <AppearanceCard />
          <DependencyHealth key={`${conn?.id}:${conn?.baseUrl}`} />
          <SystemStatusCard />
        </div>
      </div>
    </div>
  );
}

function ConnectionsCard() {
  const t = useT();
  const { list, active } = useConnections();
  // `target` outlives the open state so the closing dialog keeps showing the connection it edited.
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<Connection | null>(null);

  function openDialog(connection: Connection | null) {
    setTarget(connection);
    setOpen(true);
  }

  return (
    <LayerCard className="flex flex-col gap-4 p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-0.5">
          <Text variant="heading" as="h2">
            {t("settings.connections")}
          </Text>
          <Text variant="secondary" size="sm" as="p">
            {t("settings.connections_hint")}
          </Text>
        </div>
        <Button variant="primary" size="sm" icon={<PlusIcon />} onClick={() => openDialog(null)}>
          {t("settings.add")}
        </Button>
      </div>

      {list.length === 0 ? (
        <Empty size="sm" title={t("settings.no_connections")} />
      ) : (
        <ul className="flex flex-col gap-3">
          {list.map((c) => {
            const isActive = c.id === active;
            return (
              <li
                key={c.id}
                className="flex flex-col gap-3 rounded-md bg-kumo-tint p-3 ring ring-kumo-line sm:flex-row sm:items-center"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <Text variant="body" size="sm" bold truncate as="span">
                      {c.name}
                    </Text>
                    {isActive && <Badge>{t("conn.active")}</Badge>}
                    {c.token && <KeyIcon className="size-3 text-kumo-subtle" aria-label={t("conn.token")} />}
                  </div>
                  <div className="truncate" title={c.baseUrl}>
                    <InlineCopyText
                      variant="mono-secondary"
                      value={c.baseUrl}
                      labels={{ copyAction: t("copy.action"), copied: t("copy.copied") }}
                    >
                      {c.baseUrl}
                    </InlineCopyText>
                  </div>
                </div>
                <div className="flex shrink-0 gap-2">
                  {!isActive && (
                    <Button size="sm" variant="ghost" onClick={() => setActive(c.id)}>
                      {t("conn.activate")}
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => openDialog(c)}>
                    {t("common.edit")}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <ConnectionDialog open={open} connection={target} onOpenChange={setOpen} />
    </LayerCard>
  );
}

function DataCard() {
  const t = useT();
  const conn = useActiveConnection();

  return (
    <LayerCard className="flex flex-col gap-4 p-5">
      <Text variant="heading" as="h2">
        {t("settings.data")}
      </Text>
      {conn?.token ? (
        <div className="flex flex-col gap-6">
          <ExportSection />
          <hr className="border-kumo-line" />
          <ImportPreview key={`${conn.id}:${conn.baseUrl}`} />
          <hr className="border-kumo-line" />
          <SitemapSync />
        </div>
      ) : (
        <Banner variant="alert" title={t("settings.no_admin_token_hint")} />
      )}
    </LayerCard>
  );
}

function AppearanceCard() {
  const t = useT();
  const locale = useLocale();

  return (
    <LayerCard className="flex flex-col gap-4 p-5">
      <Text variant="heading" as="h2">
        {t("settings.appearance")}
      </Text>
      <Text variant="secondary" size="xs" as="p">
        {t("top.language")}
      </Text>
      <div className="flex flex-wrap gap-2">
        {LOCALE_LIST.map((l) => (
          <Button
            key={l}
            size="sm"
            variant={locale === l ? "primary" : "outline"}
            aria-pressed={locale === l}
            onClick={() => setLocale(l)}
          >
            {localeFullLabel(l)}
          </Button>
        ))}
      </div>
    </LayerCard>
  );
}

function formatDuration(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  const days = Math.floor(s / 86_400);
  const hours = Math.floor((s % 86_400) / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${s % 60}s`;
  return `${s}s`;
}

function formatMs(ms: number): string {
  if (ms >= 1000 && ms % 1000 === 0) return `${ms / 1000}s`;
  return `${ms}ms`;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(bytes % (1024 * 1024) === 0 ? 0 : 1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(bytes % 1024 === 0 ? 0 : 1)} KB`;
  return `${bytes} B`;
}

function SystemStatusCard() {
  const t = useT();
  const conn = useActiveConnection();
  const { tick } = useAutoRefresh();
  const [retry, setRetry] = useState(0);
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const token = conn?.token ?? "";
  const baseUrl = conn?.baseUrl ?? "";

  useEffect(() => {
    void tick;
    void retry;
    if (!token || !baseUrl) {
      setInfo(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    systemInfo()
      .then((data) => {
        if (!cancelled) setInfo(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : t("settings.system_error"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, baseUrl, tick, retry, t]);

  if (!token) return null;

  const rows = info
    ? [
        { label: t("settings.system_version"), value: `v${info.version}`, mono: true },
        { label: t("settings.system_uptime"), value: formatDuration(info.uptime_secs), mono: true },
        { label: t("settings.system_tz"), value: info.stats_tz, mono: true },
        { label: t("settings.system_flush"), value: formatMs(info.flush_interval_ms), mono: true },
        {
          label: t("settings.system_reconcile"),
          value: formatDuration(info.reconcile_interval_secs),
          mono: true,
        },
        {
          label: t("settings.system_rate_limit"),
          value: t("settings.system_rate_limit_value", { n: info.rate_limit_per_10s }),
          mono: false,
        },
        { label: t("settings.system_max_body"), value: formatBytes(info.max_body_size), mono: true },
        {
          label: t("settings.system_log_retention"),
          value: t("settings.system_log_retention_value", { n: info.log_retention_days }),
          mono: false,
        },
        { label: t("settings.system_valkey_prefix"), value: info.valkey_prefix, mono: true },
      ]
    : [];

  return (
    <LayerCard className="flex flex-col gap-4 p-5">
      <div className="space-y-0.5">
        <Text variant="heading" as="h2">
          {t("settings.system_title")}
        </Text>
        <Text variant="secondary" size="xs" as="p">
          {t("settings.system_hint")}
        </Text>
      </div>

      {error ? (
        <div className="flex flex-col gap-2">
          <Banner variant="error" title={t("settings.system_error")} description={error} />
          <div>
            <Button size="sm" variant="outline" onClick={() => setRetry((n) => n + 1)}>
              {t("common.refresh")}
            </Button>
          </div>
        </div>
      ) : loading && !info ? (
        <div className="space-y-2.5">
          <SkeletonLine />
          <SkeletonLine />
          <SkeletonLine />
          <SkeletonLine />
        </div>
      ) : info ? (
        <dl className="divide-y divide-kumo-hairline text-sm">
          {rows.map((row) => (
            <div
              key={row.label}
              className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
            >
              <dt className="text-kumo-subtle">{row.label}</dt>
              <dd className={row.mono ? "font-mono text-kumo-default tabular" : "text-kumo-default tabular"}>
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </LayerCard>
  );
}
