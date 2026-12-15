import { Button } from "@cloudflare/kumo/components/button";
import { Input } from "@cloudflare/kumo/components/input";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { Text } from "@cloudflare/kumo/components/text";
import { useEffect, useState } from "react";
import { useHref } from "react-router";
import { api } from "~/lib/api";
import { useActiveConnection } from "~/lib/connections";
import {
  type Grant,
  type GrantKind,
  grantDays,
  grantListPath,
  type IssuedGrant,
  shareUrl,
} from "~/lib/grants";
import { useLocale } from "~/lib/i18n";
import { sharingStrings } from "~/lib/strings/sharing";

export function Sharing({ siteKey }: { siteKey: string }) {
  const connection = useActiveConnection();
  // Also reset on credential rotation, without putting credentials in React keys.
  const [scope, setScope] = useState({ connection, siteKey, revision: 0 });
  if (scope.connection !== connection || scope.siteKey !== siteKey) {
    setScope({ connection, siteKey, revision: scope.revision + 1 });
  }
  if (!connection?.token || !siteKey) return null;
  return <GrantManager key={scope.revision} siteKey={siteKey} baseUrl={connection.baseUrl} />;
}

function GrantManager({ siteKey, baseUrl }: { siteKey: string; baseUrl: string }) {
  const locale = useLocale();
  const t = sharingStrings[locale];
  const sharePath = useHref("/share");
  const [kind, setKind] = useState<GrantKind>("share");
  const [validity, setValidity] = useState("30");
  const [issued, setIssued] = useState<IssuedGrant | null>(null);
  const [rows, setRows] = useState<Grant[] | "error" | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [confirm, setConfirm] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const days = grantDays(validity);

  useEffect(() => {
    let current = true;
    setRows(null);
    api.get<Grant[]>(grantListPath(siteKey)).then(
      ({ success, data }) => {
        if (!current) return;
        setRows(success && Array.isArray(data) ? data.filter((row) => row.site_key === siteKey) : "error");
      },
      () => {
        if (current) setRows("error");
      },
    );
    return () => {
      current = false;
    };
  }, [siteKey, refresh]);

  function reset() {
    setIssued(null);
    setConfirm(null);
    setFailed(false);
  }

  async function mutate(revokeId?: number) {
    if (busy || (revokeId === undefined && days === null)) return;
    reset();
    setBusy(true);
    try {
      if (revokeId !== undefined) {
        const result = await api.delete(`/grants?id=${revokeId}`);
        if (!result.success) throw new Error("Revoke failed");
      } else {
        const result = await api.post<IssuedGrant>("/grants", { site_key: siteKey, kind, days });
        if (!result.success || !result.data?.token) throw new Error("Create failed");
        setIssued(result.data);
      }
      setRefresh((value) => value + 1);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const link =
    issued && kind === "share" ? shareUrl(baseUrl, window.location.origin, sharePath, issued.token) : null;

  return (
    <LayerCard className="flex min-w-0 flex-col gap-4 p-5">
      <div className="space-y-1">
        <Text variant="heading" as="h2">
          {t.title}
        </Text>
        <p className="text-sm text-kumo-subtle">{t.scope}</p>
        <p className="text-sm text-kumo-default">{t.warning}</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-wrap gap-1">
          {(["share", "read"] as const).map((option) => (
            <Button
              key={option}
              size="sm"
              disabled={busy}
              aria-pressed={kind === option}
              variant={kind === option ? "secondary" : "ghost"}
              onClick={() => {
                if (option !== kind) {
                  reset();
                  setKind(option);
                }
              }}
            >
              {t[option]}
            </Button>
          ))}
        </div>
        <Input
          label={t.days}
          type="text"
          autoComplete="off"
          inputMode="numeric"
          value={validity}
          disabled={busy}
          aria-invalid={days === null}
          onChange={(event) => {
            reset();
            setValidity(event.target.value);
          }}
        />
        <Button variant="primary" disabled={busy || days === null} onClick={() => void mutate()}>
          {t.create}
        </Button>
      </div>
      {kind === "read" && (
        <div className="space-y-2 text-xs text-kumo-subtle">
          <p>{t.api}</p>
          <pre className="overflow-x-auto rounded-md bg-kumo-tint p-3 text-kumo-default">
            <code>
              {"Authorization: Bearer TOKEN\nGET /api/report?days=30\nGET /api/report/pages?limit=20"}
            </code>
          </pre>
        </div>
      )}
      {failed && (
        <p role="alert" className="text-sm text-kumo-danger">
          {t.mutationError}
        </p>
      )}
      {issued && (
        <div className="space-y-2 rounded-md bg-kumo-tint p-3 text-sm ring ring-kumo-line">
          <p>
            #{issued.id} · {t.expires}: {new Date(issued.expires_at).toLocaleString(locale)}
          </p>
          {kind === "share" && !link && (
            <p>
              {t.manual} <code>{sharePath}#TOKEN</code>
            </p>
          )}
          <p className="font-medium">{t.once}</p>
          <Secret value={link ?? issued.token} hide={() => setIssued(null)} />
        </div>
      )}
      <div className="flex items-center justify-between gap-2 border-t border-kumo-line pt-3">
        <span className="text-sm text-kumo-subtle" role="status">
          {rows === null ? t.loading : rows === "error" ? t.listError : rows.length === 0 ? t.empty : null}
        </span>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || rows === null}
          onClick={() => {
            reset();
            setRefresh((value) => value + 1);
          }}
        >
          {t.refresh}
        </Button>
      </div>
      {Array.isArray(rows) &&
        rows.map((row) => (
          <div
            key={row.id}
            className="flex flex-wrap items-center justify-between gap-2 border-t border-kumo-line pt-3"
          >
            <div className="space-y-1">
              <p className="text-sm font-medium">
                #{row.id} · {t[row.kind]} {Date.parse(row.expires_at) <= Date.now() && `· ${t.expired}`}
              </p>
              <p className="text-xs text-kumo-subtle">
                {t.created}: {new Date(row.created_at).toLocaleString(locale)} · {t.expires}:{" "}
                {new Date(row.expires_at).toLocaleString(locale)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {confirm === row.id && (
                <>
                  <span className="text-sm text-kumo-danger">{t.confirm}</span>
                  <Button size="sm" variant="secondary" onClick={() => setConfirm(null)}>
                    {t.cancel}
                  </Button>
                </>
              )}
              <Button
                size="sm"
                variant={confirm === row.id ? "destructive" : "outline"}
                disabled={busy}
                onClick={() => {
                  if (confirm === row.id) void mutate(row.id);
                  else {
                    reset();
                    setConfirm(row.id);
                  }
                }}
              >
                {t.revoke}
              </Button>
            </div>
          </div>
        ))}
    </LayerCard>
  );
}

function Secret({ value, hide }: { value: string; hide: () => void }) {
  const t = sharingStrings[useLocale()];
  const [feedback, setFeedback] = useState<"copied" | "copyError" | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback("copied");
    } catch {
      setFeedback("copyError");
    }
  }
  return (
    <>
      <code className="block select-all break-all rounded-md bg-kumo-base p-3 text-xs">{value}</code>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" onClick={() => void copy()}>
          {t.copy}
        </Button>
        <Button size="sm" variant="ghost" onClick={hide}>
          {t.hide}
        </Button>
        <span role="status">{feedback && t[feedback]}</span>
      </div>
    </>
  );
}
