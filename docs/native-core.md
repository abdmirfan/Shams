# Native geometry core (noor-core), stage N1

The heavy geometry work moves out of the WebView (one JS heap of about 4 GB) into
multi-threaded Rust. The WebView keeps the UI and the WebGL viewport and gets
binary buffers. The TypeScript code stays: it is the **reference oracle** for
tests and the **fallback** when the core is missing (browser build, old app, error).

Code: `src-tauri/noor-core/` (library + test CLI), `src-tauri/src/core.rs`
(Tauri commands), `src/native/` (TS side), `test/native-core.test.ts` (oracle
tests), `test/perf/native-perf.test.ts` (timings, `NOOR_PERF=1`).

## 1. Architecture

```
WebView (TS)                         Rust (Tauri process)
------------                         --------------------
UI, viewport, grids,                 core.rs: commands, job table, progress
results, exports                       |
src/native/core.ts  --NCB1 bytes-->    noor-core (pure Rust lib, no Tauri)
  capability check  <--NCB1 bytes--      bvh.rs     three-mesh-bvh build port
  progress -> TaskHandle                 ray.rs     any-hit, closest hit, sun hours, visibility, footprint
  cancel -> core_cancel                  import/    OBJ/STL parse, merge, split, edges
                                         gen.rs     test model generators (port of generators.ts)
                                         jsnum.rs   JS number semantics (round, hypot, parseFloat)
```

`noor-core` has no Tauri dependency, so the same code runs in the app, in the
CLI (`noor-core-cli run in.ncb out.ncb`, `bench`) and in `cargo test`. The
oracle tests call the CLI from vitest and compare with the TS code byte for byte.

### Data layout

Everything crossing the bridge is flat typed arrays, little-endian:

| Data | Type | Layout |
|---|---|---|
| positions | f32 | x,y,z per vertex (world space for blockers; layer space for import) |
| index | u32 | 3 per triangle (optional; absent = non-indexed) |
| normals | f32 | x,y,z per vertex (import) or per cell |
| object id / layer id | u32 | one per triangle (`ObjectRange` lists become start/count u32 pairs) |
| BVH | u32 | three-mesh-bvh 0.10 node words, 8 per node (bounds as f32 bits) |
| cell results | f32 / u32 | hours per cell; visibility bits, `ceil(dirs/32)` words per cell |

The BVH built in Rust is **byte-identical** to three-mesh-bvh's `MeshBVH`
(`SAH`/`CENTER`, any leaf size, indexed or indirect), so the TS side can wrap
the returned buffers with `MeshBVH.deserialize` and keep using
`shapecast`/raycast for picking without a rebuild.

### Wire format (NCB1)

`"NCB1"`, u32 header length, UTF-8 JSON header `{meta, arrays:[{name,type,offset,length}]}`,
then the arrays, each 8-byte aligned. TS: `src/native/wire.ts` (`encodeWire`,
`decodeWire` with zero-copy views). Rust: `noor_core::wire` (`Writer`, `Reader`).
`meta` carries the job id, model version and options; errors come back as a
rejected command with a JSON string `{code, params, message}`.

## 2. IPC transfer: measured

Tauri 2 accepts a raw `ArrayBuffer`/`Uint8Array` as the request body
(`InvokeBody::Raw`) and returns raw bytes with `tauri::ipc::Response`, so no JSON
number arrays cross the bridge. Measured with the release app on Linux
(WebKitGTK, Xvfb, 4 vCPU) through `NOOR_IPC_BENCH=1` (script in `core.rs`):

| Transfer | 1 MB | 16 MB | 64 MB | 256 MB |
|---|---|---|---|---|
| Rust -> WebView, one response | 12 ms | 130-210 ms | 0.87 s (75 MB/s) | 10.6 s (25 MB/s) |
| WebView -> Rust, one body | - | - | 0.27 s | 1.28 s (200 MB/s) |
| 256 MB in 4 / 8 / 16 MB pieces, down | | | | 2.16 / 1.82 / 1.98 s (~140 MB/s) |
| 256 MB in pieces, up | | | | ~0.65 s (~400 MB/s) |
| 1 MB of floats as a JSON number array | 44 ms | | | |

Large single responses get non-linearly slower (the WebView copies and
re-allocates), so **transfers are cut into pieces of 8 MB** (both sides, review N8): the result of a
job above 8 MB stays in a blob store in Rust, the command answers a small
NCB1 `{blobId, length}`, and the TS side reads it in 8 MB pieces
(`core_blob_read(blobId, offset, length)`, then `core_blob_free`). Request
bodies above 8 MB are written first in pieces (`core_blob_write`, headers
`noor-blob`, `noor-offset`, `noor-total`) and the command is then sent with an
empty body and the header `noor-blob`. `src/native/core.ts` `callCore` does
all of this. A 5M-triangle import result (~200 MB) is then about 1.5 s of
transfer, versus ~10 s in one piece.

A kept result is held **once** (2 GB work, step 3): an import's arrays go
into a `wire::Container` as they are (head bytes plus the arrays at their
offsets), never copied into one NCB1 buffer, and `core_blob_read` serves the
bytes from them. The page reads forward (header, then each array in order), so
each read frees every array that ends before its offset: the core's copy
shrinks while the page's grows. Bytes read are identical to
`Writer::try_finish` (wire.rs tests, and the CLI's `import-path`, which reads
its result back the same way). Measured on 5M boxes: kept 465 MB with a
465 MB result (was 930 MB at encode), peak while reading 473 MB, 19 MB left
before the free.

UI thread (review B2): a model file is never read whole on the UI thread. `callCore` takes a
`Blob` (the `File`) and reads it with `file.slice()` one piece at a time straight into
`core_blob_write`; the pieces it sent are also kept as small Blobs for saving the project
(`nativeImport` `onPiece`), so the WebView holds the file once, not two or three times. A
kept result is read array by array, each array into its own buffer (no copy of one big
buffer per array). `test/native-mainthread.test.ts` measures it with the IPC mocked: 160 MB in
and 160 MiB out, the longest busy stretch is ~23 ms (349 ms with the first version).

Blob store safety (review S5, S6, item 5): at most 4 uploads at once and 3.6 GB in all, a blob
nobody wrote or read for 2 minutes is dropped, a failed or cancelled call frees its upload,
a result that arrives after a cancel is freed, and the first `core_info {reset: true}` of a
page (TS asks once) drops everything an earlier page left (blobs, context, running jobs), so a
reload during a big import does not keep gigabytes alive.

