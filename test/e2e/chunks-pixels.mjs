/**
 * Display chunks draw exactly what one mesh draws (2 GB work, step 6).
 * Renders two overlapping meshes (opaque, then transparent double-sided, with
 * shadows) plain and as display chunks in a real browser, and compares every
 * byte of the two images.
 *
 *   node test/e2e/chunks-pixels.mjs            # headless Chromium (SwiftShader)
 *   NOOR_GPU=1 node test/e2e/chunks-pixels.mjs # headed, on the machine's GPU (Windows: Direct3D 11)
 *
 * Exit code 1 if any byte differs.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const out = mkdtempSync(join(tmpdir(), "noor-chunks-"));
await build({
  root: ROOT,
  logLevel: "warn",
  configFile: false,
  build: {
    outDir: out,
    emptyOutDir: true,
    minify: false,
    lib: { entry: join(ROOT, "test/e2e/chunks-pixels.entry.ts"), formats: ["iife"], name: "chunks", fileName: () => "bundle.js" },
  },
});
writeFileSync(join(out, "index.html"), '<html><body><script src="bundle.js"></script></body></html>');

async function playwright() {
  for (const m of ["playwright", process.env.PLAYWRIGHT_MODULE, "/opt/node-tools/node_modules/playwright/index.mjs"]) {
    if (!m) continue;
    try { return await import(m); } catch { /* next */ }
  }
  throw new Error("Playwright not found: npm i -D playwright, or set PLAYWRIGHT_MODULE");
}
const { chromium } = await playwright();
const gpu = process.env.NOOR_GPU === "1";
const browser = await chromium.launch(gpu ? { headless: false } : { args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage();
await page.goto(pathToFileURL(join(out, "index.html")).href);
const res = await page.evaluate(() => window.run());
const renderer = await page.evaluate(() => {
  const gl = document.createElement("canvas").getContext("webgl2");
  const ext = gl?.getExtension("WEBGL_debug_renderer_info");
  return gl ? String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : "none";
});
await browser.close();
console.log(`GPU: ${renderer}`);
let bad = false;
for (const [k, v] of Object.entries(res)) {
  console.log(`${k}: ${v.diff} bytes differ (${v.chunks} chunk objects)`);
  if (v.diff !== 0 || v.chunks === 0) bad = true;
}
process.exit(bad ? 1 : 0);
