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
  progress -> TaskHandle                 ray.rs     any-hit, sun hours, visibility, footprint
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
re-allocates), so **transfers are cut into pieces of 8-16 MB**: the result of a
job above 16 MB stays in a blob store in Rust, the command answers a small
NCB1 `{blobId, length}`, and the TS side reads it in 8 MB pieces
(`core_blob_read(blobId, offset, length)`, then `core_blob_free`). Request
bodies above 8 MB are written first in pieces (`core_blob_write`, headers
`noor-blob`, `noor-offset`, `noor-total`) and the command is then sent with an
empty body and the header `noor-blob`. `src/native/core.ts` `callCore` does
all of this. A 5M-triangle import result (~200 MB) is then about 1.5 s of
transfer, versus ~10 s in one piece.

**Windows (WebView2) is not measured yet.** WebView2 uses a different IPC path
(custom protocol over `WebResourceRequested`). Laptop check: run
`set NOOR_IPC_BENCH=1 && noor.exe`; the result is written to
`%TEMP%\noor-ipc-bench.json` (release builds have no console) and the app quits.
If WebView2 is much slower, lower the piece size; the code does not depend on it.

## 3. Threading

- One rayon pool for the core (`noor_core::pool()`), sized `cores - 1` (at least
  1) so the UI process and the WebView keep a core. `NOOR_CORE_THREADS` overrides.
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
- The core checks the flag between chunks (every 64 cells, every subtree,
  every parse block) and returns `"cancelled"`.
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
+ normals 72 B/triangle, index 12 B, ids 4 B, picking BVH ~10 B; peak about
2x while merging. Budget at 16 GB, with Windows + WebView2 taking ~3 GB and the
WebView's own JS heap and GPU buffers up to ~4 GB:

| Model size | Rust peak (estimate) | Fits in 16 GB |
|---|---|---|
| 5M triangles | ~1.2 GB (import) / 0.6 GB (analysis) | yes |
| 20M triangles | ~5 GB / 2.4 GB | yes, if the WebView keeps only render buffers |
| 50M triangles | ~12 GB | no; needs out-of-core or decimated context |

Rules: the shading context is dropped before a new one is built (it is
~300 MB at 5M), and `core_clear_context` runs when a model is closed. Results
are read once and then freed from the blob store.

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
- One known difference: the TS pool computes the ray offset floor
  (`maxAbs x 4e-6`) per chunk of cells, Rust over all cells. Results only
  differ when cells sit more than 2.5 km from the origin and the nominal 1 cm
  offset is below the floor; the Rust value is the conservative one.

Grid generation (surface cells, ground grid, planar regions) **stays in TS**
(prepare worker): it is fast (<0.3 s at 500k), tightly bound to the role and
UI state, and sending the cells is cheap. Rust takes the blocker BVH, the rays
and the footprint test.

## 8a. Import in Rust (milestone 4)

`noor-core/src/import/`: `obj.rs` (OBJLoader r187 + scene.ts readObj/parseMtl/collectScene
rules, including the far-coordinate `v`-line rewrite), `stl.rs` (formats.ts readStl: binary via
the STLLoader rules, ASCII with our scanner), `collector.rs` (parts.ts: double-precision centre,
bake, degenerate faces, vertex normals, merge by material, edges), `edges.rs` (EdgesGeometry 30
degrees), `units.rs` (up axis, unit guess), `split.rs` (roles.ts connected components, closed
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
- Release profile has `panic = "abort"`: a panic in the core ends the whole app.
  All inputs are validated (index range, array lengths, NaN) and errors are
  returned, never unwrapped. Keep it that way.
- WebView2 IPC throughput: to measure (section 2): `NOOR_IPC_BENCH=1`.
- Core self-test on WebView2: `NOOR_CORE_SELFTEST=1` -> `%TEMP%\noor-core-selftest.json`,
  `"pass": true` expected. Specific risk: raw request bodies with custom headers
  (`noor-blob`...) go through WebView2's custom-protocol path; if headers do not arrive,
  uploads above 8 MB fail and the app falls back to the TS path (slower, still correct).
- Then in the app: import `examples/*.obj` and a large STL, run sun hours and radiation;
  the console shows `[Noor] native import: ...`. Compare with `localStorage["noor.native"]
  = "off"` (same numbers expected).
- Defender may scan the large temp writes of the IPC bench; ignore those numbers
  if the first run is slow and repeat.
- Thread count: `available_parallelism` on Windows counts logical cores of one
  processor group (up to 64); fine for laptops.
- If Embree is ever added: `embree4.dll` + `tbb12.dll` beside `noor.exe`, NSIS
  bundle resources, and code signing for both.

## 9. Dependencies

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
