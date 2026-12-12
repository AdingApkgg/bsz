import { Badge } from "@cloudflare/kumo/components/badge";
import { Banner } from "@cloudflare/kumo/components/banner";
import { Button } from "@cloudflare/kumo/components/button";
import { Empty } from "@cloudflare/kumo/components/empty";
import { InputGroup } from "@cloudflare/kumo/components/input-group";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { SkeletonLine } from "@cloudflare/kumo/components/loader";
import { Select } from "@cloudflare/kumo/components/select";
import { Table } from "@cloudflare/kumo/components/table";
import { Text } from "@cloudflare/kumo/components/text";
import { Toolbar } from "@cloudflare/kumo/components/toolbar";
import { ArrowsClockwiseIcon, MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { Link, type MetaDescriptor, useSearchParams } from "react-router";
import { PageHeader } from "~/components/app-shell/PageHeader";
import { TablePager } from "~/components/ui/TablePager";
import { formatTimestamp, type LogEntry, listLogs, logActions } from "~/lib/api";
import { LOGS_PAGE_SIZE } from "~/lib/config";
import { type Connection, useActiveConnection } from "~/lib/connections";
import { type DictKey, t, useT } from "~/lib/i18n";
import { refreshNow, useAutoRefresh } from "~/lib/refresh";

export function meta(): MetaDescriptor[] {
  return [{ title: `${t("logs.title")} · Busuanzi` }];
}

const KNOWN_ACTIONS = [
  "create_site",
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
  "set_origin",
  "sync_upload",
] as const;

const KNOWN_ACTION_SET = new Set<string>(KNOWN_ACTIONS);
const PAGE_SIZES = [20, 50, 100] as const;
const ALL_ACTIONS_VALUE = "__all__";

function actionLabel(action: string, translate: (key: DictKey) => string): string {
  if (!KNOWN_ACTION_SET.has(action)) return action;
  return translate(`log.action.${action}` as DictKey);
}

function actionVariant(action: string): "destructive" | "warning" | "info" | "primary" | "secondary" {
  if (action.includes("delete")) return "destructive";
  if (action.includes("import") || action.includes("merge") || action.includes("rename")) {
    return "warning";
  }
  if (action.includes("edit") || action === "set_origin") return "info";
  if (action === "create_site") return "primary";
  return "secondary";
}

function parsePositiveInt(raw: string | null, fallback: number): number {
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function parsePageSize(raw: string | null): number {
  const n = parsePositiveInt(raw, LOGS_PAGE_SIZE);
  return (PAGE_SIZES as readonly number[]).includes(n) ? n : LOGS_PAGE_SIZE;
}

type LogsPage = { rows: LogEntry[]; total: number };

const EMPTY_PAGE: LogsPage = { rows: [], total: 0 };
const COLUMNS = 4;
const SKELETON_ROWS = ["s0", "s1", "s2", "s3", "s4"];

export default function Logs() {
  const conn = useActiveConnection();
  // Keyed by connection: cached rows reset when the user switches backend.
  return <LogsView key={conn?.id ?? "none"} conn={conn} />;
}

function LogsView({ conn }: { conn: Connection | null }) {
  const t = useT();
  const { tick } = useAutoRefresh();
  const [searchParams, setSearchParams] = useSearchParams();
  const hasToken = Boolean(conn?.token);

  const action = searchParams.get("action") ?? "";
  const query = searchParams.get("q") ?? "";
  const page = parsePositiveInt(searchParams.get("page"), 1);
  const size = parsePageSize(searchParams.get("size"));

  const [draftQuery, setDraftQuery] = useState(query);
  const [serverActions, setServerActions] = useState<string[]>([]);
  const [data, setData] = useState<LogsPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // Sync draft input if URL changes externally (e.g. clicking an IP or back/forward).
  useEffect(() => {
    setDraftQuery(query);
  }, [query]);

  // Debounce text input before pushing into URL params.
  useEffect(() => {
    const trimmed = draftQuery.trim();
    if (trimmed === query) return;
    const id = window.setTimeout(() => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (trimmed) next.set("q", trimmed);
          else next.delete("q");
          next.delete("page");
          return next;
        },
        { replace: true },
      );
    }, 250);
    return () => window.clearTimeout(id);
  }, [draftQuery, query, setSearchParams]);

  // Fetch distinct actions present on the backend for the filter dropdown.
  useEffect(() => {
    void tick;
    if (!conn?.token) {
      setServerActions([]);
      return;
    }
    let cancelled = false;
    logActions()
      .then((list) => {
        if (!cancelled) setServerActions(list);
      })
      .catch(() => {
        // Fallback to KNOWN_ACTIONS if endpoint isn't available yet.
      });
    return () => {
      cancelled = true;
    };
  }, [conn?.baseUrl, conn?.token, tick]);

  useEffect(() => {
    void tick;
    let cancelled = false;
    if (!conn?.token) {
      setData(EMPTY_PAGE);
      setError(null);
      setRefreshing(false);
      return () => {
        cancelled = true;
      };
    }
    setRefreshing(true);
    listLogs({
      page,
      size,
      action: action || undefined,
      search: query || undefined,
    }).then(
      (r) => {
        if (cancelled) return;
        setData({ rows: r.data ?? [], total: r.total ?? 0 });
        setError(null);
        setRefreshing(false);
      },
      (err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
          setRefreshing(false);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [conn?.baseUrl, conn?.token, page, size, action, query, tick]);

  const rows = data?.rows ?? EMPTY_PAGE.rows;
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / size));
  const loading = data === null && error === null;
  const hasFilters = Boolean(action || query);

  function updateParams(mutator: (next: URLSearchParams) => void, replace = false) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        mutator(next);
        return next;
      },
      { replace },
    );
  }

  function setPage(nextPage: number) {
    updateParams((next) => {
      if (nextPage <= 1) next.delete("page");
      else next.set("page", String(nextPage));
    });
  }

  function setAction(nextAction: string) {
    updateParams((next) => {
      if (!nextAction || nextAction === ALL_ACTIONS_VALUE) next.delete("action");
      else next.set("action", nextAction);
      next.delete("page");
    });
  }

  function setSize(nextSize: number) {
    updateParams((next) => {
      if (nextSize === LOGS_PAGE_SIZE) next.delete("size");
      else next.set("size", String(nextSize));
      next.delete("page");
    });
  }

  function clearFilters() {
    setDraftQuery("");
    updateParams((next) => {
      next.delete("action");
      next.delete("q");
      next.delete("page");
    });
  }

  function filterByIp(ip: string) {
    const trimmed = ip.trim();
    if (!trimmed) return;
    setDraftQuery(trimmed);
    updateParams((next) => {
      next.set("q", trimmed);
      next.delete("page");
    });
  }

  function toggleActionFilter(target: string) {
    setAction(action === target ? "" : target);
  }

  // Old rows fall out of retention between refreshes; don't strand the user past the last page.
  useEffect(() => {
    if (data !== null && page > totalPages) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (totalPages <= 1) next.delete("page");
          else next.set("page", String(totalPages));
          return next;
        },
        { replace: true },
      );
    }
  }, [data, page, totalPages, setSearchParams]);

  const actionItems = useMemo(() => {
    const ordered = new Set<string>([...serverActions, ...KNOWN_ACTIONS]);
    if (action) ordered.add(action);
    const items: Record<string, string> = { [ALL_ACTIONS_VALUE]: t("logs.all_actions") };
    for (const a of [...ordered].sort()) {
      items[a] = actionLabel(a, t);
    }
    return items;
  }, [serverActions, action, t]);

  const sizeItems = useMemo(() => {
    const items: Record<string, string> = {};
    for (const n of PAGE_SIZES) {
      items[String(n)] = t("common.page_size", { n });
    }
    return items;
  }, [t]);

  return (
    <div className="page flex flex-col gap-6">
      <PageHeader
        title={t("logs.title")}
        crumbs={[{ label: t("logs.title") }]}
        description={
          conn && (
            <>
              {conn.name} · <Text as="code">{conn.baseUrl}</Text>
            </>
          )
        }
        actions={
          <Button
            variant="outline"
            size="sm"
            icon={<ArrowsClockwiseIcon />}
            loading={refreshing && !loading}
            onClick={refreshNow}
          >
            {t("common.refresh")}
          </Button>
        }
      />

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

      <div className="flex flex-wrap items-center gap-2">
        <Toolbar className="w-full max-w-3xl flex-1">
          <Toolbar.InputGroup aria-label={t("common.search")} className="min-w-0 flex-1">
            <InputGroup.Addon>
              <MagnifyingGlassIcon />
            </InputGroup.Addon>
            <InputGroup.Input
              placeholder={t("logs.search_placeholder")}
              value={draftQuery}
              onChange={(e) => setDraftQuery(e.target.value)}
            />
            {draftQuery && (
              <InputGroup.Addon>
                <button
                  type="button"
                  aria-label={t("logs.clear_filters")}
                  className="inline-flex text-kumo-subtle hover:text-kumo-default"
                  onClick={() => {
                    setDraftQuery("");
                    updateParams((next) => {
                      next.delete("q");
                      next.delete("page");
                    });
                  }}
                >
                  <XIcon className="size-3.5" />
                </button>
              </InputGroup.Addon>
            )}
          </Toolbar.InputGroup>
          <Select
            aria-label={t("logs.filter_action")}
            value={action || ALL_ACTIONS_VALUE}
            onValueChange={(value) => {
              if (!value) return;
              setAction(value);
            }}
            items={actionItems}
            render={<Toolbar.Button />}
          />
          <Select
            aria-label={t("common.page_size", { n: size })}
            value={String(size)}
            onValueChange={(value) => {
              if (!value) return;
              setSize(Number(value));
            }}
            items={sizeItems}
            render={<Toolbar.Button />}
          />
        </Toolbar>
        {hasFilters && (
          <Button variant="ghost" size="sm" icon={<XIcon />} onClick={clearFilters}>
            {t("logs.clear_filters")}
          </Button>
        )}
      </div>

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
                    <Empty
                      size="sm"
                      title={hasFilters ? t("logs.empty_filtered") : t("logs.empty")}
                      commandLine={undefined}
                    />
                    {hasFilters && (
                      <div className="flex justify-center pb-4">
                        <Button variant="outline" size="sm" onClick={clearFilters}>
                          {t("logs.clear_filters")}
                        </Button>
                      </div>
                    )}
                  </Table.Cell>
                </Table.Row>
              )}

              {!loading &&
                rows.map((log) => (
                  <Table.Row key={log.id}>
                    <Table.Cell
                      className="whitespace-nowrap font-mono text-xs text-kumo-subtle tabular"
                      title={log.timestamp}
                    >
                      {formatTimestamp(log.timestamp)}
                    </Table.Cell>
                    <Table.Cell className="whitespace-nowrap">
                      <button
                        type="button"
                        className="cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-ring"
                        title={t("logs.filter_by_action")}
                        onClick={() => toggleActionFilter(log.action)}
                      >
                        <Badge variant={actionVariant(log.action)}>{actionLabel(log.action, t)}</Badge>
                      </button>
                    </Table.Cell>
                    <Table.Cell
                      className="w-full min-w-64 max-w-0 truncate font-mono text-xs text-kumo-subtle"
                      title={log.detail}
                    >
                      {log.detail}
                    </Table.Cell>
                    <Table.Cell className="whitespace-nowrap font-mono text-xs text-kumo-subtle">
                      {log.ip ? (
                        <button
                          type="button"
                          className="cursor-pointer rounded px-1 py-0.5 text-kumo-subtle underline-offset-2 hover:bg-kumo-tint hover:text-kumo-default hover:underline"
                          title={t("logs.filter_by_ip")}
                          onClick={() => filterByIp(log.ip)}
                        >
                          {log.ip}
                        </button>
                      ) : (
                        "—"
                      )}
                    </Table.Cell>
                  </Table.Row>
                ))}
            </Table.Body>
          </Table>
        </div>

        <TablePager page={page} totalPages={totalPages} onPageChange={setPage}>
          {t("logs.total_count", { n: total.toLocaleString() })}
        </TablePager>
      </LayerCard>
    </div>
  );
}
