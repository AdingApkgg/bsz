// "Undo" window for destructive actions: the latest action is offered for
// UNDO_WINDOW_MS; confirming runs its callback.

import { useSyncExternalStore } from "react";

export type UndoEntry = {
  id: number;
  label: string;
  undo: () => Promise<void>;
  expiresAt: number;
};

const UNDO_WINDOW_MS = 6000;

let entry: UndoEntry | null = null;
let counter = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function setEntry(next: UndoEntry | null): void {
  entry = next;
  for (const notify of listeners) notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function clearTimer(): void {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}

/** The undo currently on offer, or null. */
export function useUndo(): UndoEntry | null {
  return useSyncExternalStore(
    subscribe,
    () => entry,
    () => null,
  );
}

export function offerUndo(label: string, undo: () => Promise<void>): void {
  clearTimer();
  const id = ++counter;
  setEntry({ id, label, undo, expiresAt: Date.now() + UNDO_WINDOW_MS });
  timer = setTimeout(() => {
    if (entry?.id === id) setEntry(null);
  }, UNDO_WINDOW_MS);
}

export async function runUndo(): Promise<void> {
  const current = entry;
  if (!current) return;
  dismissUndo();
  await current.undo();
}

export function dismissUndo(): void {
  clearTimer();
  setEntry(null);
}
