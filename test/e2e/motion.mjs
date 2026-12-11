/**
 * Simplified view while moving (src/viewport/motion.ts), in a real browser:
 * while the camera is dragged on a slow machine the view goes light (pixel
 * ratio 1, no edges, no ambient occlusion); after the drag the full view
 * comes back, and the still image is the same, byte for byte, as before the
 * drag. A project thumbnail taken during the drag is the full view too. "Slow"
 * is forced (slowMs 0) so the check does not depend on the machine.
 *
 *   npx vite build && node test/e2e/motion.mjs
 *
 * Exit code 1 on any failure.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, symlinkSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

async function loadPlaywright() {
  for (const m of ["playwright", process.env.PLAYWRIGHT_MODULE, "/opt/node-tools/node_modules/playwright/index.mjs"]) {
    if (!m) continue;
    try { return await import(m); } catch { /* next */ }
  }
  throw new Error("Playwright not found");
}

async function startServer() {
  const p = spawn("npx", ["vite", "preview", "--port", "4174", "--strictPort"], { cwd: ROOT, stdio: "pipe", detached: true });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("vite preview did not start")), 20000);
    p.stdout.on("data", (d) => { if (/localhost:/.test(String(d).replace(/\x1b\[[0-9;]*m/g, ""))) { clearTimeout(t); res(); } });
    p.on("exit", (c) => rej(new Error(`vite preview exited ${c}`)));
  });
  return { url: "http://localhost:4174/", stop: () => { try { process.kill(-p.pid); } catch { p.kill(); } } };
}

const failures = [];
const check = (ok, what) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) failures.push(what); };

const { chromium } = await loadPlaywright();
const served = join(ROOT, "dist", "__models");
mkdirSync(served, { recursive: true });
const names = ["02_baghdad_courtyard_row_house.obj", "02_baghdad_courtyard_row_house.mtl"];
for (const n of names) { try { unlinkSync(join(served, n)); } catch { /* none */ } symlinkSync(join(ROOT, "examples", n), join(served, n)); }
const server = await startServer();
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 2 });
  page.on("pageerror", (e) => console.log("  pageerror:", e.message));
  await page.goto(server.url);
  await page.waitForFunction(() => !!window.shams);
  await page.getByRole("button", { name: "New project" }).click().catch(() => {});
  await page.evaluate(async (names) => {
    const get = async (n) => new Uint8Array(await (await fetch(`/__models/${encodeURIComponent(n)}`)).arrayBuffer());
    const err = await window.shams.loadModel(names[0], await get(names[0]), [{ name: names[1], bytes: await get(names[1]) }]);
    if (err) throw new Error(err);
    await window.shams.vp.displayReady();
  }, names);
  const canvas = page.locator("canvas.viewport-canvas");
  const settle = () => page.waitForTimeout(600);
  await settle();
  const state = () => page.evaluate(() => {
    const vp = window.shams.vp;
    return { light: vp.motion.light, ratio: vp.renderer.getPixelRatio() };
  });
  const before = await state();
  check(before.ratio === 2 && !before.light, `full view at start (pixel ratio ${before.ratio})`);
  // The same drag twice from the same camera: once with every frame fast (the view never goes
  // light), once with every frame slow. The still images after the two drags must be identical.
  await page.evaluate(() => {
    const vp = window.shams.vp;
    window.__cam = { p: vp.camera.position.clone(), q: vp.camera.quaternion.clone(), t: vp.nav.target.clone(), z: vp.camera.zoom };
  });
  const restore = () => page.evaluate(() => {
    const vp = window.shams.vp, c = window.__cam;
    vp.camera.position.copy(c.p); vp.camera.quaternion.copy(c.q); vp.nav.target.copy(c.t); vp.camera.zoom = c.z;
    vp.camera.updateProjectionMatrix(); vp.camera.updateMatrixWorld(); vp.requestRender();
  });
  const box = await canvas.boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const drag = async (slowMs) => {
    await restore();
    await settle();
    await page.evaluate((ms) => { window.shams.vp.motion.opts.slowMs = ms; }, slowMs);
    await page.mouse.move(cx, cy);
    await page.mouse.down({ button: "right" });
    let during = null;
    for (let i = 1; i <= 20; i++) {
      await page.mouse.move(cx + i * 6, cy + i * 2, { steps: 4 });
      const s = await state();
      if (s.light) during = s;
    }
    await page.mouse.up({ button: "right" });
    await settle();
    return { during, after: await state(), shot: await canvas.screenshot() };
  };
  for (const mode of ["shaded", "rendered"]) {
    await page.evaluate((m) => window.shams.display.set(m), mode); // rendered: ambient occlusion on
    const fast = await drag(1e9);
    check(!fast.during, `${mode}: a machine that keeps up never sees the light view`);
    const slow = await drag(0);
    check(!!slow.during, `${mode}: the view goes light while the camera is dragged on a slow machine`);
    check(slow.during?.ratio === 1, `${mode}: pixel ratio 1 while moving (${slow.during?.ratio})`);
    check(!slow.after.light && slow.after.ratio === 2, `${mode}: full view back after the drag (pixel ratio ${slow.after.ratio})`);
    check(Buffer.compare(fast.shot, slow.shot) === 0, `${mode}: the still image after the drag is the same with and without the light view (${fast.shot.length} / ${slow.shot.length} bytes)`);
    // Review NS5: a thumbnail taken during a slow drag (a Save or autosave then) is the full view,
    // the same as one taken from the same camera once the view has settled. The thumbnail's dither
    // noise is made repeatable for the comparison.
    const thumb = () => page.evaluate(async () => {
      const random = Math.random;
      Math.random = () => 0.5;
      try {
        const b = await window.shams.captureThumbnail();
        return { light: window.shams.vp.motion.light, png: b ? Array.from(b) : null };
      } finally {
        Math.random = random;
      }
    });
    await restore();
    await settle();
    await page.evaluate(() => { window.shams.vp.motion.opts.slowMs = 0; });
    await page.mouse.move(cx, cy);
    await page.mouse.down({ button: "right" });
    let light = false;
    for (let i = 1; i <= 20 && !light; i++) {
      await page.mouse.move(cx + i * 6, cy + i * 2, { steps: 4 });
      light = (await state()).light;
    }
    check(light, `${mode}: light view before the thumbnail is taken`);
    const during = await thumb(); // the button is still held, within settleMs of the last move
    await page.mouse.up({ button: "right" });
    await settle();
    const after = await thumb();
    check(!during.light, `${mode}: taking a thumbnail ends the light view`);
    check(!!during.png && !!after.png && Buffer.compare(Buffer.from(during.png), Buffer.from(after.png)) === 0, `${mode}: a thumbnail taken during the drag is the full view (${during.png?.length} / ${after.png?.length} bytes)`);
  }
} finally {
  await browser.close();
  server.stop();
}
if (failures.length) { console.log(`${failures.length} failed`); process.exit(1); }
console.log("all passed");
