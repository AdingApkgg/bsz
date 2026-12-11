import { Badge } from "@cloudflare/kumo/components/badge";
import { Banner } from "@cloudflare/kumo/components/banner";
import { Button } from "@cloudflare/kumo/components/button";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { SkeletonLine } from "@cloudflare/kumo/components/loader";
import { Table } from "@cloudflare/kumo/components/table";
import { ArrowsClockwiseIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { Link, type MetaDescriptor } from "react-router";
import { api, type LogEntry } from "~/lib/api";
import { LOGS_PAGE_SIZE } from "~/lib/config";
import { type Connection, useActiveConnection } from "~/lib/connections";
import { type DictKey, t, useT } from "~/lib/i18n";
import { refreshNow, useAutoRefresh } from "~/lib/refresh";

export function meta(): MetaDescriptor[] {
  return [{ title: `${t("logs.title")} · Busuanzi` }];
}

const KNOWN_ACTIONS = new Set([
  "delete_site",
  "delete_page",
  "edit_site",
  "edit_page",
  "rename_site",
  "merge_site",
  "import",
  "export",
  "batch_delete_sites",
  "batch_delete_pages",
]);

function actionLabel(action: string): string {
  if (!KNOWN_ACTIONS.has(action)) return action;
  return t(`log.action.${action}` as DictKey);
}

function actionVariant(action: string): "destructive" | "warning" | "info" | "secondary" {
  if (action.includes("delete")) return "destructive";
  if (action.includes("import") || action.includes("merge") || action.includes("rename")) {
    return "warning";
  }
  if (action.includes("edit")) return "info";
  return "secondary";
}

type LogsPage = { rows: LogEntry[]; total: number };

const EMPTY_PAGE: LogsPage = { rows: [], total: 0 };
const COLUMNS = 4;
const SKELETON_ROWS = ["s0", "s1", "s2", "s3", "s4"];

export default function Logs() {
  const conn = useActiveConnection();
  // Keyed by connection: paging state and cached rows reset when the user switches backend.
  return <LogsView key={conn?.id ?? "none"} conn={conn} />;
}

function LogsView({ conn }: { conn: Connection | null }) {
  const t = useT();
  const { tick } = useAutoRefresh();
  const hasToken = Boolean(conn?.token);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<LogsPage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!conn?.token) {
      setData(EMPTY_PAGE);
      setError(null);
      return () => {
        cancelled = true;
      };
    }
    api.get<LogEntry[]>(`/logs?page=${page}&size=${LOGS_PAGE_SIZE}`).then(
      (r) => {
        if (cancelled) return;
        setData({ rows: r.data ?? [], total: r.total ?? 0 });
        setError(null);
      },
      (err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [conn?.baseUrl, conn?.token, page, tick]);

  const rows = data?.rows ?? EMPTY_PAGE.rows;
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / LOGS_PAGE_SIZE));
  const loading = data === null && error === null;

  // Old rows fall out of retention between refreshes; don't strand the user past the last page.
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  return (
    <div className="page flex flex-col gap-6">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-kumo-strong">{t("logs.title")}</h1>
          {conn && (
            <p className="mt-1 text-sm text-kumo-subtle">
              {conn.name} · <code className="font-mono">{conn.baseUrl}</code>
            </p>
          )}
        </div>
        <Button variant="outline" size="sm" icon={<ArrowsClockwiseIcon />} onClick={refreshNow}>
          {t("common.refresh")}
        </Button>
      </div>

      {!hasToken && (
        <Banner
          variant="alert"
          title={t("logs.no_admin_token")}
          action={
            <Link
              to="/app/settings"
              className="text-sm font-medium text-kumo-warning underline underline-offset-4"
            >
              {t("nav.settings")}
            </Link>
          }
        />
      )}

      {error && (
        <Banner
          variant="error"
          title={t("common.error")}
          description={error}
          action={
            <Button variant="secondary" size="sm" onClick={refreshNow}>
              {t("common.refresh")}
            </Button>
          }
        />
      )}

      <LayerCard className="overflow-hidden p-0">
        <div className="overflow-x-auto">
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.Head className="whitespace-nowrap">{t("logs.col_time")}</Table.Head>
                <Table.Head className="whitespace-nowrap">{t("logs.col_action")}</Table.Head>
                <Table.Head className="whitespace-nowrap">{t("logs.col_detail")}</Table.Head>
                <Table.Head className="whitespace-nowrap">{t("logs.col_ip")}</Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {loading &&
                SKELETON_ROWS.map((key) => (
                  <Table.Row key={key}>
                    <Table.Cell colSpan={COLUMNS}>
                      <SkeletonLine className="h-5 w-full" />
                    </Table.Cell>
                  </Table.Row>
                ))}

              {!loading && rows.length === 0 && (
                <Table.Row>
                  <Table.Cell colSpan={COLUMNS}>
                    <div className="py-10 text-center text-sm text-kumo-subtle">{t("logs.empty")}</div>
                  </Table.Cell>
                </Table.Row>
              )}

              {!loading &&
                rows.map((log) => (
                  <Table.Row key={log.id}>
                    <Table.Cell className="whitespace-nowrap font-mono text-xs text-kumo-subtle tabular">
                      {log.timestamp}
                    </Table.Cell>
                    <Table.Cell className="whitespace-nowrap">
                      <Badge variant={actionVariant(log.action)}>{actionLabel(log.action)}</Badge>
                    </Table.Cell>
                    <Table.Cell
                      className="w-full min-w-64 max-w-0 truncate font-mono text-xs text-kumo-subtle"
                      title={log.detail}
                    >
                      {log.detail}
                    </Table.Cell>
                    <Table.Cell className="whitespace-nowrap font-mono text-xs text-kumo-subtle">
                      {log.ip}
                    </Table.Cell>
                  </Table.Row>
                ))}
            </Table.Body>
          </Table>
        </div>

        <div className="flex items-center justify-between border-t border-kumo-line px-4 py-2 text-xs text-kumo-subtle">
          <span className="tabular">{total}</span>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              {t("common.prev")}
            </Button>
            <span className="tabular">
              {page} / {totalPages}
            </span>
            <Button variant="ghost" size="sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
              {t("common.next")}
            </Button>
          </div>
        </div>
      </LayerCard>
    </div>
  );
}
