import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../public/bsz.js", import.meta.url), "utf8");
const counts = (pv) => ({ success: true, data: { site_pv: 25, site_uv: 0, page_pv: pv } });
const response = (status, body) => ({ status, json: async () => body });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function browser(dataset = {}, reply = () => response(200, counts(3))) {
  const location = new URL("https://blog.test:8443/a?token=secret#private");
  const calls = [];
  const nodes = {};
  const listeners = {};
  const document = {
    currentScript: { src: "https://counter.test/stats/bsz.js?v=1", dataset },
    getElementById: (id) => nodes[id],
  };
  const history = {
    pushState(_state, _title, path) {
      if (this !== history || path === "/bad") throw new Error("rejected");
      if (path) location.href = new URL(path, location).href;
      return 42;
    },
  };
  history.replaceState = history.pushState;
  const original = history.pushState;
  const window = {
    URL,
    location,
    document,
    history,
    addEventListener: (event, handler) => {
      (listeners[event] ??= []).push(handler);
    },
    fetch: (url, options) => {
      calls.push({ url: String(url), ...options });
      return reply(calls.length);
    },
  };
  window.window = window;
  const load = () => runInNewContext(source, window);
  const pop = (path) => {
    location.href = new URL(path, location).href;
    for (const handler of listeners.popstate ?? []) handler({});
  };
  return { load, pop, calls, nodes, window, history, original, listeners, document };
}

test("one private POST even on repeated inclusion; fills modern and legacy fields, including zero", async () => {
  const { nodes, load, calls, history, original } = browser();
  for (const field of ["site_pv", "site_uv", "page_pv"]) {
    nodes[`bsz_${field}`] = {};
    nodes[`busuanzi_value_${field}`] = {};
    nodes[`busuanzi_container_${field}`] = { style: { display: "none" }, hidden: true };
  }
  load();
  load();
  await settle();
  expect(history.pushState).toBe(original);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({
    url: "https://counter.test/stats/api",
    method: "POST",
    credentials: "include",
    redirect: "error",
    referrerPolicy: "origin",
    headers: { "x-bsz-referer": "https://blog.test:8443/a" },
  });
  expect(JSON.stringify(calls)).not.toContain("secret");
  for (const [field, count] of Object.entries(counts(3).data)) {
    expect(nodes[`bsz_${field}`].textContent).toBe(String(count));
    expect(nodes[`busuanzi_value_${field}`].textContent).toBe(String(count));
    expect(nodes[`busuanzi_container_${field}`].style.display).not.toBe("none");
    expect(nodes[`busuanzi_container_${field}`].hidden).toBe(false);
  }
});

test("no placeholders required; explicit no-display uses only PUT and never touches placeholders", async () => {
  const plain = browser();
  plain.load();
  const silent = browser({ display: "none" }, () => ({ status: 204 }));
  silent.nodes.bsz_site_pv = { textContent: "-" };
  silent.load();
  await settle();
  expect(plain.calls.map((c) => c.method)).toEqual(["POST"]);
  expect(silent.calls.map((c) => c.method)).toEqual(["PUT"]);
  expect(silent.nodes.bsz_site_pv.textContent).toBe("-");
});

test("auto: each path transition once, including back; preserve native history semantics and exceptions", () => {
  const { history, pop, window, calls, listeners, load, document } = browser({ spa: "auto" });
  load();
  document.currentScript.dataset.spa = "manual";
  load();
  expect(window.bsz?.track).toBeUndefined();
  expect(listeners.popstate).toHaveLength(1);
  expect(history.pushState({}, "", "/b?x=2")).toBe(42);
  history.replaceState({}, "", "/b#anchor");
  history.pushState({}, "");
  pop("/b");
  expect(() => history.pushState({}, "", "/bad")).toThrow("rejected");
  history.replaceState({}, "", "/c/");
  pop("/b");
  expect(calls.map((c) => new URL(c.headers["x-bsz-referer"]).pathname)).toEqual(["/a", "/b", "/c/", "/b"]);
});

test("manual: no hooks or implicit initial visit; dedup repeated router effects", () => {
  const { history, window, original, listeners, load, calls } = browser({ spa: "manual" });
  load();
  load();
  expect(history.pushState).toBe(original);
  expect(listeners.popstate).toBeUndefined();
  expect(calls).toHaveLength(0);
  window.bsz.track();
  window.bsz.track();
  history.pushState({}, "", "/b");
  expect(calls).toHaveLength(1);
  window.bsz.track();
  window.bsz.track();
  expect(calls).toHaveLength(2);
});

test("stale responses cannot paint a newer navigation, even on A → B → A", async () => {
  let finish;
  const { load, pop, nodes } = browser({ spa: "auto" }, (n) =>
    n === 1
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : response(200, counts(n)),
  );
  nodes.bsz_page_pv = {};
  load();
  pop("/b");
  pop("/a");
  await settle();
  finish(response(200, counts(1)));
  await settle();
  expect(nodes.bsz_page_pv.textContent).toBe("3");
});

test("a failed navigation must not show the previous page's PV", async () => {
  const { nodes, load, pop } = browser({ spa: "auto" }, (n) => response(n === 1 ? 200 : 403, counts(7)));
  nodes.bsz_page_pv = { textContent: "…" };
  load();
  await settle();
  expect(nodes.bsz_page_pv.textContent).toBe("7");
  pop("/other");
  await settle();
  expect(nodes.bsz_page_pv.textContent).toBe("…");
});

for (const [name, reply] of [
  ["403", () => response(403, counts(5))],
  ["429", () => response(429, counts(5))],
  ["202 buffered", () => response(202, { success: false, buffered: true })],
  ["server error", () => response(503, counts(5))],
  ["invalid JSON", () => ({ status: 200, json: () => Promise.reject(new Error()) })],
  ["invalid counts", () => response(200, counts("<img>"))],
  ["success false", () => response(200, { ...counts(5), success: false })],
  ["network", () => Promise.reject(new Error("offline"))],
  [
    "synchronous fetch error",
    () => {
      throw new Error("offline");
    },
  ],
]) {
  test(`${name}: leave placeholders alone and do not retry on same route`, async () => {
    const { nodes, load, calls, pop } = browser({ spa: "auto" }, reply);
    nodes.bsz_site_pv = { textContent: "-" };
    load();
    await settle();
    pop("/a?again");
    load();
    expect(nodes.bsz_site_pv.textContent).toBe("-");
    expect(calls).toHaveLength(1);
    pop("/other");
    expect(calls).toHaveLength(2);
  });
}

test("no fallback to the embedding site or arbitrary protocols", () => {
  for (const src of [
    "",
    "https://[invalid",
    "data:text/javascript,",
    "https://user:pass@counter.test/bsz.js",
  ]) {
    const { document, load, calls } = browser();
    document.currentScript.src = src;
    load();
    expect(calls).toHaveLength(0);
  }
  const page = browser();
  page.window.location.href = "file:///tmp/private";
  page.load();
  expect(page.calls).toHaveLength(0);
});
