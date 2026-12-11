import { type MetaDescriptor, Navigate, redirect, useParams } from "react-router";
import { CodeProvider } from "~/components/CodeBlock";
import { Comments } from "~/components/Comments";
import { Footer } from "~/components/Footer";
import { Hero } from "~/components/Hero";
import { SiteHeader } from "~/components/SiteHeader";
import { Stats } from "~/components/Stats";
import {
  ApiSection,
  ExampleSection,
  Features,
  GetSection,
  PutSection,
  QuickStartSection,
  ResponseSection,
} from "~/components/sections";
import { isLocaleSplat, localeFromSplat, t } from "~/i18n";
import { localeMeta } from "~/seo";
import type { Route } from "./+types/home";

// One route serves `/`, `/en` and `/ja` through its splat, so switching
// language swaps text in place instead of remounting the page (the stats
// widget keeps its count, Artalk is re-initialized on purpose).
// Anything that is not a locale path is sent home. On the server this is a
// real redirect; on static hosting the prerendered page does it in the browser
// through <Navigate> below.
export function loader({ params }: Route.LoaderArgs): Response | null {
  return isLocaleSplat(params["*"]) ? null : redirect("/");
}

export function meta({ params }: Route.MetaArgs): MetaDescriptor[] {
  return localeMeta(localeFromSplat(params["*"]));
}

export default function Home() {
  const splat = useParams()["*"];
  if (!isLocaleSplat(splat)) return <Navigate to="/" replace />;
  const locale = localeFromSplat(splat);

  return (
    <main className="mx-auto w-full max-w-3xl px-4 pt-4 pb-10 sm:px-6">
      <CodeProvider copyLabel={t("copy_code", locale)} copiedLabel={t("copied", locale)}>
        <SiteHeader locale={locale} />
        <Hero locale={locale} />
        <Stats locale={locale} delay={60} />
        <Features locale={locale} delay={100} />
        <ApiSection locale={locale} delay={140} />
        <ResponseSection locale={locale} delay={180} />
        <QuickStartSection locale={locale} delay={220} />
        <ExampleSection locale={locale} delay={260} />
        <GetSection locale={locale} delay={300} />
        <PutSection locale={locale} delay={340} />
        <Comments locale={locale} delay={380} />
        <Footer locale={locale} />
      </CodeProvider>
    </main>
  );
}
