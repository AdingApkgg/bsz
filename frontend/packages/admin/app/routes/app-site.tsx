import { Banner } from "@cloudflare/kumo/components/banner";
import { Button } from "@cloudflare/kumo/components/button";
import { Empty } from "@cloudflare/kumo/components/empty";
import { Input } from "@cloudflare/kumo/components/input";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { LayerDialog } from "@cloudflare/kumo/components/layer-dialog";
import { SkeletonLine } from "@cloudflare/kumo/components/loader";
import { Table } from "@cloudflare/kumo/components/table";
import { Text } from "@cloudflare/kumo/components/text";
import { useKumoToastManager } from "@cloudflare/kumo/components/toast";
import { useEffect, useMemo, useRef, useState } from "react";
import { type MetaArgs, type MetaDescriptor, useNavigate, useParams } from "react-router";
import { PageHeader } from "~/components/app-shell/PageHeader";
import { DailyTrendChart } from "~/components/charts/DailyTrendChart";
import { DeleteResource } from "~/components/kumo/delete-resource/delete-resource";
import { TablePager } from "~/components/ui/TablePager";
import { api, type DailyPoint, type PageInfo, type SiteKey } from "~/lib/api";
import { PAGES_PAGE_SIZE } from "~/lib/config";
import { useActiveConnection } from "~/lib/connections";
import { useT } from "~/lib/i18n";
import { refreshNow, useAutoRefresh } from "~/lib/refresh";
import { offerUndo } from "~/lib/undo";

type FieldKind = "site_pv" | "site_uv";

type Loaded = { site: SiteKey | null; pages: PageInfo[]; done: boolean; error: string | null };

/** The page being edited is kept after closing so the dialog does not blank out mid-animation. */
type PageEdit = { page: PageInfo | null; open: boolean };

const LOADING: Loaded = { site: null, pages: [], done: false, error: null };
const NOT_LOADED: Loaded = { site: null, pages: [], done: true, error: null };
const EDIT_CLOSED: PageEdit = { page: null, open: false };

/** Most rows `/keys` and `/pages` return per request. */
const ROW_PAGE = 500;
/** Upper bound of the key scan in `fetchSiteRow`. */
const MAX_KEY_PAGES = 40;

const PAGE_EDIT_FORM = "site-page-edit-form";
const RENAME_FORM = "site-rename-form";
const MERGE_FORM = "site-merge-form";
const RANGE_OPTIONS = [7, 30, 90] as const;
type DayRange = (typeof RANGE_OPTIONS)[number];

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

function fetchPages(siteKey: string): Promise<PageInfo[]> {
  return api
    .get<PageInfo[]>(`/pages?site_key=${encodeURIComponent(siteKey)}&count=${ROW_PAGE}`)
    .then((r) => r.data ?? []);
}

/**
 * The admin API has no single-site read, so the site's PV/UV row is looked up
 * in the key list. That list comes back in hash-map order (not sorted), so the
 * key set is paged through `cursor` until the row is found or a short page ends
 * the scan (order is stable while nothing writes, so a scan cannot skip a row).
 */
