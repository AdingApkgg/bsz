// Auto-refresh: a shared tick that pages include in their fetch dependencies.
// A single driver (mounted once by the app layout) advances the tick on an
// interval while the tab is visible and right after the tab becomes visible
// again; pages just re-run their loaders. The user can pause it or pick a
// different interval, and both choices are remembered.

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { REFRESH_INTERVAL_MS } from "./config";

const ENABLED_KEY = "bsz.auto-refresh";
const INTERVAL_KEY = "bsz.auto-refresh-ms";

export const REFRESH_INTERVAL_OPTIONS = [10_000, 30_000, 60_000, 300_000] as const;
export type RefreshIntervalMs = (typeof REFRESH_INTERVAL_OPTIONS)[number];

type RefreshState = {
  enabled: boolean;
  intervalMs: RefreshIntervalMs;
  /** Increases on every automatic or manual refresh. */
  tick: number;
  /** When the last tick happened (ms epoch), null before the first one. */
  at: number | null;
};

function readEnabled(): boolean {
  if (typeof localStorage === "undefined") return true;
  return localStorage.getItem(ENABLED_KEY) !== "off";
}

function readInterval(): RefreshIntervalMs {
  if (typeof localStorage === "undefined") return REFRESH_INTERVAL_MS as RefreshIntervalMs;
  const raw = Number(localStorage.getItem(INTERVAL_KEY));
  if ((REFRESH_INTERVAL_OPTIONS as readonly number[]).includes(raw)) {
    return raw as RefreshIntervalMs;
  }
  return REFRESH_INTERVAL_MS as RefreshIntervalMs;
}

let state: RefreshState = {
  enabled: readEnabled(),
  intervalMs: readInterval(),
  tick: 0,
  // Loading the page counts as the first refresh, so "updated Ns ago" has a start.
  at: typeof document === "undefined" ? null : Date.now(),
};
const listeners = new Set<() => void>();

const SERVER_STATE: RefreshState = {
  enabled: true,
  intervalMs: REFRESH_INTERVAL_MS as RefreshIntervalMs,
  tick: 0,
  at: null,
};

function getState(): RefreshState {
  return state;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function set(patch: Partial<RefreshState>): void {
  state = { ...state, ...patch };
  for (const notify of listeners) notify();
}

/** Force a refresh now (what the toolbar button does). */
export function refreshNow(): void {
  set({ tick: state.tick + 1, at: Date.now() });
}

export function setAutoRefresh(enabled: boolean): void {
  if (typeof localStorage !== "undefined") localStorage.setItem(ENABLED_KEY, enabled ? "on" : "off");
  set({ enabled });
}

export function setRefreshInterval(intervalMs: RefreshIntervalMs): void {
  if (typeof localStorage !== "undefined") {
    localStorage.setItem(INTERVAL_KEY, String(intervalMs));
    localStorage.setItem(ENABLED_KEY, "on");
  }
  set({ enabled: true, intervalMs });
}

/** Current refresh state. `tick` is meant to be spread into fetch dependencies. */
export function useAutoRefresh(): RefreshState & {
  toggle: () => void;
  setIntervalMs: (ms: RefreshIntervalMs) => void;
} {
  const current = useSyncExternalStore(subscribe, getState, () => SERVER_STATE);
  const toggle = useCallback(() => setAutoRefresh(!state.enabled), []);
  const setIntervalMs = useCallback((ms: RefreshIntervalMs) => setRefreshInterval(ms), []);
  return { ...current, toggle, setIntervalMs };
}

/** Re-renders every `ms`; for "updated N s ago" style labels. */
export function useClock(ms: number): number {
  const [now, setNow] = useState(() => (typeof document === "undefined" ? 0 : Date.now()));
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** Mount once, near the root: keeps the tick running. */
export function useRefreshDriver(): void {
  const { enabled, intervalMs } = useSyncExternalStore(subscribe, getState, () => SERVER_STATE);

  useEffect(() => {
    if (!enabled) return;

    let last = Date.now();
    const bump = () => {
      last = Date.now();
      refreshNow();
    };

    const id = setInterval(() => {
      if (document.visibilityState === "visible") bump();
    }, intervalMs);

    const onVisibility = () => {
      // Coming back to a stale tab should not wait for the next interval.
      if (document.visibilityState === "visible" && Date.now() - last >= intervalMs) bump();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled, intervalMs]);
}
