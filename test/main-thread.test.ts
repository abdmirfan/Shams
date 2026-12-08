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
/** Modules that run on the UI thread. */
const UI_THREAD = [
  ...["ui", "viewport", "project", "export"].flatMap((d) => readdirSync(join(ROOT, d)).filter((f) => f.endsWith(".ts")).map((f) => `${d}/${f}`)),
  "main.ts", "import/importer.ts", "import/objectroles.ts",
].filter((f) => !["export/encode-core.ts", "export/encode-worker.ts", "project/zip-core.ts", "project/zip-worker.ts"].includes(f)); // the workers' own code

/** Heavy calls and where (file:what) a UI-thread call is allowed on purpose. */
const HEAVY = [
  "buildContext", "surfaceGrid", "groundGrid", "insideFootprint", "filterGrid", "cumulativeSky", "gridVertexValues", "gridGeometry",
  "computeSunHours", "computeVisibility", "integrateRadiation", "prepareAnalysis", "prepareLayers", "parseModel",
  "suggestStackedGroups", "zipSync", "unzipSync", "zlibSync", "deflateSync", "writeShams", "readShams", "buildCsv",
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
        const re = new RegExp(`(?<![\\w.$])${fn}\\s*\\(`, "g");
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