async function fetchSiteRow(siteKey: string): Promise<SiteKey | null> {
  for (let page = 0; page < MAX_KEY_PAGES; page++) {
    const cursor = page * ROW_PAGE;
    const r = await api.get<SiteKey[]>(`/keys?count=${ROW_PAGE}&cursor=${cursor}`);
    const rows = r.data ?? [];
    const hit = rows.find((row) => row.site_key === siteKey);
    if (hit) return hit;
    if (rows.length < ROW_PAGE) return null;
  }
  return null;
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

  const [loaded, setLoaded] = useState<Loaded>(LOADING);

  // Inline PV / UV edits. A `null` draft means "show the stored value".
  const [pvDraft, setPvDraft] = useState<string | null>(null);
  const [uvDraft, setUvDraft] = useState<string | null>(null);
  const [savingField, setSavingField] = useState<FieldKind | null>(null);

  const [days, setDays] = useState<DayRange>(30);
  const [daily, setDaily] = useState<DailyPoint[] | null>(null);

  const [originDraft, setOriginDraft] = useState<string | null>(null);
  const [originBusy, setOriginBusy] = useState(false);

  const [pagesPage, setPagesPage] = useState(1);
  const [deletingPage, setDeletingPage] = useState<string | null>(null);
  const [pageEdit, setPageEdit] = useState<PageEdit>(EDIT_CLOSED);
  const [pageEditPv, setPageEditPv] = useState("0");
  const [pageEditError, setPageEditError] = useState<string | null>(null);
  const [pageEditBusy, setPageEditBusy] = useState(false);

  const [renameOpen, setRenameOpen] = useState(false);
  const [renameBusy, setRenameBusy] = useState(false);
  const [newKey, setNewKey] = useState("");
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeBusy, setMergeBusy] = useState(false);
  const [mergeTarget, setMergeTarget] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Only one dialog is open at a time, so the three text fields can share a ref.
  const firstFieldRef = useRef<HTMLInputElement>(null);
  const formOpen = pageEdit.open || renameOpen || mergeOpen;

  useEffect(() => {
    if (!token) {
      setDaily([]);
      return;
    }
    let cancelled = false;
    api
      .get<DailyPoint[]>(`/sites/${encodeURIComponent(siteKey)}/daily?days=${days}`)
      .then((r) => {
        if (!cancelled) setDaily(r.data ?? []);
      })
      .catch(() => {
        if (!cancelled) setDaily([]);
      });
    return () => {
      cancelled = true;
    };
  }, [siteKey, token, days, tick]);

  useEffect(() => {
    if (!token) {
      setLoaded(NOT_LOADED);
      return;
    }
    let cancelled = false;
    Promise.all([fetchPages(siteKey), fetchSiteRow(siteKey)])
      .then(([pages, site]) => {
        if (!cancelled) setLoaded({ site, pages, done: true, error: null });
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setLoaded((cur) => ({
            site: cur.site,
            pages: cur.pages,
            done: true,
            error: errorMessage(e, t("common.error")),
          }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [siteKey, token, tick]);

  useEffect(() => {
    if (!formOpen) return;
    // The field is portalled in when the dialog opens; focus it once it exists.
    const id = window.setTimeout(() => firstFieldRef.current?.select(), 80);
    return () => window.clearTimeout(id);
  }, [formOpen]);

  const site = loaded.site;
  const pages = loaded.pages;
  /** The site has no row: deleted or renamed, possibly in another tab. */
  const missing = loaded.done && !loaded.error && !site;

  const totalPages = Math.max(1, Math.ceil(pages.length / PAGES_PAGE_SIZE));
  const currentPage = Math.min(pagesPage, totalPages);
  const paged = pages.slice((currentPage - 1) * PAGES_PAGE_SIZE, currentPage * PAGES_PAGE_SIZE);
  const pagesPv = useMemo(() => pages.reduce((sum, p) => sum + (p.pv || 0), 0), [pages]);

  const pvValue = pvDraft ?? String(site?.site_pv ?? 0);
  const uvValue = uvDraft ?? String(site?.site_uv ?? 0);
  const storedOrigin = site?.allowed_origin ?? "";
  const originValue = originDraft ?? storedOrigin;

  function setSiteValue(kind: FieldKind, value: number) {
    setLoaded((cur) => {
      if (!cur.site) return cur;
      const next = kind === "site_pv" ? { ...cur.site, site_pv: value } : { ...cur.site, site_uv: value };
      return { ...cur, site: next };
    });
  }

  function setPagePv(pageKey: string, pv: number) {
    setLoaded((cur) => ({
      ...cur,
      pages: cur.pages.map((p) => (p.page_key === pageKey ? { ...p, pv } : p)),
    }));
  }

  /** Puts a deleted page back, in the API's PV-descending order. */
  function restorePage(page: PageInfo) {
    setLoaded((cur) =>
      cur.pages.some((p) => p.page_key === page.page_key)
        ? cur
        : { ...cur, pages: [...cur.pages, page].sort((a, b) => (b.pv || 0) - (a.pv || 0)) },
    );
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
      // Editing a site that had no row creates it: pick the new row up.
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
    // The list may have refreshed while the dialog was open: undo against the newest known value.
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

  /** Deletes a page right away; the undo toast restores its PV (the update endpoint upserts). */
  async function deletePage(page: PageInfo) {
    if (deletingPage) return;
    const old = page.pv ?? 0;
    setDeletingPage(page.page_key);
    try {
      const query = `site_key=${encodeURIComponent(siteKey)}&page_key=${encodeURIComponent(page.page_key)}`;
      const r = await api.delete(`/keys?${query}`);
      if (!r.success) throw new Error(r.message ?? t("common.delete_failed"));
      setLoaded((cur) => ({ ...cur, pages: cur.pages.filter((p) => p.page_key !== page.page_key) }));
      offerUndo(`${page.path}: ${old.toLocaleString()} → 0`, async () => {
        try {
          const u = await api.post("/pages/update", { page_key: page.page_key, pv: old });
          if (!u.success) throw new Error(u.message ?? t("common.undo"));
          restorePage(page);
          toast.add({ title: t("common.undo"), variant: "success" });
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
      // The old URL is gone: do not leave it in the history stack.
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
      setLoaded((cur) =>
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
      />

      {loaded.error && (
        <Banner
          variant="error"
          title={t("common.error")}
          description={loaded.error}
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
          {loaded.done ? (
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
          {loaded.done ? (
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
          {loaded.done ? (
            <>
              <div className="text-2xl font-semibold text-kumo-strong tabular">
                {pages.length.toLocaleString()}
              </div>
              <div className="text-xs text-kumo-subtle tabular">Σ {pagesPv.toLocaleString()} PV</div>
            </>
          ) : (
            <SkeletonLine className="h-9 w-24" />
          )}
        </LayerCard>
      </div>

      <LayerCard className="px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Text variant="heading" as="h2">
            {t("site.daily_trend")}
          </Text>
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
        <div className="mt-4">
          {daily === null ? (
            <div className="flex h-[240px] flex-col justify-center gap-3">
              <SkeletonLine className="h-5 w-full" />
              <SkeletonLine className="h-5 w-4/5" />
            </div>
          ) : daily.length > 0 ? (
            <DailyTrendChart points={daily} label={t("site.daily_trend")} />
          ) : (
            <div className="flex h-[240px] items-center justify-center text-kumo-subtle">—</div>
          )}
        </div>
      </LayerCard>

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
                <Table.Head>{t("site.col_path")}</Table.Head>
                <Table.Head className="w-24 text-right">PV</Table.Head>
                <Table.Head className="w-48">
                  <span className="sr-only">{t("common.actions")}</span>
                </Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {!loaded.done ? (
                [0, 1, 2].map((i) => (
                  <Table.Row key={i}>
                    <Table.Cell colSpan={3}>
                      <SkeletonLine className="h-6 w-full" />
                    </Table.Cell>
                  </Table.Row>
                ))
              ) : loaded.error ? (
                <Table.Row>
                  <Table.Cell colSpan={3} className="py-12 text-center text-kumo-danger">
                    {t("common.error")}
                  </Table.Cell>
                </Table.Row>
              ) : paged.length === 0 ? (
                <Table.Row>
                  <Table.Cell colSpan={3}>
                    <Empty size="sm" title={t("sites.empty")} />
                  </Table.Cell>
                </Table.Row>
              ) : (
                paged.map((p) => (
                  <Table.Row key={p.page_key}>
                    <Table.Cell className="font-mono text-xs">
                      <span className="block max-w-md truncate" title={p.path}>
                        {p.path}
                      </span>
                    </Table.Cell>
                    <Table.Cell className="text-right tabular">{(p.pv || 0).toLocaleString()}</Table.Cell>
                    <Table.Cell>
                      <div className="flex items-center justify-end gap-2">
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
                ))
              )}
            </Table.Body>
          </Table>
        </div>
        <TablePager page={currentPage} totalPages={totalPages} onPageChange={setPagesPage}>
          {pages.length.toLocaleString()} {t("site.pages")}
        </TablePager>
      </LayerCard>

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
