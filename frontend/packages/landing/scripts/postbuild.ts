import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadEnv } from "vite";

// Runs after `react-router build`: publishes the static output as `dist/`,
// stamps the deploy origin into the text assets that live outside the JS
// bundle, and adds the fallback files static hosts expect.

const root = resolve(import.meta.dirname, "..");
const clientDir = join(root, "build", "client");
const distDir = join(root, "dist");
const FALLBACK_SITE_URL = "https://your-domain.example";
const TEXT_ASSETS = ["llms.txt", "llms-full.txt", "robots.txt", "sitemap.xml"];

function main(): void {
  if (!existsSync(join(clientDir, "index.html"))) {
    throw new Error("build/client/index.html not found — run `react-router build` first");
  }

  // Same resolution as Vite's own build: VITE_SITE_URL from the environment
  // or the package's env files, read through Vite so nothing can drift.
  const { VITE_SITE_URL = "" } = loadEnv("production", root, "VITE_");
  const siteUrl = VITE_SITE_URL.trim().replace(/\/+$/, "");
  if (!siteUrl) {
    console.warn(`[postbuild] VITE_SITE_URL is not set, using ${FALLBACK_SITE_URL} as a placeholder`);
  }
  const origin = siteUrl || FALLBACK_SITE_URL;

  rmSync(distDir, { recursive: true, force: true });
  cpSync(clientDir, distDir, { recursive: true });

  for (const asset of TEXT_ASSETS) {
    const file = join(distDir, asset);
    if (!existsSync(file)) continue;
    writeFileSync(file, readFileSync(file, "utf8").replaceAll("__SITE_URL__", origin));
  }

  // Static hosts (GitHub Pages, Cloudflare Pages, nginx `try_files`) route
  // unknown paths here.
  cpSync(join(distDir, "index.html"), join(distDir, "404.html"));
  writeFileSync(join(distDir, "_redirects"), "/* /index.html 200\n");
  writeFileSync(join(distDir, ".nojekyll"), "");

  console.log(`[postbuild] static site written to ${distDir}`);
}

main();
