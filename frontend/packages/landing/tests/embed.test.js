import { expect, test } from "bun:test";
import { buildSnippet, checkTarget, counterBase, observePage } from "../../admin/app/components/site/embed";

const base = "https://counter.test/stats";
const page = "https://blog.test:8443/post";

test("validate the actual hostname and normalized write origin, never forward query or fragment", () => {
  expect(checkTarget(`${page}?key=1#token`, "blog.test", "HTTPS://BLOG.TEST:8443/")).toEqual({ page });
  expect(checkTarget("https://blog.test:443/x", "blog.test", "https://blog.test")).toEqual({
    page: "https://blog.test/x",
  });
  expect(checkTarget(page, "blog.test", "https://blog.test")).toEqual({ error: "origin" });
  expect(checkTarget(page, "blog.test", "http://blog.test:8443")).toEqual({ error: "origin" });
  expect(checkTarget(page, "test", null)).toEqual({ error: "host" });
  expect(checkTarget(page, "blog.test:8443", null)).toEqual({ error: "host" });
  for (const url of ["", "javascript:alert(1)", "ftp://blog.test/", "https://me:pw@blog.test/"]) {
    expect(checkTarget(url, "blog.test")).toEqual({ error: "invalid" });
  }
  expect(counterBase(`${base}///`)).toBe(base);
  for (const url of [
    "javascript:alert(1)",
    "https://me:pw@counter.test",
    `${base}?key=secret`,
    `${base}#token`,
  ]) {
    expect(counterBase(url)).toBeNull();
  }
});

test("the wizard offers one script, not two tracking methods, and a read-only curl example", () => {
  expect(buildSnippet("script", base, page)).toBe(
    '<script defer src="https://counter.test/stats/bsz.js"></script>',
  );
  for (const mode of ["display", "silent", "auto", "manual"]) {
    const code = buildSnippet(mode, base, page);
    expect(code.match(/<script/g)).toHaveLength(1);
    expect(code).not.toContain("fetch(");
    expect(code.includes('data-spa="manual"')).toBe(mode === "manual");
    expect(code.includes('data-spa="auto"')).toBe(mode === "auto");
  }
  expect(buildSnippet("display", base, page)).toContain('id="bsz_page_pv"');
  expect(buildSnippet("silent", base, page)).toContain('data-display="none"');
  expect(buildSnippet("curl", base, page)).toContain("-X GET");
});

function watch(responses, limit = 4) {
  const controller = new AbortController();
  const calls = [];
  const steps = [];
  const done = observePage(base, page, controller.signal, (state) => steps.push(state), {
    interval: 1,
    limit,
    request: async (url, init) => {
      calls.push({ url, ...init });
      const item = responses.shift();
      if (item instanceof Error) throw item;
      if (typeof item !== "number") return item;
      return Response.json({
        success: true,
        data: { site_pv: 90 + calls.length, site_uv: 1, page_pv: item },
      });
    },
  });
  return { controller, calls, steps, done };
}

test("only public, uncached GETs: baseline > 0 and changes on other pages are not proof", async () => {
  const { calls, steps, done } = watch([8, 8, 9, 10]);
  await done;
  expect(calls).toHaveLength(3);
  for (const call of calls) {
    expect(call.url).toBe(`${base}/api`);
    expect(call.method).toBe("GET");
    expect(call.cache).toBe("no-store");
    expect(call.credentials).toBe("omit");
    expect(call.referrerPolicy).toBe("no-referrer");
    expect(call.redirect).toBe("error");
    expect(call.headers).toEqual({ "x-bsz-referer": page });
  }
  expect(steps[0]).toMatchObject({ status: "waiting", baseline: 8 });
  expect(steps.at(-1)).toMatchObject({ status: "observed", baseline: 8, current: 9 });
});

test("bounded wait, including fresh site with no PV; cancel stops checks", async () => {
  const timed = watch([0, 0, 0, 1], 2);
  await timed.done;
  expect(timed.calls).toHaveLength(3);
  expect(timed.steps.at(-1).status).toBe("timeout");
  const cancelled = watch([1, 2]);
  cancelled.controller.abort();
  await cancelled.done;
  expect(cancelled.calls).toHaveLength(1);
  expect(cancelled.steps).toEqual([]);
});

for (const [status, result] of [
  ["forbidden", new Response(null, { status: 403 })],
  ["limited", new Response(null, { status: 429 })],
  ["buffered", Response.json({ buffered: true, success: false }, { status: 202 })],
  ["unavailable", new Response(null, { status: 503 })],
  ["failed", Response.json({ success: false, data: { page_pv: 100 } })],
  ["failed", Response.json({ success: true, data: { page_pv: -1 } })],
  ["failed", new Response("not json")],
  ["failed", new Error("network error")],
]) {
  test(`diagnosis stops on ${status}, never retries or reports a visit`, async () => {
    const { steps, calls, done } = watch([0, result, 1]);
    await done;
    expect(calls).toHaveLength(2);
    expect(steps.at(-1).status).toBe(status);
  });
}
