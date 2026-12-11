import { useEffect, useState } from "react";

export type ChartTheme = {
  mode: "light" | "dark";
  /** Resolved colour of `text-kumo-subtle` (axis labels, legend). */
  text: string;
  /** Resolved colour of `bg-kumo-brand` (bars). */
  brand: string;
};

const FALLBACK: ChartTheme = { mode: "light", text: "#5f6b7a", brand: "#3b82f6" };

// chart.js draws on a canvas, so it cannot use CSS variables directly: read the
// computed colours off a throwaway probe element.
function readChartTheme(): ChartTheme {
  if (typeof document === "undefined") return FALLBACK;
  const mode = document.documentElement.dataset.mode === "dark" ? "dark" : "light";
  const probe = document.createElement("span");
  probe.className = "text-kumo-subtle bg-kumo-brand";
  probe.style.cssText = "position:fixed;opacity:0;pointer-events:none";
  document.body.append(probe);
  const style = getComputedStyle(probe);
  const theme: ChartTheme = { mode, text: style.color, brand: style.backgroundColor };
  probe.remove();
  return theme;
}

/** Current chart colours; re-reads when the Kumo colour mode flips. */
export function useChartTheme(): ChartTheme {
  const [theme, setTheme] = useState<ChartTheme>(readChartTheme);

  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(readChartTheme()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-mode"] });
    return () => observer.disconnect();
  }, []);

  return theme;
}
