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
| 3 | Climate charts: wind rose, psychrometric, Givoni, PMV/adaptive; EPW loader | **code done** (`src/climate/`, `src/ui/climate.ts`, tests in `test/climate.test.ts`); SET elevated-air-speed PMV and Ladybug zone-hours comparison open |
| 4 | Radiance: radiation + daylight (bundled engine, licence check first) | |
| 5 | Exports PDF/PNG(transparent)/JPEG/CSV, .shams file, autosave, updater, GPU installer hook | **exports code done** (see Export below); Windows save-dialog write still to test |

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

## Known gaps / next steps
- Tauri CSP: `script-src` has `'unsafe-eval'` because rhino3dm's embind glue builds functions with `new Function` (review B1); `'wasm-unsafe-eval'` is for all wasm (rhino3dm, web-ifc, Draco, meshopt). web-ifc runs single-threaded (no SharedArrayBuffer, no workers, no blob:); the Draco decoder starts its own blob: workers, already covered by `worker-src 'self' blob:`.
- Sun-hours triangular grid gives many cells on long thin triangles (planned: coplanar quad pairing).
- Windows build paused until Irfan says go; development and testing run in the cloud with a headless browser. Sun-hours validation against Ladybug is still to do on Windows.
- 3DM: objects without a stored display mesh are reported ("switch a viewport to Shaded or run RefreshShade, then save").
- Per-app Windows GPU preference in the installer is stage 5.
- Sun-hours UI not built yet; radiation rail item shows "coming in a later stage".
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
- Later: native GPU list (Rust/DXGI), coplanar quad pairing for grids, click-to-assign roles for single-layer files.

## Open after the climate/export review (2026-12-06, bb0a367)
- ASHRAE 55 SET / elevated air speed (PMV above 0.1-0.2 m/s) not implemented; the calculator flags inputs outside ISO 7730 only.
- Ladybug zone-hours comparison for the Givoni chart still to do.
- Tile overlap margin is capped at a quarter of the tile (512 px in AO modes): at A1/600 DPI the AO reach can exceed it, so faint AO seams are possible there (not seen at A3/300).
- storage.ts (.noor save) still appends ".noor" to a dialog path without the fallback that exports now have (save.ts `expectedPath`); verify on Windows whether the dialog already adds the extension.
- Sheet notes column leaves white space above the title block when there is little text.
