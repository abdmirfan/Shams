// What built-in climate data ships in the app, and the checks that keep anything else out.
//
// data/epw/releases.json is the only source of truth: the Vite plugin below bundles exactly the
// files it lists (there is no glob over data/epw), and `npm run check:climate` (run before and
// after `vite build`, so by every `tauri build`) refuses to build when
//   - the manifest lists a station-corrected ("c") release, a comparison-point (_airport) file,
//     a third-party file (TMYx, OneBuilding), a badly named or missing file, or a default that is
//     not listed;
//   - any such internal file sits anywhere under data/epw/ (where it could be committed or
//     bundled by mistake; internal builds go to data/internal/, see tools/climate/README.md);
//   - the built app (dist/) contains an EPW file that the manifest does not list.
//
// Plain Node ESM with no dependencies, so the build, the Vite config and the tests share it.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
export const MANIFEST = "data/epw/releases.json";
export const VIRTUAL_ID = "virtual:noor-climate-releases";

/** Shippable release names: plain "YYYY.N" or a lettered processing other than "c". */
const RELEASE = /^(\d{4})\.([12])([a-z]?)$/;
/** File name of a shipped city file; group 1 = city, group 2 = release. */
export const FILE_RE = /^IRQ_([A-Za-z]+)_ERA5-Shams_(\d{4}\.[12][a-z]?)\.epw$/;
/** Never shippable, wherever they appear (names or folders). */
export const FORBIDDEN = [
  { re: /tmyx/i, why: "third-party TMYx file (internal comparison only)" },
  { re: /onebuilding/i, why: "third-party OneBuilding file (internal comparison only)" },
  { re: /_airport/i, why: "comparison-point build (internal only)" },
  { re: /(^|[^0-9])\d{4}\.[12]c($|[^a-z])/i, why: "station-corrected (c) release (WMO Res. 40 notice; never shipped)" },
];

function forbiddenWhy(name) {
  return FORBIDDEN.find((f) => f.re.test(name))?.why ?? null;
}

export function readManifest(root = ROOT) {
  return JSON.parse(readFileSync(join(root, MANIFEST), "utf8"));
}

/**
 * Check the manifest. Returns { errors, files } where files = [{ site, release, file, path }]
 * (path relative to root, forward slashes) in manifest order.
 */
export function validateManifest(m, root = ROOT) {
  const errors = [];
  const files = [];
  if (!m || typeof m !== "object") return { errors: ["manifest is not an object"], files };
  if (!Array.isArray(m.releases) || !m.releases.length) errors.push("manifest lists no releases");
  const names = new Set();
  for (const r of m.releases ?? []) {
    const rel = String(r?.release ?? "");
    const mm = RELEASE.exec(rel);
    if (!mm) { errors.push(`release "${rel}" is not a release name like 2026.2 or 2026.2b`); continue; }
    if (mm[3] === "c") { errors.push(`release ${rel} is station-corrected and must never ship`); continue; }
    if (names.has(rel)) errors.push(`release ${rel} is listed twice`);
    names.add(rel);
    if (!Array.isArray(r.files) || !r.files.length) { errors.push(`release ${rel} lists no files`); continue; }
    const sites = new Set();
    for (const f of r.files) {
      const file = String(f);
      const why = forbiddenWhy(file);
      if (why) { errors.push(`${rel}/${file}: ${why}`); continue; }
      const fm = FILE_RE.exec(file);
      if (!fm || fm[2] !== rel) { errors.push(`${rel}/${file}: name must be IRQ_<City>_ERA5-Shams_${rel}.epw`); continue; }
      const site = fm[1].toLowerCase();
      if (sites.has(site)) errors.push(`${rel}: ${fm[1]} listed twice`);
      sites.add(site);
      const path = `data/epw/${rel}/${file}`;
      if (!existsSync(join(root, path))) { errors.push(`${path} is listed but missing`); continue; }
      files.push({ site, release: rel, file, path });
    }
  }
  if (typeof m.default !== "string" || !names.has(m.default)) errors.push(`default "${m.default}" is not a listed release`);
  return { errors, files };
}

/** Internal or third-party files anywhere under data/epw/ (relative paths with the reason). */
export function scanForbidden(root = ROOT) {
  const found = [];
  const base = join(root, "data", "epw");
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const why = forbiddenWhy(name);
      if (why) found.push({ path: relative(root, p).split("\\").join("/"), why });
      else if (statSync(p).isDirectory()) walk(p);
    }
  };
  walk(base);
  return found;
}

