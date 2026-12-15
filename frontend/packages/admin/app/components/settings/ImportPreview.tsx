import { Banner } from "@cloudflare/kumo/components/banner";
import { Button } from "@cloudflare/kumo/components/button";
import { Checkbox } from "@cloudflare/kumo/components/checkbox";
import { useKumoToastManager } from "@cloudflare/kumo/components/toast";
import { useRef, useState } from "react";
import { api } from "~/lib/api";
import { activeConnection, type Connection, useActiveConnection } from "~/lib/connections";
import { useLocale, useT } from "~/lib/i18n";
import { settingsStrings } from "~/lib/strings/settings";
import { FilePicker } from "./DataTools";
import { loadStatus } from "./DependencyHealth";

type Changes = { added: number; overwritten: number; removed: number };
type Preview = { sites: Changes; pages: Changes; days: number; warnings: string[] };
type Reviewed = { file: File; target: Connection; summary: Preview };

function Summary({ summary }: { summary: Preview }) {
  const copy = settingsStrings[useLocale()];
  const columns = ["added", "overwritten", "removed"] as const;
  const warnings = new Map<string, string>([
    ["full_replacement", copy.full_replacement],
    ["persisted_only", copy.persisted_only],
    ["legacy_sqlite", copy.legacy_sqlite],
    ["no_daily_data", copy.no_daily_data],
    ["empty_snapshot", copy.empty_snapshot],
  ]);
  return (
    <div className="space-y-2" aria-live="polite">
      <div className="overflow-x-auto">
        <table className="w-full text-end text-sm tabular">
          <caption className="caption-bottom pt-2 text-start text-xs text-kumo-subtle">
            {copy.days}: {summary.days}
          </caption>
          <thead>
            <tr className="text-kumo-subtle">
              <td />
              {columns.map((key) => (
                <th className="px-2 text-end font-medium" scope="col" key={key}>
                  {copy[key]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(["sites", "pages"] as const).map((kind) => (
              <tr key={kind} className="border-t border-kumo-line">
                <th scope="row" className="py-2 text-start font-medium">
                  {copy[kind]}
                </th>
                {columns.map((key) => (
                  <td className="px-2" key={key}>
                    {summary[kind][key]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="list-disc space-y-1 ps-4 text-xs text-kumo-warning">
        {summary.warnings.map((code) => (
          <li key={code}>{warnings.get(code) ?? code}</li>
        ))}
      </ul>
    </div>
  );
}

export function ImportPreview() {
  const t = useT();
  const copy = settingsStrings[useLocale()];
  const conn = useActiveConnection();
  const toast = useKumoToastManager();
  const section = useRef<HTMLDivElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [reviewed, setReviewed] = useState<Reviewed | null>(null);
  const [stopped, setStopped] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState<"preview" | "import" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const preview = reviewed?.target === conn && reviewed.file === file ? reviewed.summary : null;

  function reset(next: File | null) {
    setFile(next);
    setReviewed(null);
    setStopped(false);
    setConfirmed(false);
    setError(null);
  }

  async function run(action: "preview" | "import") {
    if (!file || !conn?.token || busy || activeConnection() !== conn) return;
    if (action === "import" && !(preview && stopped && confirmed)) return;
    setBusy(action);
    setError(null);
    let submitted = false;
    try {
      const form = new FormData();
      form.append("file", file);
      if (action === "preview") {
        reset(file);
        const result = await api.upload<Preview>("/import/preview", form);
        if (!result.success || !result.data) throw new Error(result.message || copy.previewError);
        setReviewed({ file, target: conn, summary: result.data });
        return;
      }

      // This instance's queue is only a last check, not proof that other writers stopped.
      const status = await loadStatus(copy.healthError);
      if (
        !status.postgres ||
        !status.valkey ||
        status.buffering !== false ||
        status.dirty_sites !== 0 ||
        status.dirty_pages !== 0
      ) {
        throw new Error(copy.blocked);
      }
      // Never submit a destructive request after navigation or a connection/credential change.
      if (!section.current || activeConnection() !== conn) return;
      submitted = true;
      const result = await api.upload("/import", form);
      if (!result.success) throw new Error(result.message || t("common.import_failed"));
      reset(null);
      toast.add({ title: copy.success, variant: "success" });
    } catch (err: unknown) {
      reset(file);
      const message = err instanceof Error ? err.message : t("common.error");
      setError(submitted ? `${copy.checkBeforeRetry} ${message}` : message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div ref={section} className="space-y-3">
      <div className="text-sm font-medium text-kumo-default">{t("settings.import_db")}</div>
      <Banner variant="alert" title={t("settings.import_warn")} description={copy.maintenance} />
      <fieldset disabled={!!busy} className="flex min-w-0 flex-wrap items-center gap-2">
        <FilePicker accept=".json,.db" file={file} onSelect={reset} size="sm" />
        <Button
          variant="outline"
          size="sm"
          loading={busy === "preview"}
          disabled={!file || !!busy}
          onClick={() => void run("preview")}
        >
          {copy.preview}
        </Button>
      </fieldset>
      {error && <Banner variant="error" title={t("common.import_failed")} description={error} />}
      {preview && conn && (
        <div className="space-y-3">
          <Summary summary={preview} />
          <Checkbox label={copy.stopped} checked={stopped} disabled={!!busy} onCheckedChange={setStopped} />
          <Checkbox
            label={
              <span className="break-all">
                {copy.confirm} <strong>{conn.baseUrl}</strong>
              </span>
            }
            checked={confirmed}
            disabled={!!busy}
            onCheckedChange={setConfirmed}
          />
          <Button
            variant="destructive"
            size="sm"
            loading={busy === "import"}
            disabled={!stopped || !confirmed || !!busy}
            onClick={() => void run("import")}
          >
            {copy.replace}
          </Button>
        </div>
      )}
    </div>
  );
}
