import { Button } from "@cloudflare/kumo/components/button";
import { Loader } from "@cloudflare/kumo/components/loader";
import { Toasty } from "@cloudflare/kumo/components/toast";
import { KumoLocaleProvider, type KumoTranslationsPartial, LinkProvider } from "@cloudflare/kumo/utils";
import { MotionConfig } from "motion/react";
import { type ReactNode, useEffect, useMemo } from "react";
import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useNavigate,
} from "react-router";
import { RouterLink } from "~/components/RouterLink";
import { FAVICON } from "~/lib/brand";
import { HTML_LANG, useLocale, useT } from "~/lib/i18n";
import { useRefreshDriver } from "~/lib/refresh";
import { useSystemTheme } from "~/lib/theme";
import { toastManager } from "~/lib/undo";
import type { Route } from "./+types/root";
import "./app.css";

export const links: Route.LinksFunction = () => [{ rel: "icon", type: "image/svg+xml", href: FAVICON }];

export const meta: Route.MetaFunction = () => [
  { title: "Busuanzi" },
  { name: "description", content: "Console for a self-hosted busuanzi visitor counter." },
];

// Inline and blocking: picks the theme before the stylesheet paints, so a
// dark-mode visitor never sees a light flash. `data-mode` is Kumo's switch.
const THEME_SCRIPT = `document.documentElement.dataset.mode = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";`;

export function Layout({ children }: { children: ReactNode }) {
  // suppressHydrationWarning: THEME_SCRIPT may already have flipped data-mode,
  // and the locale effect below rewrites `lang` right after hydration.
  return (
    <html lang="zh-CN" data-mode="light" className="isolate" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <script>{THEME_SCRIPT}</script>
        <Meta />
        <Links />
      </head>
      <body className="min-h-dvh">
        <MotionConfig reducedMotion="user">{children}</MotionConfig>
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  useSystemTheme();
  useRefreshDriver();
  const locale = useLocale();
  useEffect(() => {
    document.documentElement.lang = HTML_LANG[locale];
  }, [locale]);
  const t = useT();
  const kumoTranslations = useMemo<KumoTranslationsPartial>(
    () => ({
      layerDialog: { close: t("kumo.close"), cancel: t("common.cancel") },
      label: { optional: t("kumo.optional"), tooltip: t("kumo.optional_hint") },
    }),
    [t],
  );
  return (
    <KumoLocaleProvider translations={kumoTranslations}>
      <LinkProvider component={RouterLink}>
        <Toasty toastManager={toastManager}>
          <Outlet />
        </Toasty>
      </LinkProvider>
    </KumoLocaleProvider>
  );
}

// Shown by the static shell until the app boots.
export function HydrateFallback() {
  return (
    <main className="flex min-h-dvh items-center justify-center">
      <Loader aria-label="Loading" />
    </main>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const navigate = useNavigate();
  const t = useT();
  let title = t("error.title");
  let body = t("error.body");
  if (isRouteErrorResponse(error)) {
    if (error.status === 404) {
      title = t("error.not_found");
      body = "";
    } else if (error.status === 401) {
      title = t("common.error");
      body = t("error.unauthorized");
    } else {
      body = `${body} (HTTP ${error.status})`;
    }
  }
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-2 px-4 text-center">
      <h1 className="text-lg font-semibold text-kumo-strong">{title}</h1>
      {body && <p className="text-base text-kumo-subtle">{body}</p>}
      <div className="mt-4 flex gap-2">
        <Button variant="secondary" onClick={() => navigate(0)}>
          {t("common.refresh")}
        </Button>
        <Button variant="primary" onClick={() => navigate("/app/overview")}>
          {t("error.back")}
        </Button>
      </div>
    </main>
  );
}
