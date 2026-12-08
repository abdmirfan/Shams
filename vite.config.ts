/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import pkg from "./package.json" with { type: "json" };
// Built-in climate files: only those listed in data/epw/releases.json are bundled.
import { climateReleasesPlugin } from "./tools/climate/shipping.mjs";

// Tauri expects a fixed dev port and relative asset paths in the bundled app.
export default defineConfig({
  base: "./",
  plugins: [climateReleasesPlugin()],
  // One version number for the whole app (semantic versioning, MAJOR.MINOR.PATCH): package.json.
  // tauri.conf.json reads it too, so the installer, About and saved files always agree.
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: { target: "es2022", chunkSizeWarningLimit: 2000 },
  // rhino3dm and web-ifc load their .wasm from URLs we pass in; keep them out of pre-bundling.
  optimizeDeps: { exclude: ["rhino3dm", "web-ifc"] },
  // ES-module workers, so the import worker can lazy-load rhino3dm / web-ifc as separate chunks.
  worker: { format: "es" },
  test: { include: ["test/**/*.test.ts"], environment: "node" },
});
