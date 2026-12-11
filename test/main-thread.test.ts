/**
 * Standing rule "the app never freezes" (docs/ladybug-parity.md section 11):
 * the heavy functions below may only run in Web Workers (analysis pool,
 * import worker, export encoder, project zip worker). This test reads the
 * source of every module that runs on the UI thread and fails if one calls
 * them directly. The measured check in a real browser is test/e2e/longtasks.mjs.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "src");
/** Every panel.ts under src (analysis and report panels run on the UI thread), as paths relative to src. */
const panels = (dir = ""): string[] =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? panels(dir ? `${dir}/${e.name}` : e.name) : e.name === "panel.ts" ? [dir ? `${dir}/${e.name}` : e.name] : []);
/** Modules that run on the UI thread. */
const UI_THREAD = [
  ...["ui", "viewport", "project", "export"].flatMap((d) => readdirSync(join(ROOT, d)).filter((f) => f.endsWith(".ts")).map((f) => `${d}/${f}`)),
  ...readdirSync(join(ROOT, "climate", "charts")).filter((f) => f.endsWith(".ts")).map((f) => `climate/charts/${f}`),
  "main.ts", "import/importer.ts", "import/objectroles.ts", "analysis/pool.ts",
  ...readdirSync(join(ROOT, "native")).filter((f) => f.endsWith(".ts")).map((f) => `native/${f}`), // review B2
  // Live link (docs/live-link.md): format.ts is the import worker's reader, the rest runs here.
  ...readdirSync(join(ROOT, "link")).filter((f) => f.endsWith(".ts") && f !== "format.ts").map((f) => `link/${f}`),
  ...panels(),
].filter((f, i, all) => all.indexOf(f) === i).filter((f) => !["export/encode-core.ts", "export/encode-worker.ts", "project/zip-core.ts", "project/zip-worker.ts"].includes(f)); // the workers' own code

/** Heavy calls and where (file:what) a UI-thread call is allowed on purpose. */
const HEAVY = [
  "buildContext", "surfaceGrid", "groundGrid", "insideFootprint", "filterGrid", "cumulativeSky", "gridVertexValues", "gridGeometry",
  "computeSunHours", "computeVisibility", "integrateRadiation", "prepareAnalysis", "prepareLayers", "parseModel",
  "suggestStackedGroups", "zipSync", "unzipSync", "zlibSync", "deflateSync", "writeShams", "readShams", "buildCsv",
  // review S12: also these
  "splitIntoPieces", "combineHourly", "pointMetrics", "buildSky", "toHourMajor", "packOccluder", "givoniHours", "givoniZonesAt", "givoniZoneMask", "MeshBVH.serialize",
  "readLinkSnapshot",
];
const ALLOWED: Record<string, string> = {
  // Sync versions kept for tests and tools; the app calls writeShamsAsync / readShamsAsync.
  "project/format.ts:zipSync": "writeShams (tests, tools)",
  "project/format.ts:unzipSync": "readShams (tests, tools)",
  "project/format.ts:readShams": "readShamsPreview (tests)",
  // Small files only, when Web Workers cannot start at all (importer.ts canFallBackToMainThread).
  "import/importer.ts:parseModel": "main-thread fallback for small files",
  "import/importer.ts:prepareLayers": "main-thread fallback for small files",
  // The sliced wrapper runs it in time slices (sliced.ts); the plain call is for tests.
  "import/objectroles.ts:suggestStackedGroups": "definition + runToEnd wrapper",
  // Fallback when the import worker did not split (tests, no worker); the app splits in the worker.
  "import/objectroles.ts:splitIntoPieces": "no-worker fallback",
  // Once per climate file (~50 ms), cached; every count after that is givoniHoursFromMask (< 1 ms).
  "climate/charts/psychro.ts:givoniZoneMask": "cached per EpwData",
  // pool.setContext(bvh) (tests and tools); the app prepares in a worker and never sets a BVH here.
  "analysis/pool.ts:MeshBVH.serialize": "setContext path (tests, tools)",
};

function stripComments(src: string) {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

describe("UI thread never calls the heavy functions directly", () => {
  for (const file of UI_THREAD) {
    it(file, () => {
      const src = stripComments(readFileSync(join(ROOT, file), "utf8"));
      const bad: string[] = [];
      for (const fn of HEAVY) {
        // A call (not a definition, an import, a property name or a longer name such as writeShamsAsync).
        const re = new RegExp(`(?<![\\w.$])${fn.replace(".", "\\.")}\\s*\\(`, "g");
        for (const m of src.matchAll(re)) {
          const before = src.slice(Math.max(0, m.index! - 12), m.index!);
          if (/(function\*?|async|private|public|static)\s+$/.test(before)) continue; // a definition
          if (ALLOWED[`${file}:${fn}`]) continue;
          bad.push(`${fn}( at offset ${m.index}`);
        }
      }
      // A BVH built from scratch on the UI thread (wrapping a worker-built one with deserialize is fine).
      if (/new\s+MeshBVH\s*\(/.test(src) && file !== "import/objectroles.ts") bad.push("new MeshBVH(");
      expect(bad).toEqual([]);
    });
  }
});
