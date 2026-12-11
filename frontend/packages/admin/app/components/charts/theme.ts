import { useEffect, useState } from "react";

export type ChartMode = "light" | "dark";

function readChartMode(): ChartMode {
  if (typeof document === "undefined") return "light";
  return document.documentElement.dataset.mode === "dark" ? "dark" : "light";
}

/** Current Kumo colour mode (`data-mode` on `<html>`); re-reads when it flips. */
export function useChartMode(): ChartMode {
  const [mode, setMode] = useState<ChartMode>(readChartMode);

  useEffect(() => {
    const observer = new MutationObserver(() => setMode(readChartMode()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-mode"] });
    return () => observer.disconnect();
  }, []);

  return mode;
}
