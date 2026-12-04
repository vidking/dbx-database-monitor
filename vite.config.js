import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

export default defineConfig({
  // DBX serves plugin assets from its own scheme; absolute URLs would 404.
  base: "./",
  plugins: [
    svelte(),
    { name: "dbx-build-signal", closeBundle() { console.log("DBX_UI_BUILD_SUCCESS"); } },
  ],
  build: {
    outDir: "ui",
    emptyOutDir: true,
    modulePreload: false,
    // The sandboxed plugin document only accepts inlined fonts.
    assetsInlineLimit: 64 * 1024,
  },
});
