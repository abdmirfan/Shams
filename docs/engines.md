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
<root>\jobs\<job id>\                    inputs, outputs, working directory of the run
<root>\cache\<k0k1>\<key>\               stored outputs of pinned runs
<root>\packs\<engine>-<version>-<id8>\   copies of bundled packs, and packs installed by hand
```

The user can choose the folder in Settings, only through the system folder dialog (`engine_pick_root`, `pickEngineRoot(title)` in `src/engines/runner.ts`, which returns `null` when cancelled), so a page script can never name a folder for job create/delete; `engine_set_root` / `setEngineRoot(null)` only goes back to the default and refuses a path. It must be a full path on a local drive (`X:\...`; not a drive's root and not a network share, which Windows would send the user's password hash to), ASCII-only, at most 64 characters and without spaces, and it is created and probed before it is accepted; a chosen folder that stops working is reported, never silently replaced. The choice is saved in the app's data folder (`engine-root.txt`). Saving the same folder again changes nothing. Changing it is refused while runs are going on; the current runner stops taking runs before the switch, so no run can start on the old folder meanwhile, and only once the new folder is in use are the old folder's kept jobs removed and its engine copies let go. A chosen folder must be empty (`.DS_Store`, `desktop.ini` and `Thumbs.db` do not count) or one Noor made (it carries `noor-engine-root.txt`), since Noor deletes old files in it; only its last part is created (the parent must exist), and errors never list what a folder holds. Only Noor's own default folders are adopted when they hold just `jobs`, `cache` and `packs` (a root from before the marker file). Network drives are refused, and so is a path through a link or junction (looked at without following it, so no share is touched). One switch at a time; the same folder spelled differently (`d:\x\`) counts as the same.

Noor's own folders in the root (`jobs`, `cache`, `packs`) are made private to the user: on Windows "this user, SYSTEM and Administrators: full control", protected from inheritance (mode 700 on Linux). A root or one of these folders that belongs to another account is not used (someone could have made it in advance on a shared drive); the next default is tried. The access list is compared entry by entry by SID (not as text, where the built-in Administrator shows as `LA`). When it is not exactly Noor's, the protected list is set first and the folder is then emptied: files other accounts put there while it was open would keep their owners' rights, and anything that cannot be removed must belong to this user. The root folder's own permissions are left alone, since a chosen folder may hold other files.

Without a choice, the first default that is ASCII-only, at most 64 characters, has no spaces and passes a write/read/delete probe wins. None is a bare drive root:

1. `NOOR_ENGINE_ROOT` (tests, labs).
2. `<noor.exe folder>\work`: a portable or per-user install on an ASCII path. Irfan's laptop: `D:\Shams\app\work`, so nothing lands on C:. Program Files has a space and is never writable for a normal user, so it is skipped.
3. `<app data folder>\engines`, when the user name is ASCII.
4. `%ProgramData%\Noor\u<user tag>`: ASCII on every Windows, one folder per user (tag = 8 hex digits of a hash of the user name).
5. `<temp>\noor`, only if that path is safe (Linux, macOS).

If none works, the engine commands return the list of reasons and the rest of the app works as before. At start, in the background: job folders older than a day that no run uses are removed (left by a crash or a power cut), and so are temp folders of interrupted pack copies.

A bundled pack whose own folder is not ASCII-safe or has a space is copied into `<root>\packs\` before its first use. This applies to per-user installs under `C:\Users\<name>\AppData\Local\Noor` and to Program Files installs, and covers RAYPATH and `Energy+.idd` as well as the jobs. The copy is made under the operating system's file lock on `<root>\packs\.lock-<engine>` (two runs often start together; the OS releases it when a process dies, so a crash never leaves a stale lock, and a waiting run can be cancelled), into a fresh temp folder whose files are flushed to disk, then renamed (retried for about 5 seconds, since antivirus scanners briefly hold new programs open). The copy carries a `noor-copy.txt` note; copies of bundles the app no longer has are removed at the next start unless their hash is in `KNOWN_PACKS`. Its name carries the bundle's identity (`id8` = the first 8 hex digits of its manifest hash), so an app update brings a new copy, and a copy that no longer matches its bundle is replaced.

## Packs, pinning and trust

Each pack folder contains `noor-pack.json`: `{engine, version, source, licence, files: {relative path: sha256}}`.
- Every listed file is hashed before a pack is first used, and again whenever any file in the folder changed (name, size or time). A pack that doesn't match is refused, with a "reinstall" message. Every whitelisted program in the folder must be listed, and no other file may be in the folder except `.md`/`.txt` notes: a DLL beside a program would be loaded by it.
- The pack's identity is the SHA-256 of its manifest. It goes into every result's `stamp: {engine, version, sha256}`, which is how a result shows exactly which engine build produced it (technical-risk E6).
- A folder without a manifest runs as `"unpinned"`: a development build. Its results are never cached.
- Which pack runs: the engine's development variable if set; else the newest version (or the requested one, so an old project can re-run on its own engine) among the bundled packs and the trusted packs in `<root>\packs\`. On equal versions the bundled pack wins.
- Trust: the root may be a shared folder on a lab PC, so a pack found in `<root>\packs\` is used only if its manifest hash matches a bundled pack's or is listed in `KNOWN_PACKS` (`packs.rs`; the packs Noor offers for download). A planted folder with its own manifest is ignored, and "not installed" errors name it ("found ..., but it is not an engine pack this version of Noor knows").
- Before a run, the engine's programs (all of them: `energyplus -x` starts ExpandObjects) and the libraries beside them are hashed against the manifest. On Windows they are then held open without write or delete sharing for the rest of the session, so they cannot be swapped (a time stamp set back does not hide a swap), and each is hashed once per session; elsewhere they are hashed at every run.
- `tools/radiance/fetch.mjs` writes the manifest for Radiance. To check a real install: `NOOR_RADIANCE_DIR=… cargo test -p noor-engines --test installed_pack -- --nocapture`. The same works with `NOOR_ENERGYPLUS_DIR`.

**Decided 2026-12-11.** Engines other than Radiance come as optional packs on a drive the user chooses. They download on first use, and there will be an offline "full" installer for labs. This keeps the core installer small (technical-risk E5). The download and installer UI isn't built yet; a downloaded pack must be added to `KNOWN_PACKS` to be used.

## EnergyPlus pack

`node tools/engines/energyplus.mjs --out <folder> [--archive <file>] [--os windows|linux]` builds the pack from the release archive pinned in `tools/engines/energyplus-pin.json` (EnergyPlus 25.2.0, build cf7368216c; the archive's SHA-256 must match). It keeps only what a simulation needs: `energyplus`, `energyplusapi`, `ExpandObjects`, `Energy+.idd`, the Python 3.12 runtime library the API library loads at start (Python itself is never used: PythonPlugin objects are refused) and, on Windows, the Visual C++ runtime DLLs. Windows pack: 61 files, 51 MB (the full install is 880 MB). It prints the manifest hash, which goes into `KNOWN_PACKS` in `packs.rs`. Pinned packs today:

| Pack | Manifest SHA-256 |
|---|---|
| EnergyPlus 25.2.0 Windows x86_64 | `645bece868a7f48b2ce5b88158571453d7ccb3419be4a6b993120e7d2a23429c` |
| EnergyPlus 25.2.0 Linux x86_64 (cloud tests) | `1af30ea9bb7732b1b2ab1d4dc99e7caef9fb1c05d930440fea5218c464aa2d3f` |

EnergyPlus 25 embeds its IDD; the run needs only `energyplus -w weather.epw in.idf` in the job folder. Its progress lines come on stdout and are streamed. `NOOR_ENERGYPLUS_DIR=<pack> NOOR_EP_JOB_DIR=<folder with in.idf, sch-*.csv, weather.epw> cargo test -p noor-engines --test installed_pack -- --nocapture` runs a real job through the runner (checked in the cloud with the Linux pack: 1.8 s for the two-room Baghdad fixture, input checks passed, progress streamed, pinned stamp).

Licence: BSD-3 style with a name clause: Noor refers to it as "EnergyPlus version 25.2.0" and may not use the EnergyPlus name in product names or advertising without the US DOE's written consent (THIRD_PARTY_NOTICES.md).

## Result cache

- Only runs on pinned packs that ask for it (`cache: true`) are cached.
- The key covers the pack, program, arguments, stdin, every input (names compared as Windows does, case-insensitive), every file an earlier kept step of the job left in the folder, the files read back, and `keep`. A job folder over 1 GB is not hashed: such a step always runs.
- Keys are sealed with a per-user secret kept in the app's data folder, so nobody else using the same root can compute a key and plant an entry.
- A kept step's entry also holds every file the step wrote or changed, so a cached step leaves the folder exactly as a real run would (the next step finds `scene.oct`).
- Each stored file's length and SHA-256 are in the entry's `meta.json`, which is authenticated with the per-user secret (`meta.mac`, bound to the key), and checked on every hit; files are flushed to disk before the entry is renamed into place. An entry damaged by a power cut is dropped, never returned.
- 4 GB in all; least recently used entries go first.

## Safety rules (technical-risk E9)

- Only whitelisted programs run. Radiance leaves out rfluxmtx and genskyvec, which paste arguments into shell lines, and getinfo, whose `-c` runs any program. EnergyPlus runs `energyplus` and `ExpandObjects` only.
- Arguments may not contain paths: nothing absolute, no drive letters, no `..`, no `~`. No `!command` arguments, no `@file` option files, no Windows aliases of a file name (`x.txt.`, `x.txt `, short names with `~`), only `%d` (with a width, `%03d`) in rcontrib names, never `%s` or `%1s` (modifier names in file names), no `xform -f` (it reads more arguments, and runs `!` lines, from a file), no `"` (rcontrib `-n` re-joins its arguments for its workers without escaping), no leading `$` outside expressions (rtrace, rpict and rcontrib expand `$NAME` from the environment), only printable ASCII (Windows' best-fit conversion for the ANSI engines turns look-alikes such as the fullwidth quote and backslash into real ones), and nothing named like a program or library (`.dll`, `.exe`, `.local`, ...), since an engine could write such a file (`rcontrib -o x.dll`) for the next step to load. One exception: the value right after `-e` of rcalc, rcontrib and pcomb is a calcomp expression (`-e MF:1` for Reinhart sky bins, `-e '$1=$1/179'`), where `:` and `/` are operators; `\`, a leading `/`, a leading drive letter (`C:`), a leading `!` or `~` and `..` are still refused there. That `-e` must be an option itself, not another option's value (`pcomb -x -e file` reads `file`): the runner knows the exact options of these three programs and how many values each takes, and an option it does not know before the `-e` (these programs read `-xx` as `-x`) makes the value count as a file name. Not rtrace or rpict, whose `-e` names an error file.
- EnergyPlus options are a fixed list: `-w` (an `.epw`), `-d`, `-p`, `-s`, `-j`, `-a`, `-D`, `-x`, `-v`, and one `.idf`. Refused: `-m` (EPMacro, which reads other files), `-r` (ReadVarsESO; Noor reads the ESO itself), `-i`, `-c` and the `auxiliary` tools. `ExpandObjects` takes no arguments; with `-x`, an `in.idf` already in the folder is checked too (EnergyPlus may expand it). With `post: "eso"`, `-p`, `-d` and `-s` are refused (the results step reads `eplusout.eso`).
- File names are plain ASCII names (letters, digits, `.`, `_`, `-`), not starting or ending with a dot, never a Windows device name (`CON`, `NUL`, `COM1`, …), and no two that differ only in case.
- Inputs the page writes must have an extension the engine reads (Radiance scenes, materials, function files, points, views, weather, matrices; EnergyPlus `.idf`, `.epw`, `.csv`). A program's stdout may also be saved as an octree or picture (Radiance) or `.txt`/`.log`. After every run, also a failed or cancelled one, anything Windows would load or run is removed from the job folder and the run fails.
- Radiance scenes are checked by `scene.rs`, which reads them object by object as Radiance's `readobj` does (streamed, so gigabyte scenes are fine):
  - comments are skipped (gensky writes `# Local solar time: 12:03`, gendaylit writes warnings with `!`, xform writes its own path), up to 1000 characters a line: readobj reads at most 2047 and takes the rest of a longer one as new input;
  - `!` is refused anywhere else, and so are quotes;
  - string arguments, where primitives name the files they open, may not be paths (`/`, `\`, `:`, `..`, leading `~`): no primitive can open a file outside the job folder or a network share. Modifier names and identifiers are free (`Concrete/Plaster`). Library files such as `skybright.cal` are found by plain name through RAYPATH;
  - `instance` and `mesh` are refused (they load other files); a scene that breaks the grammar is refused, and so is any word of 127 characters or more (Radiance would cut it in two and read the rest as the next word) and any integer or real argument that is not a number, so the check and Radiance never lose step.
- Every call is checked as it will run, whatever the files' names and wherever they came from (this request or an earlier step): `oconv` and `xform` check each file argument in the job folder and stdin as a scene (oconv reads `x.txt` as a scene just the same). `oconv -i` and the octree of `rtrace`, `rpict` and `rcontrib` must be one oconv made in this job (known by its SHA-256), and the scenes it was built from are checked again (an unfrozen octree re-reads them). Their last argument must be that octree (`-defaults` alone excepted): without one, rpict would read an octree from stdin, so rpict also gets no stdin at all (its last argument could be `-o`'s value). Other programs' stdin is data (an EPW piped to gendaymtx, a Radiance header).
- EnergyPlus `.idf`: no `PythonPlugin:*` or `ExternalInterface*` objects, no EPMacro lines (`##include`, `##fileprefix`); no field with `\`, a leading `/` or `~`, a drive letter (also `C:x.csv`) or `..`; in objects that open files (`Schedule:File`, `Schedule:File:Shading`, `Construction:WindowDataFile`, `Table:IndependentVariable`, `Table:Lookup`) file names are plain names. The IDF writer's `safeName` removes these from user names first. The IDF is checked again when `energyplus` or `ExpandObjects` runs, as it is in the job folder then (an earlier step could have left one).
- Files read back with a run are capped at 256 MB each and 512 MB per run (they travel as base64). Bigger files go through the raw binary commands below.
- Noor writes every engine input itself. A user-supplied IDF or scene is parsed and rewritten, never passed through.

## Big files and post-processing

- `writeEngineFile(engine, jobId, name, data)` (`engine_write`, raw binary body, 16 MB parts) writes an input into a job folder before its run: a scene of a 2 GB model never becomes one string. Each part must start where the file ends. The file is checked like any other input (scenes streamed through `scene.rs`, IDF read whole) at every run of the job; until `engineCleanup` or a run with `keep: false` removes the folder, the job counts as kept.
- `readEngineFile(jobId, name)` (`engine_file_size`, `engine_read`, raw binary response) reads a file a kept job left, in 16 MB parts. Use `keep: true` on the step that writes a big output, then `readEngineFile`, then `engineCleanup` in a `finally`.
- A step with `keep: true` keeps its folder only when it succeeds; a failed or cancelled step removes its job folder. Still clean up kept jobs (`engineCleanup` in a `finally`; it is a no-op for a folder already gone). Folders a crash left behind are pruned at the next start after a day. A kept job belongs to its engine: another engine's step or file part with the same job id is refused.
- `forkEngineJob(jobId, newJobId, names)` starts a new kept job from copies of some files of a kept job, so steps can run at once (one job per sensor chunk against one frozen octree; the scheduler's budget queues them). Octrees oconv made in the parent stay trusted in the copy (by checksum), files written in parts stay checked at every run, and the copy keeps the parent's engine. Runs of one job never overlap. Clean up the parent and every copy.
- `post: "eso"` (EnergyPlus only): after a successful run the runner turns `eplusout.eso` / `.mtr` into `noor-series.bin` (`eso.rs`; at most 2^28 values, series x hours), decoded by `decodeSeries` in `src/energy/read-results.ts`.
- `runEnergyPlus(input)` (`src/energy/run.ts`) is the whole EnergyPlus run for the app: IDF and Schedule:File CSVs from `writeIdf`, the climate file, `post: "eso"`, cached, kept until `noor-series.bin` is read back raw, then cleaned up; the result carries the full stamp (model, climate release, materials library, engine version and pack hash, Noor version, IDF hash).
- The results are read in a worker too (`result-offthread.ts`): the series bytes move in, the result's arrays move back. Lookups go through one index of the series and plain loops (150 rooms, 600 windows: 1,287 ms before, 96 ms now, and off the UI thread).
- The IDF, the envelope summary and the input hash are made in a worker (`idf-offthread.ts` `writeIdfOffThread`): the material lookups (a few dozen, UI side, where project materials live) are done first and sent as a table; a lookup that fails is raised only if the writer needs that id. `envelope` on the run input is optional now.
- `options.runPeriod = {startDay, days, leadInDays = 14}` simulates part of the year (days 0-364, ending by 31 December). The RunPeriod starts `leadInDays` earlier (cut at 1 January, with a note), weekday moved on from the calendar; EnergyPlus's warm-up still runs. Series stay 8760 long, NaN outside the simulated days; end-use totals, peaks and unmet hours count only the window; the running-mean outdoor temperature is computed from the simulated days. `buildEnergyModel` itself is a structured copy of the rooms (the same cost as posting them to a worker), so it stays on the caller's thread.

## Budget, cancel, power

- **Budget.** The default is all cores but one, and half the RAM. The geometry core keeps its own 40 % RAM budget.
  - Each run asks for threads and MB. The default is 1 thread and 512 MB.
  - CFD asks for the machine exclusively.
  - An oversized request is cut to the whole budget, so it runs alone.
  - The queue is strictly first come, first served, so big runs never starve. A waiting run reports its place in line (`engine-progress` kind `queued`) and can be cancelled while it waits.
- **Cancel.** A cancel may arrive before the run registers. It is then kept, and the run starts as cancelled. On Windows each run is in its own Job Object, so cancel ends the program and everything it started; OpenStudio's Ruby starts EnergyPlus, for example. If Noor crashes, Windows kills them too. After a normal exit, anything the program left running is ended as well.
- **Power.** The computer is kept from sleeping while a run is going (`SetThreadExecutionState`), which covers technical-risk W1. Checkpoints for long runs belong to each engine's driver, such as per-building EnergyPlus runs or CFD time steps.

## Rooms from the model (E1)

`makeRooms(input, opts)` in `src/energy/rooms.ts` turns the imported objects into the energy model's rooms, windows and shades.
- Plain data, run in a worker: `rooms-client.ts` `makeRoomsOffThread`.
- Input from the scene: `room-input.ts` `collectRoomInput(root, kindOf, northDeg, signal?)`, async: it yields to the UI thread every ~12 ms (2M triangles: no gap over 100 ms) and stops on `signal`. `kindOf` may answer "room+glass" for an object with glass on some of its own faces: it is sent as a room (all triangles) and as glass (`<id>#glass`, its glass triangles).
- `room-store.ts` `RoomStore` is the one shared source of rooms (host service `services.rooms`), so the EnergyPlus run, cross-ventilation and reports all see the same rooms and ids.

**Input.** Each object comes with metres-world `positions` and `index` and a kind: room, glass, shade, context or ignore. Coordinates are expected near the origin, as the import recentres models.

**Rooms**
- Vertices are welded (1 mm) and T-junctions split; a vertex grid keeps this fast on big meshes.
- Each closed, orientable shell becomes one room, oriented outward. Shells that only touch are separate rooms; a shell inside another one is "hollow".
- A shell is a room only if it is person-sized: bounding-box height at least `MIN_ROOM_HEIGHT_M` (1.8 m) and volume/height at least `MIN_ROOM_FLOOR_M2` (1.5 m²). An object none of whose shells is person-sized (fins, tanks, hoods, columns) becomes an attached shade with the issue `not-a-room`. In an object that also has a person-sized shell, the small shells are dropped (issue `not-a-room`), neither room nor shade; shells under 0.1 m³ give `tiny`. Users see the rule in Methods (Building energy) and in the room issue text (EN/AR) (main a678bb0).
- Coplanar triangles within 1° become one face.
- Face type comes from tilt: under 60° from up is a roof, over 130° a floor, otherwise a wall.
- Refused objects get EN/AR issues.

**Adjacency**
- Opposite-facing faces of different rooms within 1 cm are intersected in 2D. The other face's corners are first snapped onto this face's corners within 1 cm, so rooms a few mm out of line share the whole wall, with no slivers.
- Each shared part becomes a pair of `surface` faces, the same polygon reversed, typed from one side (a ceiling always meets a floor).
- Pieces narrower than 1 cm are dropped.
- Overlapping rooms are reported: sample points just inside one room that lie inside another, or an edge of one room passing through a face of the other (rooms crossing in a plus shape). Ray tests use a grid of each room's triangles.
- Floors at or below the ground level are ground. By default the ground level is the lowest floor. With `groundZ` set, basement floors under it are ground too. Their walls stay outdoors: below-grade walls are not modelled yet.
- `check-ground`: a room that stands on nothing has an outdoor floor level with another room's outdoor roof. That usually means a basement set the ground too low, so the user is asked to set the ground level. Upper floors that overhang stand partly on a room, so they never trigger it.
- Validation: identical to Honeybee's `intersect_adjacency` and `solve_adjacency` on a 7-room test.

**EnergyPlus rules**
- Surfaces have no holes: a hole is cut through.
- Outdoor faces and shades are split into convex pieces (Hertel-Mehlhorn, with an edge map so it stays near-linear).
  - Corners within 0.1 mm of a straight line are dropped first. EnergyPlus reads them as folds ("non-planar", "upside down"), and a tessellated curve then stays one piece.
  - Polygons that touch themselves fall back to exact horizontal slabs.
  - The total area is checked, so area is always kept.
- Windows are rectangles or triangles, never other 4-sided shapes: EnergyPlus would move those to an "equivalent rectangle". Other shapes are fanned from their centre, so a round pane gives even triangles.
- Both reviews' scenarios all run in EnergyPlus 25.2 with 0 warnings and 0 severe errors:
  - hexagonal and 64-sided round windows;
  - straddling glass box and narrow corner slit;
  - windows touching edges;
  - 150-sided cylinder;
  - rooms meeting at a point, and the same rotated 17° and 30°;
  - 6 mm offset and 5 mm gap;
  - L-shaped shade;
  - overhang;
  - crossing rooms;
  - glass across a set-back.

**Windows**
- Glass placement:
  - A glass region not parallel to the object's largest one and narrower than 0.3 m (2 × area / perimeter) is a pane's edge and is skipped.
  - Every other region is placed, small lites included.
  - Each region goes onto parallel walls or roofs within 0.5 m, nearest first. Each face takes the part it covers, so glass across a set-back reaches both walls.
  - Never on floors or ground faces.
- Glass between two rooms is left out, with an issue.
- Glazing over 99 % of a face is shrunk to 99 %.
- Windows are operable except curtain walls and skylights; `openFraction` is 0.5.

**Speed**
- 1,200 rooms: about 0.7 s.
- 1,000 rooms with 1,000 glass boxes: well under the 6 s test limit (host grid).
- An open 20k-triangle soup is refused in under 3 s.
- A curved room of 4,800 triangles: under 1 s.

2D clipping uses clipper2-ts (BSL-1.0) at 0.1 mm. Each corner of the original model keeps its exact coordinates.

## Energy model from rooms (assemble.ts)

`buildEnergyModel({rooms, shades}, {northDeg, modelSha, programId?, roomPrograms?, constructionSetId?, roomConstructionSets?, programs?, schedules?, constructionSets?, calendar?})` returns `{model, notes}`, ready for `writeIdf` / `runEnergyPlus`. The input rooms are not changed.
- Programs (`programs-data.ts`, generated by `tools/engines/programs/extract.py`): apartment (default), office (open plan), classroom (secondary school), retail. Values are the U.S. DOE commercial prototype buildings (ASHRAE 90.1-2019 version), read from NREL openstudio-standards v0.7.1 data (BSD-3), converted to SI.
- Week mapping to the Iraqi calendar (Sunday-Thursday working):
  - workday = the prototype's weekday;
  - weekend = its Sunday/holiday day for offices, schools and dwellings (closed), its Saturday for shops (open at the Iraqi weekend);
  - schools are on vacation July-September (each month takes the rule in force on its 1st).
- Where Noor departs from the data (review: project files reviews/review-energy-builder.md):
  - office and classroom cooling use the data's set-back schedules (YES_OPTIMUM), not the always-24 °C "NO_SETBACK" ones;
  - infiltration is what the prototypes simulate, not the space-type placeholders: 0.112 cfm/ft² (5.69e-4 m³/s·m²) of exterior wall area incl. windows (`perExteriorWallArea`, EnergyPlus Flow/ExteriorWallArea), constant coefficient 1 (= the prototype at its 4.47 m/s reference wind), always on (the prototypes' 0.25 "fans on" cut assumes a pressurizing air handler);
  - outdoor air runs only while the occupancy schedule is above zero (dwellings keep a continuous 0.35 ACH);
  - apartment lighting includes the prototype's additional 0.27 W/ft² (9.36 W/m² in all).
- Not modelled: the lighting return-air fraction (that heat goes to the room as convection); public holidays (the Iraqi calendar has none yet, so `holiday` profiles are unused); program outdoor air in free-running runs (the writer notes it).
- A room's own program or construction set (anything but makeRooms' "default") is kept unless `roomPrograms` names another; ids in `roomPrograms` that match no room are listed in the notes. Glass doors with the placeholder glazing are replaced too.
- Construction set "iraq-typical": brick 240 mm walls, half-brick partitions, concrete slab roof, ground slab, intermediate floor, single clear 6 mm glass, timber door.
- Windows with the placeholder glazing `generic-window` (glass not identified on import) get the set's window glazing (skylight on roofs); a note says how many.
- Programs can now set lighting radiant/visible fractions and ventilation air changes per hour (dwellings: 0.35 ACH).
- Checked: the four programs on a 3-room test model in the Baghdad 2026.2b climate, EnergyPlus 25.2, 0 severe errors, 0 warnings (before and after the review fixes).

## Real systems (E2)

Plan and progress: `docs/energy-hvac.md`. Run mode `"hvac"` writes each room's system from `EnergyModel.hvacSystems` (first: the split unit, `src/energy/hvac/split.ts`) and needs design days.

## BESTEST (ASHRAE Standard 140, Section 7)

`tools/engines/bestest/` builds the standard's cases 600-995 through Noor's own pipeline: `makeRooms`, then `EnergyModel`, then `writeIdf`. It runs them in EnergyPlus and compares the results with the acceptance limits and the reference programs. The run command, sources and the full results table are in its README.md.
- Result on 2026-12-11, after the case 900 fix: all 42 annual loads are inside the acceptance limits, with 0 severe errors (900 cooling 2.527 MWh, limits 2.35-2.60). Against EnergyPlus's own Standard 140 result, annual cooling is within -1.0..+1.5 % and annual heating within -4..+4.5 % (most within ±1 %). Open: peak hourly cooling of the high-mass cases is 11-20 % above EnergyPlus's result.
- The case 900 fix had two causes, both found by comparison, not tuning:
  - the cases used the sea-level-program infiltration (0.414 ACH, night fan 1409 m³/h), but EnergyPlus already turns volume into mass with the weather file's pressure, so the air exchange was cut twice; now 0.5 ACH and 1700 m³/h (Standard 140 5.2.1.6.1, Table 5-160);
  - EnergyPlus's simple glazing model ran 2-6.5 % warm in cooling against the same glass as layers. `writeIdf` now writes the panes and gaps (`WindowMaterial:Glazing` spectral averages + `WindowMaterial:Gas`) whenever `ThermalData.glazing` gives `layers`; `libraryThermal` does for every built-in glazing (IGDB panes). A custom glazing with only U, SHGC and VT still uses the simple model. This changes app results (Honeybee twins in project files used simple glazing; give them the same layers when re-run).
- The 640/940 setback ramps 07:00-08:00 as the standard says, with ten-minute day schedules (`Schedule.days` takes 24, 48, 96 or 144 values).
- Added for it:
  - `noMass` layers (`Material:NoMass`);
  - `radiantFraction` on equipment;
  - sub-hourly day schedules;
  - the `terrain` option on `writeIdf`. The engine default stays "City" (Honeybee's, used by the BESTEST and Honeybee checks); terrain moved BESTEST cooling by up to 10 %. The power-cut panel passes the user's choice (Open country / Suburbs / City centre, default Suburbs as the app's other wind-based panels; forgotten-updates audit 2026-12-14).
- `Program.ventilationFan {m3sPerArea, scheduleId}`: a plain outdoor-air fan (ZoneVentilation:DesignFlowRate, intake, no fan heat), runs in free-running mode too; for night flushing.
- In-depth diagnostic cases (195-440, 800-810) are not built.

## Tests

- `cargo test -p noor-engines`: 53 tests, plus the env-gated `installed_pack` checks (the EnergyPlus one runs a real simulation through the runner).
  - Policy, including every bypass the runner review found (commands after an object, after a lone CR, in non-UTF-8 text, `@file` options, epJSON, trailing dots, device names, case-only duplicates, DLL inputs, paths in scenes and `Schedule:File`), and every one the second review found (getinfo `-c`, scenes behind data names, Radiance's own output refused, EPMacro, EnergyPlus options, DLL outputs, untrusted octrees); root choice, chosen-folder rules and pruning.
  - Packs: pinning, tampering, unlisted files, planted packs ignored, copying from a non-ASCII path, damaged copies replaced, app updates winning over old copies, four runs copying at once, a lock left by a dead process, old copies removed, a same-size program swap with its time stamp set back.
  - Scheduler: no over-budget runs, oversized requests, exclusive runs, first-come-first-served order, cancel while waiting.
  - Process: stdin, `\r` progress lines, exit codes, a grandchild that is killed with its parent, leftover children.
  - Process: stderr keeps the last 64 KB (the real error survives long progress output); stdout lines stream as progress for EnergyPlus.
  - Cache: keys, the per-user secret, least-recently-used order, kept files, damaged entries dropped, entries rewritten with their meta.json refused.
  - Runner end to end with a fake pack: outputs, base64, stamps, early and running cancel, cache only for pinned packs, kept steps restored from the cache, earlier steps' files in the key, refused inputs, duplicate job ids, programs and libraries left in a job folder, folder switch waiting for kept jobs.
- `cargo check -p noor-engines --target x86_64-pc-windows-gnu`: compiles the Windows code (Job Objects, power, memory).
- `npx vitest run test/engine-runner.test.ts test/radiance-cancel.test.ts`: the TypeScript API with Tauri mocked.

**Still to run on the laptop.** Ask the main build thread, which schedules laptop runs.
1. Engine root on a Windows account with an Arabic name (or an Arabic `TEMP`): a gendaymtx run and an EnergyPlus run must both succeed.
2. Cancel kills EnergyPlus started under OpenStudio. Closing Noor mid-run leaves no `energyplus.exe` running.
3. The bundled Radiance is copied to `<root>\packs` when Noor is installed per user.
4. With no setting, the root is `D:\Shams\app\work` and nothing is created on C: (apart from the small settings files in the app's data folder, where WebView2 already keeps its data).
5. `jobs`, `cache` and `packs` in the root show only the user, SYSTEM and Administrators in their permissions (`icacls D:\Shams\app\work\jobs`), and an EnergyPlus run still starts while its program is held open (the per-run hash).

**Known limits, not fixed yet.** The CPU/RAM budget is advisory (no Job Object memory limit, no run timeout). On Windows the program joins its Job Object right after it starts, so a child it starts in that first instant could escape a cancel; starting it suspended would close that gap.
