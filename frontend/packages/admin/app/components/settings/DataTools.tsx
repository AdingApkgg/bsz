import { Button } from "@cloudflare/kumo/components/button";
import { Text } from "@cloudflare/kumo/components/text";
import { useKumoToastManager } from "@cloudflare/kumo/components/toast";
import { DownloadSimpleIcon, FileCsvIcon, UploadSimpleIcon, XIcon } from "@phosphor-icons/react";
import { type ChangeEvent, useRef, useState } from "react";
import { api, downloadCsv, downloadExport } from "~/lib/api";
import { useActiveConnection } from "~/lib/connections";
import { useT } from "~/lib/i18n";

export function ExportSection() {
  const t = useT();
  const toast = useKumoToastManager();
  const conn = useActiveConnection();
  const [busy, setBusy] = useState<"json" | "csv" | null>(null);

  async function download(kind: "json" | "csv") {
    if (!conn?.token || busy) return;
    setBusy(kind);
    try {
      if (kind === "json") {
        await downloadExport();
      } else {
        await downloadCsv();
      }
    } catch (err: unknown) {
      toast.add({ title: err instanceof Error ? err.message : t("common.error"), variant: "error" });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 space-y-0.5">
        <div className="text-sm font-medium text-kumo-default">{t("settings.export_db")}</div>
        <Text variant="secondary" size="xs" as="p">
          {t("settings.export_hint")}
        </Text>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          icon={<DownloadSimpleIcon />}
          loading={busy === "json"}
          disabled={busy !== null}
          onClick={() => void download("json")}
        >
          {t("settings.download")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          icon={<FileCsvIcon />}
          loading={busy === "csv"}
          disabled={busy !== null}
          onClick={() => void download("csv")}
        >
          {t("settings.export_csv")}
        </Button>
      </div>
    </div>
  );
}

type ImportResult = { message?: string };

export function ImportSection() {
  const t = useT();
  const toast = useKumoToastManager();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  async function runImport() {
    if (busy) return;
    if (!file) {
      toast.add({ title: t("common.file_required"), variant: "error" });
      return;
    }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      // The backend reports rejected uploads as HTTP 200 + success:false, so check the flag.
      const r = await api.upload<ImportResult>("/import", fd);
      if (!r.success) throw new Error(r.message ?? t("common.import_failed"));
      toast.add({ title: r.message ?? t("common.success"), variant: "success" });
      setFile(null);
    } catch (err: unknown) {
      toast.add({
        title: err instanceof Error ? err.message : t("common.import_failed"),
        variant: "error",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="text-sm font-medium text-kumo-default">{t("settings.import_db")}</div>
      <p className="mt-0.5 text-xs text-kumo-warning">{t("settings.import_warn")}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <FilePicker accept=".json,.db" file={file} onSelect={setFile} size="sm" />
        <Button variant="primary" size="sm" loading={busy} disabled={!file} onClick={() => void runImport()}>
          {t("settings.import_btn")}
        </Button>
      </div>
    </div>
  );
}

type FilePickerProps = {
  accept: string;
  file: File | null;
  onSelect: (file: File | null) => void;
  size?: "sm" | "base";
};

/** Styled stand-in for a native file input: the real input is hidden, a button opens it. */
export function FilePicker({ accept, file, onSelect, size = "base" }: FilePickerProps) {
  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);

  function handleChange(e: ChangeEvent<HTMLInputElement>) {
    onSelect(e.target.files?.[0] ?? null);
    // Allow picking the same file again (change only fires when the value differs).
    e.target.value = "";
  }

  return (
    <div className="flex min-w-0 items-center gap-2">
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="sr-only"
        tabIndex={-1}
        onChange={handleChange}
      />
      <Button
        variant="outline"
        size={size}
        icon={<UploadSimpleIcon />}
        onClick={() => inputRef.current?.click()}
      >
        {t("settings.choose_file")}
      </Button>
      <span className="min-w-0 truncate text-sm text-kumo-subtle" aria-live="polite" title={file?.name}>
        {file ? file.name : t("settings.no_file")}
      </span>
      {file && (
        <Button
          variant="ghost"
          shape="square"
          size={size}
          icon={<XIcon />}
          aria-label={t("settings.clear_file")}
          onClick={() => onSelect(null)}
        />
      )}
    </div>
  );
}
