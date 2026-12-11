import { Button } from "@cloudflare/kumo/components/button";
import { Input } from "@cloudflare/kumo/components/input";
import { useKumoToastManager } from "@cloudflare/kumo/components/toast";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, syncEventSourceUrl } from "~/lib/api";
import { useT } from "~/lib/i18n";
import { FilePicker } from "./DataTools";

type Tone = "info" | "ok" | "error";

type Line = { id: number; text: string; tone: Tone };

type Progress = { total: number; current: number; imported: number; errors: number };

type SyncUpload = { sync_id?: string; url_count?: number };

type SyncEvent = {
  status?: string;
  message?: string;
  total?: number;
  current?: number;
  imported?: number;
  errors?: number;
  path?: string;
  page_pv?: number;
  error?: string;
};

const TONE_CLASS: Record<Tone, string> = {
  info: "text-kumo-subtle",
  ok: "text-kumo-success",
  error: "text-kumo-danger",
};

const EMPTY_PROGRESS: Progress = { total: 0, current: 0, imported: 0, errors: 0 };
const MAX_LINES = 30;
const DEFAULT_CONCURRENCY = 3;
const MIN_CONCURRENCY = 1;
const MAX_CONCURRENCY = 10;

function clampConcurrency(value: string): number {
  const n = Number.parseInt(value, 10);
  return Math.max(MIN_CONCURRENCY, Math.min(MAX_CONCURRENCY, Number.isFinite(n) ? n : DEFAULT_CONCURRENCY));
}

/** Server-sent events arrive as JSON strings; ignore anything that is not an object. */
function readData(event: Event): SyncEvent | null {
  const raw = (event as MessageEvent<string>).data;
  if (typeof raw !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null ? (parsed as SyncEvent) : null;
  } catch {
    return null;
  }
}

