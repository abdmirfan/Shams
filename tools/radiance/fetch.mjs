#!/usr/bin/env node
// Installs the Radiance programs Noor bundles into src-tauri/radiance/
// (bin/, lib/, VERSION), from the release pinned in radiance-pin.json.
//
//   node tools/radiance/fetch.mjs                 download the pinned archive, check its SHA-256, install
//   node tools/radiance/fetch.mjs --zip <file>    use an archive already downloaded (same check)
//   node tools/radiance/fetch.mjs --record        first time only: store the archive's SHA-256 in the pin
//   node tools/radiance/fetch.mjs --dir <folder>  install from an unpacked or locally built Radiance
//                                                 (bin/ and lib/ inside; no checksum, VERSION says so)
//
// Only the programs listed in the pin are copied (plus DLLs next to them on
// Windows). Nothing is installed when the checksum does not match. A
// noor-pack.json manifest (SHA-256 of every installed file) pins the result
// for the engine runner.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const pinPath = join(here, "radiance-pin.json");
const pin = JSON.parse(readFileSync(pinPath, "utf8"));
const dest = join(root, "src-tauri", "radiance");
const cache = join(root, ".cache", "radiance");
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const exe = (p) => (process.platform === "win32" ? `${p}.exe` : p);

function walk(dir, found = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, found);
    else found.push(p);
  }
  return found;
}

function install(fromRoot, versionLine, source, version) {
  const files = walk(fromRoot);
  const gdm = files.find((f) => basename(f).toLowerCase() === exe("gendaymtx").toLowerCase() || basename(f) === "gendaymtx");
  if (!gdm) throw new Error(`No gendaymtx found under ${fromRoot}`);
  const binDir = dirname(gdm);
  const libDir = dirname(files.find((f) => basename(f) === "rayinit.cal") ?? join(binDir, "..", "lib", "x"));
  rmSync(join(dest, "bin"), { recursive: true, force: true });
  rmSync(join(dest, "lib"), { recursive: true, force: true });
  mkdirSync(join(dest, "bin"), { recursive: true });
  const copied = [];
  for (const name of readdirSync(binDir)) {
    const stem = name.replace(/\.exe$/i, "");
    if (pin.programs.includes(stem) || /\.dll$/i.test(name)) {
      copyFileSync(join(binDir, name), join(dest, "bin", name));
      copied.push(name);
    }
  }
  if (existsSync(libDir) && statSync(libDir).isDirectory()) cpSync(libDir, join(dest, "lib"), { recursive: true });
  else mkdirSync(join(dest, "lib"), { recursive: true });
  writeFileSync(join(dest, "VERSION"), versionLine + "\n");
  writeManifest(source, version);
  const missing = pin.programs.filter((p) => !copied.some((c) => c.replace(/\.exe$/i, "") === p));
  console.log(`Installed ${copied.length} files into ${dest}`);
  if (missing.length) console.log(`Not in this Radiance: ${missing.join(", ")}`);
}

// noor-pack.json (src-tauri/noor-engines/src/packs.rs): every installed file's SHA-256. The engine
// runner refuses a pack whose files no longer match, and stamps results with this manifest's own hash.
function writeManifest(source, version) {
  const files = {};
  for (const f of walk(dest).sort()) {
    const rel = f.slice(dest.length + 1).split(/[\\/]/).join("/");
    if (rel === "noor-pack.json" || rel === "README.md" || rel === "LICENSE-Radiance.txt") continue;
    files[rel] = createHash("sha256").update(readFileSync(f)).digest("hex");
  }
  const manifest = { engine: "radiance", version, source, licence: pin.licence, files };
  writeFileSync(join(dest, "noor-pack.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log(`Wrote noor-pack.json (${Object.keys(files).length} files)`);
}

async function main() {
  const dir = opt("--dir");
  if (dir) {
    install(resolve(dir), `Radiance (local build from ${resolve(dir)}; not checksum-verified)`, `local build ${resolve(dir)}`, `${pin.version}-local`);
    return;
  }
  const w = pin.windows;
  let zip = opt("--zip");
  if (!zip) {
    if (!w.url) throw new Error("radiance-pin.json has no download URL yet. Download the Windows release by hand and pass --zip <file>.");
    mkdirSync(cache, { recursive: true });
    zip = join(cache, w.file ?? basename(new URL(w.url).pathname));
    if (!existsSync(zip)) {
      console.log(`Downloading ${w.url}`);
      const res = await fetch(w.url);
      if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
      writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
    }
  }
  const sha = createHash("sha256").update(readFileSync(zip)).digest("hex");
  if (!w.sha256) {
    if (!args.includes("--record")) throw new Error(`No pinned checksum yet. The archive's SHA-256 is ${sha}.\nCheck it against the release page, then run again with --record to store it.`);
    w.sha256 = sha;
    w.file = basename(zip);
    writeFileSync(pinPath, JSON.stringify(pin, null, 2) + "\n");
    console.log(`Recorded SHA-256 ${sha} for ${w.file} in radiance-pin.json`);
  } else if (w.sha256.toLowerCase() !== sha) {
    throw new Error(`Checksum mismatch for ${zip}:\n  expected ${w.sha256}\n  got      ${sha}\nNothing installed.`);
  }
  const out = join(cache, "unpacked");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  // bsdtar (Windows 10+ tar.exe, macOS) reads .zip; on Linux fall back to unzip.
  try { execFileSync("tar", ["-xf", zip, "-C", out], { stdio: "ignore" }); }
  catch { execFileSync("unzip", ["-q", zip, "-d", out], { stdio: "inherit" }); }
  install(out, `Radiance ${pin.version} (${basename(zip)}, sha256 ${sha})`, w.url ?? basename(zip), pin.version);
}

main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
