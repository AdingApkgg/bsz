import { Banner } from "@cloudflare/kumo/components/banner";
import { Button } from "@cloudflare/kumo/components/button";
import { Input } from "@cloudflare/kumo/components/input";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { SkeletonLine } from "@cloudflare/kumo/components/loader";
import { Switch } from "@cloudflare/kumo/components/switch";
import { Text } from "@cloudflare/kumo/components/text";
import { useKumoToastManager } from "@cloudflare/kumo/components/toast";
import { FileCsvIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { AnalyticsReport } from "~/components/AnalyticsReport";
import {
  type AnalyticsData,
  analyticsPath,
  type DateRange,
  fullDays,
  statsDay,
  validRange,
} from "~/lib/analytics";
import { adminUrl, api, systemInfo } from "~/lib/api";
import { activeConnection } from "~/lib/connections";
import { useT } from "~/lib/i18n";

// Keep all-pages queries on demand, independent of the live dashboard's refresh timer.
export function AnalyticsRange({ siteKey }: { siteKey?: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <LayerCard className="min-w-0 px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Text as="h2" variant="heading">
            {t("analytics.title")}
          </Text>
          <p className="mt-1 text-xs text-kumo-subtle">{t("analytics.hint")}</p>
        </div>
        <Button variant="secondary" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
          {t(open ? "analytics.close" : "analytics.open")}
        </Button>
      </div>
      {open && <RangeQuery siteKey={siteKey} />}
    </LayerCard>
  );
}

function RangeQuery({ siteKey }: { siteKey?: string }) {
  const t = useT();
  const [today, setToday] = useState("");
  const [draft, setDraft] = useState<DateRange>({ from: "", to: "" });
  const [range, setRange] = useState<DateRange | null>(null);
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [failed, setFailed] = useState(false);
  const [compare, setCompare] = useState(true);
  const [retry, setRetry] = useState(0);
  const valid = validRange(draft, today);

  function apply(next: DateRange) {
    setDraft(next);
    setRange({ ...next });
    setData(null);
    setFailed(false);
  }

  useEffect(() => {
    let cancelled = false;
    systemInfo()
      .then((info) => {
        if (cancelled) return;
        const day = statsDay(info.now, info.stats_tz);
        setToday(day);
        apply(fullDays(day, 30));
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [retry]);

  useEffect(() => {
    if (!range) return;
    let cancelled = false;
    api
      .get<AnalyticsData>(analyticsPath(range, siteKey))
      .then(({ success, data }) => {
        if (cancelled) return;
        if (
          !success ||
          !data ||
          data.from !== range.from ||
          data.to !== range.to ||
          !Array.isArray(data.daily) ||
          !Array.isArray(data.previous) ||
          !Array.isArray(data.pages)
        ) {
          setFailed(true);
          return;
        }
        setData(data);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [range, siteKey]);

  return (
    <div className="mt-4 flex min-w-0 flex-col gap-4">
      {today && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {([7, 30] as const).map((days) => {
              const preset = fullDays(today, days);
              const selected = preset.from === draft.from && preset.to === draft.to;
              return (
                <Button
                  key={days}
                  size="sm"
                  variant={selected ? "secondary" : "ghost"}
                  aria-pressed={selected}
                  onClick={() => apply(preset)}
                >
                  {t("analytics.days", { days })}
                </Button>
              );
            })}
            <Switch label={t("analytics.compare")} checked={compare} onCheckedChange={setCompare} />
          </div>
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (valid) apply(draft);
            }}
          >
            {(["from", "to"] as const).map((field) => (
              <Input
                key={field}
                type="date"
                required
                max={today}
                label={t(`analytics.${field}`)}
                value={draft[field]}
                onChange={(e) => setDraft({ ...draft, [field]: e.target.value })}
              />
            ))}
            <Button type="submit" variant="primary" disabled={!valid}>
              {t("analytics.apply")}
            </Button>
            {data && (
              <CsvButton
                siteKey={siteKey}
                range={data}
                disabled={draft.from !== data.from || draft.to !== data.to}
              />
            )}
          </form>
          {!valid && (
            <Text variant="error" as="p">
              {t("analytics.invalid")}
            </Text>
          )}
        </>
      )}
      {failed ? (
        <Banner
          variant="alert"
          title={t("analytics.unsupported")}
          action={
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                if (range) apply(range);
                else {
                  setFailed(false);
                  setRetry((n) => n + 1);
                }
              }}
            >
              {t("common.refresh")}
            </Button>
          }
        />
      ) : data ? (
        <AnalyticsReport
          key={`${data.from}:${data.to}`}
          data={data}
          aggregate={siteKey === undefined}
          today={today}
          compare={compare}
        />
      ) : (
        <SkeletonLine className="h-12 w-full" />
      )}
    </div>
  );
}

function CsvButton({ siteKey, range, disabled }: { siteKey?: string; range: DateRange; disabled: boolean }) {
  const t = useT();
  const toast = useKumoToastManager();
  const [busy, setBusy] = useState(false);
  async function download() {
    const connection = activeConnection();
    if (!connection?.token || busy) return;
    setBusy(true);
    try {
      const res = await fetch(adminUrl(analyticsPath(range, siteKey, true)), {
        headers: { Authorization: `Bearer ${connection.token}` },
      });
      if (!res.ok || !res.headers.get("content-type")?.startsWith("text/csv"))
        throw new Error("Expected CSV");
      const blob = await res.blob();
      if (connection !== activeConnection()) return;
      const link = document.createElement("a");
      const url = URL.createObjectURL(blob);
      link.href = url;
      link.download = `analytics-${range.from}-${range.to}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.add({ title: t("analytics.csv_error"), variant: "error" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button
      variant="outline"
      disabled={disabled}
      loading={busy}
      icon={<FileCsvIcon />}
      onClick={() => void download()}
      type="button"
    >
      {t("analytics.csv")}
    </Button>
  );
}