/** EPW files in a built app folder that the manifest does not list (Vite adds "-<hash>" to names). */
export function checkDist(distDir, files) {
  const listed = new Set(files.map((f) => f.file.replace(/\.epw$/i, "")));
  const errors = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) { walk(p); continue; }
      const why = forbiddenWhy(name);
      if (why && /\.(epw|csv|json|zip)$/i.test(name)) { errors.push(`${name} in the build: ${why}`); continue; }
      if (!/\.epw$/i.test(name)) continue;
      const stem = name.replace(/\.epw$/i, "").replace(/-[A-Za-z0-9_-]{6,}$/, "");
      if (!listed.has(stem)) errors.push(`${name} in the build is not listed in ${MANIFEST}`);
    }
  };
  if (!existsSync(distDir)) return [`${distDir} does not exist`];
  walk(distDir);
  return errors;
}

/** Every check before a build; returns error strings (empty = safe to build). */
export function preBuildErrors(root = ROOT) {
  let m;
  try {
    m = readManifest(root);
  } catch (e) {
    return [`${MANIFEST} cannot be read: ${e.message}`];
  }
  const { errors } = validateManifest(m, root);
  for (const f of scanForbidden(root)) errors.push(`${f.path}: ${f.why}; move it to data/internal/ (git-ignored, never bundled)`);
  return errors;
}

/**
 * What the Methods page says about each listed release, from the manifest and the release's own
 * build report (Baghdad, the example city of the text): { release: { processing, period,
 * typicalMonths, annual: { ghi, dni, dhi } kWh/m² } }. Fields the files do not provide are null (the vitest suite requires them for
 * every listed release, so a release cannot ship with a Methods text that describes another one).
 */
export function releaseInfo(m, root = ROOT) {
  const out = {};
  for (const r of m.releases ?? []) {
    const rel = String(r?.release ?? "");
    const report = join(root, "data/epw", rel, `IRQ_Baghdad_ERA5-Shams_${rel}_report.json`);
    let period = null, typicalMonths = null, annual = null;
    if (existsSync(report)) {
      const j = JSON.parse(readFileSync(report, "utf8"));
      period = typeof j.period === "string" ? j.period : null;
      typicalMonths = j.typical_months && typeof j.typical_months === "object" ? j.typical_months : null;
      const a = j.annual;
      if (a && [a.ghi_kWh_m2, a.dni_kWh_m2, a.dhi_kWh_m2].every((v) => typeof v === "number")) annual = { ghi: a.ghi_kWh_m2, dni: a.dni_kWh_m2, dhi: a.dhi_kWh_m2 };
    }
    out[rel] = { processing: typeof r.processing === "string" ? r.processing : null, period, typicalMonths, annual };
  }
  return out;
}

/** Source of the virtual module that builtin.ts imports: one ?url import per listed file, nothing else. */
export function virtualModuleSource(root = ROOT) {
  const m = readManifest(root);
  const { errors, files } = validateManifest(m, root);
  if (errors.length) throw new Error(`${MANIFEST}:\n  ${errors.join("\n  ")}`);
  const imports = files.map((f, i) => `import u${i} from ${JSON.stringify("/" + f.path + "?url")};`);
  const list = files.map((f, i) => `  { site: ${JSON.stringify(f.site)}, release: ${JSON.stringify(f.release)}, url: u${i} },`);
  return [
    ...imports,
    `export const DEFAULT_RELEASE = ${JSON.stringify(m.default)};`,
    `export const RELEASE_INFO = ${JSON.stringify(releaseInfo(m, root))};`,
    "export const FILES = [", ...list, "];", "",
  ].join("\n");
}

/** Vite plugin: provides the virtual module; in a production build, stops on any pre-build error. */
export function climateReleasesPlugin() {
  const resolved = "\0" + VIRTUAL_ID;
  let building = false;
  return {
    name: "noor-climate-releases",
    configResolved(c) {
      building = c.command === "build" && !c.build?.ssr && !process.env.VITEST;
    },
    buildStart() {
      this.addWatchFile?.(join(ROOT, MANIFEST));
      const errors = preBuildErrors();
      if (!errors.length) return;
      const msg = `Climate data that must not ship:\n  ${errors.join("\n  ")}`;
      if (building) this.error(msg);
      else this.warn(msg);
    },
    resolveId(id) {
      return id === VIRTUAL_ID ? resolved : null;
    },
    load(id) {
      return id === resolved ? virtualModuleSource() : null;
    },
  };
}

// CLI: node tools/climate/shipping.mjs [--dist <folder>]
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf("--dist");
  const errors = preBuildErrors();
  let files = [];
  try {
    files = validateManifest(readManifest()).files;
  } catch { /* reported above */ }
  if (i > 0) errors.push(...checkDist(resolve(process.argv[i + 1] ?? "dist"), files));
  if (errors.length) {
    console.error(`check:climate failed (${basename(MANIFEST)}):\n  ${errors.join("\n  ")}`);
    process.exit(1);
  }
  const rel = [...new Set(files.map((f) => f.release))].join(", ");
  console.log(`check:climate ok: ${files.length} files of release(s) ${rel}${i > 0 ? `; the build contains only these` : ""}; default ${readManifest().default}`);
}
