#!/usr/bin/env node
// Builds a pinned EnergyPlus engine pack for Noor's engine runner
// (src-tauri/noor-engines): only the files a simulation needs, plus
// noor-pack.json (SHA-256 of every file). Prints the manifest hash to add to
// KNOWN_PACKS in noor-engines/src/packs.rs, which is what makes the runner
// trust a pack found in <engine root>/packs/.
//
//   node tools/engines/energyplus.mjs --out <folder>                 download the pinned archive for this OS
//   node tools/engines/energyplus.mjs --out <folder> --archive <f>   use an archive already downloaded
//   node tools/engines/energyplus.mjs --out <folder> --os windows    build the Windows pack on another OS
//
// The archive's SHA-256 must match energyplus-pin.json, or nothing is
// written. The output folder must not exist yet (or be empty).
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pin = JSON.parse(readFileSync(join(here, "energyplus-pin.json"), "utf8"));
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const os = opt("--os") ?? (process.platform === "win32" ? "windows" : "linux");
const out = opt("--out");
if (!out) throw new Error("--out <folder> is required");
if (!pin[os]) throw new Error(`no pin for ${os}`);

const sha256 = (file) => new Promise((ok, fail) => {
  const h = createHash("sha256");
  createReadStream(file).on("data", (d) => h.update(d)).on("end", () => ok(h.digest("hex"))).on("error", fail);
});

async function download(url, file) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const { writeFile } = await import("node:fs/promises");
  await writeFile(file, Buffer.from(await res.arrayBuffer()));
}

function walk(dir, base = dir, found = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, base, found);
    else found.push(p.slice(base.length + 1).split(/[\\/]/).join("/"));
  }
  return found;
}

async function main() {
  const work = mkdtempSync(join(tmpdir(), "noor-ep-"));
  try {
    let archive = opt("--archive");
    if (!archive) {
      archive = join(work, pin[os].url.split("/").pop());
      console.log(`Downloading ${pin[os].url}`);
      await download(pin[os].url, archive);
    }
    const got = await sha256(archive);
    if (got !== pin[os].sha256) throw new Error(`${archive}: SHA-256 ${got} does not match the pin ${pin[os].sha256}`);
    const x = join(work, "x");
    mkdirSync(x);
    // bsdtar (Windows 10+, macOS) and GNU tar (.tar.gz) both extract these; unzip for .zip on Linux.
    if (archive.endsWith(".zip") && process.platform !== "win32") execFileSync("unzip", ["-q", archive, "-d", x]);
    else execFileSync("tar", ["-xf", archive, "-C", x]);
    const top = readdirSync(x).map((n) => join(x, n)).find((p) => statSync(p).isDirectory());
    if (!top) throw new Error("archive has no top folder");
    const names = readdirSync(top);
    const want = new Set([...pin.files.common, ...pin.files[os].filter((f) => !f.includes("*"))]);
    if (os === "windows") for (const n of names) if (/\.dll$/i.test(n)) want.add(n);
    const missing = [...want].filter((n) => !names.includes(n));
    if (missing.length) throw new Error(`not in the archive: ${missing.join(", ")}`);
    if (existsSync(out) && readdirSync(out).length) throw new Error(`${out} is not empty`);
    mkdirSync(out, { recursive: true });
    for (const n of [...want].sort()) {
      const src = join(top, n);
      // Links (Linux .so versions) become plain copies: packs may be copied between folders,
      // and Windows has none anyway.
      copyFileSync(realpathSync(src), join(out, n));
    }
    // The runner's manifest: every file, hashed.
    const files = {};
    for (const rel of walk(resolve(out)).sort()) files[rel] = await sha256(join(out, rel));
    const manifest = { engine: "energyplus", version: pin.version, source: pin[os].url, licence: pin.licence, files };
    const text = JSON.stringify(manifest, null, 2) + "\n";
    writeFileSync(join(out, "noor-pack.json"), text);
    const msha = createHash("sha256").update(text).digest("hex");
    console.log(`EnergyPlus ${pin.version} pack (${os}): ${Object.keys(files).length} files in ${resolve(out)}`);
    console.log(`Manifest SHA-256 (add to KNOWN_PACKS): ("energyplus", "${msha}")`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