export function SitemapSync() {
  const t = useT();
  const toast = useKumoToastManager();
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [concurrency, setConcurrency] = useState(String(DEFAULT_CONCURRENCY));
  const [progress, setProgress] = useState<Progress>(EMPTY_PROGRESS);
  const [lines, setLines] = useState<Line[]>([]);
  const [running, setRunning] = useState(false);
  const sourceRef = useRef<EventSource | null>(null);
  const lineId = useRef(0);

  const addLine = useCallback((text: string, tone: Tone = "info") => {
    const id = ++lineId.current;
    setLines((prev) => [{ id, text, tone }, ...prev].slice(0, MAX_LINES));
  }, []);

  // Leaving the page only stops the listener; the backend finishes the sync on its own.
  useEffect(() => () => sourceRef.current?.close(), []);

  async function run() {
    if (running) return;
    const sitemapUrl = url.trim();
    if (!sitemapUrl && !file) {
      toast.add({ title: t("common.url_or_file_required"), variant: "error" });
      return;
    }
    const level = String(clampConcurrency(concurrency));
    setConcurrency(level);
    setProgress(EMPTY_PROGRESS);
    setLines([]);
    setRunning(true);

    let streamUrl: string;
    if (file) {
      addLine(t("settings.parsing_xml"));
      const fd = new FormData();
      fd.append("file", file);
      try {
        const r = await api.upload<SyncUpload>("/sync/upload", fd);
        // sync_id / url_count sit at the top level today; merging `data` also accepts a nested shape.
        const upload = { ...r, ...(r.data ?? {}) } as SyncUpload;
        if (!r.success || !upload.sync_id) throw new Error(r.message ?? t("common.upload_failed"));
        addLine(t("settings.found_urls", { n: upload.url_count ?? 0 }));
        streamUrl = syncEventSourceUrl({ sync_id: upload.sync_id, concurrency: level });
      } catch (err: unknown) {
        addLine(err instanceof Error ? err.message : t("common.upload_failed"), "error");
        setRunning(false);
        return;
      }
    } else {
      addLine(t("settings.fetching_sitemap"));
      streamUrl = syncEventSourceUrl({ sitemap_url: sitemapUrl, concurrency: level });
    }

    const source = new EventSource(streamUrl);
    sourceRef.current = source;
    const finish = () => {
      if (sourceRef.current !== source) return;
      sourceRef.current = null;
      source.close();
      setRunning(false);
    };

    source.addEventListener("progress", (event) => {
      const d = readData(event);
      if (!d) return;
      if (typeof d.total === "number" && d.total > 0) {
        setProgress({
          total: d.total,
          current: d.current ?? 0,
          imported: d.imported ?? 0,
          errors: d.errors ?? 0,
        });
      }
      if (d.path) {
        addLine(d.error ? `✗ ${d.path}` : `✓ ${d.path} PV:${d.page_pv}`, d.error ? "error" : "ok");
      } else if (d.message) {
        addLine(d.message);
      }
    });

    source.addEventListener("complete", (event) => {
      const d = readData(event);
      const message = d?.message ?? t("common.success");
      addLine(message, "ok");
      // Old UI always toasted success; a run where every page failed should not look green.
      const errors = typeof d?.errors === "number" ? d.errors : 0;
      toast.add({ title: message, variant: errors > 0 ? "warning" : "success" });
      const total = d?.total;
      if (typeof total === "number") setProgress((p) => ({ ...p, total, current: total }));
      finish();
    });

    // Covers both server-sent `error` events and a dropped connection. Always close: an open
    // EventSource would otherwise reconnect and ask the backend to restart the sync.
    source.addEventListener("error", (event) => {
      addLine(readData(event)?.message ?? t("settings.connection_lost"), "error");
      finish();
    });
  }

  const percent =
    progress.total > 0 ? Math.min(100, Math.round((progress.current / progress.total) * 100)) : 0;
  const showProgress = running || progress.total > 0;

  return (
    <div className="flex flex-col gap-2">
      <div className="text-sm font-medium text-kumo-default">{t("settings.sitemap_sync")}</div>
      <p className="text-xs text-kumo-subtle">{t("settings.sync_hint")}</p>

      <div className="mt-1 flex flex-wrap items-center gap-2">
        <Input
          type="url"
          className="min-w-0 flex-1"
          placeholder="https://example.com/sitemap.xml"
          aria-label={t("settings.sitemap_url")}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <Input
          type="number"
          min={MIN_CONCURRENCY}
          max={MAX_CONCURRENCY}
          className="w-16 tabular"
          aria-label={t("settings.concurrency")}
          value={concurrency}
          onChange={(e) => setConcurrency(e.target.value)}
          onBlur={() => setConcurrency(String(clampConcurrency(concurrency)))}
        />
        <Button variant="primary" loading={running} onClick={() => void run()}>
          {t("settings.sync_btn")}
        </Button>
      </div>
      <FilePicker accept=".xml" file={file} onSelect={setFile} />

      {showProgress && (
        <div className="mt-2 flex flex-col gap-2">
          <div
            role="progressbar"
            aria-label={t("settings.sitemap_sync")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="h-1 overflow-hidden rounded-full bg-kumo-fill"
          >
            <div className="h-full bg-kumo-brand transition-all" style={{ width: `${percent}%` }} />
          </div>
          <div className="flex gap-4 text-xs text-kumo-subtle">
            <span className="tabular">
              {progress.current}/{progress.total}
            </span>
            <span className="tabular">
              ok <span className="font-medium text-kumo-success">{progress.imported}</span>
            </span>
            <span className="tabular">
              err <span className="font-medium text-kumo-danger">{progress.errors}</span>
            </span>
          </div>
          <div
            role="log"
            aria-live="polite"
            className="max-h-[140px] overflow-y-auto rounded-md bg-kumo-recessed p-2 font-mono text-xs leading-5"
          >
            {lines.map((line) => (
              <div key={line.id} className={TONE_CLASS[line.tone]}>
                {line.text}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
