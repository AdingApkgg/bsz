// The theme follows the OS; there is no manual toggle. `data-mode` on <html>
// is Kumo's only switch — root.tsx sets it before first paint with an inline
// script, this hook keeps it in sync when the OS preference changes.

import { useEffect } from "react";

export function useSystemTheme(): void {
  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => {
      document.documentElement.dataset.mode = query.matches ? "dark" : "light";
    };
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
}
