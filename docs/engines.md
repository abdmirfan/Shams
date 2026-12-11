# Engines: the shared runner and the engine packs

Owner: the engines thread. This covers stage **E0** of docs/ladybug-parity.md section 10 and the risks E1, E5–E9 and W1 of `research/technical-risks.md` (project files).

Noor's simulation engines are separate programs, bundled **unmodified**:
- Radiance (BSD-style)
- EnergyPlus and OpenStudio (BSD-3)
- later URBANopt (BSD-3), OpenDSS (BSD), REopt.jl (BSD-3)
- OpenModelica with the Modelica Buildings Library, for district networks (decided by Irfan on 2026-12-11: no Docker). OpenModelica is a separate GPL program, like OpenFOAM.
- OpenFOAM (GPL-3, separate program only)

Noor writes their inputs, runs them through **one runner**, and reads their outputs. No Ladybug Tools code is used.

## Code

| Where | What |
|---|---|
| `src-tauri/noor-engines/` | The runner crate. It has no Tauri dependency, so `cargo test -p noor-engines` runs anywhere. |
| `src/root.rs` | The ASCII-only engine root, its candidates, the probe, and pruning of old job folders. |
| `src/policy.rs` | The engines, their program whitelists, argument, file-name and input-text rules, and environment (RAYPATH). |
| `src/packs.rs` | Engine packs: `noor-pack.json` manifest, SHA-256 verification, version choice, and copying a bundled pack onto the ASCII root. |
| `src/scheduler.rs` | One CPU/RAM budget for all runs, first come first served, with exclusive runs and cancel while waiting. |
| `src/process.rs` | One program run: stdin, stdout to memory or file, stderr progress lines, and cancel that kills the whole process tree. |
| `src/sys.rs` | Windows Job Objects (kill-on-close), keep-awake, RAM size. Unix process groups for tests. |
| `src/cache.rs` | Result cache keyed by pack SHA + program + arguments + inputs. Writes are atomic, entries are pruned least-recently-used. |
| `src/runner.rs` | The job API: `Runner::run`, `cancel`, `cleanup`, `info`, `usage`. |
| `src-tauri/src/engines.rs` | Tauri commands `engine_status`, `engine_info`, `engine_run`, `engine_cancel`, `engine_cleanup`, and the `engine-progress` events. |
| `src-tauri/src/radiance.rs` | The old `radiance_*` commands, now thin wrappers over the runner, with the same shapes and `radiance-progress` events. |
| `src/engines/runner.ts` | The TypeScript API: `runEngine`, `engineInfo`, `engineStatus`, `engineCleanup`. |

## Engine root

Radiance and EnergyPlus open files through the Windows ANSI code page. A path containing an Arabic user name, such as `C:\Users\محمد\AppData\Local\Temp`, cannot be opened. This is technical-risk E1 (critical). So every job, the cache and every pack live under one short, ASCII-only folder:

```
<root>\jobs\<job id>\                inputs, outputs, working directory of the run
<root>\cache\<k0k1>\<key>\           stored outputs of pinned runs
<root>\packs\<engine>-<version>\     installed or copied engine packs
```

The root is chosen at app start. The first candidate that is ASCII-only, at most 64 characters, has no spaces, and passes a write/read/delete probe wins:

1. `NOOR_ENGINE_ROOT`
2. `<drive of noor.exe>\Noor`. Irfan's laptop: `D:\Noor`, because Noor runs from `D:\Shams\app`.
3. `<drive of the app data folder>\Noor`
4. `%ProgramData%\Noor`
5. `<temp>\noor`, only if that path is safe

If none works, the engine commands return the list of reasons and the rest of the app works as before. Job folders older than a day are removed at start. These are left over from a crash or a power cut.

