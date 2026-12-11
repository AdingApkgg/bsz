import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { VITE_BASE } from "./base.ts";

export default defineConfig({
  base: VITE_BASE,
  plugins: [tailwindcss(), reactRouter()],
  resolve: {
    tsconfigPaths: true,
  },
  server: {
    port: 12705,
  },
  preview: {
    port: 12705,
  },
});
