import { animate, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { type Locale, t } from "~/i18n";
import { Section } from "./Section";

// Live counters from the demo backend (VITE_DEMO_API). The section only
// exists when that backend is configured *and* reachable, so a fork without
// a backend gets a clean docs page with no empty boxes.
const DEMO_API = import.meta.env.VITE_DEMO_API;

type LiveStats = { site_pv: number; site_uv: number; page_pv: number };

async function fetchStats(): Promise<LiveStats | null> {
  if (!DEMO_API) return null;
  try {
    // Same request the docs teach: POST counts this visit, the referer header
    // tells the backend which page it belongs to.
    const res = await fetch(`${DEMO_API}/api`, {
      method: "POST",
      credentials: "include",
      referrerPolicy: "origin",
      redirect: "error",
      headers: { "x-bsz-referer": location.origin + location.pathname },
    });
    if (res.status !== 200) return null;
    const body = (await res.json()) as { success?: boolean; data?: LiveStats };
    return body.success && body.data ? body.data : null;
  } catch {
    return null;
  }
}

const TILES = [
  ["stats_site_pv", "site_pv"],
  ["stats_site_uv", "site_uv"],
  ["stats_page_pv", "page_pv"],
] as const;

// Rolls from the previous value to the new one. This is the one place the
// landing page animates with JS — the numbers only exist client-side, so
// there is nothing to show before hydration and no CLS to worry about.
function CountUp({ value }: { value: number }) {
  const reduceMotion = useReducedMotion();
  const [shown, setShown] = useState(0);
  const previous = useRef(0);

  useEffect(() => {
    if (reduceMotion) {
      setShown(value);
      previous.current = value;
      return;
    }
    const controls = animate(previous.current, value, {
      duration: 0.9,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (latest) => setShown(latest),
    });
    previous.current = value;
    return () => controls.stop();
  }, [value, reduceMotion]);

  return <>{Math.round(shown).toLocaleString()}</>;
}

export function Stats({ locale, delay }: { locale: Locale; delay: number }) {
  const [stats, setStats] = useState<LiveStats | null>(null);

  const visit = useRef<Promise<LiveStats | null> | null>(null);
  useEffect(() => {
    let alive = true;
    // Strict Mode may replay the effect. Reuse the same visit, including a failed one.
    visit.current ??= fetchStats();
    void visit.current.then((next) => {
      if (alive && next) setStats(next);
    });
    return () => {
      alive = false;
    };
  }, []);

  if (!stats) return null;

  return (
    <Section delay={delay} aria-label="Live stats">
      <div className="grid grid-cols-3 gap-3">
        {TILES.map(([label, field]) => (
          <div key={field} className="rounded-lg bg-kumo-base px-4 py-4 text-center ring ring-kumo-line">
            <div className="text-2xl font-semibold text-kumo-strong tabular-nums">
              <CountUp value={stats[field]} />
            </div>
            <div className="mt-1 text-sm text-kumo-subtle">{t(label, locale)}</div>
          </div>
        ))}
      </div>
    </Section>
  );
}
