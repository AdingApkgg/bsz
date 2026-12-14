import type { MetaDescriptor } from "react-router";
import { dict, HTML_LANG, LOCALE_LIST, type Locale, localePath, OG_LOCALE, siteUrl } from "./i18n";

// Everything in <head> that depends on the locale. React Router runs this
// once per prerendered route, so each locale ships with its own title,
// canonical, hreflang set and Open Graph tags in the static HTML.

const OG_IMAGE_ALT = "不蒜子.rs — 自托管的网站访客计数器";

function alternateLinks(): MetaDescriptor[] {
  const links: MetaDescriptor[] = LOCALE_LIST.map((l) => ({
    tagName: "link",
    rel: "alternate",
    hreflang: HTML_LANG[l],
    href: siteUrl(localePath(l)),
  }));
  // x-default points at the apex, which is also the zh page.
  links.push({ tagName: "link", rel: "alternate", hreflang: "x-default", href: siteUrl("/") });
  return links;
}

export function localeMeta(locale: Locale): MetaDescriptor[] {
  const entry = dict[locale];
  const url = siteUrl(localePath(locale));

  return [
    { title: entry.meta_title },
    { name: "description", content: entry.meta_description },
    { tagName: "link", rel: "canonical", href: url },
    { property: "og:url", content: url },
    { property: "og:locale", content: OG_LOCALE[locale] },
    { property: "og:title", content: entry.meta_title },
    { property: "og:description", content: entry.meta_description },
    { name: "twitter:title", content: entry.meta_title },
    { name: "twitter:description", content: entry.meta_description },
    ...alternateLinks(),
    ...LOCALE_LIST.filter((l) => l !== locale).map((l) => ({
      property: "og:locale:alternate",
      content: OG_LOCALE[l],
    })),
    { "script:ld+json": howTo(locale) },
  ];
}

// Head tags shared by every locale.
export function siteMeta(): MetaDescriptor[] {
  return [
    {
      name: "keywords",
      content: "busuanzi,不蒜子,visitor counter,网站统计,page view,PV,UV,self-hosted,rust,postgresql,valkey",
    },
    { name: "author", content: "AdingApkgg" },
    { name: "robots", content: "index, follow" },
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: "Busuanzi" },
    { property: "og:image", content: siteUrl("/og.png") },
    { property: "og:image:type", content: "image/png" },
    { property: "og:image:width", content: "1200" },
    { property: "og:image:height", content: "630" },
    { property: "og:image:alt", content: OG_IMAGE_ALT },
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:image", content: siteUrl("/og.png") },
    { name: "twitter:image:alt", content: OG_IMAGE_ALT },
    { "script:ld+json": softwareApplication() },
  ];
}

export const FAVICON =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%233b82f6'><path d='M3 12l9-9 9 9-9 9-9-9zm9-6.5L5.5 12 12 18.5 18.5 12 12 5.5z'/></svg>";

// HowTo structured data — gives AI assistants (Perplexity, ChatGPT Search,
// Google AI Overviews) a parseable recipe for the 3-step quickstart so they
// can cite each step verbatim.
function howTo(locale: Locale) {
  const entry = dict[locale];
  return {
    "@context": "https://schema.org",
    "@type": "HowTo",
    name: entry.quickstart_title,
    description: entry.quickstart_hint,
    inLanguage: HTML_LANG[locale],
    step: [
      {
        "@type": "HowToStep",
        position: 1,
        name: entry.quickstart_step1,
        text: entry.quickstart_step1_text,
      },
      {
        "@type": "HowToStep",
        position: 2,
        name: entry.quickstart_step2,
        text: entry.quickstart_step2_text,
      },
      {
        "@type": "HowToStep",
        position: 3,
        name: entry.quickstart_step3,
        text: entry.quickstart_step3_text,
      },
    ],
  };
}

function softwareApplication() {
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "Busuanzi",
    alternateName: "不蒜子",
    description: "Self-hosted visitor counter powered by Rust, PostgreSQL, and Valkey.",
    applicationCategory: "DeveloperApplication",
    operatingSystem: "Linux, macOS, Windows",
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    author: {
      "@type": "Person",
      name: "AdingApkgg",
      url: "https://github.com/AdingApkgg",
    },
    codeRepository: "https://github.com/AdingApkgg/bsz",
    screenshot: siteUrl("/og.png"),
    image: siteUrl("/og.png"),
    inLanguage: ["zh-CN", "en", "ja"],
    softwareHelp: { "@type": "CreativeWork", url: siteUrl("/llms.txt") },
  };
}
