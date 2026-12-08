// Writes the synthetic big models of test/perf as OBJ files for the browser
// freeze check (test/e2e/longtasks.mjs).
//   node --experimental-strip-types test/e2e/make-perf-models.mjs <outDir> [city|hospital|all]
import { createWriteStream, mkdirSync } from "node:fs";
import { join } from "node:path";
import { blockCity, hospital } from "../perf/generators.ts";

const out = process.argv[2];
const which = process.argv[3] ?? "all";
if (!out) { console.error("usage: make-perf-models.mjs <outDir> [city|hospital|all]"); process.exit(1); }
mkdirSync(out, { recursive: true });

function write(file, soup) {
  return new Promise((resolve, reject) => {
    const s = createWriteStream(file);
    s.on("error", reject);
    let chunk = "g City\n";
    const flush = () => { if (chunk.length > 1 << 20) { s.write(chunk); chunk = ""; } };
    const p = soup.position;
    for (let i = 0; i < p.length; i += 3) { chunk += `v ${p[i]} ${p[i + 2]} ${-p[i + 1]}\n`; flush(); } // OBJ is Y-up
    const ix = soup.index;
    for (let i = 0; i < ix.length; i += 3) { chunk += `f ${ix[i] + 1} ${ix[i + 1] + 1} ${ix[i + 2] + 1}\n`; flush(); }
    s.end(chunk, resolve);
  });
}
if (which === "city" || which === "all") await write(join(out, "city_500k.obj"), blockCity(500_000));
if (which === "hospital" || which === "all") await write(join(out, "hospital_5m.obj"), hospital(5_000_000));
console.log("written to", out);