**Windows (WebView2) is not measured yet.** WebView2 uses a different IPC path
(custom protocol over `WebResourceRequested`). Laptop check, in **PowerShell** (review S7):

```powershell
$env:NOOR_IPC_BENCH = "1"; & ".\noor.exe"; Remove-Item Env:NOOR_IPC_BENCH
Get-Content "$env:TEMP\noor-ipc-bench.json"
```

(In cmd.exe, `set NOOR_IPC_BENCH=1&& noor.exe` with no space before `&&`; the app also accepts
`"1 "` now.) The result is written to `%TEMP%\noor-ipc-bench.json` (release builds have no
console) and the app quits. The bench and self-test commands refuse unless their variable was
set when the app started, so a page cannot use them to allocate memory.
If WebView2 is much slower, lower the piece size; the code does not depend on it.

## 3. Threading

- One rayon pool for the core (`noor_core::pool()`), sized `cores - 1` (at least
  1) so the UI process and the WebView keep a core. `NOOR_CORE_THREADS` overrides,
  clamped to 1..2x the cores; if the pool cannot start, one thread (review N7).
- Commands run in `spawn_blocking`; the work inside uses the pool.
- BVH build: `rayon::join` on subtrees of 32k or more triangles. The split
  decisions are the same as sequential, so the result is identical (tested).
- Rays: cells in chunks of 64 with `par_chunks`; each cell is independent and
  written to its own slot, so results do not depend on thread count or order.
- No shared mutable state during a job except atomic progress counters.

## 4. Progress and cancel

- Each job has an id chosen by TS. `core.rs` keeps a table `jobId -> AtomicBool`.
  `core_cancel(jobId)` sets the flag, also before the job has started (the
  flag waits in the table), so there is no race between start and cancel.
- The core checks the flag at bounded intervals and returns `"cancelled"` (review S1;
  the first version of this sentence claimed more than the code did):
  - rays: every chunk of 64 cells;
  - BVH build (context and picking): before every subtree of 32k triangles or more;
  - OBJ parse: every 16k lines, and every 64k triangles of one n-gon fan; STL per block;
  - merge: per part and inside each layer's merge; edges: every 64k triangles;
  - split: every 256k steps of every loop (weld, union-find, shells, pairing), and the
    radial pairing of one edge is capped at 64 faces (fans of identical faces were
    quadratic: 1M copies took over 9 minutes; the split now takes about a second), in Rust and
    TS alike. (Such a stack is then refused with `stackedFaces`, section 7.)
- `callCore` rejects **at once** when the signal aborts (the UI does not wait for the core);
  the core is told with `core_cancel` and whatever it still answers is freed.
- While a job runs, a monitor thread emits the Tauri event `core-progress`
  `{jobId, stage, fraction}` at most ten times a second, only when it changed.
- TS (`src/native/core.ts`) maps this onto the shared progress card in
  `src/ui/progress.ts`: the caller passes its `TaskHandle` (from `startTask`);
  `stage` goes to the step label, `fraction` to the bar, and the card's
  Cancel button calls `core_cancel`. No new UI.

## 5. Memory budget (16 GB machine)

Measured peak RSS of the CLI (`noor-core-cli bench`), 3 threads:

| Model | Blocker BVH + 100k cells sun hours | Peak RSS |
|---|---|---|
| City 500k triangles | SAH | 75 MB |
| Hospital 5M triangles | SAH, then CENTER | 585 MB |

Per triangle: shading context (9 f32 in leaf order + nodes) ~44 B, plus ~30 B
of build temporaries while building. Import of a non-indexed layer: positions
+ normals 72 B/triangle, index 12 B, ids 4 B, picking BVH ~10 B. Since M2.8 the merge no
longer doubles the model; measured import peaks are in "Peak memory per triangle" below
(5M: 0.5-0.75 GiB; 40M, a 2 GB file: 4-4.7 GiB). Budget at 16 GB, with Windows + WebView2
taking ~3 GB and the WebView's own JS heap and GPU buffers up to ~4 GB:

| Model size | Rust import peak (measured, M2.8) | Fits in 16 GB |
|---|---|---|
| 5M triangles | 0.5-0.75 GiB (import) / 0.6 GB (analysis) | yes |
| 20M triangles | ~2 GiB | yes |
| 40M triangles (2 GB file) | 3.8-5.9 GiB | yes; above the comfortable budget the user is asked first (Open anyway, up to half of RAM) |

Rules: the shading context is dropped before a new one is built (it is
~300 MB at 5M), and `core_clear_context` runs when the pool's model changes or is
released (model closed or replaced; review S5). Results are read once and then freed
from the blob store.

### Import budget and clean failure (review B1)

Rust aborts the process when an allocation fails, whatever the panic strategy, and on Windows
heavy commit charge pages the whole machine first. So the import:

- **estimates before parsing** (M2.9 model, `import/mod.rs` `peak_bytes`): the largest of
  three moments, each from what the code holds then. *Parsing*: 24 B per OBJ `v` and `vn`
  line (f64, reserved exactly), 72 B per triangle (f32 position and normal per corner), plus
  72 B per triangle of the largest material but the first of a multi-material object (it is
  copied while the object is cut; obj.rs now cuts from the last material back, so the object
  is never held twice: 160 -> 106 B per triangle for one object with 4 materials), 700 B per
  `o`/`g` with faces (360 B empty) plus the loader's 136 B record in its growing list, 1,040 B
  per `usemtl`, the names once (four times for the first 200, which name layers); ASCII STL
  +45 B per triangle (f64 corners) and a decoded copy only if the text is not valid UTF-8.
  *Split* of the largest one-object, one-material layer (`split_bytes`): the merged layers
  (48 B per triangle + 12 B flat or 36 B smooth normals) plus the welder's and edge pass's
  tables as split.rs sizes them: hash tables are powers of two at most half full, records
  grow by an eighth once big. Points and edges come from 8 sample windows of 65,536 faces
  (OBJ: vertex indices of `f` lines; STL: corner coordinates), +2 %, never above 3 per
  triangle (or the `v` lines). *BVH*: merged layers + 46 B per triangle + 8 B per piece.
  Then +64 B per position and 96 B per triangle while feature edges are drawn (up to 1.5M
  triangles), 3 % headroom on the whole, + the file when it is on the heap (an upload; a
  mapped file costs none) + 4x the longest OBJ line + the companions as before (`.mtl`
  decoded text, 384 B per material). M2.8's flat 140-175 B per triangle was 1.4x high for
  boxes in objects and 2 % low for a soup whose edge table had just doubled (5.6M: 179 B).
