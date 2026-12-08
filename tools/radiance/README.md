# Radiance for the desktop app

Noor's Radiation analysis does **not** need Radiance: the cumulative sky (`src/analysis/sky.ts`, Perez
all-weather, gendaymtx-compatible) and the rays (`src/analysis/radiation.ts`, our BVH worker pool) are
our own code and run in the browser too. Radiance (LBNL, Radiance Software License 2.0, BSD-3 style;
see `THIRD_PARTY_NOTICES.md`) is bundled for daylight (rcontrib/rtrace, next stage) and so users can
check our sky against gendaymtx on their own machine (`gendaymtxSky` in `src/analysis/radiance.ts`).

## Installing the Windows programs (before building the installer)

1. On a machine that can reach GitHub, download the Windows release of the version in
   `radiance-pin.json` from https://github.com/LBNL-ETA/Radiance/releases. Put its URL and file name in
   the pin's `windows.url` and `windows.file`.
2. First time only: `node tools/radiance/fetch.mjs --record`. It prints the archive's SHA-256 and stores
   it in the pin. Check the hash against the release page, then commit `radiance-pin.json`.
3. From then on, `node tools/radiance/fetch.mjs` (or `--zip <file>`) downloads, checks the SHA-256 and
   installs `bin/`, `lib/` and `VERSION` into `src-tauri/radiance/`. A different hash installs nothing.

The cloud environment that wrote this could not reach GitHub releases, so **no hash is pinned yet**:
step 2 has to be done once on the laptop.

## Linux / source build (tests and cross-checks)

`tools/radiance/build-gendaymtx-linux.sh <Radiance source> <out>` builds gendaymtx alone. Then:

- `NOOR_GENDAYMTX=<out>/bin/gendaymtx npx vitest run test/radiance-cli.test.ts` runs the live gendaymtx
  check (cut periods vs our sky; within 0.2 % on direct and diffuse sums).
- `NOOR_RADIANCE_DIR=<out>` makes the desktop app use that folder instead of its resources.
- `node tools/radiance/fetch.mjs --dir <folder>` installs any unpacked or built Radiance (no checksum;
  VERSION says so).

## The Rust commands (`src-tauri/src/radiance.rs`)

- `radiance_info` → `{ available, dir, version, programs }`.
- `radiance_run { jobId, program, args, files, stdin, stdoutFile, read, keep }` → `{ code, stdout, stderr,
  files, seconds }`. Only whitelisted programs; arguments may not name paths outside the job folder or
  start a shell (`!cmd`); each job runs in `%TEMP%\noor-radiance\<jobId>` (on the studio laptop TEMP
  is `D:\Shams\.tmp`) with RAYPATH set to that folder and `lib/`, and the folder is removed afterwards
  unless `keep`. Stderr lines arrive as `radiance-progress` events (`{ jobId, line }`, at most ~10/s).
  Errors return the last stderr lines; cancelled runs return "cancelled".
- `radiance_cancel { jobId }` kills the running program. `radiance_cleanup { jobId }` removes a kept folder.

The TypeScript side is `src/analysis/radiance.ts` (`radianceInfo`, `runRadiance` with AbortSignal and
progress, `gendaymtxSky`, `parseGendaymtx`, `epwForPeriod`).
