import { Button } from "@cloudflare/kumo/components/button";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { Loader } from "@cloudflare/kumo/components/loader";
import { Table } from "@cloudflare/kumo/components/table";
import { useEffect, useState } from "react";
import type { MetaDescriptor } from "react-router";
import { DailyTrendChart } from "~/components/charts/DailyTrendChart";
import type { Locale } from "~/lib/i18n";
import { fetchReport, fragmentToken, type Report } from "~/lib/report";
import { sharingStrings } from "~/lib/strings/sharing";

export function meta(): MetaDescriptor[] {
  return [
    { title: "Busuanzi" },
    { name: "robots", content: "noindex, nofollow" },
    { name: "referrer", content: "no-referrer" },
  ];
}

const languages = { zh: "中文", en: "English", ja: "日本語" };

function browserLocale(): Locale {
  const lang = navigator.language.split("-")[0];
  return lang === "zh" || lang === "ja" ? lang : "en";
}

export default function ShareRoute() {
  const [locale, setLocale] = useState(browserLocale);
  const t = sharingStrings[locale];
  const [days, setDays] = useState(30);
  const [access, setAccess] = useState(() => ({ token: fragmentToken(window.location.hash), revision: 0 }));

  useEffect(() => {
    // Keep the credential in this page only, not in history or a copied address.
    function scrub() {
      window.history.replaceState(window.history.state, "", window.location.pathname);
    }
    function change() {
      const token = fragmentToken(window.location.hash);
      scrub();
      setAccess((prev) => ({ token, revision: prev.revision + 1 }));
    }
    scrub();
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);

  return (
    <main className="page space-y-5" lang={locale}>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-kumo-strong">Busuanzi · {t.report}</h1>
        <div className="flex gap-1">
          {(["zh", "en", "ja"] as const).map((lang) => (
            <Button
              key={lang}
              size="sm"
              variant={locale === lang ? "secondary" : "ghost"}
              aria-pressed={locale === lang}
              onClick={() => setLocale(lang)}
            >
              {languages[lang]}
            </Button>
          ))}
        </div>
      </header>
      {access.token ? (
        <>
          <p className="text-sm text-kumo-subtle">{t.reportNote}</p>
          <div className="flex flex-wrap gap-1">
            {[7, 30, 90].map((n) => (
              <Button
                key={n}
                size="sm"
                variant={days === n ? "secondary" : "ghost"}
                aria-pressed={days === n}
                onClick={() => setDays(n)}
              >
                {n}
                {t.dayUnit}
              </Button>
            ))}
          </div>
          <ReportView key={`${access.revision}:${days}`} token={access.token} days={days} locale={locale} />
        </>
      ) : (
        <p role="alert" className="text-kumo-danger">
          {t.unavailable}
        </p>
      )}
    </main>
  );
}

function ReportView({ token, days, locale }: { token: string; days: number; locale: Locale }) {
  const t = sharingStrings[locale];
  const [result, setResult] = useState<Report | "error" | null>(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    fetchReport(token, days, signal).then(
      (data) => {
        if (!signal.aborted) setResult(data);
      },
      () => {
        if (!signal.aborted) setResult("error");
      },
    );
    return () => controller.abort();
  }, [token, days, refresh]);

  if (!result) return <Loader aria-label={t.loading} />;
  if (result === "error") {
    return (
      <div className="space-y-3">
        <p role="alert" className="text-kumo-danger">
          {t.unavailable}
        </p>
        <Button
          variant="secondary"
          onClick={() => {
            setResult(null);
            setRefresh(refresh + 1);
          }}
        >
          {t.refresh}
        </Button>
      </div>
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="min-w-0 break-all font-mono text-lg text-kumo-strong">{result.site_key}</h2>
        <p className="text-sm text-kumo-subtle">
          {t.timezone}: {result.stats_tz}
        </p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {(["pv", "uv"] as const).map((key) => (
          <LayerCard key={key} className="space-y-1 px-5 py-4">
            <p className="text-sm text-kumo-subtle">{t[key]}</p>
            <p className="break-all text-2xl font-semibold text-kumo-strong tabular">
              {result[key].toLocaleString(locale)}
            </p>
          </LayerCard>
        ))}
      </div>
      <LayerCard className="space-y-4 p-5">
        <h2 className="font-semibold text-kumo-strong">{t.trend}</h2>
        {result.daily.length === 0 ? (
          <p className="text-kumo-subtle">{t.noData}</p>
        ) : (
          <>
            <DailyTrendChart points={result.daily} label={t.trend} />
            <div className="max-h-80 overflow-auto rounded-md ring ring-kumo-line">
              <Table>
                <Table.Header className="sticky top-0 z-10 bg-kumo-base">
                  <Table.Row>
                    <Table.Head>{t.day}</Table.Head>
                    <Table.Head className="text-right">PV</Table.Head>
                    <Table.Head className="text-right">UV</Table.Head>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {result.daily
                    .slice()
                    .reverse()
                    .map((point) => (
                      <Table.Row key={point.day}>
                        <Table.Cell className="font-mono text-xs">{point.day}</Table.Cell>
                        <Table.Cell className="text-right tabular">
                          {point.pv.toLocaleString(locale)}
                        </Table.Cell>
                        <Table.Cell className="text-right tabular">
                          {point.uv.toLocaleString(locale)}
                        </Table.Cell>
                      </Table.Row>
                    ))}
                </Table.Body>
              </Table>
            </div>
          </>
        )}
      </LayerCard>
    </>
  );
}
