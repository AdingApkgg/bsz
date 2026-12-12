import { Button } from "@cloudflare/kumo/components/button";
import { Empty } from "@cloudflare/kumo/components/empty";
import { Input } from "@cloudflare/kumo/components/input";
import { InputGroup } from "@cloudflare/kumo/components/input-group";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { LayerDialog } from "@cloudflare/kumo/components/layer-dialog";
import { SkeletonLine } from "@cloudflare/kumo/components/loader";
import { Select } from "@cloudflare/kumo/components/select";
import { Table } from "@cloudflare/kumo/components/table";
import { Text } from "@cloudflare/kumo/components/text";
import { useKumoToastManager } from "@cloudflare/kumo/components/toast";
import { Toolbar } from "@cloudflare/kumo/components/toolbar";
import {
  ArrowDownIcon,
  ArrowRightIcon,
  ArrowsClockwiseIcon,
  ArrowUpIcon,
  FileCsvIcon,
  LockSimpleIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  XIcon,
} from "@phosphor-icons/react";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { Link, type MetaDescriptor, useNavigate, useSearchParams } from "react-router";
import { PageHeader } from "~/components/app-shell/PageHeader";
import { Sparkline } from "~/components/charts/Sparkline";
import { TablePager } from "~/components/ui/TablePager";
import {
  api,
  createSite,
  downloadCsv,
  listSites,
  type SiteKey,
  type SiteSort,
  type SortOrder,
  siteTrends,
} from "~/lib/api";
import { SITE_PAGE_SIZE } from "~/lib/config";
import { useActiveConnection } from "~/lib/connections";
import { t, useT } from "~/lib/i18n";
import { refreshNow, useAutoRefresh } from "~/lib/refresh";

type SortPreset =
  | "pv:desc"
  | "pv:asc"
  | "uv:desc"
  | "uv:asc"
  | "pages:desc"
  | "pages:asc"
  | "key:asc"
  | "key:desc";

const SORT_ITEMS: Record<SortPreset, string> = {
  "pv:desc": "PV ↓",
  "pv:asc": "PV ↑",
  "uv:desc": "UV ↓",
  "uv:asc": "UV ↑",
  "pages:desc": "Pages ↓",
  "pages:asc": "Pages ↑",
  "key:asc": "A → Z",
  "key:desc": "Z → A",
};

const VALID_SORTS = new Set<SiteSort>(["pv", "uv", "pages", "key"]);
const PAGE_SIZES = [20, 50, 100] as const;

type Loaded = { sites: SiteKey[]; total: number; done: boolean; error: string | null };

const LOADING: Loaded = { sites: [], total: 0, done: false, error: null };
const NOT_LOADED: Loaded = { sites: [], total: 0, done: true, error: null };
/** How many keys the batch dialog lists before collapsing the rest into "+N". */
const BATCH_LIST_LIMIT = 8;
const CREATE_SITE_FORM = "site-create-form";
const COLUMNS = 6;

