import { Button } from "@cloudflare/kumo/components/button";
import { Text } from "@cloudflare/kumo/components/text";
import { MotionConfig } from "motion/react";
import { type ReactNode, useEffect } from "react";
import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useNavigate,
  useParams,
} from "react-router";
import { HTML_LANG, localeFromSplat, t } from "~/i18n";
import { FAVICON, siteMeta } from "~/seo";
import type { Route } from "./+types/root";
import "./app.css";

export const links: Route.LinksFunction = () => [{ rel: "icon", type: "image/svg+xml", href: FAVICON }];

// Locale-independent tags live here; the locale route merges its own meta on top.
export const meta: Route.MetaFunction = () => siteMeta();

// Inline and blocking: picks the theme before the stylesheet paints, so a
// dark-mode visitor never sees a light flash. `data-mode` is Kumo's switch.
const THEME_SCRIPT = `document.documentElement.dataset.mode = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";`;

export function Layout({ children }: { children: ReactNode }) {
  // Params come from the deepest matched route, i.e. this route's splat.
  const locale = localeFromSplat(useParams()["*"]);
  return (
    // suppressHydrationWarning: THEME_SCRIPT may already have flipped data-mode.
    <html lang={HTML_LANG[locale]} data-mode="light" className="isolate" suppressHydrationWarning>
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
  return <Outlet />;
}

// The theme follows the OS; there is no manual toggle.
function useSystemTheme() {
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

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const navigate = useNavigate();
  const locale = localeFromSplat(useParams()["*"]);
  const status = isRouteErrorResponse(error) ? error.status : null;
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col items-center justify-center gap-3 px-4 py-10 text-center">
      <Text variant="heading" size="lg" as="h1">
        {t("error_title", locale)}
      </Text>
      <Text variant="secondary" as="p">
        {status === null ? t("error_body", locale) : `${t("error_body", locale)} (HTTP ${status})`}
      </Text>
      <Button variant="secondary" onClick={() => void navigate("/")}>
        {t("error_home", locale)}
      </Button>
    </main>
  );
}
