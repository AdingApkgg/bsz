// Saved backends ("connections") and the active one. Persisted in
// localStorage so the console remembers where it was pointing; the store is a
// tiny external one read through useSyncExternalStore so plain helpers (api.ts)
// can read the active connection outside the render tree.

import { useSyncExternalStore } from "react";
import { t } from "./i18n";

export type Connection = {
  id: string;
  name: string;
  baseUrl: string; // no trailing slash
  token: string;
};

export type ConnectionState = {
  list: Connection[];
  active: string | null;
};

const STORAGE_KEY = "bsz.connections";
const ACTIVE_KEY = "bsz.active-connection";
const ENV_DEFAULT = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, "");

function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function normalize(url: string): string {
  return url.trim().replace(/\/$/, "");
}

function loadAndSeed(): ConnectionState {
  if (typeof localStorage === "undefined") return { list: [], active: null };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const list = parsed as Connection[];
        const storedActive = localStorage.getItem(ACTIVE_KEY);
        const active =
          storedActive && list.some((c) => c.id === storedActive) ? storedActive : (list[0]?.id ?? null);
        return { list, active };
      }
    }
  } catch {
    // localStorage may be corrupt or unparseable — fall through to seeding.
  }
  // Seed from env var on first run, and persist so the IDs stay stable
  // across reloads. The user will almost certainly rename this immediately,
  // so we keep the seed label locale-neutral.
  if (ENV_DEFAULT) {
    const seed: Connection = { id: uid(), name: "Default", baseUrl: ENV_DEFAULT, token: "" };
    localStorage.setItem(STORAGE_KEY, JSON.stringify([seed]));
    localStorage.setItem(ACTIVE_KEY, seed.id);
    return { list: [seed], active: seed.id };
  }
  return { list: [], active: null };
}

let state: ConnectionState = loadAndSeed();
const listeners = new Set<() => void>();

const EMPTY: ConnectionState = { list: [], active: null };

function getState(): ConnectionState {
  return state;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function persist(next: ConnectionState): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next.list));
  if (next.active) localStorage.setItem(ACTIVE_KEY, next.active);
  else localStorage.removeItem(ACTIVE_KEY);
}

function set(next: ConnectionState): void {
  state = next;
  persist(next);
  for (const notify of listeners) notify();
}

/** All connections plus the active id. Re-renders on every change. */
export function useConnections(): ConnectionState {
  return useSyncExternalStore(subscribe, getState, () => EMPTY);
}

export function activeConnection(): Connection | null {
  const { list, active } = state;
  if (!active) return null;
  return list.find((c) => c.id === active) ?? null;
}

/** The active connection, or null when none is configured. */
export function useActiveConnection(): Connection | null {
  const { list, active } = useConnections();
  if (!active) return null;
  return list.find((c) => c.id === active) ?? null;
}

export function setActive(id: string | null): void {
  set({ list: state.list, active: id });
}

export function addConnection(input: Omit<Connection, "id">): Connection {
  const conn: Connection = { ...input, id: uid(), baseUrl: normalize(input.baseUrl) };
  const list = [...state.list, conn];
  // Newly-added connections always become active — almost always what the
  // user wants and it removes the "seed connection lingered" footgun.
  set({ list, active: conn.id });
  return conn;
}

export function updateConnection(id: string, patch: Partial<Omit<Connection, "id">>): void {
  const list = state.list.map((c) =>
    c.id === id ? { ...c, ...patch, baseUrl: patch.baseUrl ? normalize(patch.baseUrl) : c.baseUrl } : c,
  );
  set({ list, active: state.active });
}

export function deleteConnection(id: string): void {
  const list = state.list.filter((c) => c.id !== id);
  let active = state.active;
  if (active === id) active = list[0]?.id ?? null;
  set({ list, active });
}

/** Lightweight reachability test — calls /ping (public) so it works regardless of token. */
// fetch rejects with a TypeError on network failure, CORS refusal or an unparsable URL.
function unreachable(e: unknown): string {
  if (e instanceof TypeError) return t("conn.test_unreachable");
  return e instanceof Error ? e.message : t("conn.test_unreachable");
}
export async function testConnection(
  c: Pick<Connection, "baseUrl">,
): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch(`${normalize(c.baseUrl)}/ping`, { method: "GET" });
    if (res.ok) return { ok: true, message: t("conn.test_ok") };
    return { ok: false, message: `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, message: unreachable(e) };
  }
}

/** Check whether the configured token works for /api/admin/stats. */
export async function verifyToken(
  c: Pick<Connection, "baseUrl" | "token">,
): Promise<{ ok: boolean; message: string }> {
  if (!c.token) return { ok: false, message: t("conn.test_token_empty") };
  try {
    const res = await fetch(`${normalize(c.baseUrl)}/api/admin/stats`, {
      headers: { Authorization: `Bearer ${c.token}` },
    });
    if (res.ok) return { ok: true, message: t("conn.test_ok") };
    if (res.status === 401) return { ok: false, message: t("conn.test_token_invalid") };
    if (res.status === 404) return { ok: false, message: t("conn.test_admin_not_mounted") };
    return { ok: false, message: `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, message: unreachable(e) };
  }
}