A bundled pack whose own folder is not ASCII-safe is copied into `<root>\packs\` before its first use. This applies to the per-user NSIS install under `C:\Users\<name>\AppData\Local\Noor`, and covers RAYPATH and `Energy+.idd` as well as the jobs.

## Packs and pinning

Each pack folder contains `noor-pack.json`: `{engine, version, source, licence, files: {relative path: sha256}}`.
- Before a pack's first run in a session, every listed file is hashed. A pack that doesn't match is refused, with a "reinstall" message. Every whitelisted program in the folder must be listed in the manifest.
- The pack's identity is the SHA-256 of its manifest. It goes into every result's `stamp: {engine, version, sha256}`, which is how a result shows exactly which engine build produced it (technical-risk E6).
- A folder without a manifest runs as `"unpinned"`: a development build or a Radiance install from before this change. Its results are never cached.
- Several versions can sit side by side (`<engine>-<version>`). A request can ask for a version, so an old project re-runs on its own engine. Without a request, the newest installed pack wins over a bundled one.
- `tools/radiance/fetch.mjs` writes the manifest for Radiance. To check a real install: `NOOR_RADIANCE_DIR=… cargo test -p noor-engines --test installed_pack -- --nocapture`. The same works with `NOOR_ENERGYPLUS_DIR`.

**Decided 2026-12-11.** Engines other than Radiance come as optional packs on a drive the user chooses. They download on first use, and there will be an offline "full" installer for labs. This keeps the core installer small (technical-risk E5). The download and installer UI isn't built yet. Packs can already be placed by hand under `<root>\packs\`.

## Safety rules (technical-risk E9)

- Only whitelisted programs run. Radiance leaves out rfluxmtx and genskyvec, which paste arguments into shell lines.
- Arguments may not contain paths: nothing absolute, no drive letters, no `..`. File names are plain names inside the job folder.
- Input text is checked per engine:
  - Radiance: no `!command` lines.
  - EnergyPlus: no `PythonPlugin:*` or `ExternalInterface*` objects, which would load outside code.
- Noor writes every engine input itself. A user-supplied IDF or scene is parsed and rewritten, never passed through.

## Budget, cancel, power

- **Budget.** The default is all cores but one, and half the RAM. The geometry core keeps its own 40 % RAM budget.
  - Each run asks for threads and MB. The default is 1 thread and 512 MB.
  - CFD asks for the machine exclusively.
  - An oversized request is cut to the whole budget, so it runs alone.
  - The queue is strictly first come, first served, so big runs never starve. A waiting run reports its place in line (`engine-progress` kind `queued`) and can be cancelled while it waits.
- **Cancel.** A cancel may arrive before the run registers. It is then kept, and the run starts as cancelled. On Windows each run is in its own Job Object, so cancel ends the program and everything it started; OpenStudio's Ruby starts EnergyPlus, for example. If Noor crashes, Windows kills them too. After a normal exit, anything the program left running is ended as well.
- **Power.** The computer is kept from sleeping while a run is going (`SetThreadExecutionState`), which covers technical-risk W1. Checkpoints for long runs belong to each engine's driver, such as per-building EnergyPlus runs or CFD time steps.

## Tests

- `cargo test -p noor-engines`: 29 tests, plus the env-gated `installed_pack` check.
  - Policy, root choice and pruning.
  - Pack pinning, tampering, and copying from a non-ASCII path.
  - Scheduler: no over-budget runs, oversized requests, exclusive runs, first-come-first-served order, cancel while waiting.
  - Process: stdin, `\r` progress lines, exit codes, a grandchild that is killed with its parent, leftover children.
  - Cache: keys, least-recently-used order, atomic writes.
  - Runner end to end with a fake pack: outputs, base64, stamps, early and running cancel, cache only for pinned packs, duplicate job ids.
- `cargo check -p noor-engines --target x86_64-pc-windows-gnu`: compiles the Windows code (Job Objects, power, memory).
- `npx vitest run test/engine-runner.test.ts test/radiance-cancel.test.ts`: the TypeScript API with Tauri mocked.

**Still to run on the laptop.** Ask the main build thread, which schedules laptop runs.
1. Engine root on a Windows account with an Arabic name (or an Arabic `TEMP`): a gendaymtx run and an EnergyPlus run must both succeed.
2. Cancel kills EnergyPlus started under OpenStudio. Closing Noor mid-run leaves no `energyplus.exe` running.
3. The bundled Radiance is copied to `<root>\packs` when Noor is installed per user.
