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
| 1 | Sun engine + viewport + navigation + sun path + shadows + import | **code done, first Windows build pending** |
| 2 | Import polish, walk mode, saved views, sun-hours maps (BVH ray casting) | next |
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
- 3DM: Breps saved with "Save Small" have no render mesh; they are counted and reported (rhino3dm cannot mesh Breps).
- GPU: per-app Windows GPU preference (registry) in the installer is stage 5. WebView2's GPU process is msedgewebview2.exe, so the preference may need a fixed-version runtime; test on the Strix (RTX 4070 + Intel UHD).
- Sun-hours/radiation rail items show "coming in a later stage".
- Arabic: time sliders stay left-to-right; to confirm with students (spec open item 7).
- Test models: `test/models/` (courtyard OBJ in mm Y-up; block 3DM in mm).
