# Noor (was Shams): build progress

App renamed to Noor / نور on 2026-12-06: window title, installer, UI text, .noor project files (.shams still opens), Tauri identifier com.abdmirfan.noor. Code identifiers (readShams, ShamsFileError...), the repo and localStorage keys keep the old name on purpose.

The resume point if work stops suddenly. Update it at every milestone.
Spec: `SPEC-v1.md`. Climate tools: `tools/climate/README.md`.

## How to build (Windows laptop, D:\Shams)
```
git pull
npm install
npm test                 # solar engine vs NREL SPA + Ladybug, GPU check, time helpers
npm run tauri build      # installer in src-tauri\target\release\bundle\nsis\
```
Copy the installer to `D:\Shams\builds\<yyyy-mm-dd_hhmm>\`. Keep only the newest two build folders.
Dev mode: `npm run tauri dev`, or `npm run dev` for the browser only.

## Stages
| # | Stage | State |
|---|-------|-------|
| 0 | Climate data: Baghdad ERA5 2026.2 EPW (6-month lag, ISO 15927-4) | done (`data/epw/2026.2/`) |
| 1 | Sun engine + viewport + navigation + sun path + shadows + import | **code done** (incl. display modes, context/analysis roles, time bar options, GPU hint); Windows build paused |
| 2 | Import formats, walk mode, saved views, sun-hours maps (BVH ray casting) | **in progress**: sun-hours engine done, UI next; import formats in progress |
| 3 | Climate charts: wind rose, psychrometric, Givoni, PMV/adaptive; EPW loader | **code done** (`src/climate/`, `src/ui/climate.ts`, tests in `test/climate.test.ts`); SET elevated-air-speed PMV done 2026-12-18 (ASHRAE 55-2020 App. D, vs Ladybug); Ladybug zone-hours comparison open |
| 4 | Radiance: radiation + daylight (bundled engine, licence check first) | **radiation code done** (see Radiation below; licence OK); daylight next; Radiance Windows binaries to fetch + pin on the laptop |
| 5 | Exports PDF/PNG(transparent)/JPEG/CSV, .shams file, autosave, updater, GPU installer hook | **exports code done** (see Export below); Windows save-dialog write still to test |

## UI audit minors (2026-12-18, UI-4 to UI-14)
- Ribbon: one strip height on every tab (labels two lines at most, full name in the tooltip, Carbon has a short label). Massing moved to Model & Site; Condensation, Thermal bridges and Carbon to Energy; Reports & Export keeps Booklet, Code packs, Export.
- 3D header shows the result's own period for Ground temperature, Outdoor comfort and PV (`headerLabel` on the analysis panel). Carbon panel buttons/table, long selects wrap under their caption.
- Arabic: one length unit (`unitSymbol`, م), degree values isolated in the time bar, no English city in ERA5 weather-file lines, second plural form for 11+ objects, one language label. Methods titles lose the internal codes (U1, U3, U4).
- Not changed (product decisions): periods/defaults per tool, Settings contents, Home before a project, Save button, legend title wording.

## Accuracy audit fixes (2026-12-18, audit ACC-1 to ACC-6)
- Outdoor comfort: hours with air above 50 °C (UTCI's limit; Baghdad reaches 50.9 °C hour means) are evaluated at 50 °C (`invalid` code 3, always ≥ 40.6 °C UTCI) and count in "hours above 38 °C" and the daily maximum (30 July: 15 hours, was 11); panel/legend/CSV name them. A day with another out-of-range hour has no maximum or count.
- PMV: `pmvAshrae55` (SET two-node model, cooling effect) above 0.1 m/s in the calculator and chart; `pmv` stays plain ISO 7730. Ladybug pmv.csv: median 0.001, 95 % within 0.02.
- Methods weather/radiation text is per release from `src/ui/methods-weather.ts`, with numbers from the build reports (`RELEASE_INFO.annual`). The default release (2026.2d) now has gendaymtx and pvlib fixtures and closure tests; tools in `tools/validation/radiance` and `tools/validation/pv`.
- Minors (branch fix-m-import): ACC-7 sun validation states both figures (algorithm vs Ladybug same year 0.0023°; app path in REF_YEAR 2026 vs the 2017 table 0.071° alt / 0.116° az / 0.87 min, tested). ACC-8 Methods lists the Givoni comfort-zone limits from `GIVONI_LIMITS` and marks Noor's assumptions (0.4 K/g/kg slope, 34 °C high-mass limit, 20 °C summer line not drawn). ACC-10 the materials/model Methods text no longer offers the hidden daylight and energy studies (`src/ui/methods-hidden.ts`, like the trees edits); materials text now also names outdoor comfort.

## Import audit fixes (2026-12-18, branch fix-import; audit reviews/audit-2026-12-18/import.md)
- Ground (IMP-2): IFC models are placed with the ground floor storey (lowest storey at or above elevation 0) at z = 0; basements and footings stay below. Model panel: "Ground level (m)" in file heights for every format (default: file ground, else lowest point), saved in the project (`importReport.groundUser`) and re-applied on open. Analyses (`PrepareInput.groundZ`, `modelGroundZ`): ground grid from that ground (site surface up to 2 m below still taken), surface cells more than 5 cm below it get no results; `modelMinZ` and domes never below it.
- North (IMP-3): IFC TrueNorth (model context first), else IfcMapConversion x axis, sets the north angle on import, with a note (ifc4rac −37°, BSI −60°, Noor's CCW-from-+Y convention); project and re-import keep the user's angle.
- Units (IMP-4): between mm and cm, mm unless the smallest features read as 10–50 cm in cm (TS and Rust); "check the units" note for guessed units over 60 m tall or 2 km wide with < 50k triangles.
- OBJ (IMP-1): layer from the last `g`, object name from the last `o` (TS rewrite + Rust `declare`). Context words (IMP-7) are whole words (CamelCase, _, -, Arabic ال/alef folded) with ground/terrain/landscape/topo/road/street/أرض/شارع…; "Ground Floor", "Courtyard_Ground" stay analysis. IFC roles by class (IfcSite, IfcGeographicElement). IfcSpatialZone skipped (IMP-9).
- Re-import with the IFC services switch keeps roles, glass, materials, groups, ground level and north (IMP-8). Cell limit (IMP-6): refused before the blocker BVH and as soon as the face count passes the limit, translated message (`tooManyFaces:<max>`); single-layer model note. Reader warnings are codes (IMP-11).
- Review follow-up: ground cells inside IFC buildings (ground at the top of the floor slab) dropped by a second parity test from inside the slab (analysed building only, where covered); ground cells over a void (first surface > 30 cm down) dropped; below-ground surface cells kept when one of 5 sky rays leaves through an opening walled in by the model (sunken courtyard, lightwell, ramp). Duplex IFC: 0 covered ground cells, 0 basement cells. TrueNorth along +Y falls through to IfcMapConversion. Run-together context names split on a curated list (NEIGHBOURBUILDINGS, existingbuildings), Arabic endings (مجاورين، مجاورون، المحيطة). Live-link and massing updates keep the user's ground level and north.
- Minors (branch fix-m-import): up axis from the model's proportions when floors and walls do not settle it (IMP-5, `axisBySize`; Revit duplex/clinic and Smiley West OBJs now stand up; TS and Rust). See-through water and room/space/zone volumes are not glass by opacity, and the Model panel lists glass objects per layer (IMP-10). "Moved to the origin" only beyond 1 km, with the distance (IMP-12). Closed-solid count in the report, open objects per layer (IMP-13, `report.shells`, `src/import/shells.ts` + `shells.rs`; courtyard NEG open mesh: 96 of 97). 3DM Breps and extrusions without render meshes are meshed from their trim loops when every face is planar (IMP-14, `src/import/rhinomesh.ts`; the courtyard 3DMs open, 97 closed solids); curved ones are still counted.

## Export and domes minor fixes (2026-12-18, branch fix-m-export; audit exports.md and domes.md)
PV panel CSVs get the project name in the file name and the Project / Model file / SHA header (EXP-3). Sun Hours remembers its colour set in the project (EXP-4). Sheet title-block values wrap to two lines before being cut (EXP-5). The "Saved" message isolates file name and timing for Arabic (EXP-6). A saved export size over 100 MP resets to the default at start (EXP-7). Sheet row "Date" is now "Exported" and analysis result headers show the result's own period (EXP-9). Sun Hours and Radiation say "Run cancelled" and "settings changed since this result" (EXP-10). Domes: the sheet lists the best orientations instead of mean/min/max of directions (DOME-5), Zoom extents and standard views include the drawings (DOME-6), Arabic colour-set names and long select labels (DOME-7). Tests: `test/export-minor.test.ts`. EXP-11 could not be reproduced (see the review).

## Sky & radiation domes (2026-12-18)
- Panel "Sky & radiation domes" / "قباب السماء والإشعاع" (tab Sun & Shade, ribbon icon "dome"): Ladybug-style Sky Dome, Radiation Dome (best orientation) and Radiation Rose drawn around the building at the centre (default: sky dome only, on top of the highest roof at the model centre; also ground centre or a clicked point). The rose lies at the dome's base; with both domes on, the radiation dome stands beside the sky dome (2.8 radii along +X). Shells at 50 % opacity so the building reads through; the best direction has a plumb line and a trace on the base plane. The sun path is hidden while domes show (`hideSunPaths` handle in sunpath.ts, respected by exports). Radiation period picker, obstruction from the centre via the radiation ray tracer, table of every patch/direction in the panel CSV and in Export > CSV (`ResultExport.csv.table`); PNG/PDF via Export (checked once by hand).
- Engine `src/analysis/domes.ts` (pure); drawing `src/viewport/domes.ts` (`domeScene` places and turns the stations); panel `src/ui/analyses/domes.ts` (+ `domes-strings.ts`); shared period picker in `src/ui/period.ts`; Methods section "domes".
- Tests `test/domes.test.ts` (vs ladybug-radiance 0.2.11: 0.03 % with its sky and vectors; 1.15 % worst / 0.43 % median from our sky at Radiance patch centres), `test/domes-panel.test.ts` (settings, defaults, export table), `test/domes-orientation.test.ts` (scene graph in model axes at north 0 and 30: best dot due S beside the S label, sky-dome energy to the S, rose SSW, compass letters = toModelAxes = the shadows' sun; layout; sun-path hiding). Fixture `test/fixtures/ladybug-domes/ladybug_domes_baghdad_m1_fixedheader.json` (Ladybug's Radiance-6 header off-by-one explained in its README).
- Open: Zoom extents frames the first station only (a second dome beside is outside it). The PDF's plan map frames the model, so the dome is cut there.

## Stage 1 contents
- `src/solar/noaa.ts`: NOAA sun position, sunrise/noon/sunset. Tests: max error 0.013° alt / 0.048° az vs SPA (40,830 cases); 0.0023° vs Ladybug.
- `src/solar/time.ts`: time bar maths, north-angle rotation (CCW from +Y, Rhino/Ladybug convention).
- `src/viewport/viewport.ts`: Z-up renderer, on-demand rendering, shadow-only ground, grid, standard views (1 Top, 2-5 N/E/S/W elevations, 6-9 isometrics, 0 perspective, P parallel, F zoom extents, S view from sun, Space play, [ ] time).
- `src/viewport/navigation.ts`: Rhino (default), SketchUp, Revit mouse schemes on OrbitControls; zoom to cursor.
- `src/viewport/sunpath.ts`: 3D sun-path dome (compass, altitude circles, 21st-of-month arcs, hourly analemmas, sun).
- `src/import/`: model import. Formats and defaults:
  | Format | Units | Up axis |
  |---|---|---|
  | OBJ (+ .mtl colours if opened together) | none: guessed (height 2-600 m, then smallest feature ~15 cm) | none: detected from floor/roof vs wall area, Y if unclear |
  | STL (ASCII/binary), PLY, 3DS | guessed as OBJ | detected, Z if unclear |
  | Rhino 3DM | from the file | Z |
  | glTF / GLB (meshopt, Draco) | metres (by definition) | Y |
  | FBX | GlobalSettings UnitScaleFactor (cm if missing) | GlobalSettings UpAxis (detected if missing) |
  | Collada DAE | `<unit meter>` | `<up_axis>` |
  | IFC (web-ifc) | project length unit | Z; layers "storey / IFC class"; IfcSpace, IfcOpeningElement skipped |
  - Parsing, per-layer merging (one mesh + one edges object per layer), degenerate-face removal, normals and edges run in a module Web Worker (`worker.ts`), arrays transferred back; main-thread fallback if workers fail. Progress shown in the Model panel.
  - Far-away (georeferenced) models are recentred in double precision before 32-bit conversion (`report.sourceOrigin`).
  - Layer roles analysis/context (`report.layerRoles`, `setLayerRole`, `analysisMeshes`, `contextMeshes`); context by default for names like context/site/existing/neighbour/terrain/tree.
  - Source colours in `userData.sourceMaterial` (+ `sourceMaterials` per geometry group); objects per merged layer in `userData.objects` (`objectAtFace`).
  - Refused with a message: empty, no surfaces, > 1.5 GB, .skp ("export from SketchUp as DAE or OBJ"), .dwg/.dxf, glTF with external .bin.
  - Licences: `THIRD_PARTY_NOTICES.md` (web-ifc is MPL-2.0, used unmodified).
- `src/ui/app.ts`: rail, panels, time bar, north arrow, GPU check banner, drag-and-drop, EN/AR (RTL).
- `src-tauri/`: Tauri 2 shell; WebView2 args include `--force_high_performance_gpu`.

## Export (stage 5, 2026-12-06)
- Rail "Export": `src/ui/export.ts` (panel), `src/export/` (paper/DPI maths, tile planner, offscreen tiled render, streamed PNG, PDF writer, studio sheet, CSV, save). Tests: `test/export.test.ts`.
- Images render offscreen at the target size through the same display pipeline; tiles (setViewOffset) beyond 4096 px (2048 px in AO modes) or the GPU limit, overlapping by the projected AO radius and cropped. Exports always use light-theme lines (setCaptureLight).
- PDF: page composed on canvases at the chosen DPI (browser shapes Arabic, sheet mirrors in RTL) and embedded as images (text bands lossless Flate, views JPEG strips) by our own one-page PDF writer. No vector text in v1.
- ERA5 credit: view exports only when `climateUsed()` is true (false for sun hours, which is geometric); climate chart exports always carry the full credit ("adjusted by Noor", EN; the Arabic sheet adds a translation) and the citation in the chart footer.
- Climate chart export (review 2026-12-06): "Export this chart" block in the Climate charts panel, and Export rail "Export: 3D view / Climate chart". PNG (transparent: legends on a light card), JPEG, or a PDF page; drawn band by band with `drawChartBand` (same code as `renderChart`), light colours, same size presets.
- Print line weights (`src/export/lines.ts`): when an export is >= 1.5x the on-screen view, model edges, grid and sun path are drawn as fat lines (LineSegments2, width = pixel ratio; see-through lines use the stencil buffer, so the renderer now has one). Sun-path labels get a light backing card and a sharper texture in exports (`exportLabels` in sunpath.ts).
- PDF sheet: dark Noor icon in the title bar; Arabic sheet units ("ساعة", "م") and period follow the UI language at export time (Sun Hours keeps the period spec, not a label).
- Small hooks outside src/export: `Viewport.setExportSize`, composer pixel ratio follows the renderer (display.ts), `SunHoursTool.exportData`.

## Radiation (stage 4, 2026-12-08)
- **Licence:** Radiance Software License 2.0 (LBNL, BSD-3 style; checked at the source, `License.txt` on LBNL-ETA/Radiance master, Radiance v6.1). Commercial closed-source bundling allowed; binary redistribution must reproduce the notice (now in `THIRD_PARTY_NOTICES.md` and `src-tauri/radiance/LICENSE-Radiance.txt`); no LBNL/UC/DOE endorsement. gendaymtx includes Ian Ashdown's byHeart code (BSD-style, commercial use allowed). Nothing blocks bundling.
- **Sky (decision: our own TypeScript Perez, gendaymtx-compatible):** `src/analysis/sky.ts`. Tregenza 145 / Reinhart 577 patches as Radiance (row height 90/(7m+0.5)°, zenith cap), Perez 1990/1993 all-weather sky per hour normalised to DHI, direct sun shared into the 4 nearest patches with gendaymtx's 1/(1.002-cos) weights, ground radiance ρ·GHI/π, gendaymtx's own short sun formula by default (NOAA optional; south wall within 0.95 %). Year sky: ~90 ms (145) / ~200 ms (577).
  - vs gendaymtx -m 1/-m 2 built from source, Baghdad ERA5 2026.2, patch by patch: worst patch 0.001 % direct, 0.025 % diffuse; sums within 0.2 %; ground within 0.2 % (`test/fixtures/radiance/`, `test/sky.test.ts`).
  - Horizontal unobstructed plane vs EPW GHI: 2023.0 (145) / 2027.8 (577) vs 2035.6 kWh/m² (-0.61 % / -0.38 %); diffuse part = DHI exactly.
  - Patch layout vs Ladybug's CSVs: same order and azimuths; altitudes within 2° (Ladybug uses its mesh-face centroids); Ladybug's Reinhart weights differ from true solid angles by up to 4.3 % below 70° (we use true solid angles, like gendaymtx).
  - Why not gendaymtx itself: the browser build needs the sky too, ours already matches it to 0.2 %, and it avoids a process per run. gendaymtx stays available in the desktop app for cross-checks (`gendaymtxSky`).
- **Rays (decision: our own BVH worker pool, not rcontrib):** `src/analysis/radiation.ts` + `pool.ts` (`runVisibility`, same workers as sun hours). One visibility bit per cell × (sky + mirrored ground) patch, from 0.1 m off the surface; then cosine-weighted sums, so period / output / reflectance changes reuse the rays (cached per model, cell size, ground, density, north). Two-sided surface cells take the brighter face. Speed (headless Chromium, 4 workers, example 02, 29,420 cells): 1.2-1.3 s for 145 patches, 3.5 s for 577, 0.2 s re-run with cached rays. Single core: 2.6-6.3 Mrays/s.
- **Results UI:** rail "Radiation" (`src/ui/radiation.ts`): period (year, summer Jun-Aug, winter Dec-Feb, a month, custom dates + hours), sky detail, cell size, ground + reflectance, total kWh/m² or average W/m², sun + sky / direct / diffuse, stats (area-weighted mean, building surfaces vs ground, min/max, open-ground reference), smooth colours, colour sets (default `paletteFor("radiation")`), Ladybug-style legend, context layers block but get no results, "How is this calculated?" → Methods › Radiation (method, sources, assumptions, measured validation, EN + AR).
- **Exports:** `src/ui/results.ts` (`ResultExport`) makes the Export panel generic: CSV (`radiation_kwh_m2` or `_w_m2`, period/sky/climate comments), PNG, PDF sheet (title "Radiation study", stats, method) all checked in the browser; ERA5 credit shows (climateUsed true).
- **Radiance in the desktop app:** `src-tauri/src/radiance.rs` + `radiance_core.rs`: `radiance_info`, `radiance_run` (whitelisted programs, arguments limited to the job folder, no `!cmd`, temp folder `%TEMP%\noor-radiance\<job>`, RAYPATH, stderr progress events, cancel by kill, stderr tail as error), `radiance_cancel`, `radiance_cleanup`. Bundled as resources `src-tauri/radiance/` (bin/lib fetched, not committed). `tools/radiance/fetch.mjs` + `radiance-pin.json` (version 6.1; SHA-256 recorded on first download with `--record`, verified after). **The cloud could not reach GitHub releases: URL and hash still to pin on the laptop.** TS: `src/analysis/radiance.ts`. Linux: `tools/radiance/build-gendaymtx-linux.sh`; live check `NOOR_GENDAYMTX=… npx vitest run test/radiance-cli.test.ts` (cut periods within 0.2 %).
- **Sky Dome:** not drawn yet; API ready: `RadiationTool.sky` (last SkyMatrix) + `skyPatches(density)` (vectors, solid angles, rows).
- **Open:** Ladybug Incident Radiation comparison in Grasshopper on the example models (laptop); Windows Radiance fetch + pin + `radiance_info` check in the built app; daylight (rcontrib/rtrace via `runRadiance`); Sky Dome view; reflections between surfaces (Ladybug's default also ignores them).

## Large models, grouping and glass (2026-12-08)
Reference behaviour for the planned Rust core (src-tauri): the tests below are the oracle.
- **Import worker:** `src/import/worker.ts` → `parseModel` → `prepareLayers` (`src/import/split.ts`): one-object layers split into connected pieces, then a picking BVH per layer (three-mesh-bvh, indirect, serialised and transferred). Progress phases "split"/"bvh"; Cancel import button (AbortSignal ends the worker). No triangle limits any more (`SHELL_TRIANGLE_LIMIT`, `COMPONENT_TRIANGLE_LIMIT` = Infinity); union-find over typed arrays, progress every 2^18 triangles.
- **Normal repair** (`roles.ts` shellPieces): winding made consistent by parity union-find, ambiguous non-manifold edges solved by fewest flips per fragment, closed shells turned outward by signed volume, before party-wall pairing. Count shown in the import report (`normalsFixed`). Tests: `test/assign.test.ts`, `test/split.test.ts`.
- **IFC envelope filter** (`ifc.ts` `IFC_INTERIOR_CLASSES`): furniture, interior fittings, ducts, pipes, cable, sensors etc. left out with counts per class in the report; rooftop plant (solar devices, cooling towers, chillers, condensers, unitary equipment, tanks, generators) kept. Toggle "Include building services" + Re-import (localStorage `shams.ifcServices`, saved in the project as `importOptions`).
- **Selection:** Select target in the Assign panel; box (left→right window, right→left crossing) or lasso (window), Shift adds, Esc clears. Geometry based (`objectsInRegion`: projected triangles against a screen mask), not GPU picking. Test: `test/select.test.ts`.
- **Group as one building / Split back** on the selection, undoable; groups share one role. Stacked-solids suggestion (≥60 % footprint overlap, touching in height; not for IFC) as a dismissible card. Project schema **v3** (v2 migrates): `importOptions`, `objectGroups`, `groupHintDismissed`, `objectGlass`, `glassTransmits`.
- **Glass:** material class next to the role (`src/import/glass.ts`). Auto: material/layer name (glass, glazing, window, vitr, زجاج, شباك, نافذة) or opacity < 0.9; Rhino render-material transparency (fixed: was ignored); IFC IfcWindow (transparent parts, else the whole window) and IfcPlate in IfcCurtainWall. Glass target in the Assign panel toggles per object (overrides saved). "Glass lets sunlight through" (default off, as Ladybug): glass casts no shadow and is skipped as a sun-hours blocker. `glassTriangles(root, 0.6)` gives world triangles + transmittance for the future Radiance export (check Honeybee's generic window value, 0.64 vs 0.6, before using it).
- **Methods:** new section "Model import: buildings, context and glass" (EN + AR).

### Measured (Node 22, 4 cores, 15 GB; `NOOR_PERF=1 npx vitest run test/perf/perf.test.ts`, generators in `test/perf/generators.ts`)
| Stage | City 500k tris (OBJ, 1 layer) | Hospital 5M tris (1 layer, 416,667 pieces) |
|---|---|---|
| OBJ parse + merge + edges | 2.96 s | not run (300 MB OBJ text) |
| split + picking BVH (worker) | 0.65 s | 5.94 s |
| build scene | 0.09 s | 0.09 s |
| prepare roles | - | 0.45 s |
| blockers BVH (main thread) | 0.83 s SAH | 2.83 s CENTER (SAH was 10.5 s) |
| peak heap + ArrayBuffers | - | ~1.3 GB (RSS 1.17 GB) |
- Import + split 500k: **~3.7 s** (target 10 s, met). 5M: well under 3 GB (met).
- Sun hours, city, 103,115 cells, one thread: 21 Dec 15-min (39 vectors) 1.74 s; 21 Jun (57) 2.66 s (target 30 s met). Whole year hourly (4,435 vectors): 16.4 s per 10k cells, so ~164 s for 100k on one thread, ~55 s on 3 workers: **not met** for year runs at 100k cells.
- BVH strategy: SAH builds 4x slower but rays are 25-40 % faster; `buildContext` now uses CENTER above 1M triangles (`SAH_TRIANGLE_LIMIT`).
- **Still open:** (blockers BVH: moved into the worker pool 2026-12-08, see "No UI freezes"); `collectWorldGeometries` copies positions per part; Radiation does not yet honour "Glass lets sunlight through"; a 300 MB OBJ and very large IFC (web-ifc) untested. A Rust import would mainly buy parse speed and no JS string/heap ceiling for big text files, plus BVH and rays off the JS main thread.

## No UI freezes: audit and fixes (2026-12-08)
Standing rule (docs/ladybug-parity.md section 11): a main-thread block over 100 ms during a run is a bug.

**How a reviewer checks it**
- Static: `npx vitest run test/main-thread.test.ts`. Fails if a UI-thread module (`src/ui`, `src/viewport`, `src/project`, `src/export`, `main.ts`, importer, objectroles) calls a heavy function directly: BVH/grid builds, sky, sun hours, radiation, parse, zip/deflate, CSV build. The allowlist in the test says why each exception is safe.
- Measured: `npx vite build && node test/e2e/longtasks.mjs [--profile] [--strict]`. Add big models with `node --experimental-strip-types test/e2e/make-perf-models.mjs /tmp/noor-models` and then `--models /tmp/noor-models`. The harness drives every long path in headless Chromium and records long tasks (PerformanceObserver). Draw-call time is reported apart.
  - With `--profile` it also prints "script": our JavaScript plus GC inside the worst long task. This excludes native time, which is mostly SwiftShader.
  - The clocks are aligned only approximately, so read script figures as plus or minus one 25 ms slice.
  - `--strict` exits 1 on any block over 100 ms. Don't use `--strict` headless: SwiftShader frames alone are 100 to 800 ms (see the orbit baseline). Use it on a machine with a real GPU.
- Unit tests for the worker paths: `test/pool.test.ts`, `test/project.test.ts` (async zip), `test/export.test.ts` (encoder, CSV), `test/split.test.ts` (bounds).

**Measured.** All runs are headless Chromium with SwiftShader on 4 cores. Each cell is the worst block without draw time, with our script inside it in brackets where profiled. The baseline is orbiting the view for 1 s: 110 ms for a small house, 500 ms at 500k, 770 ms at 5M, all of it frame rendering.
| Path | before (main) | after |
|---|---|---|
| City 500k OBJ import | 6,996 ms | 816 ms (script 107) |
| City 500k sun hours 21 Dec | 1,629 ms | 837 ms (33) |
| City 500k radiation | 5,328 ms | 617 ms (20) |
| City 500k radiation, cached rays | 889 ms | 588 ms (10) |
| City 500k export PNG / CSV | 782 / 608 ms | 1,603 (33) / 660 (81) ms: GPU read-back |
| City 500k project save / open | 1,789 / 6,925 ms | 611 (9) / 547 (109) ms |
| Hospital 5M import | 1,345 ms (script 630) | 1,559 ms (373) |
| Hospital 5M sun hours / radiation (ground grid, 5M-triangle blocker BVH) | 2.8 s BVH on main | 880 (32) / 1,468 (38) ms |
| Hospital 5M project save / open | 1,364 (1,165) / 1,382 (1,184) ms | 785 (8) / 1,539 (416) ms |
| 02 house 3DM: import, sun hours, radiation, cached | 371, 215, 182, 141 ms | 430 (59), 208 (28), 117 (9), 136 (7) |
| 02 house: export PNG / CSV / PNG A3 / PDF A3 | 440 / 138 / 540 / 1,409 ms | 178 (47) / 137 (33) / 287 (49) / 499 (161) |
| 02 house: project save / open | 115 / 125 ms | 154 (6) / 164 (57) |
| Climate charts, chart tabs, Methods, Guide | 60–126 ms | 65–146 ms (chart tab 2 script 134) |

In the hospital "before" row the BVH, grids and zip had already moved off the main thread, except the zip CRC (round 1). The un-fixed main thread froze 2.8 s on the BVH alone (see the Large models table).

**What changed**
- Analysis setup in a worker. The blocker BVH, surface grid and ground grid are built in `pool.prepare`, and the serialized BVH copies are moved to the other workers.
  - Mesh arrays over 4 MB go to the worker in 4 MB pieces with a yield in between. One clone of the 5M arrays had blocked for 375 ms.
  - Sky, integration and result-mesh arrays come from `pool.call` and `pool.draw`. The worker keeps the result grids, so a redraw sends only the values; this was 86 ms per redraw at 500k. Result bounds are computed in the worker.
- Import
  - Layer bounds come from the worker BVH root, so the main thread no longer walks the vertices (about 50 ms at 500k). Edges reuse the layer bounds.
  - `structure()` uses typed arrays and no sort: 320 ms down to about 25 ms at 416k pieces.
  - The stacked-floors suggestion is time-sliced (`src/sliced.ts`); it took 7.5 s before.
- Project files
  - Our own zip worker (`src/project/zip*.ts`). The model stays a Blob: the File the user opened is never copied on the UI thread.
  - Opening transfers the bytes to the worker. The recent list reuses the parts already read.
  - fflate's async zip still ran its CRC on the main thread (1.1 s at 5M).
- Exports
  - PNG/PDF compression runs in an encoder worker with backpressure. CSV is built in batches. Background noise is sliced. Tiles are 2048.
- One shared progress card (`src/ui/progress.ts`: stage, %, time left, Cancel; EN + MSA) for import, sun hours, radiation, export, save, open and autosave.

**Still over 100 ms (and why)**
- GPU-bound: frames, image/PDF export tiles (the draw of each tile, `WebGLRenderer.setSize` 136 ms for the A3 PDF), the thumbnail. On SwiftShader these are CPU time, and a real GPU is much faster. The tile read-back is asynchronous since 2026-12-08 (WebGL2 pixel-buffer object and fence, src/export/readback.ts; WebGL1 keeps the one-step copy). Still open (review S4): during an image export the view is covered and frozen, because the tiles are drawn on the on-screen canvas; the fix is to draw them into a render target so the view stays navigable. The card stays live between tiles.
- 5M import and open: 160 to 330 ms structured-clone of the import result, mainly 416,667 `ObjectRange` objects, plus GC. The fix is to send pieces as typed arrays (start/count) and build the object list lazily; this touches split.ts, the importer and objectroles.
- 5M export: CSV 181 ms script in one batch (`resultRows`), PNG screen 127 ms. Smaller batches are the fix.
- Climate chart tab 2: 134 ms (`pointInPolygon` in the Givoni/psychro hours). This is climate code owned by the climate track; it should move into a worker or be precomputed.
- Rough edges in import and open at 500k: about 105 ms of script in one task (shader compile, the stacked-suggestion slice next to it, the sun path). This is at the noise level of the metric.

## Bug: sun-hours gradient shows edges where there are none (reported 2026-12-06, fixed 2026-12-06)
Report (Irfan): in the Direct Sun Hours map with Smooth colours on, the colour field shows lines and creases that are not geometry edges.
Root causes (measured on a synthetic wall/roof model and examples 01-03):
1. The surface grid cut every input triangle on its own into n x n scaled copies, n from that triangle's longest edge. Neighbouring triangles got different n, so their sub-triangle vertices did not meet on the shared (hidden) edge: T-junctions along every quad diagonal, n-gon fan line and mesh seam, where the welded smoothing could not join the two sides and the values jumped.
2. Long thin input triangles (n-gon fans from Rhino/OBJ, quads split along the diagonal) gave long thin sub-triangles parallel to the hidden edges; linear interpolation over them drew streaks along those directions, and vertex averages came from lopsided sets of cells.
3. The ground's 2-triangle squares interpolated along one diagonal (mild).
Fix (`src/analysis/grid.ts`, `src/analysis/smooth.ts`):
- Surface grid: triangles are merged into flat regions (welded shared corners; same plane as the region's first triangle within 1 degree and 1 mm; same facing; across input geometries too). Each region gets a 2D frame lined up with its dominant outline direction (horizontal on walls and sloped roofs) and a lattice of nu x nv near-square cells that fits its bounding rectangle exactly (<= cell size each way). Each triangle is clipped against the lattice squares it crosses; pieces in the same square form one cell (true area, test point = area-weighted centroid, moved to the largest piece if it falls outside, e.g. in a notch; source = geometry covering most of the cell). Holes and notches come out of the clipping. Piece edges are split at every vertex lying on them, so the drawing mesh is conforming (no T-junctions).
- Drawing: each piece is a fan around its centroid; indexed geometry with shared vertices when smooth, non-indexed when flat. The ground grid uses the same fan (4 triangles per square).
- Smooth colours: lattice nodes get the area-weighted mean of the cells around them; each vertex gets the bilinear value of its square's nodes, so the field depends only on position and is continuous across hidden edges. Coincident outline vertices of regions within 50 degrees (facets of curved surfaces) are averaged; wall corners and thin-wall faces never blend.
- Auto cell size is now scene radius / 80 (was / 40) in 0.25 m steps, 0.25-2.5 m, since cells are squares of the size rather than triangles with that longest edge (about 4x the area).
- Cell cap: bisection on an upper-bound estimate (row spans per triangle, capped by each region's lattice), so the real count never exceeds DEFAULT_MAX_CELLS.
Effects: on the Ladybug validation box the ground means are now identical to Ladybug (7.626 / 8.135 / 12.211 / 13.025 at the 0.1 m offset; was 0.02 h off), with the same cell counts. Examples at the same cell size give 5-10x fewer surface cells; surface means move by <= 0.06 h at 1.25 m and <= 0.01 h at 0.25 m (single-point sampling on thin strips crossed by slat shadows). Grid build at 200k cells: ~0.6 s (was ~0.03 s), smoothing ~0.07 s; rays dominate.
Tests: `test/grid.test.ts` (regions across T-junctions, no T-junctions in the drawing, areas incl. holes and sources, alignment to a rotated face, creases kept, no creep on a faceted cylinder, cap; display identical for three triangulations of one rectangle, continuity at shared positions, crease vs curved facets, flat/smooth geometry alignment after filtering).
Open: single test point per cell (as Ladybug) can miss shadows narrower than a cell on thin strips; smooth-region blending across shallow-angle facets only joins vertices that coincide (lattice lines of neighbouring facets usually line up, not always).

## Climate data: elevation, DNI check, station correction (2026-12-08)
- Licence research: `docs/climate-licences.md`. ERA5 CC-BY OK. NOAA ISD non-U.S. (Iraqi) data carry the WMO Res. 40 notice (no commercial redistribution); no open licence from Iraq found; derived files conservatively carry the same condition. **Built-in files stay plain ERA5 until the owner picks a route** (IMOS written permission / essential six-hourly data only / non-commercial).
- Elevation: `era5_orography.py` (one file, `data/era5/era5_orography.nc`); `build_epw.thermo` lapses T 6.5 K/km, keeps RH, recomputes Td, hypsometric pressure (Cosgrove et al. 2003). 2026.2 had **no** elevation adjustment (no orography file; its credit line wrongly said "interpolated ... adjusted for elevation"; new builds write the real list of changes). `--no-elevation` reproduces 2026.2; existing release files are never rebuilt (`--force` to override).
- DNI: `dni_check.py`. Closure GHI = DNI cos z + DHI within 4.1 W/m2 (rounding) at all 18. Our DNI vs same-GHI decomposition: +10..+18 % vs Erbs/Engerer2, +3.4..+9.6 % vs DIRINT; clear hours match Ineichen clear-sky DNI (median ratio 0.96-1.02); the excess is in kt 0.3-0.65 hours. Not clearly wrong -> no change, documented. TMYx's -4..-7.5 % matches the DIRINT gap.
- Station correction: `isd_fetch.py` (ISD-Lite from NODD S3; NCEI HTTPS retired 2026-07-31; ISD ends 2025-08) + `bias_correct.py` (month-by-hour EQM of T and RH, Td recomputed, 3-hourly/synoptic hour interpolation, constant-delta tails, month blending, year-block CV). Stations in `config.STATIONS` (18, all <= 14 km). Applied by `build_epw.py --station-correction ... --release 2026.2c --out data/internal/epw/2026.2c` (internal only). Tests: `python -m pytest tools/climate/tests -q` (21, synthetic).
- Station vs 2026.2 EPW (internal, `bias_correct.py epw-vs-station`): annual T within +-0.7 C at 11/18; Al Khalis +2.0 (sparse), Kirkuk -1.8, Hillah +1.7, Kut +1.3, Baghdad +1.2; RH within +-3 points at 14/18 (Hillah -8.3, Diwaniyah -7.4).
- App: releases may carry a letter (2026.2b elevation-only, 2026.2c corrected); all installed releases kept; `loadBuiltinClimate(site, release)`; app.ts passes the project's saved climateRelease (wired in 9e41f0e). What ships is only what `data/epw/releases.json` lists (default for new projects named there; 2026.2 until 2026.2b is committed).
- Open: run on laptop (orography, station ERA5 series, fit + CV); Duhok station elevation 276 m in ISD vs town ~565 m (check OSCAR); RBSN/GBON status of the stations if route 2 is chosen; GHCNh instead of ISD-Lite for 2025-08 onward.

## Materials, stage M1 (2026-12-08)
Shared material system (docs/ladybug-parity.md sections 11-12). Library version `2026.12-m1` (`src/materials/data.ts` LIBRARY_VERSION; bump it whenever a value changes).
- **Data** (`src/materials/`): `types.ts` (schema: id, EN + MSA names, category, props with fixed units, per-property `{value, status, sources[{id, where}], note}`, `unsourced`), `sources.ts` (19 primary sources with citation, url, how each was read), `data.ts` (50 materials: Iraqi masonry/plaster/stone first, concrete, timber, screens, metals, insulation, membranes, 7 glazings, ground/urban surfaces, 9 generic defaults; 6 constructions). Status: checked 83, cited 34 (standard tables not opened: for the verification pass), derived (glazing), convention 13 (Honeybee/EnergyPlus generic defaults). Users see one value; ranges and reasons live in `note` (source detail dialog + Methods page only). Unsourced properties are listed per material and never shipped; accessors fall back to the stated generic default with `fromDefault: true`.
- **Glazing** (`glazing.ts`): VT/SHGC/U/solar and visible reflectances derived from IGDB pane data with EN 410 (he 23, hi 8, inter-reflections) and EN 673 (Nusselt gap, 283 K, 15 K). Hand checks in `test/materials.test.ts` (single 5.856, double 2.8645 W/m²K).
- **Constructions** (`uvalue.ts`): ISO 6946, Rsi .13/.10/.17, Rse .04, combined method (upper/lower mean) for bridged layers. Brick wall hand calc R' 0.6490, R'' 0.6396, U 1.552.
- **Mapping** (`mapping.ts`): IFC material (IfcRelAssociatesMaterial: material, layer set (usage), profile set, constituents, list; read in `src/import/ifc.ts` `ifcMaterialNames`) > material name > layer name (not IFC) > transparency > colour (upward faces at ground level only) > generic default by role + orientation (`surfaceKind`: nz > .7 roof/ground within 0.3 m of the lowest point, < -.7 soffit, else wall; context gets generic-context). EN + Arabic + Iraqi keywords. Glass triangles with an opaque auto material become generic-window.
- **Scene** (`scene.ts`): per-layer cached resolution (clicked > layer > auto), `triangleMaterial`, `objectMaterial` (main id, method, mixed), `setObjectMaterials`/`setLayerMaterial`/`clearObjectMaterials` (return undo values, fire "materialchange"), accessors for later stages: `materialTriangles` (world triangles + palette), `propertyPerTriangle`, `objectReflectance`/`objectVT`/`objectEmissivity`, `materialsInUse` (area cached per layer), `materialsStamp`. NOT wired into sun hours, radiation or Radiance yet.
- **Project**: schema **v4** (`format.ts`): `materials: {library, layers, objects, objectCounts, custom}` validated by `src/materials/project.ts`; v1-v3 files open with automatic mapping. Layers whose object count changed drop their clicked materials (reported).
- **UI**: Assign target "Material" (click/box/lasso, no group widening, "Automatic" clears) with picker (EN/AR search, `foldSearch`), Sources dialog, New material form (each value needs a source; project + optional personal library `noor.materials.personal`). Model panel "Materials": in use by area with method, per-layer select, reset, library version. Strings EN/AR in `src/materials/strings.ts`, UI in `src/ui/materials.ts`.
- **Exports**: CSV comments carry the library version and one line per material in use (`repro.ts`); PDF credits the library version.
- **Methods**: section "Materials: library, sources and assignment" (EN + AR) with the full source list and a generated per-material table (`src/ui/methods-materials.ts`).
- **Tests**: `test/materials.test.ts` (schema, every shipped value sourced, glazing and ISO 6946 hand calcs, mapping EN/AR, colour, search, custom), `test/materials-scene.test.ts` (scene mapping, overrides + undo, accessors, CSV stamp, project round trip, IFC layer sets, schema v4 + v3 migration).
- **Open**: verification pass of the 34 "cited" values against the printed ISO 10456 / ASHRAE tables; visible reflectance has no primary source for real materials (generic defaults used); openness of shanasheel/mashrabiya unsourced; Mosul marble (gypsum rock) density/c/μ unsourced; aluminium/steel optics unsourced (finish-dependent).

## Native core N1 (Rust, `src-tauri/noor-core`; design and numbers: `docs/native-core.md`)
- **Milestone 1 (design) done**: NCB1 binary wire format (`src/native/wire.ts`, `wire.rs`), raw IPC bodies + `ipc::Response`. IPC measured on Linux WebKitGTK: single 256 MB response 10.6 s, in 8 MB pieces 1.8 s, so transfers go in 8-16 MB pieces. WebView2 still to measure on the laptop (`NOOR_IPC_BENCH=1`).
- **Milestone 2 (ray engine) done**: own port of the three-mesh-bvh build (byte-identical nodes, rayon-parallel subtrees) and the sunhours.ts any-hit traversal. City 500k SAH BVH 0.80 s TS -> 0.23 s; hospital 5M CENTER 2.52 s -> 0.69 s (3 threads).
- **Milestone 3 (sun hours + radiation rays) done**: identical results to TS on the examples and the city (hours, visibility bits, footprint). Year hourly 10k cells 16.7 s TS -> 3.8 s (3 threads): 100k cells ~38 s. Grid generation stays in TS.
- Tauri commands in `src-tauri/src/core.rs` (`core_info`, `core_set_context`, `core_sun_hours`, `core_visibility`, `core_footprint`, `core_cancel`; `core-progress` events). Not yet called from the app (milestone 5).
- Tests: `npx vitest run test/native-core.test.ts` (needs `cargo build --release -p noor-core` in src-tauri; skipped otherwise), `cargo test -p noor-core`.
- **Milestone 4 (import) done for OBJ (+MTL) and STL**: `src-tauri/noor-core/src/import/`; identical to the TS importer (report, arrays, edges, picking BVH, pieces; `test/native-import.test.ts`). City 500k OBJ 4.0 s TS -> 1.0 s; hospital 5M binary STL 8.4 s -> 5.0 s (split is single-threaded; peak RSS 1.3 GB, none of it in the WebView heap). Other formats return `fallback` (TS path). 3DM/IFC: plan with licence notes in docs/native-core.md.
- **Milestone 5 (wiring) done**: `src/native/{core,import,analysis}.ts`; hooks in `importer.ts` importFile (OBJ/STL -> core, else worker) and `pool.ts` (blocker soup -> `core_set_context` after prepare; sun hours / radiation rays -> core; workers as fallback). Large transfers in 8 MB pieces (`core_blob_*`). `NOOR_CORE_SELFTEST=1` checks the real IPC (passes on Linux WebKitGTK). `localStorage["noor.native"]="off"` disables the core.
- **Laptop check (Windows)**: `NOOR_IPC_BENCH=1` and `NOOR_CORE_SELFTEST=1` (results in %TEMP%), then import/sun hours/radiation in the app vs `noor.native=off`. See docs/native-core.md section 8.
- **Open**: split stage single-threaded (2.7 s at 5M); radiation `integrate` and grids still in TS workers (fast); glTF/3DM/IFC stay TS; per-chunk vs whole-run ray offset floor differs only beyond ~2.5 km from the origin.

## Live link with Rhino 8 and Revit 2027 (branch `feature/live-links`, 2026-12-11, not merged)
- Design, security, wire format, install steps and test plan: `docs/live-link.md`.
- Noor side: `src-tauri/src/link/` (127.0.0.1 server, token, transactions, `.noorlink` snapshots), `src/link/` (Model panel block, updates through the normal import, settings kept by object id). Linked models save into `.noor` as `.noorlink`.
- Plugins: `plugins/rhino` (command `NoorLink`, compiles against RhinoCommon 8), `plugins/revit` (ribbon tab Noor; build on the laptop against `D:\Revit 2027`, manifest `NoorLink.addin` is the one file on C:), shared C# in `plugins/shared`, checks in `plugins/tests`.
- Open: laptop tests of both plugins (docs/live-link.md section 13), Revit true-north sign check (section 8.2), Grasshopper later.

## V2 analyses thread (branch `claude/project-thread-zbgygl`, paused 2026-12-11 05:10 UTC on Irfan's request)
- Done and pushed: PV + SHW, sky view, U5 VSC/envelopes, trees U3, U4 ground temperature, U1 outdoor comfort (UTCI, PET, MRT, surface temps), daylight on runEngine, LM-83 blinds, natural ventilation.
- Natural ventilation (`src/ventilation/`, panel `src/ui/analyses/ventilation.ts`, docs/cross-ventilation.md): checked against EnergyPlus 24.2 AirflowNetwork hour-end states (within 1.2 %). Panel needs `services.rooms` = the app's RoomStore (engines branch `src/energy/room-store.ts`); main build wires it. Shared files touched: worker-core CALLS (ventSetup/ventChunk/ventRelease), results.ts ResultKind "crossVent".
- WIP, not merged: MRT rays on the native closestHits (worktree branch `claude/mrt-native`, local only; patch in project files `wip/mrt-native-wip.patch`). Unreviewed; results reported bit-identical to the TS path; speed not yet measured.
- Next on resume: review/merge MRT native, parallel daylight chunks (forkEngineJob, engines PR 3), per-room daylight, U1 stage 6 periods, then U14, U17, U21. Remind Irfan of research part 2 before U13/A2/A3.

## Engines thread: rooms from geometry, E1 (branch `claude/project-thread-9imgcm`)

- Done:
  - `makeRooms`, scene input, worker and client, `RoomStore`;
  - all review fixes (`reviews/review-rooms-e1.md` in project files), with tests;
  - the reviewer's EnergyPlus scenarios run clean;
  - Honeybee comparison identical.
- Opus re-review (`reviews/rereview-rooms-e1.md`) fixed: T-junction early exit removed, glass edges by orientation + width, glass assigned by area nearest first, ground below groundZ, check-ground only for rooms standing on nothing, edge-crossing overlap test, near-straight corners dropped, centre-fan windows, RoomStore restarts waiters, faster Hertel-Mehlhorn. Open nits: N3 (gap side), N4 (closure helper), N6 (averaged plane).
- Rooms merged (PR 5). The main thread wires the UI (room role, issues list, `services.rooms`, ground level).
- BESTEST (Standard 140 Section 7): `tools/engines/bestest/`, results in its README and project files `validation/bestest/`. Opus review done (project files reviews/review-bestest.md): 41 of 42 annual loads in limits (650/950 with the ventilation fan, 960 sunspace as two rooms), 900 cooling fails (+10.8 % vs E+). Next: terrain setting in the UI (main thread); E2 real HVAC.
- Energy model builder: `buildEnergyModel` (src/energy/assemble.ts) + default programs from DOE prototypes (programs-data.ts, Iraqi week) + construction set iraq-typical. E+ clean on 4 programs.
- E2 real HVAC (docs/energy-hvac.md, Progress): system 1 split unit (PR 15), system 2 evaporative cooler (PR 18), system 3 window AC + heater (reviewed, merged 2026-12-11 ~12:10Z). Next when resumed: system 4 VRF + DOAS. Open items listed per system in docs/energy-hvac.md.
- PAUSED 2026-12-11 ~12:10Z Baghdad 15:10 at Irfan's request (whole project); resume only on his go.

## PAUSED 2026-12-11 14:59 Baghdad (Irfan: pause the whole project; resume only on his go)
Main build state at the pause (main 10f8ad6):
- Done today: memory estimate + "Open anyway" (f3b1de0; laptop 40M OBJ passed), climate release
  2026.2d default (satellite-corrected direct/diffuse split, a8e46d3), rooms wired (bd1b0ff,
  "room+glass"), carbon/bridges/condensation Methods + notices, sun-path size slider 50-400 %
  (ProjectState.sunPathScale; dome fit from its ground origin), sun disc follows dome size,
  transparent chart PNG cards + label halos, host services modelSha/replaceModel/clearModel/
  projectName/saveFile pdf+noorlink, .gitattributes LF for data/future/*.txt.
- Laptop GUI rounds 1-2 passed (Open anyway, 2026.2d credits, future climate, OEKOBAUDAT, slider,
  carbon scroll, booklet EN/AR, massing replace). EnergyPlus 25.2 pack installed on D:. Round 3
  (power-cut run, sun disc, halos, PR 16 gumball) was the last task before the pause.
- Code packs: 40 rows verified from page images (laptop, pushed 93863ed on claude/code-packs-1796986209,
  PR 17 open). Skipped at the pause: Al Sa'fat 2nd edition (Jan 2023) blind read + v2.0/EDGE Part 1
  promotions (URLs in the reports thread note), and a full-suite laptop rerun after PR 19
  (renormalize data/future first). Iraqi 508 and CIBSE TM59 2026 not obtainable (not online / login).
- Open main-build items: table-shaped ResultExport (power-cut, overheating), multi-page PDF in
  src/export/pdf.ts, "Import cancelled" line not re-translated on a language switch, ribbon UI,
  face-level glass, full-app audit, native IFC/3DM for 2 GB, live-link manual tests. No installer.

## LAST STEP BEFORE BUILD 2 IS FINISHED: "forgotten updates" audit (Irfan 2026-12-11 21:44 Baghdad)
Done 2026-12-14 (cloud, branch claude/project-thread-uo7gpb):
- Methods: new section "Building energy (EnergyPlus)" EN/AR: person-sized room rule (1.8 m / 1.5 m², not-a-room
  shades), programs (DOE prototypes, Sun-Thu week), iraq-typical set, glazing as panes, infiltration, EnergyPlus
  settings, Kiva, terrain, power-cut method, BESTEST validation table; sources eplus252, ashrae140, osstd, kiva17.
  HVAC systems (split, evaporative cooler, window AC) listed under "Planned" because no panel can select them yet;
  their methods stay in docs/energy-hvac.md until a panel runs them. Natural ventilation (AM10 stack) was already in Methods.
- Site terrain: power-cut panel setting (Open country / Suburbs / City centre, default Suburbs like the other wind
  panels), saved in the project, passed to EnergyPlus; panel assumptions text EN/AR; docs/engines.md.
- Evaporative-cooler humidity cut-off: decided "no default cut-off, option + run note", reasons in docs/energy-hvac.md.
- Arabic: src/engines/errors.ts translates engine/energy failure texts and run notes (power-cut, daylight, sky view,
  room making); the model panel's messages (import errors incl. "Import cancelled", room failures, dropped layers)
  are re-read on a language switch.
- docs/ladybug-parity.md sections 1-9 re-checked against the code, summary recounted, "Engine only" status added.
- docs/engines.md room rule made exact (small shells inside a room object are dropped, not shaded).
Still open (need Irfan or a later stage):
- The overheating check panel is never fed room temperatures (setOverheatingSource has no caller): it cannot show
  results in the app. Needs a full-year energy run panel (or feeding it from the power-cut run).
- HVAC systems are engine-only: no panel runs mode "hvac".
- 2026-12-15 DONE: full-year energy panel (Energy tab, src/architect/annual/): AC picker (split 90.1-2019, evaporative
  wood-wool / honeycomb, window AC EER 8.5, ideal, none), program/construction/terrain, one EnergyPlus run over the
  year, energy by use and carrier, EUI, peaks, unmet hours, water, per-room table, CSV; feeds the overheating check
  (setOverheatingSource), withdrawn on a model change. Methods energy section + limits updated, Planned item removed.
  Open: one system for all rooms (no per-room picker), all rooms TM52 role in the overheating check (no TM59 roles),
  monthly loads not shown, not yet run against real EnergyPlus on Windows (cloud tests use a fake engine).
- Uncited values unchanged (no new sources found): Iraqi installed split/window efficiencies, cooler pump (90 W per
  m³/s) and fan power, ductless indoor-fan power, size-dependent efficiency.
- Exports: table-shaped ResultExport (power-cut, overheating) and multi-page PDF in src/export/pdf.ts: feature work,
  not done in the audit.
- BESTEST high-mass peak cooling +11-20 % vs EnergyPlus's own result: unexplained.

## Known gaps / next steps
- Tauri CSP: `script-src` has `'unsafe-eval'` because rhino3dm's embind glue builds functions with `new Function` (review B1); `'wasm-unsafe-eval'` is for all wasm (rhino3dm, web-ifc, Draco, meshopt). web-ifc runs single-threaded (no SharedArrayBuffer, no workers, no blob:); the Draco decoder starts its own blob: workers, already covered by `worker-src 'self' blob:`.
- Windows build paused until Irfan says go; development and testing run in the cloud with a headless browser. Sun-hours validation against Ladybug is still to do on Windows.
- 3DM: objects without a stored display mesh are reported ("switch a viewport to Shaded or run RefreshShade, then save").
- Per-app Windows GPU preference in the installer is stage 5.
- Daylight rail item still shows "coming in a later stage".
- Arabic: time sliders stay left-to-right; to confirm with students (spec open item 7).
- Test models: `test/models/` (courtyard OBJ in mm Y-up; block 3DM in mm; import fixtures from `make-fixtures.mjs`: OBJ+MTL, STL, PLY, glTF, DAE, 3DM with block instances, IFC) and `examples/` (three Baghdad houses, 3DM + OBJ).

## Open after the stage-2 review (2026-12-06, 04cfad1)
- Arabic: units (h, m, s) and importer warnings from rhino.ts / ifc.ts / formats.ts / scene.ts still English.
- Time-options popover anchors bottom-left in RTL, over the Model panel.
- Two untitled projects using the same model share one autosave file name.
- listRecent drops entries whose path is outside the Tauri fs scope (persisted-scope should cover dialog-picked paths; verify on Windows).
- Single-instance lock (a second launch opens a second window).
- gpu.ts comment claims the installer sets "High performance"; no NSIS hook exists (laptop test: not needed on the RTX 4070 machine).
- Ladybug check in Grasshopper itself on research/validation/lb_box_validation.obj (Python reproduction already matches).
- Later: native GPU list (Rust/DXGI), click-to-assign roles for single-layer files. (Coplanar quad pairing for grids: superseded by the planar-region grid, 2026-12-06.)

## Open after the climate/export review (2026-12-06, bb0a367)
- ASHRAE 55 SET / elevated air speed (PMV above 0.1-0.2 m/s) not implemented; the calculator flags inputs outside ISO 7730 only.
- Ladybug zone-hours comparison for the Givoni chart still to do.
- Tile overlap margin is capped at a quarter of the tile (512 px in AO modes): at A1/600 DPI the AO reach can exceed it, so faint AO seams are possible there (not seen at A3/300).
- storage.ts (.noor save) still appends ".noor" to a dialog path without the fallback that exports now have (save.ts `expectedPath`); verify on Windows whether the dialog already adds the extension.
- Sheet notes column leaves white space above the title block when there is little text.

## Architect tools thread (2026-12-11 12:05Z, PAUSED by Irfan)
- Merged on main: thermal bridges, carbon (CLF 2025, DESNZ), panel scroll keep (PR 11), power-cut study (PR 12, src/architect/powercut, tab energy), site booklet + massing editor (PR 13), massing gumball + laptop GUI-check fixes (PR 16).
- Code packs (src/architect/codepacks, data/codepacks): merged (PR 17) + verification round: 40 rows (ADL, AD O, Iraqi 501) + 13 Al Sa'fat v2.0 + 4 EDGE verified by laptop blind double-read; Al Sa'fat 2nd edition (Jan 2023) added as 33 verified rows (current; v2.0 rows superseded from 2023-01-01, no effective date stated in the document; it changed LT and the U for WWR >= 40 %). IECC C301.3 zone row stays pending (info only; numbers double-read, signs from one exact HTML read).
- Traditional cooling (src/architect/cooling): DESIGN.md only, on branch claude/traditional-cooling-1796990142 (1326a28). Evaporative sizing waits for engines' padOutletTemp/padWaterLitresPerHour on main; sardab uses Kusuda-Achenbach (EPW files have no ground rows); badgir parked until analyses' src/ventilation/airflow.ts reaches main.

## Site booklet: wind and solar pages, shoulder season (branch `claude/booklet-solar-wind-mbrioi`, 2026-12-18)
- Building pages now: cover, sun (21 Jun, 21 Mar equinox, 21 Dec), radiation (hot season 1 May – 30 Sep and winter
  Dec–Feb; the winter-versus-hot-season wall sentence compares per day), sky view, **wind and your building** (plan from
  `StudyImages.plan` with walls coloured by how they face the summer prevailing wind and its arrows, facing table,
  wind at roof and mid-height with `windAt`, suburbs terrain, notes on cross ventilation, shamal dust, winter wind;
  the seasonal roses stay on the climate wind page with the building in their middle), **solar energy on your roof**
  (the Solar energy tool's `runPv` on the study's roof cells with that panel's defaults and its rack option on for flat roofs — default tilt and direction for the latitude, rows spaced for 21 December noon, row shading and roof reflection computed; sloped roofs flush: map, usable area, kWp, kWh,
  kWh/kWp, monthly bars, share of the energy page's electricity when there is one; indicative, no prices).
- Browser check (vite + Playwright, example 02, A4/A3 × EN/AR at 150 DPI): pages fit, no booklet warnings.
- Open: the system counts only cells reaching 80 % of the best unshaded yield (the tool's rule), which on a flat roof
  with parapets leaves a small area (example 02: 23 of 198 m²); the page also gives the whole-roof figure. Energy page
  is hidden (energyYear), so the share sentence was only unit-tested. Not checked on the Windows laptop.

## Audit fixes: exports, domes, UI (branch fix-ui, 2026-12-18)
- CSV comment lines are never quoted (`#` first, `"` becomes `'`), so `pandas.read_csv(comment='#')` works (EXP-1). Comfort CSV value column carries its unit (EXP-8).
- PV sheet: the statistics box leads with kWp, panel area, energy per year, specific yield and losses (`ResultExport.headline`); the box grows with its rows; the plan-map legend strip is sized from the real legend and the map frame has a wider margin (EXP-2).
- Domes: PNG/PDF draw both scales when the sky dome and a radiation dome are shown (`LegendSpec.also`, DOME-1). "A point I click" picks the first model surface under the click, 0.1 m off along its normal (the height field is filled), ground otherwise; a note appears when 90 % or more of the sky is blocked (DOME-2). Domes hide on Sun & Shadows and follow the language (DOME-3, DOME-4).
- UI-1: the massing panel kept a pointer to the shared side panel and repainted it after Climate charts was opened (`leavePanel`). UI-3: Space stays with focused buttons, links, tabs and dialogs (`src/ui/keys.ts`).
- Hidden tools: code-pack rows for TM52/TM59, EN 17037 and LEED, and the pack texts that name them, are not shown while those tools are hidden; Methods sentences and panel intros about trees are edited out/neutral while trees are hidden (`src/ui/methods-trees.ts`). Left: the "Tree crowns on the ray" equation group in Outdoor comfort (later equations use its tau; tau is 1 without trees).
- `docs/ladybug-parity.md`: Hidden status added, summary recounted, PV rows corrected (ACC-9).

## Site booklet audit fixes (branch `fix-booklet`, 2026-12-18; audit BK-1/2/3/4/5/10)
- Surfaces that see no sky (party walls, inner floors and walls of multi-storey/IFC models) are a "no sky" group: a wall
  or roof cell counts only when it sees at least one of the 145 sky patches (`building.ts` `skyExposure`,
  `isHidden`, from the radiation trace's own rays, no trees; a 5 % share threshold dropped the lower walls of courtyards
  with height/width 2-4, which see only 0.5-4 %); they are out of every mean, area, ranking, note and the
  solar roof, listed as their own table row and named on the sun and wind pages. Tables drop wall directions under 2 %
  of the wall area. Duplex IFC: roof 226 m² at 1,020 kWh/m² (was 1,071 m² at 215); ex. 02 east/west 83/68 m².
- Tiles measure number + unit (shrink to 70 %, else unit into the label); panel: no hidden energy page in the contents,
  intro with a model, 300 DPI ≈ 20 MB, project name in the file name.
- Open: up-facing exposed tops of hoods/slats and ground-level terraces still count as roof (no layer info on the grid).
