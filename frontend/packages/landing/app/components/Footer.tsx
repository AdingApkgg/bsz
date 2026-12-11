import { GITHUB_URL, type Locale, t } from "~/i18n";

const LINKS = [
  // /llms.txt and /sitemap.xml are emitted by the postbuild script; these are
  // the conventional URLs crawlers and curious humans look for.
  { href: GITHUB_URL, label: "GitHub" },
  { href: "/llms.txt", label: "llms.txt" },
  { href: "/sitemap.xml", label: "sitemap" },
];

export function Footer({ locale }: { locale: Locale }) {
  return (
    <footer className="mt-2 border-t border-kumo-hairline py-8 text-center text-sm text-kumo-subtle">
      <nav className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
        {LINKS.map((link, index) => (
          <span key={link.href} className="flex items-center gap-3">
            {index > 0 ? <span aria-hidden="true">·</span> : null}
            <a
              href={link.href}
              target="_blank"
              rel="noopener external"
              className="underline decoration-kumo-line underline-offset-4 hover:decoration-kumo-default hover:text-kumo-default"
            >
              {link.label}
            </a>
          </span>
        ))}
      </nav>
      <p className="mt-3">{t("footer_tagline", locale)}</p>
    </footer>
  );
}
