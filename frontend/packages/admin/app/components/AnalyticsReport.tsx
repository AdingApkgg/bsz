import { Button } from "@cloudflare/kumo/components/button";
import { Empty } from "@cloudflare/kumo/components/empty";
import { Table } from "@cloudflare/kumo/components/table";
import { Text } from "@cloudflare/kumo/components/text";
import { useMemo, useState } from "react";
import { AnalyticsChange } from "~/components/AnalyticsChange";
import { DailyTrendChart } from "~/components/charts/DailyTrendChart";
import { TablePager } from "~/components/ui/TablePager";
import {
  type AnalyticsData,
  hasAllDays,
  metrics,
  pageShare,
  RANKINGS,
  type Ranking,
  rankedPages,
} from "~/lib/analytics";
import type { DailyPoint } from "~/lib/api";
import { useT } from "~/lib/i18n";

function signed(n: number) {
  return `${n > 0 ? "+" : ""}${n.toLocaleString()}`;
}

export function AnalyticsReport({
  data,
  aggregate,
  today,
  compare,
}: {
  data: AnalyticsData;
  aggregate: boolean;
  today: string;
  compare: boolean;
}) {
  const t = useT();
  const [table, setTable] = useState(false);
  const complete = hasAllDays(data, data.daily);
  const comparing =
    compare && data.comparison_available && complete && data.previous.length === data.daily.length;
  const canChart = complete && data.daily.length > 1;
  const current = metrics(data.daily, data.page_pv);
  const previous = comparing ? metrics(data.previous, data.previous_page_pv) : null;
  const period = `${data.from} → ${data.to}`;
  const prior = `${data.previous_from} → ${data.previous_to}`;
  const uvLabel = aggregate ? t("overview.col_uv") : "UV";
  return (
    <>
      <div className="space-y-1 text-xs text-kumo-subtle">
        <div className="flex flex-wrap gap-x-4 gap-y-1 font-medium text-kumo-default tabular">
          <span>
            {t("analytics.current")}: {period}
          </span>
          {compare && (
            <span>
              {t("analytics.previous")}: {prior}
            </span>
          )}
          <span>UTC{data.stats_tz}</span>
        </div>
        {data.coverage_from && <p>{t("analytics.coverage", { day: data.coverage_from })}</p>}
        {data.to === today && <p className="font-medium text-kumo-default">{t("analytics.partial")}</p>}
        {!complete && <p className="font-medium text-kumo-default">{t("analytics.sparse")}</p>}
        {compare && !comparing && <p>{t("analytics.no_comparison")}</p>}
      </div>
      <div
        className={`grid grid-cols-2 gap-3 ${aggregate ? "lg:grid-cols-4" : "lg:grid-cols-3 xl:grid-cols-5"}`}
      >
        <Metric
          label={t("analytics.site_pv")}
          value={data.daily.length ? current.pv : null}
          previous={previous?.pv}
        />
        <Metric
          label={t(aggregate ? "analytics.aggregate_uv" : "site.daily_uv")}
          value={data.daily.length ? current.dailyUv : null}
          previous={previous?.dailyUv}
        />
        {!aggregate && (
          <Metric
            label={t("site.period_uv")}
            value={data.period_uv}
            previous={comparing ? data.previous_uv : undefined}
          />
        )}
        <Metric label={t("analytics.page_pv")} value={current.pagePv} previous={previous?.pagePv} />
        <Metric
          label={t("analytics.gap")}
          value={complete ? current.gap : null}
          previous={previous?.gap}
          gap
        />
      </div>
      <div className="space-y-1 text-xs text-kumo-subtle">
        <p>
          {t(aggregate ? "analytics.aggregate_hint" : "site.uv_hint")}{" "}
          {!aggregate && data.period_uv === null && t("site.no_coverage")}
        </p>
        <p>{t("analytics.gap_hint")}</p>
      </div>
      {data.daily.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Text as="h3" variant="heading">
              {t("overview.daily_trend")}
            </Text>
            {canChart &&
              ([false, true] as const).map((mode) => (
                <Button
                  key={String(mode)}
                  size="sm"
                  variant={mode === table ? "secondary" : "ghost"}
                  aria-pressed={mode === table}
                  onClick={() => setTable(mode)}
                >
                  {t(mode ? "overview.view_table" : "overview.view_chart")}
                </Button>
              ))}
          </div>
          <div className={`grid min-w-0 grid-cols-1 gap-4 ${comparing ? "lg:grid-cols-2" : ""}`}>
            <Trend
              points={data.daily}
              label={`${t("analytics.current")} · ${period}`}
              table={table || !canChart}
              uvLabel={uvLabel}
            />
            {comparing && (
              <Trend
                points={data.previous}
                label={`${t("analytics.previous")} · ${prior}`}
                table={table || !canChart}
                uvLabel={uvLabel}
              />
            )}
          </div>
        </>
      )}
      <PageRanking key={String(comparing)} data={data} comparing={comparing} aggregate={aggregate} />
    </>
  );
}

