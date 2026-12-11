import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [tailwindcss(), reactRouter()],
  // Two dev servers on one package race on node_modules/.vite; point the second one elsewhere.
  cacheDir: process.env.BSZ_VITE_CACHE_DIR || undefined,
  resolve: { tsconfigPaths: true },
  server: { port: 12702, strictPort: true },
  preview: { port: 12702, strictPort: true },
});
