import { Button } from "@cloudflare/kumo/components/button";
import { Input } from "@cloudflare/kumo/components/input";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { Text } from "@cloudflare/kumo/components/text";
import { useKumoToastManager } from "@cloudflare/kumo/components/toast";
import { CheckIcon, CopyIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { useLocale, useT } from "~/lib/i18n";
import { embedStrings } from "~/lib/strings/embed";
import {
  buildSnippet,
  checkTarget,
  counterBase,
  type Mode,
  modes,
  type Observation,
  observePage,
} from "./embed";

type Props = {
  baseUrl: string;
  siteKey: string;
  allowedOrigin?: string | null;
};

export function EmbedSnippetCard(props: Props) {
  // Switching connections, sites or policies invalidates both the target and any pending reads.
  return <Wizard key={JSON.stringify([props.baseUrl, props.siteKey, props.allowedOrigin])} {...props} />;
}

function Wizard({ baseUrl, siteKey, allowedOrigin }: Props) {
  const t = useT();
  const text = embedStrings[useLocale()];
  const toast = useKumoToastManager();
  const base = counterBase(baseUrl);
  const allowed = allowedOrigin && counterBase(allowedOrigin);
  const origin = allowed ? new URL(allowed).origin : null;
  const [url, setUrl] = useState(() => (origin ? `${origin}/` : `https://${siteKey}/`));
  const [mode, setMode] = useState<Mode>("script");
  const [copied, setCopied] = useState(false);
  const [state, setState] = useState<Observation | null>(null);
  const active = useRef<AbortController | null>(null);
  const target = checkTarget(url, siteKey, allowedOrigin);
  const page = "page" in target ? target.page : null;
  const running = state?.status === "reading" || state?.status === "waiting";
  const code = base && (page || mode !== "curl") ? buildSnippet(mode, base, page ?? "") : "";

  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(id);
  }, [copied]);

  function stop() {
    active.current?.abort();
    setState(null);
  }

  function start() {
    if (!base || !page) return;
    active.current?.abort();
    active.current = new AbortController();
    setState({ status: "reading" });
    void observePage(base, page, active.current.signal, setState);
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      toast.add({ title: t("common.error"), variant: "error" });
    }
  }

  return (
    <LayerCard className="flex flex-col gap-5 p-5">
      <Text variant="heading" as="h2">
        {text.title}
      </Text>
      <div className="space-y-2">
        <h3 className="text-sm font-medium text-kumo-strong">{text.target}</h3>
        <Text variant="secondary" size="xs" as="p">
          {text.privacy}
        </Text>
        <Input
          type="url"
          aria-label={text.target}
          autoComplete="off"
          value={url}
          onChange={(event) => {
            stop();
            setCopied(false);
            setUrl(event.target.value);
          }}
        />
        <p className="break-all text-xs text-kumo-subtle" aria-live="polite">
          {"error" in target ? text[target.error] : origin ? text.matches : text.unrestricted}
          {origin && ` · ${origin}`}
        </p>
      </div>

      <div className="min-w-0 space-y-2">
        <h3 className="text-sm font-medium text-kumo-strong">{text.install}</h3>
        <Text variant="secondary" size="xs" as="p">
          {base ? text.installHint : text.badBase}
        </Text>
        <div className="flex flex-wrap items-center gap-1">
          {modes.map((id) => (
            <Button
              key={id}
              size="sm"
              variant={mode === id ? "secondary" : "ghost"}
              aria-pressed={mode === id}
              onClick={() => {
                setMode(id);
                setCopied(false);
              }}
            >
              {text.modes[id]}
            </Button>
          ))}
          <Button
            size="sm"
            variant="outline"
            icon={copied ? <CheckIcon /> : <CopyIcon />}
            disabled={!code}
            onClick={() => void copyCode()}
          >
            {copied ? t("site.embed_copied") : t("site.embed_copy")}
          </Button>
        </div>
        {code && (
          <pre className="overflow-x-auto rounded-md bg-kumo-tint p-3.5 font-mono text-xs leading-relaxed text-kumo-default ring ring-kumo-line">
            <code>{code}</code>
          </pre>
        )}
        <p className="text-xs text-kumo-subtle">{text.hints[mode]}</p>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-medium text-kumo-strong">{text.verify}</h3>
        <Text variant="secondary" size="xs" as="p">
          {text.readOnly}
        </Text>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            disabled={!base || !page}
            variant={running ? "outline" : "primary"}
            onClick={running ? stop : start}
          >
            {running ? text.stop : text.start}
          </Button>
          <code className="break-all text-xs text-kumo-default">{page}</code>
        </div>
        <div role="status" className="text-sm text-kumo-strong">
          {state && "baseline" in state && (
            <strong className="mr-2 tabular-nums">
              page_pv: {state.baseline} → {state.current}
            </strong>
          )}
          {state && text[state.status]}
        </div>
        <Text variant="secondary" size="xs" as="p">
          {text.caveat}
        </Text>
      </div>
    </LayerCard>
  );
}
