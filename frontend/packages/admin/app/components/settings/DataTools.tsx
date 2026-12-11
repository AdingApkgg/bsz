import { Button } from "@cloudflare/kumo/components/button";
import { Text } from "@cloudflare/kumo/components/text";
import { useKumoToastManager } from "@cloudflare/kumo/components/toast";
import { DownloadSimpleIcon, UploadSimpleIcon, XIcon } from "@phosphor-icons/react";
import { type ChangeEvent, useRef, useState } from "react";
import { adminUrl, api } from "~/lib/api";
import { useActiveConnection } from "~/lib/connections";
import { useT } from "~/lib/i18n";

export function ExportSection() {
  const t = useT();
  const toast = useKumoToastManager();
  const conn = useActiveConnection();
  const [busy, setBusy] = useState(false);

  // Fetches with the Authorization header instead of navigating to a `?token=` URL,
  // so the token stays out of the address bar and a failed export surfaces as a toast
  // rather than a page of JSON. Cross-origin the browser hides Content-Disposition,
  // so the name is rebuilt locally.
  async function download() {
    if (!conn?.token || busy) return;
    setBusy(true);
    try {
      const res = await fetch(adminUrl("/export"), {
        headers: { Authorization: `Bearer ${conn.token}` },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message ?? `HTTP ${res.status}`);
      }
      saveBlob(await res.blob(), filenameFrom(res.headers.get("Content-Disposition")));
    } catch (err: unknown) {
      toast.add({ title: err instanceof Error ? err.message : t("common.error"), variant: "error" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0 space-y-0.5">
        <div className="text-sm font-medium text-kumo-default">{t("settings.export_db")}</div>
        <Text variant="secondary" size="xs" as="p">
          {t("settings.export_hint")}
        </Text>
      </div>
      <Button
        variant="outline"
        size="sm"
        icon={<DownloadSimpleIcon />}
        loading={busy}
        onClick={() => void download()}
      >
        {t("settings.download")}
      </Button>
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
        <FilePicker accept=".db" file={file} onSelect={setFile} size="sm" />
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

/** Same shape as the backend's own name, for when CORS hides the header. */
function stampedFilename(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `busuanzi-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}.db`;
}

function filenameFrom(disposition: string | null): string {
  const match = /filename="?([^";]+)"?/i.exec(disposition ?? "");
  return match?.[1] ?? stampedFilename(new Date());
}

function saveBlob(blob: Blob, filename: string) {
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 1000);
}
