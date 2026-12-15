import { Banner } from "@cloudflare/kumo/components/banner";
import { Button } from "@cloudflare/kumo/components/button";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { SkeletonLine } from "@cloudflare/kumo/components/loader";
import { Text } from "@cloudflare/kumo/components/text";
import { useEffect, useState } from "react";
import { api, formatTimestamp } from "~/lib/api";
import { useActiveConnection } from "~/lib/connections";
import { useLocale, useT } from "~/lib/i18n";
import { useAutoRefresh } from "~/lib/refresh";
import { settingsStrings } from "~/lib/strings/settings";

type Status = {
  postgres: boolean;
  valkey: boolean;
  dirty_sites: number;
  dirty_pages: number;
  oldest_dirty_secs: number | null;
  last_flush: string | null;
  last_snapshot: string | null;
  origin_degraded: boolean;
  buffering: boolean;
};

export async function loadStatus(fallback: string): Promise<Status> {
  const { success, data, message } = await api.get<Status>("/status");
  if (!success || !data) throw new Error(message || fallback);
  return data;
}

export function DependencyHealth() {
  const t = useT();
  const copy = settingsStrings[useLocale()];
  const conn = useActiveConnection();
  const { tick } = useAutoRefresh();
  const [retry, setRetry] = useState(0);
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    void tick;
    void retry;
    if (!conn?.token) return;
    let cancelled = false;
    setLoading(true);
    loadStatus(copy.healthError)
      .then((data) => {
        if (cancelled) return;
        setStatus(data);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : copy.healthError);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [conn, tick, retry, copy]);

  if (!conn?.token) return null;
  const rows = status
    ? ([
        ["PostgreSQL", status.postgres ? copy.up : copy.down, !status.postgres],
        ["Valkey", status.valkey ? copy.up : copy.down, !status.valkey],
        [copy.dirtySites, status.dirty_sites],
        [copy.dirtyPages, status.dirty_pages],
        [copy.oldest, status.oldest_dirty_secs == null ? "—" : `${status.oldest_dirty_secs}s`],
        [copy.lastFlush, status.last_flush ? formatTimestamp(status.last_flush) : "—"],
        [copy.lastSnapshot, status.last_snapshot ? formatTimestamp(status.last_snapshot) : "—"],
        [copy.origin, status.origin_degraded ? copy.degraded : copy.normal, status.origin_degraded],
        [copy.buffering, status.buffering ? copy.on : copy.off, status.buffering],
      ] as const)
    : [];

  return (
    <LayerCard className="flex flex-col gap-4 p-5">
      <div className="flex items-center justify-between gap-2">
        <Text variant="heading" as="h2">
          {copy.health}
        </Text>
        <Button
          variant="outline"
          size="sm"
          loading={loading}
          disabled={loading}
          onClick={() => setRetry((n) => n + 1)}
        >
          {t("common.refresh")}
        </Button>
      </div>
      {error ? (
        <Banner variant="error" title={copy.healthError} description={error} />
      ) : !status ? (
        <SkeletonLine />
      ) : (
        <dl className="divide-y divide-kumo-hairline text-sm">
          {rows.map(([label, value, warn]) => (
            <div key={label} className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
              <dt className="text-kumo-subtle">{label}</dt>
              <dd
                className={
                  warn ? "text-end font-medium text-kumo-danger" : "text-end text-kumo-default tabular"
                }
              >
                {value}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </LayerCard>
  );
}
