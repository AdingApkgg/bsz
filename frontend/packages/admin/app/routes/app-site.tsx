import { Banner } from "@cloudflare/kumo/components/banner";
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
  ChartLineIcon,
  FileCsvIcon,
  MagnifyingGlassIcon,
  TableIcon,
  TrendUpIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { type MetaArgs, type MetaDescriptor, useNavigate, useParams } from "react-router";
import { PageHeader } from "~/components/app-shell/PageHeader";
import { DailyTrendChart } from "~/components/charts/DailyTrendChart";
import { DeleteResource } from "~/components/kumo/delete-resource/delete-resource";
import { EmbedSnippetCard } from "~/components/site/EmbedSnippetCard";
import { PageTrendDialog } from "~/components/site/PageTrendDialog";
import { TablePager } from "~/components/ui/TablePager";
import {
  api,
  batchDeletePages,
  type DailyPoint,
  downloadCsv,
  listPages,
  listSites,
  type PageInfo,
  type PageSort,
  type SiteKey,
  type SortOrder,
} from "~/lib/api";
import { PAGES_PAGE_SIZE } from "~/lib/config";
import { useActiveConnection } from "~/lib/connections";
import { useT } from "~/lib/i18n";
import { refreshNow, useAutoRefresh } from "~/lib/refresh";
import { offerUndo } from "~/lib/undo";

type FieldKind = "site_pv" | "site_uv";
type PageSortPreset = "pv:desc" | "pv:asc" | "path:asc" | "path:desc";
type TrendView = "chart" | "table";

type SiteLoaded = { site: SiteKey | null; done: boolean; error: string | null };
type PagesLoaded = { rows: PageInfo[]; total: number; done: boolean; error: string | null };

/** Keep closed dialog target around so the closing animation does not blank out. */
type PageEdit = { page: PageInfo | null; open: boolean };
type PageTrendState = { page: PageInfo | null; open: boolean };

const SITE_LOADING: SiteLoaded = { site: null, done: false, error: null };
const SITE_EMPTY: SiteLoaded = { site: null, done: true, error: null };
const PAGES_LOADING: PagesLoaded = { rows: [], total: 0, done: false, error: null };
const PAGES_EMPTY: PagesLoaded = { rows: [], total: 0, done: true, error: null };
const EDIT_CLOSED: PageEdit = { page: null, open: false };
const TREND_CLOSED: PageTrendState = { page: null, open: false };

const PAGE_EDIT_FORM = "site-page-edit-form";
const RENAME_FORM = "site-rename-form";
const MERGE_FORM = "site-merge-form";
const RANGE_OPTIONS = [7, 30, 90] as const;
type DayRange = (typeof RANGE_OPTIONS)[number];
const PAGE_SIZES = [30, 50, 100] as const;
const BATCH_LIST_LIMIT = 8;
const PAGE_COLUMNS = 4;

const PAGE_SORT_ITEMS: Record<PageSortPreset, string> = {
  "pv:desc": "PV ↓",
  "pv:asc": "PV ↑",
  "path:asc": "A → Z",
  "path:desc": "Z → A",
};

function errorMessage(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

/** Reads a non-negative integer out of a number input; null when empty or invalid. */
function parseCount(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) ? n : null;
}

function formatDeltaPct(
  current: number,
  previous: number,
): { text: string; tone: "up" | "down" | "flat" } | null {
  if (previous <= 0) return null;
  const pct = ((current - previous) / previous) * 100;
  const rounded = Math.abs(pct) >= 100 ? Math.round(pct) : Number(pct.toFixed(1));
  if (rounded > 0) return { text: `+${rounded}%`, tone: "up" };
  if (rounded < 0) return { text: `${rounded}%`, tone: "down" };
  return { text: "0%", tone: "flat" };
}

async function fetchSiteRow(siteKey: string): Promise<SiteKey | null> {
  const r = await listSites({ search: siteKey, count: 50 });
  const rows = r.data ?? [];
  return rows.find((row) => row.site_key === siteKey) ?? null;
}

export function meta({ params }: MetaArgs): MetaDescriptor[] {
  return [{ title: `${params.siteKey ?? ""} · Busuanzi` }];
}

export default function SiteRoute() {
  const { siteKey } = useParams<{ siteKey: string }>();
  // `key` resets drafts, dialogs and paging whenever the URL names another site.
  return <SiteDetail key={siteKey} siteKey={siteKey ?? ""} />;
}

