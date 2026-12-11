import { cpSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { VITE_BASE } from "../base.ts";

// Runs after `react-router build`: publishes the SPA as `dist/` and adds the
// fallback files static hosts expect so deep links like /app/sites/x work.

const root = resolve(import.meta.dirname, "..");
const clientDir = join(root, "build", "client");
const distDir = join(root, "dist");

function main(): void {
  if (!existsSync(join(clientDir, "index.html"))) {
    throw new Error("build/client/index.html not found — run `react-router build` first");
  }

  rmSync(distDir, { recursive: true, force: true });
  cpSync(clientDir, distDir, { recursive: true });

  // GitHub Pages serves 404.html for unknown paths; Cloudflare Pages and
  // nginx (`try_files $uri /index.html`) rewrites to index.html.
  cpSync(join(distDir, "index.html"), join(distDir, "404.html"));
  // With BASE_PATH=/dash the files are served from that sub-path.
  const base = VITE_BASE.replace(/\/+$/, "");
  writeFileSync(join(distDir, "_redirects"), `${base}/* ${base}/index.html 200\n`);
  writeFileSync(join(distDir, ".nojekyll"), "");

  console.log(`[postbuild] SPA written to ${distDir}`);
}

main();