function errorMessage(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

function siteHref(siteKey: string): string {
  return `/app/sites/${encodeURIComponent(siteKey)}`;
}

function parsePositiveInt(raw: string | null, fallback: number): number {
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function parseSort(raw: string | null): SiteSort {
  return raw && VALID_SORTS.has(raw as SiteSort) ? (raw as SiteSort) : "pv";
}

function parseOrder(raw: string | null, sort: SiteSort): SortOrder {
  if (raw === "asc" || raw === "desc") return raw;
  return sort === "key" ? "asc" : "desc";
}

function parseSize(raw: string | null): number {
  const n = parsePositiveInt(raw, SITE_PAGE_SIZE);
  return (PAGE_SIZES as readonly number[]).includes(n) ? n : SITE_PAGE_SIZE;
}

export function meta(): MetaDescriptor[] {
  return [{ title: `${t("sites.title")} · Busuanzi` }];
}

export default function SitesPage() {
  const t = useT();
  const navigate = useNavigate();
  const toast = useKumoToastManager();
  const conn = useActiveConnection();
  const token = conn?.token;
  const { tick } = useAutoRefresh();
  const [searchParams, setSearchParams] = useSearchParams();

  const query = searchParams.get("q") ?? "";
  const sort = parseSort(searchParams.get("sort"));
  const order = parseOrder(searchParams.get("order"), sort);
  const page = parsePositiveInt(searchParams.get("page"), 1);
  const size = parseSize(searchParams.get("size"));
  const sortPreset: SortPreset = `${sort}:${order}`;

  const [draftSearch, setDraftSearch] = useState(query);
  const [selected, setSelected] = useState<string[]>([]);
  const [loaded, setLoaded] = useState<Loaded>(LOADING);
  const [trends, setTrends] = useState<Record<string, number[]>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [csvBusy, setCsvBusy] = useState(false);

  // Batch delete dialog state
  const [batchKeys, setBatchKeys] = useState<string[]>([]);
  const [confirmBatch, setConfirmBatch] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);

  // Create site dialog state
  const [createOpen, setCreateOpen] = useState(false);
  const [newSiteKey, setNewSiteKey] = useState("");
  const [newOrigin, setNewOrigin] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [createBusy, setCreateBusy] = useState(false);

  useEffect(() => {
    document.title = `${t("sites.title")} · Busuanzi`;
  }, [t]);

  useEffect(() => {
    setDraftSearch(query);
  }, [query]);

  // Debounce search text into URL `q` parameter.
  useEffect(() => {
    const trimmed = draftSearch.trim();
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
  }, [draftSearch, query, setSearchParams]);

  // Clear selection whenever query/paging/sort changes.
  useEffect(() => {
    void query;
    void sort;
    void order;
    void page;
    void size;
    setSelected([]);
  }, [query, sort, order, page, size]);

  // Fetch paginated sites from server.
  useEffect(() => {
    void tick;
    if (!token) {
      setLoaded(NOT_LOADED);
      return;
    }
    let cancelled = false;
    setRefreshing(true);
    listSites({
      search: query || undefined,
      sort,
      order,
      cursor: (page - 1) * size,
      count: size,
    })
      .then((r) => {
        if (!cancelled) {
          setLoaded({
            sites: r.data ?? [],
            total: r.total ?? r.data?.length ?? 0,
            done: true,
            error: null,
          });
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setLoaded((cur) => ({
            sites: cur.sites,
            total: cur.total,
            done: true,
            error: errorMessage(e, t("common.error")),
          }));
        }
      })
      .finally(() => {
        if (!cancelled) setRefreshing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, tick, query, sort, order, page, size, t]);

  // Non-blocking 7-day sparklines for the busiest sites.
  useEffect(() => {
    void tick;
    if (!token) {
      setTrends({});
      return;
    }
    let cancelled = false;
    siteTrends(7, 200)
      .then((list) => {
        if (cancelled) return;
        const map: Record<string, number[]> = {};
        for (const item of list) map[item.site_key] = item.pv;
        setTrends(map);
      })
      .catch(() => {
        // Sparklines are progressive enhancement; keep table functional on error.
      });
    return () => {
      cancelled = true;
    };
  }, [token, tick]);

  const totalPages = Math.max(1, Math.ceil(loaded.total / size));

  // Clamp page if rows were deleted and the current page is now past the end.
  useEffect(() => {
    if (loaded.done && page > totalPages) {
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
  }, [loaded.done, page, totalPages, setSearchParams]);

  function updateParams(mutator: (next: URLSearchParams) => void) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      mutator(next);
      return next;
    });
  }

  function setPage(nextPage: number) {
    updateParams((next) => {
      if (nextPage <= 1) next.delete("page");
      else next.set("page", String(nextPage));
    });
  }

  function setSortOrder(nextSort: SiteSort, nextOrder: SortOrder) {
    updateParams((next) => {
      if (nextSort === "pv" && nextOrder === "desc") {
        next.delete("sort");
        next.delete("order");
      } else {
        next.set("sort", nextSort);
        next.set("order", nextOrder);
      }
      next.delete("page");
    });
  }

  function toggleColumnSort(col: SiteSort) {
    if (sort === col) {
      setSortOrder(col, order === "desc" ? "asc" : "desc");
    } else {
      setSortOrder(col, col === "key" ? "asc" : "desc");
    }
  }

  function setPageSize(nextSize: number) {
    updateParams((next) => {
      if (nextSize === SITE_PAGE_SIZE) next.delete("size");
      else next.set("size", String(nextSize));
      next.delete("page");
    });
  }

  const pageKeys = loaded.sites.map((s) => s.site_key);

  const selectedKeys = useMemo(() => {
    if (selected.length === 0) return selected;
    const known = new Set(pageKeys);
    return selected.filter((key) => known.has(key));
  }, [pageKeys, selected]);

  const allSelected = pageKeys.length > 0 && pageKeys.every((key) => selectedKeys.includes(key));
  const someSelected = !allSelected && pageKeys.some((key) => selectedKeys.includes(key));

  function toggle(key: string) {
    setSelected((cur) => (cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]));
  }

  function toggleAll() {
    setSelected((cur) =>
      allSelected ? cur.filter((key) => !pageKeys.includes(key)) : [...new Set([...cur, ...pageKeys])],
    );
  }

  async function deleteBatch() {
    if (batchBusy || batchKeys.length === 0) return;
    setBatchBusy(true);
    try {
      const r = await api.post<{ deleted?: number }>("/keys/batch-delete", { site_keys: batchKeys });
      if (!r.success) throw new Error(r.message ?? t("common.delete_failed"));
      toast.add({ title: r.message ?? t("common.success"), variant: "success" });
      setConfirmBatch(false);
      setSelected((cur) => cur.filter((key) => !batchKeys.includes(key)));
      refreshNow();
    } catch (e) {
      toast.add({ title: errorMessage(e, t("common.delete_failed")), variant: "error" });
    } finally {
      setBatchBusy(false);
    }
  }

  async function handleExportCsv() {
    if (!token || csvBusy) return;
    setCsvBusy(true);
    try {
      await downloadCsv();
    } catch (e) {
      toast.add({ title: errorMessage(e, t("common.error")), variant: "error" });
    } finally {
      setCsvBusy(false);
    }
  }

  async function handleCreateSite(e: FormEvent) {
    e.preventDefault();
    if (createBusy) return;
    const key = newSiteKey.trim();
    if (!key) {
      setCreateError(t("sites.create_key_required"));
      return;
    }
    setCreateBusy(true);
    setCreateError(null);
    try {
      const r = await createSite(key, newOrigin.trim() || undefined);
      if (!r.success) throw new Error(r.message ?? t("common.error"));
      toast.add({ title: t("sites.create_success", { site: key }), variant: "success" });
      setCreateOpen(false);
      setNewSiteKey("");
      setNewOrigin("");
      refreshNow();
    } catch (err) {
      setCreateError(errorMessage(err, t("common.error")));
    } finally {
      setCreateBusy(false);
    }
  }

  const sizeItems = useMemo(() => {
    const items: Record<string, string> = {};
    for (const n of PAGE_SIZES) {
      items[String(n)] = t("common.page_size", { n });
    }
    return items;
  }, [t]);

  function SortIndicator({ col }: { col: SiteSort }) {
    if (sort !== col) return null;
    return order === "asc" ? (
      <ArrowUpIcon className="inline size-3 text-kumo-default" />
    ) : (
      <ArrowDownIcon className="inline size-3 text-kumo-default" />
    );
  }

  return (
    <div className="page flex flex-col gap-6">
      <PageHeader
        title={t("sites.title")}
        crumbs={[{ label: t("sites.title") }]}
        description={
          conn && (
            <>
              {conn.name} · <Text as="code">{conn.baseUrl}</Text>
            </>
          )
        }
        actions={
          token ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                icon={<FileCsvIcon />}
                loading={csvBusy}
                onClick={() => void handleExportCsv()}
              >
                {t("common.export_csv")}
              </Button>
              <Button
                variant="primary"
                size="sm"
                icon={<PlusIcon />}
                onClick={() => {
                  setCreateError(null);
                  setCreateOpen(true);
                }}
              >
                {t("sites.new_site")}
              </Button>
            </div>
          ) : undefined
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <Toolbar className="w-full max-w-3xl flex-1">
          <Toolbar.InputGroup aria-label={t("common.search")} className="min-w-0 flex-1">
            <InputGroup.Addon>
              <MagnifyingGlassIcon />
            </InputGroup.Addon>
            <InputGroup.Input
              placeholder={t("sites.search_placeholder")}
              value={draftSearch}
              onChange={(e) => setDraftSearch(e.target.value)}
            />
            {draftSearch && (
              <InputGroup.Addon>
                <button
                  type="button"
                  aria-label={t("sites.clear_search")}
                  className="inline-flex text-kumo-subtle hover:text-kumo-default"
                  onClick={() => {
                    setDraftSearch("");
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
            aria-label={t("sites.sort")}
            value={sortPreset}
            onValueChange={(value) => {
              if (!value) return;
              const [s, o] = value.split(":") as [SiteSort, SortOrder];
              setSortOrder(s, o);
            }}
            items={SORT_ITEMS}
            render={<Toolbar.Button />}
          />
          <Select
            aria-label={t("common.page_size", { n: size })}
            value={String(size)}
            onValueChange={(value) => {
              if (!value) return;
              setPageSize(Number(value));
            }}
            items={sizeItems}
            render={<Toolbar.Button />}
          />
          <Toolbar.Button
            icon={<ArrowsClockwiseIcon />}
            aria-label={t("common.refresh")}
            title={t("common.refresh")}
            loading={refreshing && loaded.done}
            onClick={refreshNow}
          />
        </Toolbar>
        {selectedKeys.length > 0 && (
          <div className="ml-auto flex items-center gap-2">
            <span className="text-xs text-kumo-subtle tabular">
              {selectedKeys.length} {t("sites.selected")}
            </span>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                setBatchKeys(selectedKeys);
                setConfirmBatch(true);
              }}
            >
              {t("sites.batch_delete")}
            </Button>
          </div>
        )}
      </div>

      <LayerCard className="p-0">
        <div className="overflow-x-auto">
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.CheckHead
                  aria-label={t("sites.select_all")}
                  checked={allSelected}
                  indeterminate={someSelected}
                  disabled={pageKeys.length === 0}
                  onCheckedChange={toggleAll}
                />
                <Table.Head>
                  <button
                    type="button"
                    className="inline-flex cursor-pointer items-center gap-1 hover:text-kumo-default"
                    onClick={() => toggleColumnSort("key")}
                  >
                    {t("sites.col_site")}
                    <SortIndicator col="key" />
                  </button>
                </Table.Head>
                <Table.Head className="hidden w-28 md:table-cell">{t("sites.col_trend")}</Table.Head>
                <Table.Head className="w-28 text-right">
                  <button
                    type="button"
                    className="inline-flex cursor-pointer items-center justify-end gap-1 hover:text-kumo-default"
                    onClick={() => toggleColumnSort("pv")}
                  >
                    {t("sites.col_pv")}
                    <SortIndicator col="pv" />
                  </button>
                </Table.Head>
                <Table.Head className="w-28 text-right">
                  <button
                    type="button"
                    className="inline-flex cursor-pointer items-center justify-end gap-1 hover:text-kumo-default"
                    onClick={() => toggleColumnSort("uv")}
                  >
                    {t("sites.col_uv")}
                    <SortIndicator col="uv" />
                  </button>
                </Table.Head>
                <Table.Head className="w-28 text-right">
                  <button
                    type="button"
                    className="inline-flex cursor-pointer items-center justify-end gap-1 hover:text-kumo-default"
                    onClick={() => toggleColumnSort("pages")}
                  >
                    {t("sites.col_pages")}
                    <SortIndicator col="pages" />
                  </button>
                </Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {!loaded.done ? (
                [0, 1, 2, 3].map((i) => (
                  <Table.Row key={i}>
                    <Table.Cell colSpan={COLUMNS}>
                      <SkeletonLine className="h-6 w-full" />
                    </Table.Cell>
                  </Table.Row>
                ))
              ) : loaded.error ? (
                <Table.Row>
                  <Table.Cell colSpan={COLUMNS} className="py-12 text-center">
                    <span className="text-kumo-danger">{t("common.error")}</span>
                    <span className="ml-2 text-xs text-kumo-subtle">{loaded.error}</span>
                  </Table.Cell>
                </Table.Row>
              ) : loaded.sites.length === 0 ? (
                <Table.Row>
                  <Table.Cell colSpan={COLUMNS}>
                    <Empty size="sm" title={query ? t("sites.empty_search") : t("sites.empty")} />
                    {query && (
                      <div className="flex justify-center pb-4">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setDraftSearch("");
                            updateParams((next) => {
                              next.delete("q");
                              next.delete("page");
                            });
                          }}
                        >
                          {t("sites.clear_search")}
                        </Button>
                      </div>
                    )}
                  </Table.Cell>
                </Table.Row>
              ) : (
                loaded.sites.map((s) => {
                  const checked = selectedKeys.includes(s.site_key);
                  return (
                    <Table.Row
                      key={s.site_key}
                      variant={checked ? "selected" : "default"}
                      className="cursor-pointer"
                      onClick={() => navigate(siteHref(s.site_key))}
                    >
                      <Table.CheckCell
                        aria-label={t("sites.select_site", { site: s.site_key })}
                        checked={checked}
                        onClick={(event) => event.stopPropagation()}
                        onCheckedChange={() => toggle(s.site_key)}
                      />
                      <Table.Cell className="font-mono text-sm">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="block max-w-[32rem] truncate" title={s.site_key}>
                            {s.site_key}
                          </span>
                          {s.allowed_origin && (
                            <span
                              className="inline-flex shrink-0 items-center text-kumo-info"
                              title={t("sites.origin_locked", { origin: s.allowed_origin })}
                              role="img"
                            >
                              <LockSimpleIcon className="size-3.5" />
                            </span>
                          )}
                        </div>
                      </Table.Cell>
                      <Table.Cell className="hidden md:table-cell">
                        <Sparkline values={trends[s.site_key] ?? []} width={80} height={20} />
                      </Table.Cell>
                      <Table.Cell className="text-right tabular">
                        {(s.site_pv || 0).toLocaleString()}
                      </Table.Cell>
                      <Table.Cell className="text-right tabular">
                        {(s.site_uv || 0).toLocaleString()}
                      </Table.Cell>
                      <Table.Cell className="text-right">
                        <div className="flex items-center justify-end gap-2">
                          {s.page_count !== undefined && (
                            <span className="tabular">{s.page_count.toLocaleString()}</span>
                          )}
                          <Link
                            to={siteHref(s.site_key)}
                            aria-label={`${t("sites.open")}: ${s.site_key}`}
                            title={t("sites.open")}
                            className="inline-flex text-kumo-link hover:text-kumo-default"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <ArrowRightIcon className="size-4" />
                          </Link>
                        </div>
                      </Table.Cell>
                    </Table.Row>
                  );
                })
              )}
            </Table.Body>
          </Table>
        </div>
        <TablePager page={page} totalPages={totalPages} onPageChange={setPage}>
          {loaded.total.toLocaleString()} {t("nav.sites")}
        </TablePager>
      </LayerCard>

      {/* Always mounted, controlled by `open`. */}
      <LayerDialog.Root
        open={createOpen}
        onOpenChange={(open) => {
          if (!createBusy) {
            setCreateOpen(open);
            if (!open) setCreateError(null);
          }
        }}
      >
        <LayerDialog.Content size="sm">
          <LayerDialog.Title>{t("sites.create_title")}</LayerDialog.Title>
          <LayerDialog.Description>{t("sites.create_desc")}</LayerDialog.Description>
          <LayerDialog.Body>
            <form id={CREATE_SITE_FORM} onSubmit={(e) => void handleCreateSite(e)}>
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="new-site-key" className="text-xs font-medium text-kumo-default">
                    {t("sites.create_key_label")}
                  </label>
                  <Input
                    id="new-site-key"
                    className="font-mono"
                    placeholder={t("sites.create_key_placeholder")}
                    value={newSiteKey}
                    onChange={(e) => setNewSiteKey(e.target.value)}
                    disabled={createBusy}
                    autoFocus
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="new-site-origin" className="text-xs font-medium text-kumo-default">
                    {t("sites.create_origin_label")}
                  </label>
                  <Input
                    id="new-site-origin"
                    className="font-mono"
                    placeholder={t("sites.create_origin_placeholder")}
                    value={newOrigin}
                    onChange={(e) => setNewOrigin(e.target.value)}
                    disabled={createBusy}
                  />
                  <Text variant="secondary" size="xs" as="p">
                    {t("sites.create_origin_hint")}
                  </Text>
                </div>
                {createError && <p className="text-xs text-kumo-danger">{createError}</p>}
              </div>
            </form>
          </LayerDialog.Body>
          <LayerDialog.Actions>
            <LayerDialog.Action variant="primary" type="submit" form={CREATE_SITE_FORM} loading={createBusy}>
              {t("sites.create_submit")}
            </LayerDialog.Action>
          </LayerDialog.Actions>
        </LayerDialog.Content>
      </LayerDialog.Root>

      <LayerDialog.Alert
        open={confirmBatch}
        onOpenChange={(open) => {
          if (!batchBusy) setConfirmBatch(open);
        }}
        dismissDisabled={batchBusy}
      >
        <LayerDialog.Content size="sm">
          <LayerDialog.Title>{t("sites.batch_delete")}</LayerDialog.Title>
          <LayerDialog.Description>
            {batchKeys.length} {t("sites.selected")} — {t("sites.batch_delete_hint")}
          </LayerDialog.Description>
          <LayerDialog.Body>
            <ul className="flex flex-col gap-1 font-mono text-xs text-kumo-default">
              {batchKeys.slice(0, BATCH_LIST_LIMIT).map((key) => (
                <li key={key} className="break-all">
                  {key}
                </li>
              ))}
              {batchKeys.length > BATCH_LIST_LIMIT && (
                <li className="font-sans text-kumo-subtle">+{batchKeys.length - BATCH_LIST_LIMIT}</li>
              )}
            </ul>
          </LayerDialog.Body>
          <LayerDialog.Actions>
            <LayerDialog.Action variant="destructive" loading={batchBusy} onClick={() => void deleteBatch()}>
              {t("common.confirm")}
            </LayerDialog.Action>
          </LayerDialog.Actions>
        </LayerDialog.Content>
      </LayerDialog.Alert>
    </div>
  );
}
