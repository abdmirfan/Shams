/**
 * Freeze check: runs the app's long paths in a real browser and measures
 * main-thread blocks (the standing rule "the app never freezes",
 * docs/ladybug-parity.md section 11: a block over 100 ms during a run is a bug).
 *
 *   npx vite build
 *   node --experimental-strip-types test/e2e/make-perf-models.mjs /tmp/noor-models   # optional: big synthetic models
 *   node test/e2e/longtasks.mjs [--models /tmp/noor-models] [--only name,name] [--json out.json] [--strict] [--profile]
 *
 * Starts `vite preview` on port 4173 (or uses NOOR_URL), drives the app through
 * window.shams, and records every main-thread task over 50 ms (the browser's
 * PerformanceObserver "longtask"). Time spent inside WebGL draw calls
 * (renderer.render) is reported apart: in this headless browser WebGL runs on
 * the CPU (SwiftShader), so a single frame of a big model takes far longer
 * than on a real GPU. The verdict uses the block WITHOUT draw time.
 *
 * --profile: CPU profile per step (CDP sampling): the top functions, and
 * "script", our JavaScript and its garbage collection inside the worst long
 * task (native time and blocking GPU read-backs left out; the clocks are lined
 * up approximately, so +/- one 25 ms slice). The tasks left in SwiftShader runs
 * are then frames, not our code.
 *
 * --strict: exit code 1 if any measured step has a block (without draw time)
 * over 100 ms. Playwright is loaded from the project's node_modules, then from
 * PLAYWRIGHT_MODULE, then from the global install.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
const arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const MODELS = arg("--models");
const ONLY = arg("--only")?.split(",");
const JSON_OUT = arg("--json");
const STRICT = args.includes("--strict");
// --profile: CPU profile of the main thread per step; prints the functions with the most self time
// (build with `npx vite build --minify false` for readable names).
const PROFILE = args.includes("--profile");
const LIMIT_MS = 100;

async function loadPlaywright() {
  for (const m of ["playwright", process.env.PLAYWRIGHT_MODULE, "/opt/node-tools/node_modules/playwright/index.mjs"]) {
    if (!m) continue;
    try { return await import(m); } catch { /* next */ }
  }
  throw new Error("Playwright not found: npm i -D playwright, or set PLAYWRIGHT_MODULE");
}

async function startServer() {
  if (process.env.NOOR_URL) return { url: process.env.NOOR_URL, stop: () => {} };
  const p = spawn("npx", ["vite", "preview", "--port", "4173", "--strictPort"], { cwd: ROOT, stdio: "pipe", detached: true });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("vite preview did not start")), 20000);
    p.stdout.on("data", (d) => { if (/localhost:/.test(String(d).replace(/\x1b\[[0-9;]*m/g, ""))) { clearTimeout(t); res(); } });
    p.on("exit", (c) => rej(new Error(`vite preview exited ${c}`)));
  });
  return { url: "http://localhost:4173/", stop: () => { try { process.kill(-p.pid); } catch { p.kill(); } } };
}

// Installed before the app's scripts: long-task observer + draw-call timing.
const INIT = () => {
  const w = window;
  w.__lt = [];
  w.__draws = [];
  new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__lt.push({ s: e.startTime, d: e.duration }); })
    .observe({ type: "longtask", buffered: true });
  w.__hookDraws = () => {
    const r = w.shams?.vp?.renderer;
    if (!r || r.__hooked) return;
    r.__hooked = true;
    const orig = r.render.bind(r);
    r.render = (...a) => { const s = performance.now(); try { return orig(...a); } finally { w.__draws.push({ s, d: performance.now() - s }); } };
  };
  // Summary of the long tasks in [t0, t1]: longest, longest without draw time, count over 100 ms.
  w.__summary = (t0, t1) => {
    const tasks = w.__lt.filter((e) => e.s + e.d >= t0 && e.s <= t1);
    let max = 0, maxJs = 0, over = 0, total = 0;
    for (const e of tasks) {
      let draw = 0;
      for (const d of w.__draws) {
        const a = Math.max(e.s, d.s), b = Math.min(e.s + e.d, d.s + d.d);
        if (b > a) draw += b - a;
      }
      const js = e.d - draw;
      max = Math.max(max, e.d);
      maxJs = Math.max(maxJs, js);
      total += e.d;
      if (js > 100) over++;
    }
    return { tasks: tasks.length, maxMs: Math.round(max), maxNoDrawMs: Math.round(maxJs), over100: over, blockedMs: Math.round(total) };
  };
};