function SiteDetail({ siteKey }: { siteKey: string }) {
  const t = useT();
  const navigate = useNavigate();
  const toast = useKumoToastManager();
  const conn = useActiveConnection();
  const token = conn?.token;
  const { tick } = useAutoRefresh();

  const [siteLoaded, setSiteLoaded] = useState<SiteLoaded>(SITE_LOADING);
  const [pagesLoaded, setPagesLoaded] = useState<PagesLoaded>(PAGES_LOADING);
  const [csvBusy, setCsvBusy] = useState(false);

  // Inline PV / UV edits. A `null` draft means "show the stored value".
  const [pvDraft, setPvDraft] = useState<string | null>(null);
  const [uvDraft, setUvDraft] = useState<string | null>(null);
  const [savingField, setSavingField] = useState<FieldKind | null>(null);

  // Daily trend
  const [days, setDays] = useState<DayRange>(30);
  const [trendView, setTrendView] = useState<TrendView>("chart");
  const [dailyAll, setDailyAll] = useState<DailyPoint[] | null>(null);

  // Allowed origin
  const [originDraft, setOriginDraft] = useState<string | null>(null);
  const [originBusy, setOriginBusy] = useState(false);

  // Pages table controls (server-side)
  const [pageSearchDraft, setPageSearchDraft] = useState("");
  const [pageSearch, setPageSearch] = useState("");
  const [pageSortPreset, setPageSortPreset] = useState<PageSortPreset>("pv:desc");
  const [pageSize, setPageSize] = useState<number>(PAGES_PAGE_SIZE);
  const [pagesPage, setPagesPage] = useState(1);
  const [selectedPages, setSelectedPages] = useState<string[]>([]);
  const [batchPages, setBatchPages] = useState<string[]>([]);
  const [confirmBatchPages, setConfirmBatchPages] = useState(false);
  const [batchPagesBusy, setBatchPagesBusy] = useState(false);

  // Single-page actions
  const [deletingPage, setDeletingPage] = useState<string | null>(null);
  const [pageEdit, setPageEdit] = useState<PageEdit>(EDIT_CLOSED);
  const [pageEditPv, setPageEditPv] = useState("0");
  const [pageEditError, setPageEditError] = useState<string | null>(null);
  const [pageEditBusy, setPageEditBusy] = useState(false);
  const [pageTrend, setPageTrend] = useState<PageTrendState>(TREND_CLOSED);

  // Site danger-zone dialogs
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameBusy, setRenameBusy] = useState(false);
  const [newKey, setNewKey] = useState("");
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeBusy, setMergeBusy] = useState(false);
  const [mergeTarget, setMergeTarget] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const firstFieldRef = useRef<HTMLInputElement>(null);
  const formOpen = pageEdit.open || renameOpen || mergeOpen;

  // Debounce pages search input
  useEffect(() => {
    const trimmed = pageSearchDraft.trim();
    if (trimmed === pageSearch) return;
    const id = window.setTimeout(() => {
      setPageSearch(trimmed);
      setPagesPage(1);
    }, 250);
    return () => window.clearTimeout(id);
  }, [pageSearchDraft, pageSearch]);

  // Clear page selection when query/sort/page/size changes
  useEffect(() => {
    void pageSearch;
    void pageSortPreset;
    void pageSize;
    void pagesPage;
    setSelectedPages([]);
  }, [pageSearch, pageSortPreset, pageSize, pagesPage]);

  // Fetch daily trend (2x window for period-over-period comparison)
  useEffect(() => {
    void tick;
    if (!token) {
      setDailyAll([]);
      return;
    }
    let cancelled = false;
    api
      .get<DailyPoint[]>(`/sites/${encodeURIComponent(siteKey)}/daily?days=${days * 2}`)
      .then((r) => {
        if (!cancelled) setDailyAll(r.data ?? []);
      })
      .catch(() => {
        if (!cancelled) setDailyAll([]);
      });
    return () => {
      cancelled = true;
    };
  }, [siteKey, token, days, tick]);

  // Fetch site summary row
  useEffect(() => {
    void tick;
    if (!token) {
      setSiteLoaded(SITE_EMPTY);
      return;
    }
    let cancelled = false;
    fetchSiteRow(siteKey)
      .then((site) => {
        if (!cancelled) setSiteLoaded({ site, done: true, error: null });
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setSiteLoaded((cur) => ({
            site: cur.site,
            done: true,
            error: errorMessage(e, t("common.error")),
          }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [siteKey, token, tick, t]);

  // Fetch server-paginated pages
  const [pageSort, pageOrder] = pageSortPreset.split(":") as [PageSort, SortOrder];

  useEffect(() => {
    void tick;
    if (!token) {
      setPagesLoaded(PAGES_EMPTY);
      return;
    }
    let cancelled = false;
    listPages({
      site_key: siteKey,
      search: pageSearch || undefined,
      sort: pageSort,
      order: pageOrder,
      cursor: (pagesPage - 1) * pageSize,
      count: pageSize,
    })
      .then((r) => {
        if (!cancelled) {
          setPagesLoaded({
            rows: r.data ?? [],
            total: r.total ?? r.data?.length ?? 0,
            done: true,
            error: null,
          });
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setPagesLoaded((cur) => ({
            rows: cur.rows,
            total: cur.total,
            done: true,
            error: errorMessage(e, t("common.error")),
          }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [siteKey, token, tick, pageSearch, pageSort, pageOrder, pagesPage, pageSize, t]);

  useEffect(() => {
    if (!formOpen) return;
    const id = window.setTimeout(() => firstFieldRef.current?.select(), 80);
    return () => window.clearTimeout(id);
  }, [formOpen]);

  const site = siteLoaded.site;
  const pages = pagesLoaded.rows;
  const missing = siteLoaded.done && !siteLoaded.error && !site;

  const totalPagesCount = Math.max(1, Math.ceil(pagesLoaded.total / pageSize));
  useEffect(() => {
    if (pagesLoaded.done && pagesPage > totalPagesCount) {
      setPagesPage(totalPagesCount);
    }
  }, [pagesLoaded.done, pagesPage, totalPagesCount]);

  // Compute current vs previous window stats
  const period = useMemo(() => {
    if (dailyAll === null) return null;
    const split = Math.max(0, dailyAll.length - days);
    const previous = dailyAll.slice(0, split);
    const current = dailyAll.slice(split);
    const curPv = current.reduce((s, p) => s + p.pv, 0);
    const curUv = current.reduce((s, p) => s + p.uv, 0);
    const prevPv = previous.reduce((s, p) => s + p.pv, 0);
    const prevUv = previous.reduce((s, p) => s + p.uv, 0);
    const avgPv = current.length > 0 ? Math.round(curPv / current.length) : 0;
    return {
      current,
      curPv,
      curUv,
      avgPv,
      pvDelta: formatDeltaPct(curPv, prevPv),
      uvDelta: formatDeltaPct(curUv, prevUv),
    };
  }, [dailyAll, days]);

  const tableDays = useMemo(() => (period ? [...period.current].reverse() : []), [period]);

  const pvValue = pvDraft ?? String(site?.site_pv ?? 0);
  const uvValue = uvDraft ?? String(site?.site_uv ?? 0);
  const storedOrigin = site?.allowed_origin ?? "";
  const originValue = originDraft ?? storedOrigin;
  const sitePageCount = site?.page_count ?? pagesLoaded.total;

  const pageKeys = pages.map((p) => p.page_key);
  const selectedKeys = useMemo(() => {
    if (selectedPages.length === 0) return selectedPages;
    const known = new Set(pageKeys);
    return selectedPages.filter((k) => known.has(k));
  }, [pageKeys, selectedPages]);

  const allPagesSelected = pageKeys.length > 0 && pageKeys.every((k) => selectedKeys.includes(k));
  const somePagesSelected = !allPagesSelected && pageKeys.some((k) => selectedKeys.includes(k));

  const sizeItems = useMemo(() => {
    const items: Record<string, string> = {};
    for (const n of PAGE_SIZES) items[String(n)] = t("common.page_size", { n });
    return items;
  }, [t]);

  function togglePageSelect(key: string) {
    setSelectedPages((cur) => (cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]));
  }

  function toggleAllPages() {
    setSelectedPages((cur) =>
      allPagesSelected ? cur.filter((k) => !pageKeys.includes(k)) : [...new Set([...cur, ...pageKeys])],
    );
  }

  function setSiteValue(kind: FieldKind, value: number) {
    setSiteLoaded((cur) => {
      if (!cur.site) return cur;
      const next = kind === "site_pv" ? { ...cur.site, site_pv: value } : { ...cur.site, site_uv: value };
      return { ...cur, site: next };
    });
  }

  function setPagePv(pageKey: string, pv: number) {
    setPagesLoaded((cur) => ({
      ...cur,
      rows: cur.rows.map((p) => (p.page_key === pageKey ? { ...p, pv } : p)),
    }));
  }

  function clearDrafts() {
    setPvDraft(null);
    setUvDraft(null);
  }

  /** Saves an inline PV / UV edit. Empty or invalid input just snaps back. */
  async function commitField(kind: FieldKind) {
    if (savingField) return;
    const raw = kind === "site_pv" ? pvDraft : uvDraft;
    if (raw === null) return;
    const value = parseCount(raw);
    const old = kind === "site_pv" ? (site?.site_pv ?? 0) : (site?.site_uv ?? 0);
    if (value === null || value === old) {
      clearDrafts();
      return;
    }
    setSavingField(kind);
    try {
      const r = await api.post("/keys/update", { site_key: siteKey, key_type: kind, value });
      if (!r.success) throw new Error(r.message ?? t("common.save_failed"));
      setSiteValue(kind, value);
      clearDrafts();
      const label = kind === "site_pv" ? "PV" : "UV";
      offerUndo(`${label}: ${old.toLocaleString()} → ${value.toLocaleString()}`, async () => {
        try {
          const u = await api.post("/keys/update", { site_key: siteKey, key_type: kind, value: old });
          if (!u.success) throw new Error(u.message ?? t("common.undo"));
          setSiteValue(kind, old);
          clearDrafts();
          toast.add({ title: t("common.undo"), variant: "success" });
        } catch (e) {
          toast.add({ title: errorMessage(e, t("common.undo")), variant: "error" });
        }
      });
      if (!site) refreshNow();
    } catch (e) {
      clearDrafts();
      toast.add({ title: errorMessage(e, t("common.save_failed")), variant: "error" });
    } finally {
      setSavingField(null);
    }
  }

  function openPageEdit(page: PageInfo) {
    setPageEdit({ page, open: true });
    setPageEditPv(String(page.pv ?? 0));
    setPageEditError(null);
  }

  async function savePageEdit() {
    const target = pageEdit.page;
    if (!target || pageEditBusy) return;
    const value = parseCount(pageEditPv);
    if (value === null) {
      setPageEditError(t("common.required"));
      return;
    }
    setPageEditError(null);
    const old = pages.find((p) => p.page_key === target.page_key)?.pv ?? target.pv ?? 0;
    setPageEditBusy(true);
    try {
      if (value !== old) {
        const r = await api.post("/pages/update", { page_key: target.page_key, pv: value });
        if (!r.success) throw new Error(r.message ?? t("common.save_failed"));
        setPagePv(target.page_key, value);
        offerUndo(`${target.path}: ${old.toLocaleString()} → ${value.toLocaleString()}`, async () => {
          try {
            const u = await api.post("/pages/update", { page_key: target.page_key, pv: old });
            if (!u.success) throw new Error(u.message ?? t("common.undo"));
            setPagePv(target.page_key, old);
            toast.add({ title: t("common.undo"), variant: "success" });
          } catch (e) {
            toast.add({ title: errorMessage(e, t("common.undo")), variant: "error" });
          }
        });
      }
      setPageEdit((cur) => ({ ...cur, open: false }));
    } catch (e) {
      toast.add({ title: errorMessage(e, t("common.save_failed")), variant: "error" });
    } finally {
      setPageEditBusy(false);
    }
  }

  /** Deletes a single page; the undo toast restores its PV (update upserts). */
  async function deletePage(page: PageInfo) {
    if (deletingPage) return;
    const old = page.pv ?? 0;
    setDeletingPage(page.page_key);
    try {
      const query = `site_key=${encodeURIComponent(siteKey)}&page_key=${encodeURIComponent(page.page_key)}`;
      const r = await api.delete(`/keys?${query}`);
      if (!r.success) throw new Error(r.message ?? t("common.delete_failed"));
      setPagesLoaded((cur) => ({
        ...cur,
        rows: cur.rows.filter((p) => p.page_key !== page.page_key),
        total: Math.max(0, cur.total - 1),
      }));
      offerUndo(`${page.path}: ${old.toLocaleString()} → 0`, async () => {
        try {
          const u = await api.post("/pages/update", { page_key: page.page_key, pv: old });
          if (!u.success) throw new Error(u.message ?? t("common.undo"));
          toast.add({ title: t("common.undo"), variant: "success" });
          refreshNow();
        } catch (e) {
          toast.add({ title: errorMessage(e, t("common.undo")), variant: "error" });
        }
      });
    } catch (e) {
      toast.add({ title: errorMessage(e, t("common.delete_failed")), variant: "error" });
    } finally {
      setDeletingPage(null);
    }
  }

  async function deleteSelectedPages() {
    if (batchPagesBusy || batchPages.length === 0) return;
    setBatchPagesBusy(true);
    try {
      const r = await batchDeletePages(batchPages);
      if (!r.success) throw new Error(r.message ?? t("common.delete_failed"));
      toast.add({ title: r.message ?? t("common.success"), variant: "success" });
      setConfirmBatchPages(false);
      setSelectedPages((cur) => cur.filter((k) => !batchPages.includes(k)));
      refreshNow();
    } catch (e) {
      toast.add({ title: errorMessage(e, t("common.delete_failed")), variant: "error" });
    } finally {
      setBatchPagesBusy(false);
    }
  }

  async function handleExportCsv() {
    if (!token || csvBusy) return;
    setCsvBusy(true);
    try {
      await downloadCsv(siteKey);
    } catch (e) {
      toast.add({ title: errorMessage(e, t("common.error")), variant: "error" });
    } finally {
      setCsvBusy(false);
    }
  }

  async function renameSite() {
    if (renameBusy) return;
    const target = newKey.trim();
    if (!target) {
      toast.add({ title: t("common.required"), variant: "error" });
      return;
    }
    setRenameBusy(true);
    try {
      const r = await api.post("/keys/rename", { old_key: siteKey, new_key: target });
      if (!r.success) throw new Error(r.message ?? t("common.rename_failed"));
      toast.add({ title: r.message ?? t("common.success"), variant: "success" });
      setRenameOpen(false);
      navigate(`/app/sites/${encodeURIComponent(target)}`, { replace: true });
    } catch (e) {
      toast.add({ title: errorMessage(e, t("common.rename_failed")), variant: "error" });
    } finally {
      setRenameBusy(false);
    }
  }

  async function mergeSite() {
    if (mergeBusy) return;
    const target = mergeTarget.trim();
    if (!target) {
      toast.add({ title: t("common.required"), variant: "error" });
      return;
    }
    setMergeBusy(true);
    try {
      const r = await api.post("/keys/merge", { source_key: siteKey, target_key: target });
      if (!r.success) throw new Error(r.message ?? t("common.merge_failed"));
      toast.add({ title: r.message ?? t("common.success"), variant: "success" });
      setMergeOpen(false);
      navigate("/app/sites", { replace: true });
    } catch (e) {
      toast.add({ title: errorMessage(e, t("common.merge_failed")), variant: "error" });
    } finally {
      setMergeBusy(false);
    }
  }

  async function saveOrigin(nextValue: string) {
    if (originBusy) return;
    const trimmed = nextValue.trim();
    setOriginBusy(true);
    try {
      const r = await api.post("/keys/origin", { site_key: siteKey, origin: trimmed });
      if (!r.success) throw new Error(r.message ?? t("common.save_failed"));
      setSiteLoaded((cur) =>
        cur.site ? { ...cur, site: { ...cur.site, allowed_origin: trimmed || null } } : cur,
      );
      setOriginDraft(null);
      toast.add({
        title: trimmed ? t("site.origin_saved") : t("site.origin_cleared"),
        variant: "success",
      });
    } catch (e) {
      toast.add({ title: errorMessage(e, t("common.save_failed")), variant: "error" });
    } finally {
      setOriginBusy(false);
    }
  }

  async function deleteSite() {
    if (deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const r = await api.delete(`/keys?site_key=${encodeURIComponent(siteKey)}`);
      if (!r.success) throw new Error(r.message ?? t("common.delete_failed"));
      toast.add({ title: t("common.success"), variant: "success" });
      setDeleteOpen(false);
      navigate("/app/sites", { replace: true });
    } catch (e) {
      setDeleteError(errorMessage(e, t("common.delete_failed")));
    } finally {
      setDeleteBusy(false);
    }
  }

  function DeltaSpan({ delta }: { delta: ReturnType<typeof formatDeltaPct> }) {
    if (!delta) return null;
    const color =
      delta.tone === "up"
        ? "text-kumo-success"
        : delta.tone === "down"
          ? "text-kumo-danger"
          : "text-kumo-subtle";
    return (
      <span className={`font-medium tabular ${color}`}>{t("site.delta_vs_prev", { delta: delta.text })}</span>
    );
  }

  return (
    <div className="page flex flex-col gap-6">
      <PageHeader
        title={siteKey}
        crumbs={[{ label: t("sites.title"), to: "/app/sites" }, { label: siteKey }]}
        description={
          conn && (
            <>
              {conn.name} · <Text as="code">{conn.baseUrl}</Text>
            </>
          )
        }
        actions={
          token && !missing ? (
            <Button
              variant="outline"
              size="sm"
              icon={<FileCsvIcon />}
              loading={csvBusy}
              onClick={() => void handleExportCsv()}
            >
              {t("common.export_csv")}
            </Button>
          ) : undefined
        }
      />

      {siteLoaded.error && (
        <Banner
          variant="error"
          title={t("common.error")}
          description={siteLoaded.error}
          action={
            <Button variant="secondary" size="sm" onClick={refreshNow}>
              {t("common.refresh")}
            </Button>
          }
        />
      )}

      {missing && <Banner variant="alert" title={siteKey} description={t("site.not_found")} />}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <LayerCard className="px-5 py-4">
          {siteLoaded.done ? (
            <div className="flex flex-col gap-1.5">
              <Input
                label={t("site.edit_pv")}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={pvValue}
                disabled={savingField !== null}
                onChange={(e) => setPvDraft(e.target.value)}
                onBlur={() => void commitField("site_pv")}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                className="h-12 w-full text-2xl font-semibold tabular"
              />
              {period && (
                <div className="flex items-center gap-2 text-xs text-kumo-subtle tabular">
                  <span>
                    {t(`trend.days_${days}` as const)}: {period.curPv.toLocaleString()}
                  </span>
                  <DeltaSpan delta={period.pvDelta} />
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <Text variant="secondary" size="sm" as="span">
                {t("site.edit_pv")}
              </Text>
              <SkeletonLine className="h-9 w-24" />
            </div>
          )}
        </LayerCard>

        <LayerCard className="px-5 py-4">
          {siteLoaded.done ? (
            <div className="flex flex-col gap-1.5">
              <Input
                label={t("site.edit_uv")}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={uvValue}
                disabled={savingField !== null}
                onChange={(e) => setUvDraft(e.target.value)}
                onBlur={() => void commitField("site_uv")}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                className="h-12 w-full text-2xl font-semibold tabular"
              />
              {period && (
                <div className="flex items-center gap-2 text-xs text-kumo-subtle tabular">
                  <span>
                    {t(`trend.days_${days}` as const)}: {period.curUv.toLocaleString()}
                  </span>
                  <DeltaSpan delta={period.uvDelta} />
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <Text variant="secondary" size="sm" as="span">
                {t("site.edit_uv")}
              </Text>
              <SkeletonLine className="h-9 w-24" />
            </div>
          )}
        </LayerCard>

        <LayerCard className="flex flex-col justify-end gap-1 px-5 py-4">
          <Text variant="secondary" size="sm" as="span">
            {t("site.pages")}
          </Text>
          {siteLoaded.done ? (
            <>
              <div className="text-2xl font-semibold text-kumo-strong tabular">
                {sitePageCount.toLocaleString()}
              </div>
              {period && (
                <div className="text-xs text-kumo-subtle tabular">
                  {t("site.page_trend_avg")}: {period.avgPv.toLocaleString()} PV
                </div>
              )}
            </>
          ) : (
            <SkeletonLine className="h-9 w-24" />
          )}
        </LayerCard>
      </div>

      <LayerCard className="px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <Text variant="heading" as="h2">
              {t("site.daily_trend")}
            </Text>
            {period && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-kumo-subtle tabular">
                <span>
                  {t("site.period_summary", {
                    days,
                    pv: period.curPv.toLocaleString(),
                    uv: period.curUv.toLocaleString(),
                    avg: period.avgPv.toLocaleString(),
                  })}
                </span>
                <DeltaSpan delta={period.pvDelta} />
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant={trendView === "chart" ? "secondary" : "ghost"}
                icon={<ChartLineIcon />}
                onClick={() => setTrendView("chart")}
              >
                {t("site.view_chart")}
              </Button>
              <Button
                size="sm"
                variant={trendView === "table" ? "secondary" : "ghost"}
                icon={<TableIcon />}
                onClick={() => setTrendView("table")}
              >
                {t("site.view_table")}
              </Button>
            </div>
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
          </div>
        </div>
        <div className="mt-4">
          {period === null ? (
            <div className="flex h-[240px] flex-col justify-center gap-3">
              <SkeletonLine className="h-5 w-full" />
              <SkeletonLine className="h-5 w-4/5" />
            </div>
          ) : period.current.length === 0 ? (
            <div className="flex h-[240px] items-center justify-center text-kumo-subtle">—</div>
          ) : trendView === "chart" ? (
            <DailyTrendChart points={period.current} label={t("site.daily_trend")} />
          ) : (
            <div className="max-h-[260px] overflow-y-auto rounded-md ring ring-kumo-line">
              <Table>
                <Table.Header className="sticky top-0 z-10 bg-kumo-base">
                  <Table.Row>
                    <Table.Head>{t("site.col_day")}</Table.Head>
                    <Table.Head className="text-right">PV</Table.Head>
                    <Table.Head className="text-right">UV</Table.Head>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {tableDays.map((row) => (
                    <Table.Row key={row.day}>
                      <Table.Cell className="font-mono text-xs tabular">{row.day}</Table.Cell>
                      <Table.Cell className="text-right tabular">{row.pv.toLocaleString()}</Table.Cell>
                      <Table.Cell className="text-right tabular">{row.uv.toLocaleString()}</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>
          )}
        </div>
      </LayerCard>

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Toolbar className="w-full max-w-3xl flex-1">
            <Toolbar.InputGroup aria-label={t("common.search")} className="min-w-0 flex-1">
              <InputGroup.Addon>
                <MagnifyingGlassIcon />
              </InputGroup.Addon>
              <InputGroup.Input
                placeholder={t("site.pages_search_placeholder")}
                value={pageSearchDraft}
                onChange={(e) => setPageSearchDraft(e.target.value)}
              />
              {pageSearchDraft && (
                <InputGroup.Addon>
                  <button
                    type="button"
                    aria-label={t("site.pages_clear_search")}
                    className="inline-flex text-kumo-subtle hover:text-kumo-default"
                    onClick={() => {
                      setPageSearchDraft("");
                      setPageSearch("");
                      setPagesPage(1);
                    }}
                  >
                    <XIcon className="size-3.5" />
                  </button>
                </InputGroup.Addon>
              )}
            </Toolbar.InputGroup>
            <Select
              aria-label={t("site.pages_sort")}
              value={pageSortPreset}
              onValueChange={(value) => {
                if (!value) return;
                setPageSortPreset(value as PageSortPreset);
                setPagesPage(1);
              }}
              items={PAGE_SORT_ITEMS}
              render={<Toolbar.Button />}
            />
            <Select
              aria-label={t("common.page_size", { n: pageSize })}
              value={String(pageSize)}
              onValueChange={(value) => {
                if (!value) return;
                setPageSize(Number(value));
                setPagesPage(1);
              }}
              items={sizeItems}
              render={<Toolbar.Button />}
            />
          </Toolbar>

          {selectedKeys.length > 0 && (
            <div className="ml-auto flex items-center gap-2">
              <span className="text-xs text-kumo-subtle tabular">
                {selectedKeys.length} {t("site.pages_selected")}
              </span>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  setBatchPages(selectedKeys);
                  setConfirmBatchPages(true);
                }}
              >
                {t("site.pages_batch_delete")}
              </Button>
            </div>
          )}
        </div>

        <LayerCard className="p-0">
          <div className="px-5 py-4">
            <Text variant="heading" as="h2">
              {t("site.pages")}
            </Text>
          </div>
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.CheckHead
                    aria-label={t("site.pages_select_all")}
                    checked={allPagesSelected}
                    indeterminate={somePagesSelected}
                    disabled={pageKeys.length === 0}
                    onCheckedChange={toggleAllPages}
                  />
                  <Table.Head>{t("site.col_path")}</Table.Head>
                  <Table.Head className="w-24 text-right">PV</Table.Head>
                  <Table.Head className="w-56">
                    <span className="sr-only">{t("common.actions")}</span>
                  </Table.Head>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {!pagesLoaded.done ? (
                  [0, 1, 2].map((i) => (
                    <Table.Row key={i}>
                      <Table.Cell colSpan={PAGE_COLUMNS}>
                        <SkeletonLine className="h-6 w-full" />
                      </Table.Cell>
                    </Table.Row>
                  ))
                ) : pagesLoaded.error ? (
                  <Table.Row>
                    <Table.Cell colSpan={PAGE_COLUMNS} className="py-12 text-center text-kumo-danger">
                      {pagesLoaded.error}
                    </Table.Cell>
                  </Table.Row>
                ) : pages.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={PAGE_COLUMNS}>
                      <Empty size="sm" title={pageSearch ? t("site.pages_empty_search") : t("sites.empty")} />
                      {pageSearch && (
                        <div className="flex justify-center pb-4">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setPageSearchDraft("");
                              setPageSearch("");
                              setPagesPage(1);
                            }}
                          >
                            {t("site.pages_clear_search")}
                          </Button>
                        </div>
                      )}
                    </Table.Cell>
                  </Table.Row>
                ) : (
                  pages.map((p) => {
                    const checked = selectedKeys.includes(p.page_key);
                    return (
                      <Table.Row key={p.page_key} variant={checked ? "selected" : "default"}>
                        <Table.CheckCell
                          aria-label={t("site.pages_select_one", { path: p.path })}
                          checked={checked}
                          onCheckedChange={() => togglePageSelect(p.page_key)}
                        />
                        <Table.Cell className="font-mono text-xs">
                          <span className="block max-w-md truncate" title={p.path}>
                            {p.path}
                          </span>
                        </Table.Cell>
                        <Table.Cell className="text-right tabular">{(p.pv || 0).toLocaleString()}</Table.Cell>
                        <Table.Cell>
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              variant="ghost"
                              size="sm"
                              icon={<TrendUpIcon />}
                              aria-label={`${t("site.page_trend_btn")}: ${p.path}`}
                              title={t("site.page_trend_title")}
                              onClick={() => setPageTrend({ page: p, open: true })}
                            >
                              {t("site.page_trend_btn")}
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => openPageEdit(p)}>
                              {t("common.edit")}
                            </Button>
                            <Button
                              variant="secondary-destructive"
                              size="sm"
                              loading={deletingPage === p.page_key}
                              disabled={deletingPage !== null && deletingPage !== p.page_key}
                              onClick={() => void deletePage(p)}
                            >
                              {t("common.delete")}
                            </Button>
                          </div>
                        </Table.Cell>
                      </Table.Row>
                    );
                  })
                )}
              </Table.Body>
            </Table>
          </div>
          <TablePager page={pagesPage} totalPages={totalPagesCount} onPageChange={setPagesPage}>
            {pagesLoaded.total.toLocaleString()} {t("site.pages")}
          </TablePager>
        </LayerCard>
      </div>

      <EmbedSnippetCard
        baseUrl={conn?.baseUrl ?? "https://your-backend.example.com"}
        siteKey={siteKey}
        allowedOrigin={site?.allowed_origin}
      />

      <LayerCard className="flex flex-col gap-3 p-5">
        <div className="space-y-1">
          <Text variant="heading" as="h2">
            {t("site.origin_title")}
          </Text>
          <Text variant="secondary" size="xs" as="p">
            {t("site.origin_hint")}
          </Text>
        </div>
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void saveOrigin(originValue);
          }}
        >
          <Input
            type="url"
            className="min-w-0 flex-1"
            placeholder={t("site.origin_placeholder")}
            aria-label={t("site.origin_title")}
            value={originValue}
            disabled={missing || originBusy}
            onChange={(e) => setOriginDraft(e.target.value)}
          />
          <Button
            type="submit"
            variant="primary"
            size="sm"
            loading={originBusy}
            disabled={missing || originValue.trim() === storedOrigin}
          >
            {t("common.save")}
          </Button>
          {storedOrigin && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={originBusy}
              onClick={() => void saveOrigin("")}
            >
              {t("site.origin_clear")}
            </Button>
          )}
        </form>
      </LayerCard>

      <hr className="border-kumo-hairline" />

      <LayerCard className="flex flex-col gap-3 p-5 ring-kumo-danger/40">
        <div className="space-y-1.5">
          <h2 className="text-base font-semibold text-kumo-danger">{t("site.danger")}</h2>
          <Text variant="secondary" size="xs" as="p">
            {t("site.danger_hint")}
          </Text>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={missing}
            onClick={() => {
              setNewKey("");
              setRenameOpen(true);
            }}
          >
            {t("site.rename")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={missing}
            onClick={() => {
              setMergeTarget("");
              setMergeOpen(true);
            }}
          >
            {t("site.merge")}
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={missing}
            onClick={() => {
              setDeleteError(null);
              setDeleteOpen(true);
            }}
          >
            {t("site.delete")}
          </Button>
        </div>
      </LayerCard>

      <PageTrendDialog
        open={pageTrend.open}
        page={pageTrend.page}
        onOpenChange={(open) => setPageTrend((cur) => ({ ...cur, open }))}
      />

      <LayerDialog.Alert
        open={confirmBatchPages}
        onOpenChange={(open) => {
          if (!batchPagesBusy) setConfirmBatchPages(open);
        }}
        dismissDisabled={batchPagesBusy}
      >
        <LayerDialog.Content size="sm">
          <LayerDialog.Title>{t("site.pages_batch_delete")}</LayerDialog.Title>
          <LayerDialog.Description>
            {batchPages.length} {t("site.pages_selected")} — {t("site.pages_batch_delete_hint")}
          </LayerDialog.Description>
          <LayerDialog.Body>
            <ul className="flex flex-col gap-1 font-mono text-xs text-kumo-default">
              {batchPages.slice(0, BATCH_LIST_LIMIT).map((key) => (
                <li key={key} className="break-all">
                  {key}
                </li>
              ))}
              {batchPages.length > BATCH_LIST_LIMIT && (
                <li className="font-sans text-kumo-subtle">+{batchPages.length - BATCH_LIST_LIMIT}</li>
              )}
            </ul>
          </LayerDialog.Body>
          <LayerDialog.Actions>
            <LayerDialog.Action
              variant="destructive"
              loading={batchPagesBusy}
              onClick={() => void deleteSelectedPages()}
            >
              {t("common.confirm")}
            </LayerDialog.Action>
          </LayerDialog.Actions>
        </LayerDialog.Content>
      </LayerDialog.Alert>

      <LayerDialog.Root
        open={pageEdit.open}
        onOpenChange={(open) => {
          if (!pageEditBusy) setPageEdit((cur) => ({ ...cur, open }));
        }}
        dismissDisabled={pageEditBusy}
      >
        <LayerDialog.Content size="sm">
          <LayerDialog.Title>{t("site.edit_pv")}</LayerDialog.Title>
          <LayerDialog.Description>
            <span className="break-all font-mono text-xs">{pageEdit.page?.path}</span>
          </LayerDialog.Description>
          <LayerDialog.Body>
            <form
              id={PAGE_EDIT_FORM}
              onSubmit={(e) => {
                e.preventDefault();
                void savePageEdit();
              }}
            >
              <Input
                ref={firstFieldRef}
                label="PV"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                required
                value={pageEditPv}
                error={pageEditError ?? undefined}
                onChange={(e) => {
                  setPageEditPv(e.target.value);
                  setPageEditError(null);
                }}
              />
            </form>
          </LayerDialog.Body>
          <LayerDialog.Actions>
            <LayerDialog.Action type="submit" form={PAGE_EDIT_FORM} loading={pageEditBusy}>
              {t("common.save")}
            </LayerDialog.Action>
          </LayerDialog.Actions>
        </LayerDialog.Content>
      </LayerDialog.Root>

      <LayerDialog.Root
        open={renameOpen}
        onOpenChange={(open) => {
          if (!renameBusy) setRenameOpen(open);
        }}
        dismissDisabled={renameBusy}
      >
        <LayerDialog.Content size="sm">
          <LayerDialog.Title>{t("site.rename")}</LayerDialog.Title>
          <LayerDialog.Description>
            <span className="break-all font-mono text-xs">{siteKey} → ?</span>
          </LayerDialog.Description>
          <LayerDialog.Body>
            <form
              id={RENAME_FORM}
              onSubmit={(e) => {
                e.preventDefault();
                void renameSite();
              }}
            >
              <Input
                ref={firstFieldRef}
                label={t("site.new_key")}
                placeholder="example.com"
                required
                value={newKey}
                onChange={(e) => setNewKey(e.target.value)}
              />
            </form>
          </LayerDialog.Body>
          <LayerDialog.Actions>
            <LayerDialog.Action type="submit" form={RENAME_FORM} loading={renameBusy}>
              {t("common.confirm")}
            </LayerDialog.Action>
          </LayerDialog.Actions>
        </LayerDialog.Content>
      </LayerDialog.Root>

      <LayerDialog.Root
        open={mergeOpen}
        onOpenChange={(open) => {
          if (!mergeBusy) setMergeOpen(open);
        }}
        dismissDisabled={mergeBusy}
      >
        <LayerDialog.Content size="sm">
          <LayerDialog.Title>{t("site.merge")}</LayerDialog.Title>
          <LayerDialog.Description>
            <span className="break-all font-mono text-xs">{siteKey} → ?</span>
          </LayerDialog.Description>
          <LayerDialog.Body>
            <form
              id={MERGE_FORM}
              onSubmit={(e) => {
                e.preventDefault();
                void mergeSite();
              }}
            >
              <Input
                ref={firstFieldRef}
                label={t("site.merge_target")}
                placeholder="example.com"
                required
                value={mergeTarget}
                onChange={(e) => setMergeTarget(e.target.value)}
              />
            </form>
          </LayerDialog.Body>
          <LayerDialog.Actions>
            <LayerDialog.Action type="submit" form={MERGE_FORM} loading={mergeBusy}>
              {t("common.confirm")}
            </LayerDialog.Action>
          </LayerDialog.Actions>
        </LayerDialog.Content>
      </LayerDialog.Root>

      <DeleteResource
        open={deleteOpen}
        onOpenChange={(open) => {
          if (deleteBusy) return;
          setDeleteOpen(open);
          if (!open) setDeleteError(null);
        }}
        resourceName={siteKey}
        onDelete={deleteSite}
        isDeleting={deleteBusy}
        deleteButtonText={t("site.delete")}
        errorMessage={deleteError}
      />
    </div>
  );
}
