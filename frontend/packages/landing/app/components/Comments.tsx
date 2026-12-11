import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { useEffect, useRef, useState } from "react";
import { type Locale, t } from "~/i18n";
import { Section } from "./Section";

// Artalk comment widget — only rendered when VITE_ARTALK_SERVER is set. The
// Artalk bundle is imported inside the effect so the prerendered HTML never
// evaluates it and the chunk stays out of the initial download.

const ARTALK_SERVER = import.meta.env.VITE_ARTALK_SERVER;
const ARTALK_SITE_NAME = import.meta.env.VITE_ARTALK_SITE_NAME ?? "Busuanzi";

type ArtalkInstance = {
  update?: (conf: Record<string, unknown>) => void;
  reload: () => void;
  destroy?: () => void;
};

type ArtalkOptions = {
  el: HTMLElement;
  pageKey: string;
  site: string;
  server: string;
  locale: string | Record<string, unknown>;
  darkMode: boolean;
  remoteConfModifier?: (conf: Record<string, unknown>) => void;
};

type ArtalkModule = typeof import("artalk");

// Map the 3 landing locales to Artalk's `locale` arg. zh-CN + en are built
// into Artalk; ja is a side-loadable bundle we pass by reference.
async function artalkLocale(locale: Locale): Promise<string | Record<string, unknown>> {
  if (locale === "zh") return "zh-CN";
  if (locale === "en") return "en";
  // The locale dict is shipped as a CJS `export = locale`, so the .d.ts
  // declares no default export. Namespace-import + unwrap `.default`
  // (bundler-injected for CJS interop) lands the translation object.
  const mod = (await import("artalk/i18n/ja")) as { default?: Record<string, unknown> };
  return mod.default ?? (mod as unknown as Record<string, unknown>);
}

const isDark = () => document.documentElement.dataset.mode === "dark";

export function Comments({ locale, delay }: { locale: Locale; delay: number }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!ARTALK_SERVER || !host) return;

    let instance: ArtalkInstance | undefined;
    // Theme sync: hand dark/light straight to Artalk's `darkMode` conf so an
    // OS preference flip reaches the widget without a reload.
    const themeObserver = new MutationObserver(() => instance?.update?.({ darkMode: isDark() }));
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-mode"],
    });

    let cancelled = false;
    void (async () => {
      try {
        const [{ default: Artalk }, wantedLocale] = await Promise.all([
          import("artalk") as Promise<ArtalkModule>,
          artalkLocale(locale),
          import("artalk/Artalk.css"),
        ]);
        if (cancelled) return;
        const darkMode = isDark();
        // One thread for /, /en and /ja: pinned to the deploy's canonical
        // origin when VITE_SITE_URL is set, otherwise to the current origin.
        const pageKey = `${import.meta.env.VITE_SITE_URL || location.origin}/`;
        instance = (
          Artalk as unknown as {
            init: (options: ArtalkOptions) => ArtalkInstance;
          }
        ).init({
          el: host,
          pageKey,
          site: ARTALK_SITE_NAME,
          server: ARTALK_SERVER,
          locale: wantedLocale,
          darkMode,
          // `remoteConfModifier` runs after the backend conf is fetched and
          // before it is applied — put our locale + darkMode back on top so
          // an admin-pushed `locale` or `darkMode: "inherit"` don't win.
          remoteConfModifier: (conf) => {
            conf.locale = wantedLocale;
            conf.darkMode = darkMode;
          },
        });
        // Artalk skips its initial fetch when `remoteConfModifier` is set (it
        // assumes the caller will trigger the first load). Do it ourselves so
        // the comment count + empty state render.
        instance.reload();
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();

    return () => {
      cancelled = true;
      instance?.destroy?.();
      themeObserver.disconnect();
    };
    // Re-created per locale: `update({ locale })` only re-renders the editor,
    // the list pane keeps strings baked in at construction time.
  }, [locale]);

  if (!ARTALK_SERVER || failed) return null;

  return (
    <Section id="comments" delay={delay}>
      <LayerCard className="px-5 py-4">
        <h2 className="text-lg font-semibold text-kumo-strong">{t("comments_title", locale)}</h2>
        <div ref={hostRef} className="mt-3" />
      </LayerCard>
    </Section>
  );
}
