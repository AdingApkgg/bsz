import { Button } from "@cloudflare/kumo/components/button";
import { Empty } from "@cloudflare/kumo/components/empty";
import { InputGroup } from "@cloudflare/kumo/components/input-group";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { LayerDialog } from "@cloudflare/kumo/components/layer-dialog";
import { SkeletonLine } from "@cloudflare/kumo/components/loader";
import { Select } from "@cloudflare/kumo/components/select";
import { Table } from "@cloudflare/kumo/components/table";
import { Text } from "@cloudflare/kumo/components/text";
import { useKumoToastManager } from "@cloudflare/kumo/components/toast";
import { Toolbar } from "@cloudflare/kumo/components/toolbar";
import { ArrowRightIcon, ArrowsClockwiseIcon, MagnifyingGlassIcon } from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { Link, type MetaDescriptor, useNavigate } from "react-router";
import { PageHeader } from "~/components/app-shell/PageHeader";
import { TablePager } from "~/components/ui/TablePager";
import { api, type SiteKey } from "~/lib/api";
import { SITE_PAGE_SIZE } from "~/lib/config";
import { useActiveConnection } from "~/lib/connections";
import { t, useT } from "~/lib/i18n";
import { refreshNow, useAutoRefresh } from "~/lib/refresh";

type Sort = "pv-desc" | "pv-asc" | "uv-desc" | "uv-asc" | "key-asc";

/** Labels are symbols on purpose: they read the same in every locale. */
const SORT_ITEMS = {
  "pv-desc": "PV ↓",
  "pv-asc": "PV ↑",
  "uv-desc": "UV ↓",
  "uv-asc": "UV ↑",
  "key-asc": "A → Z",
} as const;

/** `/keys` rows carry a page count on current backends; older ones omit it. */
type SiteRow = SiteKey & { page_count?: number };

type Loaded = { sites: SiteRow[]; done: boolean; error: string | null };

const LOADING: Loaded = { sites: [], done: false, error: null };
const NOT_LOADED: Loaded = { sites: [], done: true, error: null };
/** How many keys the batch dialog lists before collapsing the rest into "+N". */
const BATCH_LIST_LIMIT = 8;

function errorMessage(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

function compareSites(a: SiteRow, b: SiteRow, sort: Sort): number {
  switch (sort) {
    case "pv-desc":
      return (b.site_pv || 0) - (a.site_pv || 0);
    case "pv-asc":
      return (a.site_pv || 0) - (b.site_pv || 0);
    case "uv-desc":
      return (b.site_uv || 0) - (a.site_uv || 0);
    case "uv-asc":
      return (a.site_uv || 0) - (b.site_uv || 0);
    case "key-asc":
      return a.site_key.localeCompare(b.site_key);
  }
}

function siteHref(siteKey: string): string {
  return `/app/sites/${encodeURIComponent(siteKey)}`;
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

  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>("pv-desc");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [loaded, setLoaded] = useState<Loaded>(LOADING);
  const [refreshing, setRefreshing] = useState(false);

  // The batch dialog works on a snapshot so its contents stay still while it closes.
  const [batchKeys, setBatchKeys] = useState<string[]>([]);
  const [confirmBatch, setConfirmBatch] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);

  useEffect(() => {
    // `meta` only runs on navigation; this keeps the title in the active locale.
    document.title = `${t("sites.title")} · Busuanzi`;
  }, [t]);

  useEffect(() => {
    if (!token) {
      setLoaded(NOT_LOADED);
      return;
    }
    let cancelled = false;
    setRefreshing(true);
    api
      .get<SiteRow[]>("/keys?count=500")
      .then((r) => {
        if (!cancelled) setLoaded({ sites: r.data ?? [], done: true, error: null });
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setLoaded((cur) => ({ sites: cur.sites, done: true, error: errorMessage(e, t("common.error")) }));
        }
      })
      .finally(() => {
        if (!cancelled) setRefreshing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, tick]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q ? loaded.sites.filter((s) => s.site_key.toLowerCase().includes(q)) : [...loaded.sites];
    list.sort((a, b) => compareSites(a, b, sort));
    return list;
  }, [loaded.sites, search, sort]);

  // The page can shrink under the user (search, refresh); keep it inside range.
  const totalPages = Math.max(1, Math.ceil(filtered.length / SITE_PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const paged = filtered.slice((currentPage - 1) * SITE_PAGE_SIZE, currentPage * SITE_PAGE_SIZE);
  const pageKeys = paged.map((s) => s.site_key);

  // Drop selections that fell out of the list (deleted elsewhere, or after a batch delete).
  const selectedKeys = useMemo(() => {
    if (selected.length === 0) return selected;
    const known = new Set(loaded.sites.map((s) => s.site_key));
    return selected.filter((key) => known.has(key));
  }, [loaded.sites, selected]);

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
      />

      <div className="flex flex-wrap items-center gap-2">
        {/* Search, sort and refresh as one Kumo Toolbar card. */}
        <Toolbar className="w-full max-w-2xl flex-1">
          <Toolbar.InputGroup aria-label={t("common.search")} className="min-w-0 flex-1">
            <InputGroup.Addon>
              <MagnifyingGlassIcon />
            </InputGroup.Addon>
            <InputGroup.Input
              placeholder={t("sites.search_placeholder")}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </Toolbar.InputGroup>
          <Select
            aria-label={t("sites.sort")}
            value={sort}
            onValueChange={(value) => {
              if (!value) return;
              setSort(value);
              setPage(1);
            }}
            items={SORT_ITEMS}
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
                <Table.Head>{t("sites.col_site")}</Table.Head>
                <Table.Head className="w-28 text-right">{t("sites.col_pv")}</Table.Head>
                <Table.Head className="w-28 text-right">{t("sites.col_uv")}</Table.Head>
                <Table.Head className="w-28 text-right">{t("sites.col_pages")}</Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {!loaded.done ? (
                [0, 1, 2, 3].map((i) => (
                  <Table.Row key={i}>
                    <Table.Cell colSpan={5}>
                      <SkeletonLine className="h-6 w-full" />
                    </Table.Cell>
                  </Table.Row>
                ))
              ) : loaded.error ? (
                <Table.Row>
                  <Table.Cell colSpan={5} className="py-12 text-center">
                    <span className="text-kumo-danger">{t("common.error")}</span>
                    <span className="ml-2 text-xs text-kumo-subtle">{loaded.error}</span>
                  </Table.Cell>
                </Table.Row>
              ) : paged.length === 0 ? (
                <Table.Row>
                  <Table.Cell colSpan={5}>
                    <Empty size="sm" title={t("sites.empty")} />
                  </Table.Cell>
                </Table.Row>
              ) : (
                paged.map((s) => {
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
                        <span className="block max-w-[36rem] truncate" title={s.site_key}>
                          {s.site_key}
                        </span>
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
        <TablePager page={currentPage} totalPages={totalPages} onPageChange={setPage}>
          {filtered.length.toLocaleString()} {t("nav.sites")}
        </TablePager>
      </LayerCard>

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