- **calibration** (`noor-core/tests/estimate_calibration.rs`, its own test binary so nothing
  else allocates while it measures): sixteen model shapes (smooth by `vn` per face corner, materials as the loader makes them); the estimate must cover the measured
  heap peak for every family (no exception for soups any more) and stay within 1.10x of it over
  the feature-edge limit (1.15x for a group or material per triangle), 3x under it.
  `NOOR_CALIBRATION_SCALE=100` (release) runs them at 2-4M triangles: 1.01-1.05 for meshes and
  soups, 1.09-1.13 for group-heavy files. The 5M-40M table is in "Peak memory per triangle".
- **budget** (comfortable) = min(40% of physical memory, max(available memory - 2 GiB,
  available / 2)), never below 256 MB; 6.4 GB on an idle 16 GB machine (Windows
  `GlobalMemoryStatusEx` with available = min(free physical, free commit), Linux
  `/proc/meminfo`), 6 GiB when unknown, `NOOR_CORE_MEMORY_MB` overrides. **Hard cap** = min(50%
  of physical memory, what can still be committed - 2 GiB) and never below the budget (Windows:
  `ullAvailPageFile`, i.e. available RAM plus free page file; Linux MemAvailable + SwapFree;
  `NOOR_CORE_MEMORY_HARD_MB` overrides). An estimate up to the budget imports; above it and up
  to the hard cap the core answers `needsMemoryOk` {gb (estimate, rounded up), freeGb
  (available, rounded down), mtris}: the page asks "This model needs about X GB of memory to
  open, and Y GB is free now. Other programs may slow down while it opens." with Open anyway /
  Cancel, and on Open anyway sends the same import again with `openAnyway: true` (a boolean on
  `core_import` / `core_import_path`; the page never names a figure), which runs with the hard
  cap as its heap cap. Above the hard cap: `tooBigMemory` as before. A job the heap check stops
  under the comfortable budget also answers `needsMemoryOk`; a failed reservation does not.
  A request's `memoryBudget` (tests) is one fixed budget, never raised. `core_info` reports the
  comfortable budget; `noor-core-cli estimate <file>` prints the estimate and all three figures.
- **safety net** (re-review R-B1): a counting global allocator (`mem::Counting`) tracks live
  heap bytes; `Progress::cancelled()` also trips once the heap passes the job's start + budget,
  so a misjudged file stops at its budget with `tooBigMemory` (its {gb} never below the
  budget) instead of paging the machine. No measurable cost on the benchmarks.
- **no main-thread allocation** (re-review R-B2): `core_blob_write/read` and
  `save_upload_piece` are async commands, and upload buffers are allocated zeroed and lazily
  (`mem::try_zeroed_bytes`), so a 1.4 GB upload no longer blocks the UI thread for 0.8 s.
- **allocates fallibly**: every buffer that grows with the model goes through `mem.rs`
  (`try_reserve`), so a wrong estimate still ends in `tooBigMemory`, not an abort.
- **counts degenerate faces without storing them**: a 40 MB n-gon of repeated vertices
  (`f 1 2 1 2 ...`) needed 3.4 GB; now 79 MB and 2.4 s, then `noGeometry`.
- **writes the result array by array** into the output and drops each source as it goes.

Measured peak RSS (CLI, release, 3 threads), before -> after: city 500k OBJ 188 -> 167 MB;
hospital 5M binary STL 1344 -> 1533 MB (8.0 s wall); 40 MB degenerate n-gon ~3.4 GB -> 79 MB
(2.3 s, `noGeometry`); 1M identical triangles >9 min -> 1.2 s (`stackedFaces`). The hospital's RSS rose because `try_vec` writes its pages where
`vec![0; n]` got lazily zeroed pages from calloc; Windows counts the whole allocation against
the commit limit either way, so the commit charge did not change.

### Shading context ids (review S2)

