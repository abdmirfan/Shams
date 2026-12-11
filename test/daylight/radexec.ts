/** Test-only Radiance runner: runs programs from NOOR_RADIANCE_BIN in a temp job folder (mirrors the engine runner's request shape). */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RadExec } from "../../src/daylight/run";

export const RAD_BIN = process.env.NOOR_RADIANCE_BIN ?? "";
export const RAD_LIB = process.env.NOOR_RADIANCE_LIB ?? "";
export const haveRadiance = !!RAD_BIN && existsSync(join(RAD_BIN, "rtrace"));

export const nodeRadExec: RadExec = async (req) => {
  const dir = join(tmpdir(), "noor-radjobs", req.jobId);
  mkdirSync(dir, { recursive: true });
  for (const f of req.files ?? []) writeFileSync(join(dir, f.name), f.text);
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
};
