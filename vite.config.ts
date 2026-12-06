/// <reference types="vitest/config" />
import { defineConfig } from "vite";

// Tauri expects a fixed dev port and relative asset paths in the bundled app.
export default defineConfig({
  base: "./",
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: { target: "es2022", chunkSizeWarningLimit: 2000 },
  // rhino3dm and web-ifc load their .wasm from URLs we pass in; keep them out of pre-bundling.
  optimizeDeps: { exclude: ["rhino3dm", "web-ifc"] },
  // ES-module workers, so the import worker can lazy-load rhino3dm / web-ifc as separate chunks.
  worker: { format: "es" },
  test: { include: ["test/**/*.test.ts"], environment: "node" },
});