`core_set_context` issues the context's id and answers NCB1 `{contextId, triangles, maxAbs,
seconds}` (the first version answered JSON, which `decodeWire` rejected, so native rays never
ran in the app). Every run names the id; the core refuses a run whose context is not the
installed one, and a build that finishes after a newer one was asked for is dropped. Two pools,
two tools, a reload or out-of-order builds can therefore never cast against the wrong geometry:
the pool falls back to its workers.

## 6. Ray engine: own BVH vs crates

| Option | Notes | Decision |
|---|---|---|
| Own port of three-mesh-bvh build + sunhours.ts traversal | Bit-identical to the TS oracle; no C deps; ~1,000 lines | **chosen** |
| `bvh` crate (MIT) | Different splits and float order: results differ in edge cases (grazing rays), cannot be tested bit-for-bit | no |
| `parry3d` (Apache-2.0) | Large (whole physics geometry stack); QBVH is fast but again not identical | no |
| Embree 4 (Apache-2.0) | Fastest (SIMD, 2-4x on rays), but a C++ DLL (~20 MB) to ship and sign on Windows, ISA-dependent results, and an extra build step | later, if year-hourly runs at 100k+ cells need it |

Speed (4 vCPU Xeon 2.1 GHz; TS = one Node worker, same algorithm):

| Stage | TS | Rust 1 thread | Rust 3 threads |
|---|---|---|---|
| City 500k: SAH context BVH | 0.80 s | 0.52 s | 0.23 s |
| City 500k, 103k cells, 21 Dec (39 vectors, 4.0M rays) | 1.83 s | 0.95 s | 0.46 s |
| City 500k, 21 Jun (57 vectors, 5.9M rays) | 2.99 s | 1.26 s | 0.40 s |
| City 500k, year hourly, 10k cells (44.4M rays) | 16.7 s | 8.36 s | 3.80 s |
| Hospital 5M: CENTER context BVH | 2.52 s | 1.37-1.60 s | 0.69 s |
| Hospital 5M: SAH context BVH | 10.5 s (PROGRESS) | 8.3 s | 3.19 s |
| Hospital 5M, 100k ground cells, 21 Dec | - | 1.47 s | 0.50 s |

Year-hourly at 100k cells: ~38 s on 3 threads (TS: ~55 s on 3 workers). The 30 s
target needs 4+ cores (the laptop has more) or Embree.

## 7. Accuracy

- BVH: byte-identical node buffers (SAH and CENTER, leaf 8 and 10, indexed and
  indirect) on the three example houses and the generated city.
- Sun hours: identical f32 hours on every cell (examples x 3 periods, city 20k cells).
- Radiation visibility bits: identical (examples, 145 patches x 2).
- Footprint (ground cells inside buildings): identical.
- Ray offset: the floor (`maxAbs x 4e-6`) uses one `maxAbs` for the whole run on both paths
  (the pool passes the prepare's value to every chunk and to the core; review N1), and both
  skip NaN and infinities. The tools report the offset the runs used.
- Non-finite input (review S3): triangles with a NaN or infinite corner are dropped at import
  on both paths and counted (`report.nonFiniteRemoved`, shown with the degenerate count); the
  core refuses a context with non-finite blockers (the workers then run, with the same
  NaN-safe offset). A NaN cell no longer turns the other cells' sun hours into full sun.
- Leaves over 65,535 triangles (review item 3): three-mesh-bvh stores a leaf's count in 16
  bits, so a stack of more than 65,535 copies in one place lost the rest silently. Both paths
  now refuse: import with `stackedFaces`, the shading context with the tools' own message
  (EN + AR). `bvh::build` still writes three-mesh-bvh's exact bytes for the oracle.

Grid generation (surface cells, ground grid, planar regions) **stays in TS**
(prepare worker): it is fast (<0.3 s at 500k), tightly bound to the role and
UI state, and sending the cells is cheap. Rust takes the blocker BVH, the rays
and the footprint test.

**Closest hit (outdoor comfort MRT, view rays).** `core_closest` / op `closest` returns the
distance to the first triangle along each ray (both faces, t > 1e-9; infinity for none), on the
installed context, so an MRT run needs no worker copies of the model (analyses review S9.1).
Arrays `origins`, `dirs` (f32 xyz); without meta `pairs` every origin is cast along every
direction, origin-major (`dist[o * dirs + d]`), with it ray i is origin i along direction i.
`dist` is f32. TS: `NativeRays.closestHits`. It is urban/mrtrays.ts makeClosestHit in Rust: the
same box test, Möller–Trumbore and order of operations in f64, so the distances are identical
after rounding to f32 (test/native-core.test.ts; ray.rs checks it bit for bit against a loop over
all triangles on random geometry). Like the TS traversal, a ray lying exactly in a box's face
plane is culled by the box test (measure zero).

## 8a. Import in Rust (milestone 4)

`noor-core/src/import/`: `obj.rs` (OBJLoader r187 + scene.ts readObj/parseMtl/collectScene
rules, including the far-coordinate `v`-line rewrite), `stl.rs` (formats.ts readStl: binary via
the STLLoader rules, ASCII with our scanner), `collector.rs` (parts.ts: double-precision centre,
bake, degenerate faces, vertex normals, merge by material, edges), `edges.rs` (EdgesGeometry 30
degrees; an open edge is a 4-byte `3 * triangle + corner` slot, its face normal recomputed
when matched, 42% less peak at 1.5M triangles than storing the normal, same segments), `units.rs` (up axis, unit guess), `split.rs` (roles.ts connected components, closed
shells turned outwards, party-wall pairing; split.ts splitIntoPieces), then the per-layer
picking BVH (indirect, CENTER, leaf 10) so the main thread only wraps it.

Accuracy: **identical** to the TS importer (`test/native-import.test.ts`): report (including
SHA-256 and the combined hash with the .mtl), every layer's positions, normals, index, edge
lines, BVH node bytes and order, groups, materials and objects, on the three example houses
(with and without .mtl), the fixtures, the generated city (OBJ) and hospital (binary STL), and
hand-written edge cases (usemtl switches and inheritance, `l`/`p` objects, negative indices,
`vn`, broken lines, CRLF and `\` continuation, far coordinates, ASCII STL solids and stray
vertices). Files the TS loader would read differently (an STL that is binary by size but
starts with "solid"; a binary STL shorter than its facet count) and every other format return
`fallback`, and the app uses the TS importer.

| Import (4 vCPU) | TS (Node, one thread) | Rust 1 thread | Rust 3 threads | Rust peak RSS |
|---|---|---|---|---|
| City 500k, 15 MB OBJ | 3.9-4.1 s (parse 3.2, split + BVH 0.7) | 1.03 s | 0.96-1.01 s | 185 MB |
| Hospital 5M, 238 MB binary STL | 7.9-8.9 s (parse 1.9-2.2, split + BVH 6.0-6.7) | 6.1-6.2 s | 4.9-5.2 s | 1.3 GB |

Rust stages for the hospital (3 threads): hash 0.5 s, parse 0.25, merge 0.9, split 2.7 (one
thread: union-find and radial pairing), BVH 0.65. The split is the next thing to parallelise
(weld per chunk, then merge). The main gain is that none of this is in the WebView's heap: the
TS path holds ~600 MB of JS heap and array buffers for the 5M model on top of the render
buffers.

**Stays in TS for now:** glTF/GLB (binary already, so parsing is cheap; Draco/meshopt decoding
would need ports), FBX, DAE, 3DS, PLY. A Rust glTF reader (`gltf` crate, MIT/Apache) is
feasible if very large glTF files appear; matching three.js GLTFLoader's scene-graph and
material rules is the work, not the parsing.

### 3DM and IFC: plan only

- **3DM (openNURBS)**: today rhino3dm.wasm (MIT) in the import worker. A native reader would
  link openNURBS (C++, McNeel; the opennurbs repository is MIT-licensed; check the `LICENSE`
  of the pinned tag) through `cc`/`cxx` and read only the stored render meshes, block
  instances and layer table, as rhino.ts does. Windows: builds with MSVC; zlib is bundled in
  openNURBS. Effort: a few days for the FFI and the instance/transform walk, plus oracle tests
  against rhino.ts on `test/models/*.3dm` and the examples. Benefit: no 4 GB wasm limit and no
  big ArrayBuffer copies for large site models.
- **IFC (web-ifc C++ core, MPL-2.0)**: MPL-2.0 is file-level copyleft: linking the unmodified
  web-ifc C++ files into Noor is allowed in a closed-source app; their source must stay
  available (point to the pinned upstream tag, as THIRD_PARTY_NOTICES.md already does for the
  wasm) and any change to those files must be published under MPL-2.0. Its own dependencies
  must be checked at pinning (glm, earcut, tinynurbs, CDT, fast_float, spdlog and others; all
  expected permissive or MPL, to confirm one by one). Build: CMake through the `cmake` crate on
  MSVC. Because IFC geometry (extrusions, booleans, BReps) is generated by web-ifc either way,
  a native build buys memory and threads, not accuracy. Recommendation: keep the wasm worker
  until an IFC file actually hits the wasm memory limit; then link the C++ core as above.

## 8b. Wiring in the app (milestone 5)

All TS changes are new files plus two thin hooks:

- `src/native/core.ts`: `nativeCore()` capability check (Tauri present and `core_info`
  answers NCB1; `localStorage["noor.native"] = "off"` turns it off to compare with the TS
  path), `callCore()` (pieces up and down, `core-progress` events to a callback, cancel
  through an AbortSignal -> `core_cancel`), `CoreError` with the import error codes.
- `src/native/import.ts` + one hook in `src/import/importer.ts` `importFile`: OBJ and STL go
  to `core_import` first; `fallback` or any unexpected core error -> the import worker as
  before; ImportError codes (empty, noGeometry, ...) are thrown as the worker would. Progress
  phases (read/parse/mesh/edges/split/bvh) arrive through the same `onProgress` the import
  card already uses, Cancel through the same AbortSignal. `parsedFromWire` gives the exact
  ParsedModel the worker sends (tested).
- `src/native/analysis.ts` + hooks in `src/analysis/pool.ts`: after `prepare()` (grids and
  blocker BVH still built in the analysis worker), the blocker triangle soup goes to
  `core_set_context` once per model state; `run()` and `runVisibility()` send only the cells
  to `core_sun_hours` / `core_visibility` and fall back to the workers if the core is missing
  or fails. With the core on, the other workers no longer get context copies (they get one
  from the kept copy only if a run falls back), which saves one copy of the blockers per
  worker in the WebView (~180 MB each at 5M triangles). Sun hours and radiation UIs are
  unchanged; their progress cards get the fraction from the core.
- Self-test through the real WebView IPC: `NOOR_CORE_SELFTEST=1` runs `CORE_SELFTEST_JS`
  (core.rs) and writes `%TEMP%\noor-core-selftest.json` (pieces up and down, small and 42 MB
  import, error codes, cancel, context + sun hours, stale-context refusal). Linux WebKitGTK:
  all pass; the 42 MB STL (840k triangles) took 3.0 s wall, 1.6 s in the core.

## 8. Windows build notes (for the laptop check)

- Toolchain: MSVC (the same one Tauri already uses). No C/C++ dependencies in
  the core, so no extra SDKs. rayon, serde, serde_json, sha2 are pure Rust.
- `[profile.release.package.noor-core] opt-level = 3` overrides the app's `"s"`
  only for the core; `codegen-units = 1` and LTO still apply (longer link).
- Panics (Windows review item 6): the release profile now **unwinds**
  (`panic = "unwind"`), and `core.rs` `run_job` wraps each job body in `catch_unwind`, so a
  bug in the core becomes that job's error and the app falls back to the TS path instead of
  closing with unsaved work. The job owns its data and no state mutex is held while it runs,
  so nothing is left half-changed. The cost is unwind tables in the binary (small on MSVC,
  which keeps them for SEH anyway). Allocation failure still aborts whatever this says, which
  is why large buffers use `try_reserve` (section 5). Inputs are still validated (index range,
  array lengths, non-finite positions in the context) and errors returned, not unwrapped.
- WebView2 IPC throughput: to measure (section 2): `NOOR_IPC_BENCH=1`.
- Core self-test on WebView2, in PowerShell:
  `$env:NOOR_CORE_SELFTEST = "1"; & ".\noor.exe"; Remove-Item Env:NOOR_CORE_SELFTEST`, then
  `Get-Content "$env:TEMP\noor-core-selftest.json"`; `"pass": true` expected. Specific risk: raw request bodies with custom headers
  (`noor-blob`...) go through WebView2's custom-protocol path; if headers do not arrive,
  uploads above 8 MB fail and the app falls back to the TS path (slower, still correct).
- Then in the app: import `examples/*.obj` and a large STL, run sun hours and radiation;
  the console shows `[Noor] native import: ...`. Compare with `localStorage["noor.native"]
  = "off"` (same numbers expected).
- Defender may scan the large temp writes of the IPC bench; ignore those numbers
  if the first run is slow and repeat.
- Thread count: `available_parallelism` on Windows counts logical cores of one
  processor group (up to 64); fine for laptops.
- Oracle tests on Windows (review N3): `test/core-cli.ts` looks for
  `src-tauri\target\release\noor-core-cli.exe` (or `NOOR_CORE_CLI`) and says why the native
  tests are skipped when it is missing. In PowerShell:

  ```powershell
  cd src-tauri; cargo build --release -p noor-core; cd ..
  npx vitest run test/native-core.test.ts test/native-import.test.ts
  # another build: $env:NOOR_CORE_CLI = "C:\path\to\noor-core-cli.exe"
  ```

  Float arrays compare NaN-aware (any NaN equals any NaN): Rust writes the canonical quiet NaN,
  V8 on Windows another bit pattern for the same value. Non-finite triangles are dropped at
  import now, so a NaN only remains where TS has one too.
- If Embree is ever added: `embree4.dll` + `tbb12.dll` beside `noor.exe`, NSIS
  bundle resources, and code signing for both.

## 9. Dependencies

The complete list of crates in the Windows app, with licences, copyright lines and licence
texts, is generated into `THIRD_PARTY_NOTICES.md` by `node tools/licenses/rust-notices.mjs`
(offline, from `Cargo.lock` and the downloaded crate sources; `--check` for CI; it fails on a
GPL, AGPL or LGPL-only crate). Run it after every `Cargo.lock` change. The core's own:

| Crate | Licence | Use |
|---|---|---|
| rayon 1.10 | MIT / Apache-2.0 | thread pool |
| serde, serde_json | MIT / Apache-2.0 | wire header, meta |
| sha2 (+ digest, block-buffer, crypto-common, generic-array, typenum, cpufeatures) | MIT / Apache-2.0 (generic-array MIT) | model file hash (SHA-256, as hash.ts) |
| indexmap, hashbrown, equivalent, foldhash (serde_json `preserve_order`) | MIT / Apache-2.0; foldhash Zlib | report key order as in TS |
| crossbeam-*, either, itoa, memchr, zmij, libc, cfg-if | MIT / Apache-2.0 (memchr Unlicense/MIT) | rayon / serde_json internals |

Algorithm ports (our own code, written from reading the MIT sources):
three-mesh-bvh build (MIT, Garrett Johnson), three.js `EdgesGeometry`,
`OBJLoader`, `STLLoader`, `Ray.intersectTriangle` (MIT, three.js authors). Listed
in `THIRD_PARTY_NOTICES.md`. No Ladybug Tools code.

## Project files written and read by the core (2 GB work, step 5)

In the desktop app with the core on, a `.noor` project whose model is in the
model cache (opened from disk, or unpacked from a project) is written by the
core: `project_write` (src-tauri/src/projectio.rs, noor-core projectfile.rs)
gets the small entries (project.json, thumbnail) as arrays and the model and
companions as cache file names, deflates them from the cache straight into a
temporary file next to the target and renames it over the target
(savefile.rs `write_atomic_with`). Opening (`project_read`) inflates the model
and companions straight into the model cache, hashed on the way, and answers
with the small entries plus cache references; the importer then reads the
model by its cache name (`core_import_path {cached, name}`). The model never
passes through the page in either direction. Models held as Blobs (browser,
formats imported in the page) still use the zip worker (format.ts).

The layout is the one format.ts writes (same entry names and order; the
interop test test/project-native.test.ts opens each writer's files with the
other reader). Model deflate level: 3 for Save, 1 for autosaves (241 MB OBJ:
level 6 5.6 s / 50 MB, level 3 1.6 s / 53 MB, level 1 1.0 s / 82 MB; reading
back 1.1 s). Limits on reading: 1000 entries, model 4 GiB, companions 256 MB
each and 256 MB together (32 at most), thumbnail 1 MB (a larger one is
skipped, not refused), other entries 64 MB, names relative without `..`, and every entry's inflated
length must match the size the zip declares (a lying entry is refused, not
trusted). Entries of 2 GiB and more get ZIP64 fields. Paths: written as
save_file_atomic allows; read only for `.noor`/`.shams` files the user chose
(fs scope, persisted), in Documents/Desktop/Downloads, or autosaves.

### After the review of steps 2–5 (reviews/review-2gb-steps2-5.md)

- **Reading hostile files (B1, S3).** The central directory is scanned first
  (names, duplicates, counts) before anything is inflated. Only the first
  `model/*` entry, up to 32 companions, `project.json` and `thumbnail.png`
  are taken; other entries are skipped. Small entries total at most 64 MB and
  are allocated with `mem::try_capacity`. A read that fails removes the cache
  files it created, and nothing else.
- **Saving reuses the file it replaces (S5).** Model and companion entries
  carry the comment `noor-sha256:<sha> level:<L>`. When the file being
  replaced has an entry with the same tag, it is raw-copied (no new deflate).
  A user Save first inflates that entry once to check its CRC; an autosave
  does not. A missing working copy is not an error when the old file
  supplies the entry. A working copy whose hash no longer matches its name is
  never saved (`workingCopy` error).
- **Cancel has a commit point (S1).** `Progress::commit()` is called just
  before the temporary file replaces the target. A cancel after that point
  still reports success, because the file was replaced.
- **Temporary files (S9).** Every atomic write first removes
  `<file>.<pid>-<n>.tmp` siblings older than an hour. The close handler waits
  for a running Save and the last autosave, up to 60 s, with a card.
- **Autosaves (S5, N4)** live under the *local* app data folder
  (`%LOCALAPPDATA%`, not roaming). Older roaming autosaves are moved at
  start-up. `project_write` accepts only `autosave/*.autosave.noor` there.
  Autosaves are capped at 5 GiB in total; the newest is always kept.
- **Opening from the cache (S4).** A model or companion that is already a
  cache file is used where it is (`Cached::existing`). It is not copied or
  hashed again; its name is its hash.
- **Pruning (S2, N3).** At start-up, the cache drops files unused for 7 days.
  It then drops the oldest files while it holds more than 20 GB, but never a
  file used in the last 2 days. Each window touches its model's cache files
  every hour (`model_cache_touch`), so another window's start-up never takes
  them.
- **Formats parsed in the page (S7).** IFC, 3DM, glTF and the like are first
  copied into the cache by `core_cache_files`. The page reads that copy, and
  the model keeps cache references as its source. Saves then stay native for
  every format.
- **Errors (S6).** The core answers with codes, and the page shows each in
  English or Arabic:
  - `diskFull {gb, drive}`: `drive` is "project" or "data". For a write that
    hit a full disk, `gb` is the stored size of the entries.
  - `notAllowed`
  - `refused`
  - `workingCopy {damaged}`
  - `notZip`
- **Paths (S8, N5, N6).**
  - Dropped folders are no longer added to the fs scope
    (`scopeDroppedPaths: false`).
  - Opening refuses odd Windows names (ADS, `NUL.noor`).
  - The Documents/Desktop/Downloads check compares paths after resolving
    links and junctions.
  - A colon is allowed in model names, since a name is only a label.
- **Not changed (N8).** On cancel, the zip writer still writes a central
  directory into the temporary file before the file is deleted. It is a few
  kilobytes, and forgetting the writer would leak the file handle on Windows.

### After the re-review of those fixes (reviews/rereview-2gb-fixes.md)

- **Companions together (NB1).** At most 32 files are opened with a model,
  256 MB together (`import::MAX_COMPANIONS`, `MAX_COMPANION_TOTAL`; the
  same in types.ts). Only an OBJ's `.mtl` is ever read; textures and a
  glTF's `.bin` are kept only so a saved project holds what was opened, so
  one companion at its own 256 MB limit, or many small ones, fit. 32 x 256 MB
  (8 GiB unpacked from an 8 MB project) does not: one open or import copies
  at most the model plus 256 MB into the cache. The limits are checked from
  sizes alone before anything is unpacked, copied or read: in the project
  read's plan step (`refused`), in `core_import_path` and `core_cache_files`,
  and in the page before either is called (`companionsTooBig {mb, n}`, EN +
  AR). An import from disk maps the companions' cache copies instead of
  reading them onto the heap. Test: `noor-core/tests/companion_limits.rs`
  (8 x 4 MB against a 16 MB total: refused, nothing unpacked, heap peak
  under 10 MB; sparse files over the real limit: refused before any copy).
- **Thumbnails (NS1).** A `thumbnail.png` over 1 MB is skipped unread. The
  page keeps a thumbnail in recent.json (roaming profile) only when it is a
  PNG of at most 512 kB and 1024 x 1024 pixels (read from its header), and
  encodes it with FileReader, off the main thread; outsized ones already in
  recent.json are dropped at its next write. Home cards decode
  asynchronously.
- **Reuse checks the hash (NS2).** A user Save inflates the old entry once
  and hashes it on the way (1 MB pieces), so an entry whose tag names the
  user's model but holds other bytes is deflated again from the working
  copy, never copied.
- **`gpu_adapters` off the main thread (NS3):** `#[tauri::command(async)]`.
- **Autosaves out of roaming (NS4).** The move runs on a background thread
  at start-up (savefile.rs `move_autosaves`). Where `rename` fails (roaming
  redirected to a server: another volume) the file is copied atomically and
  the roaming one removed; a file already moved only loses its roaming copy.
  Each outcome is logged; a file that cannot be moved stays, listed, and is
  tried again at the next start. recent.json is not rewritten by the core:
  the page points an entry at the local copy once it is there, and keeps
  roaming entries still waiting to move.
- **Thumbnails are the full view (NS5).** `captureThumbnail` settles the
  simplified view while moving first, as exports do (test/e2e/motion.mjs).
- **Errors (S6).** Plain `io` errors are shown inside a sentence in the
  user's language, with the system's own words (in the language Windows is
  set to) in brackets.
- **ZIP64 (N11).** `projectfile::tests::a_model_entry_over_2_gib_round_trips_as_zip64`
  writes a 2.1 GiB model entry, copies it compressed with the hash check and
  reads both files back. It is `#[ignore]`d (about 30 s, 2.1 GiB of disk):
  `cargo test -p noor-core --release -- --ignored zip64`.

## Large meshes on the GPU: display chunks (2 GB work, step 6)

WebGL uploads each vertex attribute and each index as one GPU buffer. On
Windows (ANGLE on Direct3D 11) one buffer may not exceed
max(128 MB, min(25 % of video memory, 2 GB)), and uploading a few hundred MB in
one call blocks the page. A mesh above 2 Mi triangles or 2 Mi vertices is
therefore drawn as chunks of at most 1 Mi triangles and 1 Mi vertices (at most
12 MB per attribute, src/viewport/chunks.ts):

- The source mesh keeps its full geometry on the CPU (picking, analyses,
  saving, exports read it); only its own upload and draw are skipped.
- Chunks are built a few per frame (12 ms and 96 MB per frame at most), with a
  "Preparing the view" note; exports wait until all are built.
- Indexed sources are copied chunk by chunk in first-use vertex order; each
  copy's arrays are dropped once on the GPU, so the extra memory is about one
  frame's chunks plus a 4-byte-per-vertex map while a mesh is being built.
  Non-indexed sources (edges, result meshes) are chunked as views: no copy.
- What is drawn is unchanged byte for byte: chunks keep the triangle order,
  vertex values, material, shadows and render order; they sort like the source
  (same bounding sphere); a transparent double-sided source is drawn as all
  back faces, then all front faces, as three.js does for one mesh.
  `node test/e2e/chunks-pixels.mjs` compares every byte of the two images
  (opaque and transparent, with shadows); `NOOR_GPU=1` runs it on the real GPU.
- Chunks sit in a container whose traverse()/traverseVisible() visit nothing,
  so code that walks the model never sees them. They are freed when the source
  is hidden, removed or disposed, rebuilt when its data changes, and rebuilt
  from the model after a lost GPU context is restored.
- Hover and selection tints on a chunked layer copy the object's own
  positions instead of borrowing (and so uploading) the layer's.

### Simpler view while moving, and the graphics-memory warning (step 6)

- **While the camera moves on a slow machine** (src/viewport/motion.ts), the
  view goes "light" after 3 frames in a row that each take more than 1/24 s.
  Only frames drawn back to back while navigating count. In the light view:
  - the pixel ratio drops to 1;
  - the edges are hidden (except in Wireframe);
  - ambient occlusion is off.

  The full view returns 250 ms after the last camera move. Exports switch to
  it at once. A machine that keeps up never sees a change.
  `node test/e2e/motion.mjs` (after `npx vite build`) drags the camera the
  same way twice, once with every frame fast and once with every frame slow.
  It checks, in Shaded and Rendered, that the still images afterwards are
  identical byte for byte, and that a project thumbnail taken during the slow
  drag is the full view.
- **Fixed on the way:** after any window resize or export on a high-DPI
  screen, Rendered mode computed ambient occlusion at half resolution. The
  resize hook resized the AO pass to CSS pixels after the composer had sized
  it correctly.
- **Graphics memory.** On Windows, `gpu_adapters` (src-tauri/src/gpu.rs,
  DXGI) reports each adapter's dedicated and shared memory. The page picks
  the adapter named in the WebGL renderer string, or else the largest. For an
  integrated chip (under 1 GB dedicated), dedicated plus shared memory
  counts. Once a model is drawn, `vp.displayBytes()` sums the geometry buffers
  that are uploaded, chunks included. If that is 60 % or more of the card's
  memory, a dismissable notice says so. The notice is a hint only: nothing is
  simplified, and analyses and exports always use the full model.

## Peak memory per triangle (2 GB work, M2.8)

Measured with `NOOR_CORE_MEMTRACE=1` (heap high-water mark per stage, in MiB) on generated
models: boxes of 12 triangles with shared corners, in objects of 50 (OBJ), as one welded mesh
(binary STL and one-object OBJ), and a soup of loose triangles (binary STL). The file is mapped,
so it is not in these numbers. 1 GiB = 1,024 MiB = 1.074 GB.

| Model | Before | After | Time |
|---|---|---|---|
| 5M OBJ, objects of 50 | 793 MiB (merge) | 485 MiB (BVH) | 6 s |
| 5M STL, one welded mesh | 1,262 MiB (split) | 584 MiB (split) | 9 s |
| 5M STL, loose triangles | 1,320 MiB | 752 MiB (split) | 17 s |
| 20M OBJ, objects of 50 (1 GB) | refused (7.3 GB estimated) | 2,030 MiB | 25 s |
| 40M OBJ, objects of 50 (2 GB) | refused (14.6 GB estimated) | 4,056 MiB | 49 s |
| 40M STL, one welded mesh (2 GB) | refused | 4,648 MiB | 61 s |

The 5M rows are after the review fixes (the BVH join no longer holds a copy; the split's tables
start larger, +6-14 MiB); the 40M rows were measured before them.

M2.9 (estimate model rewrite): heap high-water mark from `NOOR_CORE_MEMTRACE=1` against
`noor-core-cli estimate`, bytes per triangle (estimate / real). 5.6M and 22.4M sit just past a
power of two for the split's tables (the worst case), 11.1M just below one (the best):

| Family | 5M | 5.6M | 11.1M | 20M | 22.4M | 40M |
|---|---|---|---|---|---|---|
| OBJ boxes, objects of 50 (BVH) | 109 / 102 | | | 109 / 103 | | 109 / 103 |
| OBJ smooth grid, `vn` per vertex (split) | 151 / 146 | 162 / 157 | 162 / 145 | 151 / 146 | 162 / 157 | 151 / 146 |
| binary STL, welded boxes (split) | 126 / 122 | 137 / 133 | 137 / 121 | 126 / 122 | 137 / 133 | 126 / 122 |
| binary STL, welded grid (split) | 126 / 122 | 137 / 133 | 137 / 121 | 126 / 122 | 137 / 133 | |
| binary STL, soup (split) | 162 / 158 | 184 / 179 | 159 / 154 | 162 / 157 | 184 / 178 | 162 / 157 |
| OBJ soup (split) | 162 / 158 | 184 / 179 | 159 / 154 | 162 / 157 | 184 / 178 | |
| OBJ boxes, one object (split) | 126 / 122 | | | 126 / 122 | | |
| OBJ boxes, one object, 4 materials (parsing) | 109 / 106 | | | 109 / 106 | | |
| OBJ boxes, object per box (parsing) | 163 / 155 | | | 164 / 156 | | |

Every estimate is at or above the real peak: 1.03x, 1.06x where the BVH is the peak, up to
1.13x where a table's size falls just under a power of two and the 2 % on the sampled edges
rounds it up. M2.8's estimate for the 40M boxes was 142 B (1.39x); the 5.6M soup needed 179 B
against its 175 B. Not measured on Windows: the counts are the allocator's own (`mem::Counting`),
the same on both.

What changed, all with byte-identical results (native vs TypeScript parity tests):

- **bigalloc.rs**: a heap block of 16 MB or more gets its own address-space reservation (much
  larger than the block; reserved space costs no memory and no commit charge) and grows or
  shrinks in place by committing or returning pages. Windows' heap moved a big block that could
  not grow where it was, holding the old and new copies at once. Big vectors grow by an eighth
  (`mem::grow`), not by doubling, since growing copies nothing.
- **Merge**: each part is baked straight into its layer's arrays and freed; a layer's first
  part's arrays become the layer's, baked and compacted in place. Before, every part was baked
  into a copy and then all copies were joined while still alive.
- **Flat normals**: when every triangle of a layer has three bit-equal normals (STL facets, OBJ
  face normals), the layer keeps one normal per triangle through split and BVH, which never read
  normals, and expands them in place at the end (`Layer::expand_normals`). 24 B per triangle
  less at the peak, nothing lost.
- **Split**: the welder and edge tables grow as points and edges come instead of being sized for
  every corner up front (ids are given in order of first sight, so table sizes change only the
  speed). The welder is freed before the edge pass; corner and edge tables are freed once read.
  An edge is held as its first corner plus its low end, side by side so a probe reads one place
  (13 B instead of 17). The welder runs at half load and both tables start sized from the
  triangle count: the leaner records had made split ~30 % slower (review S1); about half of that
  is won back at the same peak (5M welded 3.55 → 3.3-3.5 s; old code 2.8-3.0 s). Pieces of a split
  layer are two arrays (`Layer::parts`), not one `ObjectRange` with two Strings each (a soup has
  a piece per triangle).
- **BVH**: node buffers are reserved up front only for subtrees built in one go; reserving the
  estimate at every parallel level held one estimate per level at once. A parallel join grows
  the left subtree's buffer in place and appends the right one (left + 2 x right at the peak
  instead of 2 x (left + right); review N5).
- **Estimate** (M2.8, replaced by the M2.9 model in "Import budget and clean failure"): after parsing, 140 B per triangle for a connected mesh (measured 102-131 B), up
  to 175 B for a soup of loose triangles (158-170 B), +24 B when an OBJ has smooth normals (`vn`
  for at least one triangle in eight; measured 145-155 B); the larger of the parsing and
  post-parsing peaks, not their sum. How loose a model is comes before parsing: an OBJ's `v`
  lines per triangle (one or fewer: connected; three: a soup), an STL's share of new corners in 8
  runs of 4,096 neighbouring facets. A single 150 B for all models made a busy 16 GB laptop refuse
  2 GB models that fit by ~1.8 GB, and let soups in under-estimated (review note). A model the
  sample misjudges is still stopped by the heap check in `Progress::cancelled` with
  `tooBigMemory` (test `a_soup_over_its_budget_is_stopped_not_crashed`, a soup that is welded
  only where it is sampled). The run-time cap no longer allows an uploaded file or its in-heap
  companions twice (they are in the heap count the cap starts from).
- **bigalloc unit**: the header and commit rounding are 64 KiB, a multiple of every common page
  size (4 KiB on Windows x64, 16/64 KiB on some ARM hosts). If the 8 GiB headroom cannot be
  reserved (an address-space limit), the block reserves just its size and moves when it grows.

Not changed: the index array (12 B per triangle) is identity for unsplit layers; dropping it would
change the page's geometry code. Split on one 40M-triangle mesh takes ~40 s on one thread (welding
and the edge pass); OBJ parsing is about 75 MB/s on one thread. Both are candidates for
parallel work later, with the same results.

