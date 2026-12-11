import { Banner } from "@cloudflare/kumo/components/banner";
import { Button } from "@cloudflare/kumo/components/button";
import { Input } from "@cloudflare/kumo/components/input";
import { LayerDialog } from "@cloudflare/kumo/components/layer-dialog";
import { Text } from "@cloudflare/kumo/components/text";
import { useKumoToastManager } from "@cloudflare/kumo/components/toast";
import { CheckCircleIcon, TrashIcon, XCircleIcon } from "@phosphor-icons/react";
import { type FormEvent, useState } from "react";
import {
  addConnection,
  type Connection,
  deleteConnection,
  testConnection,
  updateConnection,
  verifyToken,
} from "~/lib/connections";
import { useT } from "~/lib/i18n";

const FORM_ID = "connection-form";

type Props = {
  open: boolean;
  /** Connection being edited, or null to add a new one. */
  connection: Connection | null;
  onOpenChange: (open: boolean) => void;
};

export function ConnectionDialog({ open, connection, onOpenChange }: Props) {
  return (
    <LayerDialog.Root open={open} onOpenChange={onOpenChange}>
      {/* Keyed by connection so field state resets when the dialog is reused for another target. */}
      <ConnectionEditor
        key={connection?.id ?? "new"}
        connection={connection}
        onDone={() => onOpenChange(false)}
      />
    </LayerDialog.Root>
  );
}

type TestResult = { ok: boolean; message: string };

// LayerDialog.Content only accepts Title / Description / Body / Actions as *direct* children
// (fragments are not traversed), so the slots are assembled here rather than in a nested form.
function ConnectionEditor({ connection, onDone }: { connection: Connection | null; onDone: () => void }) {
  const t = useT();
  const toast = useKumoToastManager();
  const [name, setName] = useState(connection?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(connection?.baseUrl ?? "");
  const [token, setToken] = useState(connection?.token ?? "");
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<TestResult | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function runTest() {
    const url = baseUrl.trim();
    if (!url || busy) return;
    setBusy(true);
    try {
      const ping = await testConnection({ baseUrl: url });
      if (!ping.ok) {
        setTest(ping);
        return;
      }
      setTest(token.trim() ? await verifyToken({ baseUrl: url, token: token.trim() }) : ping);
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    const url = baseUrl.trim();
    if (!url) {
      toast.add({ title: t("common.url_required"), variant: "error" });
      return;
    }
    let label = name.trim();
    if (!label) {
      try {
        label = new URL(url).host || url;
      } catch {
        label = url;
      }
    }
    const next = { name: label, baseUrl: url, token: token.trim() };
    if (connection) updateConnection(connection.id, next);
    else addConnection(next);
    toast.add({ title: t("common.success"), variant: "success" });
    onDone();
  }

  function remove() {
    if (!connection) return;
    deleteConnection(connection.id);
    toast.add({ title: t("common.success"), variant: "success" });
    onDone();
  }

  return (
    <LayerDialog.Content size="sm">
      <LayerDialog.Title>{connection ? connection.name : t("top.add_connection")}</LayerDialog.Title>
      <LayerDialog.Description>{t("welcome.no_conn_body")}</LayerDialog.Description>
      <LayerDialog.Body>
        <form id={FORM_ID} onSubmit={save} className="flex flex-col gap-3">
          <Input
            label={t("conn.name")}
            placeholder="Production"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Input
            label={t("conn.base_url")}
            placeholder="https://bsz.example.com"
            type="url"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
          />
          <Input
            label={`${t("conn.token")} ${t("conn.token_optional")}`}
            type="password"
            placeholder="ADMIN_TOKEN"
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />

          <div className="flex justify-end pt-1">
            <Button
              variant="outline"
              type="button"
              disabled={busy || !baseUrl.trim()}
              onClick={() => void runTest()}
            >
              {busy ? t("common.loading") : t("conn.test")}
            </Button>
          </div>

          {test && (
            <Banner
              variant={test.ok ? "default" : "error"}
              size="sm"
              icon={test.ok ? <CheckCircleIcon /> : <XCircleIcon />}
              description={test.message}
            />
          )}

          {connection && (
            <>
              <LayerDialog.Separator className="border-kumo-line" />
              {confirmDelete ? (
                <div className="flex flex-col gap-2">
                  <Text variant="error" size="sm" as="p">
                    {t("conn.delete_confirm", { name: connection.name })}
                  </Text>
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                      {t("common.cancel")}
                    </Button>
                    <Button type="button" variant="destructive" size="sm" disabled={busy} onClick={remove}>
                      {t("common.delete")}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3">
                  <Text variant="secondary" size="sm" as="p">
                    {t("conn.delete_hint")}
                  </Text>
                  <Button
                    type="button"
                    variant="secondary-destructive"
                    size="sm"
                    icon={<TrashIcon />}
                    disabled={busy}
                    onClick={() => setConfirmDelete(true)}
                  >
                    {t("conn.delete")}
                  </Button>
                </div>
              )}
            </>
          )}
        </form>
      </LayerDialog.Body>
      <LayerDialog.Actions dismissLabel={t("common.cancel")}>
        <LayerDialog.Action form={FORM_ID} type="submit" loading={busy} disabled={!baseUrl.trim()}>
          {t("common.save")}
        </LayerDialog.Action>
      </LayerDialog.Actions>
    </LayerDialog.Content>
  );
}
