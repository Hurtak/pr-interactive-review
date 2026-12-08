import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const root = dirname(fileURLToPath(import.meta.url));

// Builds app/page/app.ts (and core.ts) into one browser IIFE bundle at app/page/dist/app.js
// so app/lib/inline.ts can embed it directly inside the standalone HTML review page.
export default defineConfig({
  cacheDir: process.env.PR_REVIEW_VITE_CACHE_DIR || undefined,
  build: {
    outDir: resolve(root, "app/page/dist"),
    emptyOutDir: true,
    minify: false,
    sourcemap: false,
    lib: {
      entry: resolve(root, "app/page/app.ts"),
      formats: ["iife"],
      name: "PRInteractiveReview",
      fileName: () => "app.js",
    },
    rolldownOptions: {
      output: {
        intro: '"use strict";',
      },
    },
  },
});
