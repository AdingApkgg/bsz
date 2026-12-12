import { activeConnection } from "./connections";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

type ApiResponse<T> = { success: boolean; message?: string; data?: T; total?: number };

function requireConnection() {
  const c = activeConnection();
  if (!c) throw new ApiError("no active connection", 0);
  if (!c.token) throw new ApiError("connection has no token", 0);
  return c;
}

export function adminUrl(path: string): string {
  const c = activeConnection();
  if (!c) throw new ApiError("no active connection", 0);
  return `${c.baseUrl}/api/admin${path}`;
}

export function publicUrl(path: string): string {
  const c = activeConnection();
  if (!c) throw new ApiError("no active connection", 0);
  return `${c.baseUrl}${path}`;
}

async function request<T>(path: string, init?: RequestInit): Promise<ApiResponse<T>> {
  const c = requireConnection();

  const headers: Record<string, string> = {
    Authorization: `Bearer ${c.token}`,
    ...((init?.headers as Record<string, string>) ?? {}),
  };
  if (init?.body && !(init.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(`${c.baseUrl}/api/admin${path}`, { ...init, headers });

  if (res.status === 401) throw new ApiError("unauthorized", 401);
  if (res.status === 404) throw new ApiError("admin api not available", 404);
  if (res.status === 429) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(body.message ?? "rate limited", 429);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(body.message ?? `HTTP ${res.status}`, res.status);
  }

  return res.json();
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "POST", body: body ? JSON.stringify(body) : undefined }),
  delete: <T>(path: string) => request<T>(path, { method: "DELETE" }),
  upload: <T>(path: string, form: FormData) => request<T>(path, { method: "POST", body: form }),
};

export type SiteKey = {
  site_key: string;
  site_pv: number;
  site_uv: number;
  page_count?: number;
  allowed_origin?: string | null;
};

export type PageInfo = {
  site_key: string;
  page_key: string;
  path: string;
  pv: number;
};

export type Stats = {
  total_sites: number;
  total_pages: number;
  total_site_pv: number;
  total_site_uv: number;
};

export type DailyPoint = {
  day: string;
  pv: number;
  uv: number;
};

export type LogEntry = {
  id: number;
  timestamp: string;
  action: string;
  detail: string;
  ip: string;
};

export type SortOrder = "asc" | "desc";
export type SiteSort = "pv" | "uv" | "pages" | "key";
export type PageSort = "pv" | "path" | "key";

/** Envelope of the cursor-paged lists (`/keys`, `/pages`): `data` is the rows themselves. */
export type CursorPage<T> = ApiResponse<T> & { total?: number; next_cursor?: number };

export type SiteListParams = {
  search?: string;
  sort?: SiteSort;
  order?: SortOrder;
  cursor?: number;
  count?: number;
};

export type PageListParams = {
  site_key: string;
  search?: string;
  sort?: PageSort;
  order?: SortOrder;
  cursor?: number;
  count?: number;
};

export type PageDailyParams = { page_key: string; days?: number };
export type DailyPvPoint = { day: string; pv: number };

/** Daily PV of one site, oldest first, for sparklines. */
export type SiteTrend = { site_key: string; pv: number[] };

export type LogListParams = { page?: number; size?: number; action?: string; search?: string };

/** Envelope of the page-number-paged log list. */
export type LogPage = ApiResponse<LogEntry[]> & { total?: number; page?: number; size?: number };

/** Non-secret runtime configuration reported by `GET /info`. */
export type SystemInfo = {
  name: string;
  version: string;
  uptime_secs: number;
  now: string;
  stats_tz: string;
  flush_interval_ms: number;
  reconcile_interval_secs: number;
  rate_limit_per_10s: number;
  max_body_size: number;
  log_retention_days: number;
  valkey_prefix: string;
};

type QueryValue = string | number | undefined;

/** `path?k=v` with empty values dropped. */
function withQuery(path: string, params: Record<string, QueryValue>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === "") continue;
    search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

/** GET /keys — server-side search, sort and cursor paging. */
export async function listSites(params: SiteListParams = {}): Promise<CursorPage<SiteKey[]>> {
  return (await api.get<SiteKey[]>(withQuery("/keys", params))) as CursorPage<SiteKey[]>;
}

