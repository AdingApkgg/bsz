import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vite";
import { VITE_BASE } from "./base.ts";

/**
 * React Router prerenders through an in-process preview server whose requests have a hard 10 s
 * budget, and the first request also pays for importing the whole server bundle. On a slow or busy
 * disk (cold node_modules, a Rust build running next to this one) that import alone can exceed the
 * budget and fail the build, so load the bundle before the prerender requests start.
 */
function prerenderWarmup(): Plugin {
  let serverEntry: string | undefined;
  return {
    name: "bsz-prerender-warmup",
    apply: "build",
    configResolved(config) {
      const outDir = config.environments.ssr?.build.outDir;
      serverEntry = outDir ? path.resolve(config.root, outDir, "index.js") : undefined;
    },
    buildApp: {
      // After Vite writes this build, before React Router's enforce: "post" prerender.
      // A pre hook would cache the previous build's basename and assets.
      order: "post",
      async handler() {
        if (serverEntry && existsSync(serverEntry)) await import(pathToFileURL(serverEntry).href);
      },
    },
  };
}

export default defineConfig({
  base: VITE_BASE,
  plugins: [tailwindcss(), reactRouter(), prerenderWarmup()],
  // Two dev servers on one package race on node_modules/.vite; point the second one elsewhere.
  cacheDir: process.env.BSZ_VITE_CACHE_DIR || undefined,
  resolve: {
    tsconfigPaths: true,
  },
  server: {
    port: 12705,
    strictPort: true,
  },
  preview: {
    port: 12705,
    strictPort: true,
  },
});