const results = [];

async function main() {
  const { chromium } = await loadPlaywright();
  const server = await startServer();
  const browser = await chromium.launch({
    executablePath: process.env.CHROME ?? (existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined),
    args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--js-flags=--max-old-space-size=8192"],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  page.on("pageerror", (e) => console.log("  pageerror:", e.message));
  page.on("dialog", (d) => d.accept());
  await page.addInitScript(INIT);
  // Model files are served from disk under /__models/.
  const files = new Map();
  const addDir = (dir, names) => { for (const n of names) if (existsSync(join(dir, n))) files.set(n, join(dir, n)); };
  addDir(join(ROOT, "examples"), ["02_baghdad_courtyard_row_house.3dm", "02_baghdad_courtyard_row_house.obj", "02_baghdad_courtyard_row_house.mtl", "03_baghdad_contemporary_shanasheel.3dm"]);
  addDir(join(ROOT, "test/models"), ["tiny_mm.ifc", "tower_m.gltf"]);
  if (MODELS) addDir(MODELS, ["city_500k.obj", "hospital_5m.obj", "big.ifc", "big.3dm"]);
  // Served by vite preview from dist/__models (symlinks; dist is build output, not in git). A route
  // through Playwright would send the bytes over the DevTools protocol, which a 300 MB model crashes.
  const served = join(ROOT, "dist", "__models");
  mkdirSync(served, { recursive: true });
  for (const [n, f] of files) { try { unlinkSync(join(served, n)); } catch { /* none */ } symlinkSync(f, join(served, n)); }
  await page.goto(server.url);
  await page.waitForFunction(() => !!window.shams);
  await page.getByRole("button", { name: "New project" }).click().catch(() => {});
  await page.evaluate(() => window.__hookDraws());

  const now = () => page.evaluate(() => performance.now());
  const cdp = PROFILE ? await page.context().newCDPSession(page) : null;
  if (cdp) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 500 }); }
  // Script time (our JavaScript and the garbage it makes) inside the longest-scripting long task:
  // profile samples aligned with performance.now() by the profile start (the first await after
  // Profiler.start). Native time ("(program)": style, layout, paint, compositing, and GPU work that
  // SwiftShader does on the CPU here) and blocking GPU read-backs are left out.
  const NATIVE = /^\((idle|program)\)$|^(drawImage|getImageData|putImageData|readPixels|getProgramInfoLog|getShaderInfoLog|getProgramParameter|bufferData|bufferSubData|texImage2D|texSubImage2D|linkProgram|compileShader|toBlob|fillRect)$/;
  function jsInTasks(profile, tasks, t0) {
    const byId = new Map(profile.nodes.map((n) => [n.id, n]));
    let t = profile.startTime / 1000; // ms
    const base = t; // ~ t0 (performance.now) at Profiler.start
    const times = [];
    profile.samples.forEach((id, i) => { t += (profile.timeDeltas[i] ?? 0) / 1000; times.push([t - base + t0, (profile.timeDeltas[i + 1] ?? 0) / 1000, byId.get(id).callFrame.functionName]); });
    let best = 0, bestBy = new Map();
    for (const task of tasks) {
      let js = 0;
      const by = new Map();
      for (const [ts, d, fn] of times) if (ts >= task.s && ts < task.s + task.d && !NATIVE.test(fn)) { js += d; by.set(fn || "(anon)", (by.get(fn || "(anon)") ?? 0) + d); }
      if (js > best) { best = js; bestBy = by; }
    }
    // What ran in that task (top functions), printed with --profile.
    const top = [...bestBy].sort((x, y) => y[1] - x[1]).slice(0, 4).filter(([, ms]) => ms >= 5);
    if (top.length) console.log(`      worst task: ${top.map(([f, ms]) => `${f} ${ms.toFixed(0)}`).join(", ")}`);
    return best;
  }
  function printProfile(profile) {
    const self = new Map();
    const byId = new Map(profile.nodes.map((n) => [n.id, n]));
    profile.samples.forEach((id, i) => {
      const n = byId.get(id);
      const f = n.callFrame;
      if (f.functionName === "(idle)") return;
      const key = `${f.functionName || "(anon)"} ${f.url.split("/").pop()}:${f.lineNumber + 1}`;
      self.set(key, (self.get(key) ?? 0) + (profile.timeDeltas[i] ?? 0) / 1000);
    });
    const top = [...self].sort((a, b) => b[1] - a[1]).slice(0, 12);
    for (const [k, ms] of top) if (ms > 15) console.log(`      ${ms.toFixed(0).padStart(6)} ms  ${k}`);
  }
  async function step(model, name, fn, settle = 500) {
    if (ONLY && !ONLY.some((o) => name.includes(o) || model.includes(o))) return;
    if (PROFILE) await cdp.send("Profiler.start");
    const t0 = await now();
    const tProfile = PROFILE ? performance.now() : 0; // node clock, only to keep the order of events
    const w0 = Date.now();
    let error = null;
    try { await fn(); } catch (e) { error = String(e?.message ?? e).slice(0, 200); }
    const wall = (Date.now() - w0) / 1000;
    await page.waitForTimeout(settle);
    const t1 = await now();
    const s = await page.evaluate(([a, b]) => window.__summary(a, b), [t0, t1]);
    if (PROFILE) {
      const profile = (await cdp.send("Profiler.stop")).profile;
      printProfile(profile);
      const tasks = await page.evaluate(([a, b]) => window.__lt.filter((e) => e.s + e.d >= a && e.s <= b), [t0, t1]);
      s.maxJsMs = Math.round(jsInTasks(profile, tasks, t0));
    }
    void tProfile;
    const row = { model, step: name, wallS: +wall.toFixed(2), ...s, ...(error ? { error } : {}) };
    results.push(row);
    console.log(`${model.padEnd(22)} ${name.padEnd(26)} wall ${row.wallS.toFixed(2).padStart(6)} s  max ${String(s.maxMs).padStart(6)} ms  w/o draw ${String(s.maxNoDrawMs).padStart(6)} ms  >100: ${s.over100}${s.maxJsMs != null ? `  script ${String(s.maxJsMs).padStart(5)} ms` : ""}${error ? "  ERROR " + error : ""}`);
  }

  const rail = (id) => page.evaluate((id) => {
    const tab = { model: "model", site: "model", sun: "sun", sunHours: "sun", radiation: "sun", climate: "climate", export: "reports" }[id];
    document.querySelector(`.ribbon [data-tab="${tab}"]`).click();
    document.querySelector(`.ribbon [data-tool="${id}"]`).click();
  }, id);

  const load = (names) => page.evaluate(async (names) => {
    const get = async (n) => new Uint8Array(await (await fetch(`/__models/${encodeURIComponent(n)}`)).arrayBuffer());
    const main = await get(names[0]);
    const comps = [];
    for (const n of names.slice(1)) comps.push({ name: n, bytes: await get(n) });
    const err = await window.shams.loadModel(names[0], main, comps);
    if (err) throw new Error(err);
  }, names);

  const runTool = (tool) => page.evaluate(async (tool) => {
    const t = window.shams[tool];
    await t.run();
    if (t.error) throw new Error(t.error);
  }, tool);

  const models = [
    ["02 house 3DM", ["02_baghdad_courtyard_row_house.3dm"]],
    ["02 house OBJ+MTL", ["02_baghdad_courtyard_row_house.obj", "02_baghdad_courtyard_row_house.mtl"]],
    ["03 house 3DM", ["03_baghdad_contemporary_shanasheel.3dm"]],
    ["IFC tiny", ["tiny_mm.ifc"]],
    ["glTF tower", ["tower_m.gltf"]],
    ["city 500k OBJ", ["city_500k.obj"]],
    ["hospital 5M OBJ", ["hospital_5m.obj"]],
    ["big IFC", ["big.ifc"]],
    ["big 3DM", ["big.3dm"]],
  ].filter(([, n]) => files.has(n[0]));

  for (const [label, names] of models) {
    const big = /500k|5M|big/.test(label);
    await step(label, "import", () => load(names), 1500);
    await page.evaluate(() => window.__hookDraws());
    // Baseline: orbiting the view for 1 s. In this headless browser WebGL and the page compositor
    // run on the CPU (SwiftShader), so frames themselves make long tasks; compare the steps with this.
    await step(label, "navigate (orbit 1 s)", () => page.evaluate(() => new Promise((res) => {
      const vp = window.shams.vp; const t0 = performance.now();
      const tick = () => { vp.nav.rotateLeft?.(0.02); vp.camera.position.applyAxisAngle({ x: 0, y: 0, z: 1, isVector3: true }, 0.02); vp.camera.lookAt(vp.nav.target); vp.requestRender(); if (performance.now() - t0 < 1000) requestAnimationFrame(tick); else res(); };
      tick();
    })));
    if (/IFC tiny|glTF/.test(label)) continue;
    if (/5M/.test(label)) {
      // 2.5M separate faces exceed the 200k cell limit as analysis surfaces: measure the 5M-triangle
      // blocker BVH with a ground grid only (every layer context, 4 m cells).
      await page.evaluate(() => {
        window.shams.s.model.root.traverse((o) => { if (o.isMesh && o.userData.layer !== undefined) o.userData.role = "context"; });
        for (const t of [window.shams.sunHours, window.shams.radiation]) { t.ground = true; t.cellSize = 4; }
      });
    }
    await rail("sunHours");
    await step(label, "sun hours 21 Dec", () => runTool("sunHours"));
    await rail("radiation");
    await step(label, "radiation", () => runTool("radiation"));
    await step(label, "radiation (cached rays)", () => runTool("radiation"));
    if (label === "02 house 3DM" || big) {
      await rail("export");
      await step(label, "export PNG screen", () => page.evaluate(() => window.shams.exporter.run("view")));
      await step(label, "export CSV", () => page.evaluate(async () => { const e = window.shams.exporter; const f = e.s.format; e.s.format = "csv"; try { await e.run("view"); } finally { e.s.format = f; } }));
      if (!big) {
        await step(label, "export PNG A3 300dpi", () => page.evaluate(async () => { const e = window.shams.exporter; const p = e.s.preset; e.s.preset = "paper"; try { await e.run("view"); } finally { e.s.preset = p; } }));
        await step(label, "export PDF A3 300dpi", () => page.evaluate(async () => { const e = window.shams.exporter; const f = e.s.format; e.s.format = "pdf"; try { await e.run("view"); } finally { e.s.format = f; } }));
      }
      await step(label, "project save (snapshot)", () => page.evaluate(async () => { window.__snap = await window.shams.project.snapshot(); }));
      await step(label, "project open", () => page.evaluate(async () => { const ok = await window.shams.project.openBytes(window.__snap.bytes, null); window.__snap = null; if (!ok) throw new Error("open failed"); }), 1500);
    }
  }

  await step("-", "climate charts open", async () => { await rail("climate"); await page.waitForTimeout(1500); });
  const tabCount = await page.evaluate(() => document.querySelectorAll(".climate-tabs .climate-tab").length);
  for (let i = 0; i < tabCount; i++) {
    await step("-", `chart tab ${i + 1}`, () => page.evaluate(async (i) => {
      document.querySelectorAll(".climate-tabs .climate-tab")[i].click();
      await new Promise((r) => setTimeout(r, 800));
    }, i));
  }
  await step("-", "export chart PNG", () => page.evaluate(() => window.shams.exporter.run("chart")));
  await step("-", "Methods open", () => page.evaluate(async () => { document.querySelector(".linklike")?.click(); await new Promise((r) => setTimeout(r, 300)); }));
  await page.keyboard.press("Escape");
  await step("-", "Guide open", () => page.evaluate(async () => { [...document.querySelectorAll("button")].find((b) => /guide|preparing/i.test(b.textContent))?.click(); await new Promise((r) => setTimeout(r, 300)); }));

  await browser.close();
  server.stop();
  if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify(results, null, 1));
  const bad = results.filter((r) => r.maxNoDrawMs > LIMIT_MS);
  console.log(`\n${bad.length} step(s) with a main-thread block over ${LIMIT_MS} ms (draw time excluded).`);
  if (STRICT && bad.length) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(2); });
