import type { Config } from "@react-router/dev/config";
import { ROUTER_BASENAME } from "./base.ts";

// The console is a pure SPA: no server rendering, one `index.html` shell.
// `dist/` is meant to sit on its own (sub)domain and talk to a busuanzi
// backend chosen at runtime, so there is nothing to prerender per route.
export default {
  ssr: false,
  // Every route is in the initial manifest, so unknown paths (served the SPA
  // shell by `_redirects` / nginx `try_files`) can be matched without a
  // `/__manifest` endpoint.
  routeDiscovery: { mode: "initial" },
  basename: ROUTER_BASENAME,
} satisfies Config;
