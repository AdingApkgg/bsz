import { Button } from "@cloudflare/kumo/components/button";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { Text } from "@cloudflare/kumo/components/text";
import { useKumoToastManager } from "@cloudflare/kumo/components/toast";
import { CheckIcon, CopyIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useT } from "~/lib/i18n";

type Tab = "html" | "js" | "curl";

const TABS: readonly { id: Tab; label: string }[] = [
  { id: "html", label: "HTML" },
  { id: "js", label: "JavaScript" },
  { id: "curl", label: "curl" },
];

type Props = {
  baseUrl: string;
  siteKey: string;
  allowedOrigin?: string | null;
};

function buildSnippet(tab: Tab, baseUrl: string, siteKey: string, allowedOrigin?: string | null): string {
  const api = `${baseUrl.replace(/\/+$/, "")}/api`;
  const origin = allowedOrigin?.trim() || "";

  if (tab === "html") {
    return `<span id="bsz_site_pv">-</span> / <span id="bsz_site_uv">-</span> / <span id="bsz_page_pv">-</span>
<script>
fetch(${JSON.stringify(api)}, {
  method: "POST",
  credentials: "include",
  headers: { "x-bsz-referer": location.href }
})
  .then((r) => r.json())
  .then(({ success, data }) => {
    if (!success) return;
    document.getElementById("bsz_site_pv").textContent = data.site_pv;
    document.getElementById("bsz_site_uv").textContent = data.site_uv;
    document.getElementById("bsz_page_pv").textContent = data.page_pv;
  });
</script>`;
  }

  if (tab === "js") {
    return `// Count a visit (POST)
const res = await fetch(${JSON.stringify(api)}, {
  method: "POST",
  credentials: "include",
  headers: { "x-bsz-referer": location.href },
});
const { success, data } = await res.json();
// data: { site_pv, site_uv, page_pv }

// Read counts without incrementing (GET)
const snapshot = await fetch(${JSON.stringify(api)}, {
  headers: { "x-bsz-referer": "https://${siteKey}/" },
}).then((r) => r.json());`;
  }

  const originLine = origin ? ` \\\n  -H "Origin: ${origin}"` : "";
  return `curl -sS -X POST "${api}" \\
  -H "x-bsz-referer: https://${siteKey}/"${originLine}`;
}

export function EmbedSnippetCard({ baseUrl, siteKey, allowedOrigin }: Props) {
  const t = useT();
  const toast = useKumoToastManager();
  const [tab, setTab] = useState<Tab>("html");
  const [copied, setCopied] = useState(false);

  const code = buildSnippet(tab, baseUrl, siteKey, allowedOrigin);

  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(id);
  }, [copied]);

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      toast.add({ title: t("common.error"), variant: "error" });
    }
  }

  return (
    <LayerCard className="flex flex-col gap-3 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <Text variant="heading" as="h2">
            {t("site.embed_title")}
          </Text>
          <Text variant="secondary" size="xs" as="p">
            {t("site.embed_hint")}
          </Text>
        </div>
        <div className="flex items-center gap-1">
          {TABS.map((item) => (
            <Button
              key={item.id}
              size="sm"
              variant={tab === item.id ? "secondary" : "ghost"}
              onClick={() => {
                setTab(item.id);
                setCopied(false);
              }}
            >
              {item.label}
            </Button>
          ))}
          <Button
            size="sm"
            variant="outline"
            icon={copied ? <CheckIcon /> : <CopyIcon />}
            onClick={() => void copyCode()}
          >
            {copied ? t("site.embed_copied") : t("site.embed_copy")}
          </Button>
        </div>
      </div>

      <pre className="overflow-x-auto rounded-md bg-kumo-tint p-3.5 font-mono text-xs leading-relaxed text-kumo-default ring ring-kumo-line">
        <code>{code}</code>
      </pre>

      {allowedOrigin && (
        <Text variant="secondary" size="xs" as="p">
          {t("site.embed_origin_note", { origin: allowedOrigin })}
        </Text>
      )}
    </LayerCard>
  );
}
