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

function stampedFilename(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `busuanzi-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}.json`;
}

function filenameFrom(disposition: string | null): string {
  const match = /filename="?([^";]+)"?/i.exec(disposition ?? "");
  return match?.[1] ?? stampedFilename(new Date());
}

/** Downloads a JSON snapshot via Authorization header (never puts token in URL). */
export async function downloadExport(): Promise<void> {
  const c = requireConnection();
  const res = await fetch(`${c.baseUrl}/api/admin/export`, {
    headers: { Authorization: `Bearer ${c.token}` },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(body?.message ?? `HTTP ${res.status}`, res.status);
  }
  const blob = await res.blob();
  const filename = filenameFrom(res.headers.get("Content-Disposition"));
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

/** Formats an RFC3339 UTC timestamp in local time; passes non-ISO strings through. */
export function formatTimestamp(value: string): string {
  if (!value.includes("T")) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
