import assert from "node:assert/strict";
import { test } from "node:test";
import { grantDays, grantListPath, shareUrl } from "./grants";
import { fetchReport, fragmentToken } from "./report";

const origin = "https://stats.example";

test("grant management encodes site keys and accepts only whole days from 1 to 365", () => {
  const key = "test+站点/#?&";
  assert.equal(grantListPath(key), `/grants?${new URLSearchParams({ site_key: key })}`);
  assert.equal(grantDays("1"), 1);
  assert.equal(grantDays("365"), 365);
  for (const raw of ["", "0", "-1", "1.5", "366", "1e2"]) assert.equal(grantDays(raw), null);
});

test("share links use the router basename, with only a bearer token in the fragment", () => {
  const token = "a-b._~+/==";
  for (const path of ["/share", "/dash/share"]) {
    const link = shareUrl(`${origin}/`, origin, path, token);
    assert.ok(link);
    const url = new URL(link);
    assert.equal(url.origin, origin);
    assert.equal(url.pathname, path);
    assert.equal(url.search, "");
    assert.equal(fragmentToken(url.hash), token);
  }
  assert.equal(shareUrl("", origin, "/share", "abc"), `${origin}/share#abc`);
  for (const base of [
    "https://elsewhere.example",
    "//elsewhere.example",
    `${origin}/proxy`,
    "http://stats.example",
    "bad",
  ]) {
    assert.equal(shareUrl(base, origin, "/dash/share", token), null);
  }
});

test("no query token, fragment options, header injection or invalid escapes", () => {
  for (const raw of [
    "",
    "#",
    "?token=abc",
    "#token=abc",
    "#abc&base=https://elsewhere.example",
    "#bad%",
    "#abc%0A",
    "#a b",
  ]) {
    assert.equal(fragmentToken(raw), null);
  }
});

const data = {
  site_key: "example",
  pv: 8,
  uv: 4,
  stats_tz: "+08:00",
  daily: [{ day: "2026-01-01", pv: 4, uv: 3 }],
};

test("public fetch never sends a grant in the URL, cookies or referrer, and rejects redirects", async () => {
  const { signal } = new AbortController();
  const result = await fetchReport("sample", 30, signal, async (url, init) => {
    assert.equal(url, "/api/report?days=30");
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer sample");
    assert.equal(init?.signal, signal);
    assert.equal(init?.mode, "same-origin");
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.redirect, "error");
    assert.equal(init?.referrerPolicy, "no-referrer");
    assert.equal(init?.cache, "no-store");
    return Response.json({ success: true, data });
  });
  assert.deepEqual(result, data);
});

test("bad inputs do not fetch and failed responses never echo server text", async () => {
  const { signal } = new AbortController();
  let requests = 0;
  const fail = async () => {
    requests++;
    return Response.json({ success: false, message: "sample" }, { status: 403 });
  };
  for (const days of [6, 91, 8.5]) await assert.rejects(fetchReport("sample", days, signal, fail));
  await assert.rejects(fetchReport("bad token", 7, signal, fail));
  assert.equal(requests, 0);
  await assert.rejects(fetchReport("sample", 7, signal, fail), { message: "Report unavailable" });
  await assert.rejects(
    fetchReport("sample", 90, signal, async () => Response.json({ success: true, data: {} })),
  );
});
