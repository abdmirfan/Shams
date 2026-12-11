/** Test-only Radiance runner: runs programs from NOOR_RADIANCE_BIN in a temp job folder (mirrors the engine runner's request shape). */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RadExec } from "../../src/daylight/run";

export const RAD_BIN = process.env.NOOR_RADIANCE_BIN ?? "";
export const RAD_LIB = process.env.NOOR_RADIANCE_LIB ?? "";
export const haveRadiance = !!RAD_BIN && existsSync(join(RAD_BIN, "rtrace"));

const jobDir = (jobId: string) => join(tmpdir(), "noor-radjobs", jobId);

export const nodeRadExec: RadExec = Object.assign(async (req: Parameters<RadExec>[0]) => {
  const dir = jobDir(req.jobId);
  mkdirSync(dir, { recursive: true });
  for (const f of req.files ?? []) writeFileSync(join(dir, f.name), f.text);
  if (!req.program) return { code: 0, stdout: "", stderr: "", files: [] }; // writes files only
  const r = spawnSync(join(RAD_BIN, req.program), req.args ?? [], {
    cwd: dir, input: req.stdin, maxBuffer: 1 << 30,
    env: { ...process.env, RAYPATH: `.:${RAD_LIB}` },
  });
  const stdout = r.stdout?.toString() ?? "";
  if (req.stdoutFile) writeFileSync(join(dir, req.stdoutFile), r.stdout ?? "");
  const files: { name: string; text?: string; bytes?: Uint8Array }[] = (req.read ?? []).filter((n) => existsSync(join(dir, n))).map((name) => ({ name, text: readFileSync(join(dir, name), "utf8") }));
  for (const name of req.readBinary ?? []) if (existsSync(join(dir, name))) files.push({ name, bytes: new Uint8Array(readFileSync(join(dir, name))) });
  if (!req.keep && !process.env.NOOR_KEEP_RADJOBS) rmSync(dir, { recursive: true, force: true });
  return { code: r.status, stdout: req.stdoutFile ? "" : stdout, stderr: r.stderr?.toString() ?? "", files };
}, {
  cleanup: async (jobId: string) => { if (!process.env.NOOR_KEEP_RADJOBS) rmSync(jobDir(jobId), { recursive: true, force: true }); },
});

/** True when the job's folder exists (tests check that a study leaves none behind). */
export const jobFolderExists = (jobId: string) => existsSync(jobDir(jobId));