function Metric({
  label,
  value,
  previous,
  gap,
}: {
  label: string;
  value: number | null;
  previous?: number | null;
  gap?: boolean;
}) {
  const t = useT();
  return (
    <div className="min-w-0 space-y-1 rounded-lg border border-kumo-line p-3 text-xs text-kumo-subtle tabular [overflow-wrap:anywhere]">
      <div>{label}</div>
      <div className="text-lg font-semibold text-kumo-strong">
        {value === null ? "—" : gap ? signed(value) : value.toLocaleString()}
      </div>
      {previous !== undefined && (
        <>
          {(gap || previous !== 0 || value === null) && (
            <div>
              {t("analytics.previous")}: {previous?.toLocaleString() ?? "—"}
            </div>
          )}
          {!gap && value !== null && <AnalyticsChange value={value} previous={previous} />}
        </>
      )}
    </div>
  );
}

function Trend({
  points,
  label,
  table,
  uvLabel,
}: {
  points: DailyPoint[];
  label: string;
  table: boolean;
  uvLabel: string;
}) {
  const t = useT();
  return (
    <div className="min-w-0 space-y-2">
      <p className="text-xs text-kumo-subtle tabular">
        {label} · PV / {uvLabel}
      </p>
      {!table ? (
        <DailyTrendChart points={points} label={label} />
      ) : (
        <div className="max-h-64 overflow-auto rounded-md border border-kumo-line">
          <Table>
            <Table.Header className="sticky top-0 z-10 bg-kumo-base">
              <Table.Row>
                <Table.Head>{t("overview.col_day")}</Table.Head>
                <Table.Head className="text-right">PV</Table.Head>
                <Table.Head className="text-right">{uvLabel}</Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {[...points].reverse().map((p) => (
                <Table.Row key={p.day}>
                  <Table.Cell className="whitespace-nowrap tabular">{p.day}</Table.Cell>
                  <Table.Cell className="text-right tabular">{p.pv.toLocaleString()}</Table.Cell>
                  <Table.Cell className="text-right tabular">{p.uv.toLocaleString()}</Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        </div>
      )}
    </div>
  );
}

const PER_PAGE = 10;
function PageRanking({
  data,
  aggregate,
  comparing,
}: {
  data: AnalyticsData;
  aggregate: boolean;
  comparing: boolean;
}) {
  const t = useT();
  const [ranking, setRanking] = useState<Ranking>("popular");
  const [page, setPage] = useState(1);
  const pages = useMemo(() => rankedPages(data.pages, ranking), [data.pages, ranking]);
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Text as="h3" variant="heading">
          {t("analytics.ranking")}
        </Text>
        {RANKINGS.map(
          (mode) =>
            (mode === "popular" || comparing) && (
              <Button
                key={mode}
                size="sm"
                variant={ranking === mode ? "secondary" : "ghost"}
                aria-pressed={ranking === mode}
                onClick={() => {
                  setRanking(mode);
                  setPage(1);
                }}
              >
                {t(`analytics.${mode}`)}
              </Button>
            ),
        )}
      </div>
      {ranking === "new" && <p className="text-xs text-kumo-subtle">{t("analytics.new_hint")}</p>}
      {!pages.length ? (
        <Empty size="sm" title={t("analytics.empty")} />
      ) : (
        <div className="overflow-x-auto rounded-md border border-kumo-line">
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.Head>{t("site.col_path")}</Table.Head>
                <Table.Head className="text-right">PV</Table.Head>
                <Table.Head className="text-right">{t("analytics.share")}</Table.Head>
                {comparing && <Table.Head className="text-right">{t("analytics.previous")} PV</Table.Head>}
                {comparing && <Table.Head className="text-right">{t("analytics.delta")}</Table.Head>}
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {pages.slice((page - 1) * PER_PAGE, page * PER_PAGE).map((row) => (
                <Table.Row key={row.page_key}>
                  <Table.Cell
                    className="min-w-36 max-w-sm whitespace-normal font-mono text-xs [overflow-wrap:anywhere]"
                    title={row.page_key}
                  >
                    {aggregate ? row.page_key : row.path || row.page_key}
                  </Table.Cell>
                  <Table.Cell className="text-right tabular">{row.pv.toLocaleString()}</Table.Cell>
                  <Table.Cell className="text-right tabular">{pageShare(row.pv, data.page_pv)}</Table.Cell>
                  {comparing && (
                    <Table.Cell className="text-right tabular">{row.previous_pv.toLocaleString()}</Table.Cell>
                  )}
                  {comparing && <Table.Cell className="text-right tabular">{signed(row.delta)}</Table.Cell>}
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
          {pages.length > PER_PAGE && (
            <TablePager page={page} totalPages={Math.ceil(pages.length / PER_PAGE)} onPageChange={setPage}>
              {t("site.pages")}: {pages.length.toLocaleString()}
            </TablePager>
          )}
        </div>
      )}
    </div>
  );
}
