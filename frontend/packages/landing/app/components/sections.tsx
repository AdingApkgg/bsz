import { Badge } from "@cloudflare/kumo/components/badge";
import { Banner } from "@cloudflare/kumo/components/banner";
import { cn } from "@cloudflare/kumo/utils";
import { type Locale, t } from "~/i18n";
import {
  EXAMPLE_CODE,
  GET_CODE,
  PUT_CODE,
  QUICKSTART_STEP1,
  QUICKSTART_STEP2,
  RESPONSE_CODE,
  SILENT,
  SPA_AUTO,
  SPA_MANUAL,
} from "~/snippets";
import { Code } from "./CodeBlock";
import { DocCard } from "./Section";

// Every documentation section of the page, top to bottom. All content is
// static per locale — strings come from the dictionary, code from snippets.

type FeaturesProps = { locale: Locale; delay: number };

export function Features({ locale, delay }: FeaturesProps) {
  return (
    <DocCard id="features" title={t("features_title", locale)} delay={delay}>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {t("features", locale).map((feature) => (
          <li
            key={feature}
            className="rounded-md bg-kumo-info-tint px-3 py-2 text-center text-sm font-medium text-kumo-strong"
          >
            {feature}
          </li>
        ))}
      </ul>
    </DocCard>
  );
}

// POST mutates and returns (green), GET only reads, PUT only writes.
const API_ROWS = [
  { method: "POST", path: "/api", label: "api_post", badge: "success" },
  { method: "GET", path: "/api", label: "api_get", badge: "info" },
  { method: "PUT", path: "/api", label: "api_put", badge: "warning" },
  { method: "GET", path: "/ping", label: "api_ping", badge: "info" },
] as const;

export function ApiSection({ locale, delay }: FeaturesProps) {
  return (
    <DocCard id="api" title={t("api_title", locale)} delay={delay}>
      <ul>
        {API_ROWS.map((row, index) => (
          <li
            key={`${row.method}-${row.path}`}
            className={cn(
              "flex items-center gap-3 py-2 text-sm",
              index > 0 && "border-t border-kumo-hairline",
            )}
          >
            <Badge variant={row.badge} className="w-16 justify-center">
              {row.method}
            </Badge>
            <code className="min-w-12 font-mono">{row.path}</code>
            <span className="truncate text-sm text-kumo-subtle">{t(row.label, locale)}</span>
          </li>
        ))}
      </ul>
      <Banner
        size="sm"
        description={
          <>
            <span className="block">
              <span className="font-medium">{t("api_header_hint", locale)}</span>
              {"："}
              {t("api_header_text", locale)}
            </span>
            <span className="block">
              <span className="font-medium">{t("api_cookie_hint", locale)}</span>
              {"："}
              {t("api_cookie_text", locale)}
            </span>
          </>
        }
      />
    </DocCard>
  );
}

const RESPONSE_FIELDS = [
  ["site_pv", "response_field_site_pv"],
  ["site_uv", "response_field_site_uv"],
  ["page_pv", "response_field_page_pv"],
] as const;

export function ResponseSection({ locale, delay }: FeaturesProps) {
  return (
    <DocCard
      id="response"
      title={t("response_title", locale)}
      hint={t("response_hint", locale)}
      delay={delay}
    >
      <Code lang="json" code={RESPONSE_CODE} />
      <ul className="flex flex-col gap-1 text-sm text-kumo-subtle">
        {RESPONSE_FIELDS.map(([field, label]) => (
          <li key={field}>
            <code className="font-mono text-kumo-strong">{field}</code>
            {" — "}
            {t(label, locale)}
          </li>
        ))}
      </ul>
    </DocCard>
  );
}

const QUICKSTART_STEPS = [
  ["quickstart_step1", "quickstart_step1_text", QUICKSTART_STEP1],
  ["quickstart_step2", "quickstart_step2_text", QUICKSTART_STEP2],
  ["quickstart_step3", "quickstart_step3_text", null],
] as const;

const VARIANTS = [
  ["silent_script", SILENT],
  ["spa_auto", SPA_AUTO],
  ["spa_manual", SPA_MANUAL],
] as const;

export function QuickStartSection({ locale, delay }: FeaturesProps) {
  return (
    <DocCard
      id="quickstart"
      title={t("quickstart_title", locale)}
      hint={t("quickstart_hint", locale)}
      delay={delay}
    >
      <ol className="flex flex-col gap-4">
        {QUICKSTART_STEPS.map(([label, hint, code], index) => (
          <li key={label} className="relative pl-9">
            <span className="absolute top-0 left-0 inline-flex size-6 items-center justify-center rounded-full bg-kumo-brand text-xs font-semibold text-white">
              {index + 1}
            </span>
            <h3 className="text-base font-medium text-kumo-strong">{t(label, locale)}</h3>
            <p className="my-2 text-sm text-kumo-subtle">{t(hint, locale)}</p>
            {code && <Code lang="html" code={code} />}
          </li>
        ))}
      </ol>
      <details className="text-sm text-kumo-subtle">
        <summary className="cursor-pointer font-medium text-kumo-strong">{t("variants", locale)}</summary>
        <p className="mt-3">{t("variants_hint", locale)}</p>
        {VARIANTS.map(([label, code]) => (
          <div key={label} className="mt-4 space-y-2">
            <p>{t(label, locale)}</p>
            <Code lang="html" code={code} />
          </div>
        ))}
      </details>
    </DocCard>
  );
}

type SnippetProps = { locale: Locale; delay: number };

// 完整示例 / 仅获取 / 静默上报 — one card each, title + one-liner + code.
type SnippetCardProps = { id: string; title: string; hint: string; code: string; delay: number };

function SnippetCard({ id, title, hint, code, delay }: SnippetCardProps) {
  return (
    <DocCard id={id} title={title} hint={hint} delay={delay}>
      <Code code={code} />
    </DocCard>
  );
}

export function ExampleSection({ locale, delay }: SnippetProps) {
  return (
    <SnippetCard
      id="example"
      title={t("example_title", locale)}
      hint={t("example_hint", locale)}
      code={EXAMPLE_CODE}
      delay={delay}
    />
  );
}

export function GetSection({ locale, delay }: SnippetProps) {
  return (
    <SnippetCard
      id="get"
      title={t("get_title", locale)}
      hint={t("get_hint", locale)}
      code={GET_CODE}
      delay={delay}
    />
  );
}

export function PutSection({ locale, delay }: SnippetProps) {
  return (
    <SnippetCard
      id="put"
      title={t("put_title", locale)}
      hint={t("put_hint", locale)}
      code={PUT_CODE}
      delay={delay}
    />
  );
}
