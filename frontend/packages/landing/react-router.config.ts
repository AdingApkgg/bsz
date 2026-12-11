import type { Config } from "@react-router/dev/config";

export default {
  // Static prerender of the three locale pages. Rendering on the (build-time)
  // server gives every locale its own <head> — title, canonical, hreflang,
  // og:* — in the HTML, instead of patching it in after hydration.
  ssr: true,
  prerender: ["/", "/en", "/ja"],
  // Static hosting has no `/__manifest` endpoint, so the prerendered pages
  // ship the full route table and can route whatever URL they are served for
  // (unknown paths are caught by the splat route and sent home).
  routeDiscovery: { mode: "initial" },
} satisfies Config;
