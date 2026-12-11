import { type Locale, t } from "~/i18n";
import { Section } from "./Section";

// Brand mark — a diamond outline on a tinted square, matching the favicon.
function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M3 12l9-9 9 9-9 9-9-9zm9-6.5L5.5 12 12 18.5 18.5 12 12 5.5z" />
    </svg>
  );
}

export function Hero({ locale }: { locale: Locale }) {
  return (
    <Section className="mb-10 text-center" delay={20}>
      <div className="flex items-center justify-center gap-3">
        <div className="hero-icon flex size-10 items-center justify-center rounded-xl bg-kumo-brand/15 text-kumo-link">
          <LogoMark className="size-5" />
        </div>
        <h1 className="text-3xl font-semibold text-kumo-strong sm:text-4xl">{t("brand", locale)}</h1>
      </div>
      <p className="mt-2 text-base text-kumo-subtle">{t("subtitle", locale)}</p>
    </Section>
  );
}
