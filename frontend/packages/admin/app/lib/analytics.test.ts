import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type AnalyticsPage,
  analyticsPath,
  change,
  fullDays,
  hasAllDays,
  metrics,
  pageShare,
  rankedPages,
  statsDay,
  validRange,
  windowStats,
} from "./analytics";

test("server time and signed, fractional stats offset determine today, not browser time", () => {
  assert.equal(statsDay("2026-12-31T18:30:00Z", "+05:30"), "2027-01-01");
  assert.equal(statsDay("2026-01-01T00:15:00Z", "-00:30"), "2025-12-31");
  assert.throws(() => statsDay("2026-01-01T00:15:00Z", "invalid"));
});

test("presets end yesterday even across leap day and year boundaries", () => {
  assert.deepEqual(fullDays("2024-03-01", 7), { from: "2024-02-23", to: "2024-02-29" });
  assert.deepEqual(fullDays("2025-01-02", 30), { from: "2024-12-03", to: "2025-01-01" });
});

test("inclusive 1–365 days, today allowed, impossible, future and reversed dates blocked", () => {
  const today = "2024-12-31";
  assert.ok(validRange({ from: today, to: today }, today));
  assert.ok(validRange({ from: "2024-01-02", to: today }, today));
  for (const from of ["", "2024-01-01", "2024-02-30", "2024-1-2", "2025-01-01"]) {
    assert.ok(!validRange({ from, to: today }, today));
  }
  assert.ok(!validRange({ from: today, to: "2025-01-01" }, today));
  assert.ok(!validRange({ from: today, to: "2024-12-30" }, today));
});

test("CSV uses the same applied range and encoded scope; overview omits site_key", () => {
  const range = fullDays("2024-03-01", 7);
  const overview = analyticsPath(range);
  assert.equal(overview, "/analytics?from=2024-02-23&to=2024-02-29");
  const site = "a+b.example/#&测试";
  const csv = analyticsPath(range, site, true);
  assert.equal(csv, `${analyticsPath(range, site)}&format=csv`);
  assert.equal(new URLSearchParams(csv.split("?")[1]).get("site_key"), site);
});

const daily = [
  { day: "2026-12-01", pv: 4, uv: 3 },
  { day: "2026-12-02", pv: 7, uv: 3 },
];

test("missing daily records are not zero traffic and cannot form complete comparisons", () => {
  assert.ok(hasAllDays({ from: "2026-12-01", to: "2026-12-02" }, daily));
  assert.ok(!hasAllDays({ from: "2026-12-01", to: "2026-12-03" }, daily));
  assert.ok(!hasAllDays({ from: "2026-12-01", to: "2026-12-01" }, []));
  assert.ok(!validRange({ from: "0000-01-01", to: "0000-01-01" }, "2026-12-01"));
});

test("daily UV sums are distinct from period UV; use signed site − pages even if negative", () => {
  assert.deepEqual(metrics(daily, 14), { pv: 11, dailyUv: 6, pagePv: 14, gap: -3 });
  const period = windowStats(daily, 1);
  assert.equal(period.current[0]?.day, "2026-12-02");
  assert.equal(period.dailyUv, 3);
  assert.equal(period.previous?.pv, 4);
  assert.equal(windowStats(daily, 2).previous, null);
});

test("missing previous, previous zero, and real percentages stay distinguishable", () => {
  assert.equal(change(5, null), null);
  assert.equal(change(5, 0), "zero");
  assert.equal(change(0, 0), "zero");
  assert.equal(change(0, 5), "-100%");
  assert.equal(change(5, 3), "+66.7%");
  assert.equal(change(5, 5), "0%");
});

function page(page_key: string, pv: number, previous_pv: number, newly_active = false): AnalyticsPage {
  return { page_key, path: "/", pv, previous_pv, delta: pv - previous_pv, newly_active };
}

test("rank by current PV or signed change; keep drops to zero and respect newly_active", () => {
  const pages = [page("a", 2, 0, true), page("b", 0, 10), page("c", 1, 3), page("d", 10, 5), page("e", 3, 3)];
  const keys = (rows: AnalyticsPage[]) => rows.map((row) => row.page_key);
  assert.deepEqual(keys(rankedPages(pages, "popular")), ["d", "e", "a", "c"]);
  assert.deepEqual(keys(rankedPages(pages, "rising")), ["d", "a"]);
  assert.deepEqual(keys(rankedPages(pages, "falling")), ["b", "c"]);
  assert.deepEqual(keys(rankedPages(pages, "new")), ["a"]);
  assert.deepEqual(keys(pages), ["a", "b", "c", "d", "e"]);
  assert.equal(pageShare(1, 3), "33.3%");
  assert.equal(pageShare(0, 0), "—");
});
