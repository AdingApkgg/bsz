// Public counters are intentionally separate from the authenticated admin client.
function httpUrl(value: string) {
  try {
    const url = new URL(value);
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url;
  } catch {
    // The target can be incomplete while the user is editing it.
  }
  return null;
}

export function counterBase(value: string) {
  const url = httpUrl(value);
  if (!url || url.search || url.hash) return null;
  return url.origin + url.pathname.replace(/\/+$/, "");
}

type Target = { page: string } | { error: "invalid" | "host" | "origin" };

export function checkTarget(value: string, siteKey: string, allowedOrigin?: string | null): Target {
  const target = httpUrl(value);
  if (!target) return { error: "invalid" };
  // /api keys on host_str() (no port) + path, but the write policy includes scheme and port.
  if (target.hostname !== siteKey) return { error: "host" };
  if (allowedOrigin?.trim() && target.origin !== httpUrl(allowedOrigin)?.origin) return { error: "origin" };
  return { page: target.origin + target.pathname };
}

export const modes = ["script", "display", "silent", "auto", "manual", "js", "curl"] as const;
export type Mode = (typeof modes)[number];

export function buildSnippet(mode: Mode, base: string, page: string): string {
  if (mode === "curl") {
    const quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;
    return `curl -sS -X GET ${quote(`${base}/api`)} -H ${quote(`x-bsz-referer: ${page}`)}`;
  }
  if (mode === "js") {
    return `const res = await fetch(${JSON.stringify(`${base}/api`)}, {
  method: "POST",
  credentials: "include",
  referrerPolicy: "origin",
  redirect: "error",
  headers: { "x-bsz-referer": location.origin + location.pathname },
});
if (res.status === 200) {
  const { success, data } = await res.json();
  // data.site_pv, data.site_uv, data.page_pv
}`;
  }
  const attrs =
    mode === "auto" || mode === "manual"
      ? ` data-spa="${mode}"`
      : mode === "silent"
        ? ' data-display="none"'
        : "";
  const script = `<script defer src="${base.replaceAll("&", "&amp;")}/bsz.js"${attrs}></script>`;
  if (mode !== "display") return script;
  return `<span id="bsz_site_pv">-</span> / <span id="bsz_site_uv">-</span> / <span id="bsz_page_pv">-</span>
${script}`;
}

type Failure = "forbidden" | "limited" | "buffered" | "unavailable" | "failed";
export type Observation =
  | { status: Failure | "reading" }
  | { status: "waiting" | "observed" | "timeout"; baseline: number; current: number };

async function readPage(
  base: string,
  page: string,
  signal: AbortSignal,
  request: typeof fetch,
): Promise<number | Failure> {
  try {
    const res = await request(`${base}/api`, {
      method: "GET",
      headers: { "x-bsz-referer": page },
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    });
    if (res.status === 403) return "forbidden";
    if (res.status === 429) return "limited";
    if (res.status === 202) return "buffered";
    if (res.status === 503) return "unavailable";
    if (res.status !== 200) return "failed";
    const body = await res.json();
    const count = body?.data?.page_pv;
    return body?.success === true && Number.isSafeInteger(count) && count >= 0 ? count : "failed";
  } catch {
    return "failed";
  }
}

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });
}

// One baseline + at most 12 sequential reads. Stop on any error, including rate limiting.
export async function observePage(
  base: string,
  page: string,
  signal: AbortSignal,
  update: (state: Observation) => void,
  { interval = 5000, limit = 12, request = fetch } = {},
) {
  let baseline: number | undefined;
  for (let i = 0; i <= limit && !signal.aborted; i++) {
    const current = await readPage(base, page, signal, request);
    if (signal.aborted) return;
    if (typeof current !== "number") {
      update({ status: current });
      return;
    }
    baseline ??= current;
    const status = current > baseline ? "observed" : i === limit ? "timeout" : "waiting";
    update({ status, baseline, current });
    if (status !== "waiting") return;
    await pause(interval, signal);
  }
}
