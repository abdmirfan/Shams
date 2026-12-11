/**
 * Project files written and read by the native core (noor-core projectfile.rs,
 * via noor-core-cli) against the TS reader and writer (format.ts, fflate):
 * each opens the other's files, with the same entries, bytes and state.
 */
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { nativeEntries, readShams, shamsFiles, writeShams, type ProjectState } from "../src/project/format";
import { CLI, HAVE_CLI, noteSkip } from "./core-cli";

const state = (): ProjectState => ({
  name: "بيت الفناء", created: "2026-12-01T10:00:00.000Z", modified: "2026-12-06T09:30:00.000Z",
  site: { id: "baghdad", lat: 33.3152, lon: 44.3661, tz: 3, elevation: 34 },
  north: 12.5, moment: { month: 6, day: 21, minutes: 930 },
  timeOptions: { clock: "12", base: "solar", step: 15, speed: 180 },
  display: "rendered", showSunPath: false, showShadows: true,
  camera: { position: [10, -20, 8], target: [0, 0, 3], ortho: true, zoom: 1.75 },
  modelName: "بيت.obj", analyses: { pv: { tilt: 30 } },
});
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
// A few MB of OBJ-like text, so deflate and large reads are exercised.
const model = new TextEncoder().encode(Array.from({ length: 120_000 }, (_, i) => `v ${i % 97} ${(i * 7) % 89} ${i % 13}\n`).join(""));
const mtl = new TextEncoder().encode("newmtl glass\nKd 0.6 0.8 0.9\nd 0.4\n");

const cached = (file: string) => ({ cached: file, size: 0, sha256: "0".repeat(64) });

describe("native project files", () => {
  it("names the same entries, in the same order and levels, as the zip worker", () => {
    const n = nativeEntries(state(), cached("m"), png, [{ name: "بيت.mtl", data: cached("c") }]);
    const ts = Object.keys(unzipSync(writeShams(state(), model, png, [{ name: "بيت.mtl", bytes: mtl }])));
    expect(n.map((e) => e.path)).toEqual(ts);
    expect(n.map((e) => e.level)).toEqual([6, 6, 6, 0]);
    // No model: only the settings and the thumbnail.
    const s = state();
    delete s.modelName;
    expect(nativeEntries(s, cached("m"), null).map((e) => e.path)).toEqual(["project.json"]);
  });

  it.skipIf(!HAVE_CLI)("the core opens files the TS writer made", () => {
    const d = mkdtempSync(join(tmpdir(), "noor-pn-"));
    try {
      writeFileSync(join(d, "a.noor"), writeShams(state(), model, png, [{ name: "بيت.mtl", bytes: mtl }]));
      const out = JSON.parse(execFileSync(CLI, ["project-read", join(d, "a.noor"), join(d, "cache")], { maxBuffer: 1 << 26 }).toString()) as { path: string; bytes?: number[]; cached?: string; size?: number }[];
      expect(out.map((e) => e.path)).toEqual(["project.json", "model/بيت.obj", "companions/بيت.mtl", "thumbnail.png"]);
      const small: Record<string, Uint8Array> = {};
      const large: Record<string, { cached: string; size: number; sha256: string }> = {};
      for (const e of out) {
        if (e.bytes) small[e.path] = Uint8Array.from(e.bytes);
        else large[e.path] = { cached: e.cached!, size: e.size!, sha256: "" };
      }
      const f = shamsFiles(small, large);
      expect(f.state).toEqual(state());
      expect(f.modelName).toBe("بيت.obj");
      expect(Buffer.compare(readFileSync(large["model/بيت.obj"].cached), Buffer.from(model))).toBe(0);
      expect(Buffer.compare(readFileSync(large["companions/بيت.mtl"].cached), Buffer.from(mtl))).toBe(0);
      expect(Array.from(f.thumbnail!)).toEqual(Array.from(png));
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it.skipIf(!HAVE_CLI)("the TS reader opens files the core wrote", () => {
    const d = mkdtempSync(join(tmpdir(), "noor-pn-"));
    try {
      const entries = nativeEntries(state(), cached("x"), png, [{ name: "بيت.mtl", data: cached("y") }]);
      const files: Record<string, Uint8Array> = { "model/بيت.obj": model, "companions/بيت.mtl": mtl };
      const args = entries.map((e, i) => {
        const f = join(d, `e${i}`);
        writeFileSync(f, e.data instanceof Uint8Array ? e.data : files[e.path]);
        return `${e.path}=${f}${e.level === 0 ? "@0" : ""}`;
      });
      execFileSync(CLI, ["project-write", join(d, "b.noor"), ...args]);
      const r = readShams(readFileSync(join(d, "b.noor")));
      expect(r.state).toEqual(state());
      expect(Buffer.compare(Buffer.from(r.modelBytes!), Buffer.from(model))).toBe(0);
      expect(r.companions.map((c) => c.name)).toEqual(["بيت.mtl"]);
      expect(Array.from(r.thumbnail!)).toEqual(Array.from(png));
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});

if (!HAVE_CLI) noteSkip("project-native");