/** POST /keys/create — pre-register a site (optionally origin-locked) before any traffic. */
export function createSite(
  site_key: string,
  allowed_origin?: string,
): Promise<ApiResponse<null> & { created?: boolean }> {
  return api.post("/keys/create", { site_key, allowed_origin: allowed_origin ?? "" });
}

/** GET /pages — one site's pages with search, sort and cursor paging. */
export async function listPages(params: PageListParams): Promise<CursorPage<PageInfo[]>> {
  return (await api.get<PageInfo[]>(withQuery("/pages", params))) as CursorPage<PageInfo[]>;
}

/** GET /pages/daily — zero-filled daily PV of one page, oldest first. */
export async function pageDaily(params: PageDailyParams): Promise<DailyPvPoint[]> {
  const r = await api.get<DailyPvPoint[]>(withQuery("/pages/daily", params));
  return Array.isArray(r.data) ? r.data : [];
}

/** POST /pages/batch-delete */
export function batchDeletePages(page_keys: string[]): Promise<ApiResponse<null> & { deleted?: number }> {
  return api.post("/pages/batch-delete", { page_keys });
}

/** GET /logs — newest first, optionally filtered by action and / or free text. */
export function listLogs(params: LogListParams = {}): Promise<LogPage> {
  return api.get<LogEntry[]>(withQuery("/logs", params)) as Promise<LogPage>;
}

/** GET /logs/actions — the action names present in the log, for the filter menu. */
export async function logActions(): Promise<string[]> {
  const r = await api.get<string[]>("/logs/actions");
  return Array.isArray(r.data) ? r.data : [];
}

/** GET /stats/sites/daily — daily PV of the busiest sites. */
export async function siteTrends(days: number, limit = 100): Promise<SiteTrend[]> {
  const r = await api.get<SiteTrend[]>(withQuery("/stats/sites/daily", { days, limit }));
  return Array.isArray(r.data) ? r.data : [];
}

/** GET /info — runtime configuration of the backend (no secrets). */
export async function systemInfo(): Promise<SystemInfo> {
  const r = await api.get<SystemInfo>("/info");
  if (!r.data) throw new ApiError(r.message ?? "no system info", 500);
  return r.data;
}

type TicketResponse = { ticket?: string };

/**
 * Exchanges the admin Bearer token for a single-use SSE ticket and builds the
 * EventSource URL. The long-lived token never enters the query string.
 */
export async function syncEventSourceUrl(params: Record<string, string>): Promise<string> {
  const c = requireConnection();
  const r = (await api.post<TicketResponse>("/sync/ticket")) as ApiResponse<TicketResponse> & TicketResponse;
  const ticket = r.ticket ?? r.data?.ticket;
  if (!r.success || !ticket) {
    throw new ApiError(r.message ?? "failed to obtain sync ticket", 500);
  }
  const search = new URLSearchParams({ ...params, ticket });
  return `${c.baseUrl}/api/admin/sync?${search.toString()}`;
}

function stampedFilename(date: Date, ext: string): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `busuanzi-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}.${ext}`;
}

function filenameFrom(disposition: string | null, ext: string): string {
  const match = /filename="?([^";]+)"?/i.exec(disposition ?? "");
  return match?.[1] ?? stampedFilename(new Date(), ext);
}

/** Downloads an admin endpoint via Authorization header (never puts token in URL). */
async function download(path: string, ext: string): Promise<void> {
  const c = requireConnection();
  const res = await fetch(`${c.baseUrl}/api/admin${path}`, {
    headers: { Authorization: `Bearer ${c.token}` },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(body?.message ?? `HTTP ${res.status}`, res.status);
  }
  const blob = await res.blob();
  const filename = filenameFrom(res.headers.get("Content-Disposition"), ext);
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 1000);
}

/** Downloads the JSON snapshot. */
export function downloadExport(): Promise<void> {
  return download("/export", "json");
}

/** Downloads every site as CSV, or one site's pages when `siteKey` is given. */
export function downloadCsv(siteKey?: string): Promise<void> {
  return download(withQuery("/export/csv", { site_key: siteKey }), "csv");
}

/** Formats an RFC3339 UTC timestamp in local time; passes non-ISO strings through. */
export function formatTimestamp(value: string): string {
  if (!value.includes("T")) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
