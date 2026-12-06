/// <reference types="vitest/config" />
import { defineConfig } from "vite";

// Tauri expects a fixed dev port and relative asset paths in the bundled app.
export default defineConfig({
  base: "./",
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: { target: "es2022", chunkSizeWarningLimit: 2000 },
  // rhino3dm loads its .wasm next to the JS file; keep it out of pre-bundling.
  optimizeDeps: { exclude: ["rhino3dm"] },
  test: { include: ["test/**/*.test.ts"], environment: "node" },
});
