# Shams: build progress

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
| 3 | Climate charts: wind rose, psychrometric, Givoni, PMV/adaptive; EPW loader | |
| 4 | Radiance: radiation + daylight (bundled engine, licence check first) | |
| 5 | Exports PDF/PNG(transparent)/JPEG/CSV, .shams file, autosave, updater, GPU installer hook | |

## Stage 1 contents
- `src/solar/noaa.ts`: NOAA sun position, sunrise/noon/sunset. Tests: max error 0.013° alt / 0.048° az vs SPA (40,830 cases); 0.0023° vs Ladybug.
- `src/solar/time.ts`: time bar maths, north-angle rotation (CCW from +Y, Rhino/Ladybug convention).
- `src/viewport/viewport.ts`: Z-up renderer, on-demand rendering, shadow-only ground, grid, standard views (1 Top, 2-5 N/E/S/W elevations, 6-9 isometrics, 0 perspective, P parallel, F zoom extents, S view from sun, Space play, [ ] time).
- `src/viewport/navigation.ts`: Rhino (default), SketchUp, Revit mouse schemes on OrbitControls; zoom to cursor.
- `src/viewport/sunpath.ts`: 3D sun-path dome (compass, altitude circles, 21st-of-month arcs, hourly analemmas, sun).
- `src/import/importer.ts`: OBJ (Y-up default, units guessed by size) and 3DM via rhino3dm (meshes, Brep/Extrusion render meshes, SubD, blocks); import report; recentre.
- `src/ui/app.ts`: rail, panels, time bar, north arrow, GPU check banner, drag-and-drop, EN/AR (RTL).
- `src-tauri/`: Tauri 2 shell; WebView2 args include `--force_high_performance_gpu`.

## Known gaps / next steps
- Tauri CSP needs `'unsafe-eval'` for rhino3dm embind (being fixed).
- Sun-hours triangular grid gives many cells on long thin triangles (planned: coplanar quad pairing).
- Windows build paused until Irfan says go; development and testing run in the cloud with a headless browser. Sun-hours validation against Ladybug is still to do on Windows.
- 3DM: objects without a stored display mesh are reported ("switch a viewport to Shaded or run RefreshShade, then save").
- Per-app Windows GPU preference in the installer is stage 5.
- Sun-hours UI not built yet; radiation rail item shows "coming in a later stage".
- Arabic: time sliders stay left-to-right; to confirm with students (spec open item 7).
- Test models: `test/models/` (courtyard OBJ in mm Y-up; block 3DM in mm).
