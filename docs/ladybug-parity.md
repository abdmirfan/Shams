# Noor ↔ Ladybug Tools feature parity

Goal (Irfan, 2026-12-06, widened 2026-12-08): Noor should do everything Ladybug, Honeybee and Dragonfly can, including full district energy modelling (section 10). Until the licence question in section 10 is settled, all code is our own. Ladybug and Honeybee serve only as references to validate against. The bundled engines are Radiance (Radiance licence, BSD-style) and, later, EnergyPlus (BSD-3 with a naming clause: a modified build may not be called "EnergyPlus").

Status key:
- **Done**: in the code on main and reachable in the app today (or, where marked, inside another tool). A tool hidden at present is **Hidden**, not Done.
- **Hidden**: built and tested, but taken out of the app on 2026-12-18 (`src/ui/analyses/hidden.ts`); the code, tests and Methods text stay and the tool comes back by removing its id there.
- **Engine only**: built and tested in the engine, but no panel runs it yet.
- **WIP**: being built now.
- **v1**: in the first release.
- **v1.x**: a point release soon after v1.
- **v2**, **v3**: later stages.
- **No**: deliberately not planned, with the reason given.

Effort is in agent-days of build and validation work, rough (±50 %). It counts the UI, Arabic, tests and the Ladybug comparison. It assumes the item's engine already exists.

Component names follow Ladybug 1.x Grasshopper ("LB …"). The list was written from the methods study (`research/ladybug-methods-and-validation.md`) and from knowing the toolkit. **To do:** export the exact component list from the installed Ladybug on the laptop, then diff it against this file. Missing items get added; nothing gets dropped silently.

## Summary (counted from the tables below)

Statuses in sections 1-9 re-checked against the code on main on 2026-12-14 (forgotten-updates audit); energy rows updated 2026-12-15 (full-year energy panel); hidden tools and counts corrected 2026-12-18 (audit ACC-9). Sections 10-14 are plans and scope notes; their progress is in PROGRESS.md and the docs they name.

| Area | Done | Hidden | Engine only | WIP | v1 | v1.x | v2 | v3 | No |
|---|---|---|---|---|---|---|---|---|---|
| Weather and location | 8 | 0 | 0 | 0 | 0 | 4 | 2 | 0 | 1 |
| Sun | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Climate charts | 9 | 0 | 0 | 0 | 0 | 3 | 1 | 0 | 0 |
| Comfort | 6 | 0 | 0 | 0 | 0 | 7 | 3 | 0 | 0 |
| Geometry studies | 6 | 4 | 0 | 0 | 1 | 4 | 2 | 0 | 0 |
| Data tools | 5 | 0 | 0 | 0 | 0 | 4 | 0 | 0 | 1 |
| Solar energy | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Energy simulation | 4 | 7 | 0 | 0 | 0 | 0 | 0 | 1 | 0 |
| Daylight | 0 | 5 | 0 | 0 | 1 | 2 | 1 | 0 | 0 |

Recounted on 2026-12-18 from the rows of sections 1-9 (the first bold word of each row; "Partly done" rows of the shading tool are Hidden). Hidden follows `src/ui/analyses/hidden.ts`.

## 1. Weather and location (LB category 0 "Import")

| LB component | What it does | Noor | Effort |
|---|---|---|---|
| LB Import EPW | Read an EPW file | **Done** (Baghdad built in; loader in `src/climate/epw.ts`). | – |
| LB Construct / Deconstruct Location | Latitude, longitude, time zone, elevation | **Done** (Site panel). | – |
| LB Download Weather | Fetch an EPW by URL | **No**. OneBuilding files are "All rights reserved". Noor ships its own ERA5 files and lets the user open a local EPW. | – |
| Open a user EPW | | **v2**. Not built: the city picker offers the built-in files only. | 0.5 |
| Built-in Iraqi cities | (Noor only) | **Done**: the 18 governorate capitals, ERA5 release 2026.2d (`data/epw/`, city picker `src/ui/citypicker.ts`). | – |
| LB Import STAT | Climate zone, design data | **v1.x**. Noor computes the same values from the EPW instead. | 1 |
| LB Import DDY / LB EPW to DDY | Design days | **Done** (engine): design days computed from the EPW's percentiles (`src/energy/design-days.ts`); used for HVAC sizing. | – |
| LB Wea From EPW | Hourly solar for the sky matrix | **Done (2026-12-08)**: the cumulative sky reads the EPW's direct normal and diffuse horizontal hours directly (`src/analysis/sky.ts`). | – |
| LB Wea From Clear Sky (ASHRAE) | Clear-sky solar with no EPW | **v1.x** | 1 |
| LB Wea From Tau Clear Sky (revised ASHRAE) | Clear-sky solar | **v1.x** | 1 |
| LB Import Ground Temperature | Monthly ground temperatures | **v2** (energy) | 0.5 |
| LB Analysis Period | Date and hour ranges | **Done** (time bar ranges for sun hours). Charts get it in **v1** too. | 1 |
| LB Apply Analysis Period / Conditional Statement | Filter hours | **Done** for periods and hours in the charts (`src/climate/stats.ts`). Conditional filters ("only hours above 30 °C") are **v1.x**. | 1 |
| LB Direct/diffuse split (DISC, DIRINT) | Split global radiation | **v1.x**. Only needed for user files without direct/diffuse. | 1 |
| Weather-data version stamp | (Noor only) | **Done** (ERA5 2026.2 stamped on results). | – |

## 2. Sun

| LB component | Noor | Effort |
|---|---|---|
| LB Sunpath (3D dome, analemmas, day arcs) | **Done**. The algorithm matches Ladybug to 0.0023° for the same year (2017, the reference table). The app evaluates every date in 2026 (`REF_YEAR`), so against that 2017 table it differs by up to 0.071° altitude, 0.116° azimuth and 0.87 min at sunrise and sunset: the leap-year cycle, not the algorithm (`test/solar.test.ts`, review ACC-7). | – |
| LB Sunpath data overlay (e.g. temperature coloured on the sun positions) | **Done (2026-12-18)** (`src/viewport/sundata.ts`, Sun & Shadows panel, off by default): one dot per daytime hour of the climate file on the 3D sun path, coloured by air temperature (default), DNI, GHI or relative humidity, with a legend; year, hot season (May–Sep) or custom months; hours above a temperature threshold (28 °C) drawn larger and counted. Hour convention: EPW record hh:00–hh+1:00 drawn at the sun of hh:30 (as our radiation sky), so dots sit between the hour lines; an hour is daytime when the sun is up at its middle. Differences from Ladybug: only these four variables (Ladybug takes any hourly data collection), no conditional statement, no separate colour-set or legend-range choice (automatic range, "original" colours). Not compared with Ladybug in Grasshopper. | – |
| LB Calculate HOY / sunrise, noon and sunset | **Done** | – |
| Shadows at a moment / animation | **Done** | – |

## 3. Climate charts (LB "Visualize Data")

| LB component | Noor | Effort |
|---|---|---|
| LB Wind Rose | **Done** (`src/climate/charts/windrose.ts`). **Also drawn in 3D on the ground around the model (2026-12-18)**, as Ladybug draws it at a centre point (`src/viewport/windrose3d.ts`, Sun & Shadows panel, off by default): same binning and numbers as the chart, speed-band colours, calm share, north angle applied; period and size slider. Differences from Ladybug: rings are % of hours (Ladybug: hours per ring), calm threshold 0.5 m/s (Ladybug: 0 m/s), the calm hole is sized to the model footprint. Not compared with Ladybug counts yet. | – |
| LB Psychrometric Chart | **Done** (`src/climate/charts/psychro.ts`) | – |
| LB Psych chart strategies: Givoni passive polygons | **Done** (`src/climate/givoni.ts`) | – |
| LB Hourly Plot (heat map, 365 × 24) | **v1.x**. Not built (the charts are wind rose, psychrometric, monthly and comfort). | 1.5 |
| LB Monthly Chart (bars or lines per month) | **Done** (`src/climate/charts/monthly.ts`) | – |
| LB Line Chart / LB Daily Chart | **v1.x** | 1 |
| LB Radiation Rose | **Done (2026-12-18)**, panel "Sky & radiation domes" (`src/analysis/domes.ts`, `src/ui/analyses/domes.ts`): 36 directions (or 24/16/8), any tilt, optional obstruction from the centre. Against ladybug-radiance 0.2.11 (Baghdad year, `test/domes.test.ts`): 0.006 % with its sky and patch vectors (24 directions at 45°: 0.001 %); 0.69 % from gendaymtx or our own sky at Radiance patch centres | – |
| **LB Sky Dome** (cumulative sky radiation as a coloured dome) | **Done (2026-12-18)**, same panel: total/direct/diffuse, kWh/m² or average W/m² (every hour of the period, as Ladybug). Against Ladybug: 0.42 % per patch from gendaymtx (Ladybug reads its 3-digit text output), 0.41 % (median 0.07 %) from our own sky | – |
| LB Radiation Dome (radiation from each direction onto a point) | **Done (2026-12-18)**, same panel: 72 × 18 + zenith (or 36 × 9, 24 × 6), best orientation reported, obstruction by one ray per sky/ground patch from the centre (blocked patches give nothing, as Ladybug). Against Ladybug: 0.03 % (all 1,297 directions, direct/diffuse/total, kWh and W/m²; best: azimuth 180°, normal 55° up, 2,315 kWh/m²) with its sky and patch vectors and its ground convention; 1.15 % (median 0.43 %) from gendaymtx or our own sky at Radiance patch centres (Ladybug aims at its flat-face centroids, up to 1.8° lower). Ladybug's ground term implies ρ × half the plain sum of the sky patches, not ρ × GHI: Noor offers both (default ρ × GHI, as Radiation; walls 1–4 % higher). Found on the way: Ladybug 0.2.11 skips a fixed header length, so with Radiance 6.x gendaymtx (extra LATLONG line) it reads the ground row as sky patch 0 and drops the zenith (`test/fixtures/ladybug-domes/README.md`) | – |
| LB Adaptive Chart | **Done** (comfort chart, `src/climate/charts/comfort.ts`) | – |
| LB Wind Profile (speed against height) | **v1.x** | 1 |
| LB Percentile / box plots | **v2** | 1 |
| LB Legend Parameters (ranges, colour sets, steps) | **Done (2026-12-18)**: colour sets (2026-12-08): the Ladybug Tools colour-set stop values (ladybug-core 0.45.5) are re-entered as data in `src/analysis/colorsets.ts` and blended linearly in sRGB like Ladybug; defaults: Ladybug's legend default "original" on every map and chart (Irfan, 2026-12-18; Ladybug's Direct Sun Hours itself uses ecotect, still in the menu), signed maps keep thermal_comfort / shade_benefit. Custom range and segments: Sun Hours, Radiation and PV result maps have an advanced "Legend range" option (automatic, or fixed min–max) and a number of colour bands (0 = smooth), shared code in `src/analysis/legendrange.ts` and `src/ui/legendrange.ts`, saved with the project and validated on load; default stays automatic. Not done: the same control on the other analysis maps (daylight, comfort, ground temperature and so on) | 2 |

## 4. Comfort (ladybug-comfort)

| LB component | Noor | Effort |
|---|---|---|
| LB PMV Comfort (+ SET for air speed) | **Done** for PMV/PPD (`src/climate/comfort.ts`); SET is **v1.x**. | 1 |
| LB Adaptive Comfort (ASHRAE 55, EN 16798) | **Done** for ASHRAE 55 (`src/climate/comfort.ts`; also CIBSE TM52 in the overheating check, which is hidden in the app). EN 16798 adaptive is **v1.x**. | 0.5 |
| LB UTCI Comfort (outdoor) | **Done** (`src/climate/utci.ts`, maps in the comfort-map panel). | – |
| LB PET | **Done** (`src/climate/pet.ts`, comfort-map panel). | – |
| LB Outdoor Solar MRT (SolarCal) | **Done** as a full outdoor MRT from the model's geometry, sky and ground (`src/urban/mrt.ts`, comfort-map panel). | – |
| LB Indoor Solar MRT | **v2** | 3 |
| LB Human to Sky Relation | **v1.x** | 1 |
| LB Heat Index | **v1.x** | 0.5 |
| LB Humidex | **v1.x** | 0.5 |
| LB Wind Chill | **v1.x** (rarely relevant in Iraq) | 0.5 |
| LB Discomfort Index | **v1.x** | 0.5 |
| LB WBGT (wet-bulb globe temperature) | **v1.x** (relevant for Iraqi summers) | 1 |
| LB Comfort statistics (percent comfortable, hot, cold) | **v1.x** | 1 |
| LB Clothing by Temperature | **v2** | 0.5 |
| Spatial comfort maps (UTCI on a grid, outdoor) | **Done** (comfort-map panel: UTCI, MRT, PET, heat-stress hours, vs open ground; Methods "Outdoor comfort"). | – |
| Thermal comfort percent across a model | **v2** (with energy) | 4 |

## 5. Geometry studies (LB "Analyze Geometry")

| LB component | Noor | Effort |
|---|---|---|
| LB Direct Sun Hours | **Done**. Comparison with Ladybug on the laptop is still to run. | – |
| LB Generate Point Grid | **Done** (automatic grid on analysis surfaces). | – |
| LB Cumulative Sky Matrix (Radiance gendaymtx, 145/577 patches) | **Done (2026-12-08)**: our own Perez all-weather sky, gendaymtx-compatible (`src/analysis/sky.ts`): vs gendaymtx built from source, worst patch 0.001 % direct / 0.025 % diffuse, sums within 0.2 %; horizontal plane = EPW GHI within 0.61 % (145) / 0.38 % (577) on release 2026.2; on the shipped 2026.2d (pyradiance's gendaymtx, which reproduces the source build within 0.04 % per patch) worst patch 0.000 % direct / 0.025 % diffuse, horizontal plane within 0.63 % / 0.32 %. Periods: year, month, season, custom dates and hours. The bundled gendaymtx (desktop) can cross-check it. | – |
| LB Incident Radiation | **Done (2026-12-08)**: Radiation rail (`src/ui/radiation.ts`, `src/analysis/radiation.ts`): kWh/m² or average W/m², sun + sky / direct / diffuse, ground reflection, context blocks, same grid as sun hours, CSV/PNG/PDF. Our own BVH rays (29,420 cells: 1.3 s at 145 patches, 3.5 s at 577). Like Ladybug, no reflections between surfaces. Comparison with Ladybug in Grasshopper on the laptop still to run. | – |
| LB Real-Time Incident Radiation | **v1.x** (fast re-run while editing) | 3 |
| LB Benefit Sky Matrix + LB Radiation Benefit | **Hidden** (partly done; the shading device designer is hidden in the app): the radiation-benefit idea is in the window shading tool (`src/architect/shading/benefit.ts`): for each hour with direct sun on a window, the beam on the glass counts as unwanted above a hot threshold (default 28 °C) and wanted below a cool threshold (default 18 °C), and is summed per cell of a candidate shade surface. It uses the direct beam only, per window, from the weather file hours. Not done: the Benefit Sky Matrix (a sky matrix split into good and bad radiation by a balance temperature, for any surface), benefit on the analysis-grid maps, and the diffuse part | 3 |
| LB Shade Benefit (thermal shade benefit of a shade) | **Hidden** (partly done; the shading device designer is hidden in the app) (same code, `src/architect/shading/benefit.ts`, run from `compute.ts`): cells of an overhang, fin or jamb plane get a net kWh of wanted minus unwanted direct sun, and cells with a positive net value are worth keeping as shade. It is a radiation-only proxy: no diffuse light, daylight or building thermal response, and not Ladybug's temperature-based shade benefit on a model mesh. Not done: benefit of an arbitrary shade geometry in the 3D model, and the energy-model stage | 4 |
| LB View Percent: sky view and sky exposure | **Done** (sky-view panel, `src/urban/svf.ts`). | – |
| LB View Percent: spherical and horizontal | **v1** | 1 |
| LB Visibility Percent (can points see a target) | **v1.x** | 2 |
| LB Sky Mask (shading mask from a point) | **Hidden** (partly done; the shading device designer is hidden in the app): a window shading mask (Olgyay style) is in `src/architect/shading/mask.ts`: the shaded share of the glass for every sky direction on a 2° altitude/azimuth grid, for any combination of shading devices, drawn on a stereographic sun-path chart (`src/architect/shading/chart.ts`). Not done: the Ladybug component's mask from a point or site (the sky dome blocked by surrounding buildings and trees, with hours or radiation blocked) and the area-above-threshold selector | 2 |
| LB Solar Envelope | **Done** (solar-access panel with vertical sky component, `src/urban/envelope.ts`). | – |
| LB Orientation Study (rotate and compare) | **v2** | 3 |
| LB Surface Hourly Solar (directional irradiance over time) | **v1.x** | 2 |
| LB Mesh Threshold Selector (area above a value) | **v1.x**. Today Noor shows stats only. | 1 |
| Shade designer: overhangs, fins, louvres | **Hidden** (`src/architect/shading`; the shading device designer is hidden in the app). | – |
| Hourly radiation animation | **v2** | 3 |

## 6. Data tools (LB "Analyze Data", "Extra")

| LB component | Noor | Effort |
|---|---|---|
| LB Time Interval Operation (daily and monthly averages, sums) | **Done** inside the charts (`src/climate/stats.ts`). | – |
| LB HDD/CDD (heating and cooling degree days) | **Done** inside the code packs (climate zones from degree days, `src/architect/codepacks/zones.ts`); not shown as a chart. | – |
| LB Humidity metrics (dew point, wet bulb, enthalpy series) | **Done** (`src/climate/psychro.ts`). | – |
| LB Sky emissivity / horizontal infrared / sky temperature | **v1.x** | 1 |
| LB Wind speed at height (power and log law) | **v1.x** | 0.5 |
| LB Unit conversion (SI/IP) | **v1.x** | 1 |
| CSV export of any series | **Done** for results (each analysis panel's export) and the power-cut hourly CSV. Arbitrary weather series are **v1.x**. | 0.5 |
| LB Mass/arithmetic data operations | **v1.x**, as a small "compare two series" tool | 2 |
| LB Capture View | **Done** (PNG/JPEG export with resolution options, `src/ui/export.ts`). | – |
| Reading one cell's value on a result map (no LB component: in Grasshopper one reads the values list or uses Rhino's point inspection) | **Done (2026-12-18)** (`src/viewport/probe.ts`): click a cell of a Sun hours, Radiation, Solar energy or Sky view map for its own value (not the smoothed colour); radiation adds the cell's direct and diffuse parts (not with trees); PV adds the plane-of-array sun. Not yet on the other maps (daylight, comfort, ground temperature, solar access). | – |
| LB Versioner, LB Sync, LB Export UserObject | **No**. These are Grasshopper housekeeping with nothing to match in a desktop app. | – |

## 7. Solar energy (added by Irfan, 2026-12-06)

These items are calculated from Noor's radiation results. They need no Honeybee equivalent and can follow radiation quickly.

| Feature | Method | Noor | Effort |
|---|---|---|---|
| PV potential per surface (kWh/yr, kWh/m²) | Radiation × module efficiency × performance ratio, with temperature derating from the EPW (PVWatts-style, NREL public method) | **Done** (PV panel, `src/solar/pvmodel.ts`; checked against pvlib on the 2026.2 climate file, Methods; not yet repeated on the shipped 2026.2d file) | – |
| Best surfaces for PV (threshold + area) | Threshold on the radiation mesh | **Done** (PV panel surface choice and per-cell yield) | – |
| Solar hot-water collector potential | Collector efficiency curve (EN 12975 / ISO 9806 coefficients) | **Done** (PV panel, solar thermal mode) | – |
| Tilt and azimuth optimiser for a free-standing array | Sweep against the sky matrix | **Done**: the tilt and azimuth sweep over the sky matrix is `pvSweep` in `src/solar/pvgrid.ts` (chart and best orientation in the PV panel); `src/solar/pvtilt.ts` is only the Jacobson and Jadhav (2018) latitude fit for the default tilt | – |

Validation: pvlib's PVWatts model for the same location and tilt, on the Baghdad ERA5 release 2026.2 (`test/pv/pv-validation.test.ts`; the tolerance is in that test and in Methods). Not yet run on the shipped release 2026.2d (see the audit of 2026-12-18, ACC-4).

## 8. Energy simulation (Honeybee-energy scope, added 2026-12-06)

Hidden rows (2026-12-18): the engines and tests stay, but the full-year energy study, the power-cut study, the overheating check and the ventilation panel are hidden in the app, so no panel runs them today.

Engine: bundled EnergyPlus, run as a separate executable on the user's machine. All model setup is our own code: room detection, constructions, IDF writing and result reading. It does not use Honeybee or OpenStudio code.

| Feature | Noor | Effort |
|---|---|---|
| Rooms from imported geometry (closed volumes, one zone per room) | **Done** (`src/energy/rooms.ts`; person-sized rule 1.8 m / 1.5 m², issue `not-a-room`) | – |
| Windows from the glazing layer, with automatic adjacency | **Done** (`src/energy/rooms.ts`) | – |
| Construction library for Iraqi buildings (brick, block, concrete, insulated) and glazing | **Done** (material library M1, construction set `iraq-typical`; glazing as panes for EnergyPlus) | – |
| Programs and schedules (residential, studio, office, school) | **Hidden** (apartment, office, classroom, retail from the DOE prototypes, Iraqi week; `src/energy/programs-data.ts`) | – |
| Ideal air loads (heating and cooling demand, no HVAC detail) | **Hidden** (engine; used by the power-cut study) | – |
| IDF writer + EnergyPlus run + SQL/CSV result reader | **Hidden** (`src/energy/idf.ts`, `run.ts`, ESO reader in `src-tauri/noor-engines`) | – |
| Results: annual energy use, monthly loads, peak loads, energy use intensity | **Hidden**: full-year energy panel (Energy tab, `src/architect/annual/`): energy by use and carrier, EUI, peaks, unmet hours, cooler water, per-room loads, CSV. Monthly loads are not shown yet. | – |
| Free-running (no HVAC) indoor temperatures + adaptive comfort hours | **Hidden** for free-running temperatures (power-cut study, "no AC at all"). The overheating check (TM52/TM59, fixed thresholds) reads the room temperatures of the last full-year energy run. Rooms all get the TM52 (non-domestic) role for now: no TM59 room roles yet. | 1 |
| Natural ventilation via EnergyPlus airflow network | **Hidden** as Noor's own room airflow model, checked against EnergyPlus AirflowNetwork within 1.2 % (ventilation panel). AFN inside energy runs is still **v3**. | 6 |
| Detailed HVAC systems (split units, VRF) | **Hidden** for split heat pump, evaporative cooler, window AC + heater (`src/energy/hvac/`, docs/energy-hvac.md), selectable in the full-year energy panel (one system for all conditioned rooms). VRF and larger systems are next. | 8 |
| Shading and orientation parametric energy comparisons | **v3** | 4 |
| Validation (ASHRAE 140 BESTEST cases + Honeybee comparison) | **Done**: all 42 Standard 140 annual loads in limits; Honeybee HVAC twins equal (docs/engines.md, `validation/honeybee-hvac`). Open: high-mass peak cooling +11-20 %. | – |

**Energy total: about 60 agent-days, roughly 10–14 weeks of calendar time at the current pace.** The v2 core (rooms through results, plus validation) is about 44 agent-days. This is the single biggest item on the list. Honeybee's energy side is itself a large program built on OpenStudio. Noor should go for the subset students actually use (loads, EUI, comfort hours), not the full HVAC depth.

## 9. Daylight (Honeybee-radiance scope)

Hidden rows (2026-12-18): the daylight study and the green-building pre-checks (LEED v4.1 daylight, EN 17037) are hidden in the app.

Already partly in v1 through Radiance.

| Feature | Noor | Effort |
|---|---|---|
| Daylight factor | **Hidden** (daylight panel, Radiance) | – |
| Point-in-time illuminance (CIE skies) | **Hidden** (daylight panel) | – |
| Sky view from windows | **v1** (with view percent) | 1 |
| Annual daylight: DA, UDI, sDA (3-phase or 2-phase) | **Hidden** (DA, cDA, UDI, sDA; daylight coefficients with exact suns, LM-83 blinds) | – |
| ASE (annual sun exposure) | **Hidden** (daylight panel) | – |
| Glare (DGP via evalglare, Radiance) | **v1.x** | 4 |
| Daylight renderings (false colour views) | **v1.x** | 3 |
| Electric lighting / daylight dimming savings | **v2** (with energy) | 3 |
| LEED / WELL daylight credit reports | **Hidden** for LEED v4.1 daylight per credit (compliance panel: the green-building pre-checks are hidden in the app); WELL is **v2**. | 1 |

## 10. Scope change, 2026-12-08: Honeybee and Dragonfly parity, district energy

Irfan (2026-12-08): "Make sure our app has all features that Ladybug, Honeybee, Dragonfly do. I don't mind licensing now. Just do it. And I do want full district energy modeling implemented."

**Decided 2026-12-08 (Irfan): "Write your own and make sure it's just as accurate as them. Use the same mathematical equations or physics equations they use."** Noor stays closed source:
- **No Ladybug Tools code.** Ladybug, Honeybee and Dragonfly are AGPL. We implement the same published equations and physics, cite the primary sources, and validate every feature numerically against Ladybug, Honeybee and Dragonfly outputs on Irfan's laptop. Each feature's tolerance is listed with it.
- **Permissive engines are bundled unmodified as separate programs:**
  - Radiance (BSD-style)
  - EnergyPlus and OpenStudio SDK (BSD-3)
  - URBANopt CLI (BSD-3)
  - OpenDSS (BSD)
  - Modelica Buildings Library (BSD-3), for district thermal systems
  - REopt.jl (BSD-3)
  
  Most of the physics sits in these engines, so the accuracy target is reachable: Noor writes the same simulation inputs Honeybee or Dragonfly would, then reads the results back.
- **GPL tools are not reused:**
  - UWG (urban heat island, GPL-3) is re-implemented from Bueno et al. (2013, 2014).
  - OpenFOAM (GPL-3) could only ever run as a separate program the user installs. That is a later decision.
  - The Modelica compiler for district thermal systems needs a licence check (OpenModelica is OSMC-PL/GPL). Running it as a separate tool may be acceptable, but that is to verify.
- **Release naming (Irfan):** the next release is **V2**. It carries Radiance and the Honeybee and Dragonfly parity work, district energy included. Test installers keep semver 0.x until V2 (2.0.0), and are made only on Irfan's go.

The staged order and effort estimates below assume our own code with bundled engines.

### 10a. Honeybee: model

| Feature | Stage | Effort (agent-days) |
|---|---|---|
| Rooms from imported closed volumes (solid detection, one room per volume), Honeybee Model JSON export/import | E1 | 6 |
| Apertures from the glazing layer, by ratio, by WWR per orientation; doors; shades (louvres, fins, overhangs) | E1 | 5 |
| Adjacency solving, intersecting/matching, plenum and floor/roof boundary conditions | E1 | 3 |
| Model validation (Honeybee's checks) with readable EN/AR messages | E1 | 3 |
| Properties UI: constructions, construction sets, materials, programs, schedules, loads (people, lighting, equipment, infiltration, ventilation, setpoints, service hot water), with an Iraqi construction and program library | E1 | 10 |

### 10b. Honeybee-Energy (EnergyPlus / OpenStudio)

| Feature | Stage | Effort (agent-days) |
|---|---|---|
| Simulation parameters, run EnergyPlus via OpenStudio, progress and errors | E1 | 4 |
| Results: EUI, end uses, monthly and hourly loads, peak loads, zone temperatures, thermal comfort maps from E+ results | E1 | 6 |
| Ideal air loads; HVAC templates (all-air, DOAS, heat-cool: split, VRF, PTAC, fan coils…); detailed HVAC import from IronBug/OpenStudio | E2 | 8 |
| Natural ventilation: window opening, Airflow Network | E2 | 5 |
| Ground temperature, Kiva foundations, internal mass, PV (EnergyPlus PVWatts generator), electric load centre, batteries | E2 | 5 |
| Design days and sizing, ASHRAE 90.1 / ECBC-style baseline models, LEED/ASHRAE energy cost budget comparison | E3 | 6 |
| Orientation and parametric studies (batch runs), measures (OpenStudio measures) | E3 | 6 |
| Validation: ASHRAE 140 BESTEST + Honeybee comparison | E1–E2 | 6 |

### 10c. Honeybee-Radiance (daylight, beyond section 9)

| Feature | Stage | Effort (agent-days) |
|---|---|---|
| Point-in-time grid and view (illuminance, luminance, DF, sky view) | R2 (after radiation) | 4 |
| Annual daylight 2-phase, 3-phase, 5-phase; aperture groups and dynamic shading states | E3 | 10 |
| DA, cDA, UDI, sDA, ASE, LEED v4.1 daylight option 1 and 2, WELL | E3 | 4 |
| Glare: DGP images, annual glare autonomy (imageless) | E3 | 5 |
| Annual irradiance, cumulative radiation with reflections; electric lighting schedules from daylight | E3 | 4 |
| Radiance materials, modifiers and BSDFs (incl. from the Iraqi construction library) | E3 | 4 |

### 10d. Dragonfly: urban and district

| Feature | Stage | Effort (agent-days) |
|---|---|---|
| Building footprints to multi-storey buildings (stories, floor-to-floor, core/perimeter zoning), DFJSON | D1 | 6 |
| Context shades, site terrain, roads (as context) | D1 | 3 |
| UWG urban heat island: urban weather file from a rural EPW + urban morphology (building density, vegetation, traffic) | D1 | 6 |
| Dragonfly → Honeybee: building energy for many buildings (multi-run), results per building and district totals | D1 | 6 |
| **URBANopt district energy:** GeoJSON export, scenarios, reopt, district results (EUI, peak, hourly per building) | D2 | 10 |
| **District thermal systems (DES):** 4th/5th-generation district heating and cooling loops, ground heat exchangers, water-to-water heat pumps (URBANopt DES / Modelica) | D3 | 12 |
| **District electrical networks:** OpenDSS power flow, transformer sizing, PV/battery hosting capacity | D3 | 8 |
| REopt: cost-optimal PV, storage, generators per building or district | D2 | 4 |
| Validation against URBANopt example projects and the Dragonfly sample files | D1–D3 | 8 |

### 10e. Butterfly (CFD)

OpenFOAM is GPL-3. With licensing relaxed, it can run as a separate bundled program (an OpenFOAM build for Windows). It is still the heaviest engine (about 1 GB, long runs), so it comes last: **D4**, effort about 25 agent-days for outdoor wind comfort and indoor airflow. Noor's simplified cross-ventilation stays for v1.

### Staged order (after the current Radiance work)

1. **R1** radiation (now), **R2** daylight point-in-time, sky dome.
2. **E0** engine sidecar: bundled EnergyPlus/OpenStudio (and later URBANopt, OpenDSS) as Tauri sidecars with a Rust runner, progress and cancellation, about 8 agent-days.
3. **E1** Honeybee model + EnergyPlus core + validation.
4. **E2** HVAC, airflow and PV.
5. **E3** annual daylight, glare, baselines and parametrics.
6. **D1** Dragonfly buildings + UWG + multi-building energy.
7. **D2** URBANopt district energy + REopt.
8. **D3** district thermal and electrical systems.
9. **D4** CFD.

**Honest size, own code.** The table efforts assumed the SDK could be reused. Writing our own model builders, translators and result readers adds roughly 40–60 %. That puts E0–D3 at about **300–350 agent-days**: around **12–18 months with two agents**, on top of the remaining Ladybug items. Most of the physics is in the bundled engines, so accuracy is reachable. The pacing items are:
- the volume of model-building and translation code
- validation runs on the laptop

The main ways to go faster are more agents at once (cost) or narrowing what V2 must contain.

## 11. Audience and pro requirements (Irfan, 2026-12-08)

Noor is a professional tool for **students, academic researchers and practising architects**. Simple defaults stay first. Pro depth sits one click behind them, never in the way. These requirements apply to every V2 stage and are part of each milestone review and of the app-wide audit.

**Researchers: reproducibility**
- Every result carries its full inputs: model file hash, analysis settings, grid size, sky/weather source, climate data version (e.g. ERA5 2026.2), engine name + version (Radiance, EnergyPlus…), Noor version. Saved in the .noor file and printed on every export.
- Re-opening a project and re-running gives the same numbers (deterministic seeds; Radiance -ab/-ad etc. stored).
- Raw result export: per-point / per-hour values as CSV (and later HDF5/Parquet for large annual runs), with units and point coordinates, not only pictures.
- Methods page cites the source of every equation and default (paper, standard, clause) and lists the known limits.
- A published **validation report** (PDF in-app + in repo docs/validation/) comparing Noor against Ladybug/Honeybee/Dragonfly and, where they exist, standard test cases (ASHRAE 140 BESTEST for energy, CIE 171 for daylight). Updated per release, with the tolerances used.
- Climate data: bias-correction method, stations and licence shown; raw vs corrected switch for sensitivity studies.

**Architects: production use**
- Speed on real-size models: target an analysis-ready 500k-triangle model in under 10 s to import, sun hours on 100k cells in under 30 s on a mid laptop; progress + cancel on every long run; never freeze the UI.
- Robust import: Rhino 3DM (layers, blocks, units), IFC 2x3/4 (storeys, element types, Psets), Revit via IFC with a documented export setting, SketchUp via OBJ/DAE. Unit detection and a clear warning when the model looks wrong (scale, flipped normals, open shells).
- Report-ready exports: PDF sheet with title block, legend, north arrow, scale, settings box and data credits; PNG/JPEG at print DPI; CSV.
- Code-signed installer and app (needs a certificate; cost decision with Irfan), quiet auto-update, .noor files that open across versions.

**Minimum and target hardware (Irfan, 2026-12-08)**
- Minimum: Windows 10/11 64-bit, **16 GB RAM**, a GPU with WebGL 2 (any card from the last ~8 years), 5 GB free disk on any drive. Recommended: 32 GB, a discrete GPU, 8+ CPU cores.
- Noor runs fully on the user's computer: no internet needed for any calculation. The WebView2 component only draws the interface (the same way many desktop apps draw theirs); it is not a browser session.

**Native core stage (N1, after the large-model work)**
- Move model import (3DM via openNURBS, IFC via the web-ifc C++ core, OBJ/glTF/DAE), connectivity splitting, normal repair, BVH building and ray casting (sun hours, view, sky mask) into Rust in src-tauri, multi-threaded, so the WebView's per-process JS heap (about 4 GB) stops being a limit and all 16+ GB and all cores are usable. Candidate ray engine: Embree (Apache-2.0) or an own Rust BVH.
- The WebView keeps the UI and the WebGL viewport and receives meshes and results as binary buffers.
- The TypeScript versions stay as reference implementations: the Rust core must match them on the test models before it replaces them.
- A full native UI rewrite (no WebView at all) is not planned: it would cost months and change nothing the user can measure, because drawing is already on the GPU.
- Effort: about 15–25 agent-days.

**Standing rule: the app never freezes (Irfan, 2026-12-08)**
- Every task that can take more than about 0.2 s (import, splitting, BVH builds, sun hours, radiation, Radiance and EnergyPlus runs, exports, climate charts, file save/load) runs off the UI thread (Web Worker or Rust) or, where it must use the GPU, in small chunks that yield to the UI.
- Each shows a progress indicator: percent or stage with estimated time left when it can be measured, otherwise an animated working state with a stage label. Each has Cancel. The 3D view stays navigable during runs.
- This is an acceptance criterion in every milestone review and in the audit: a measured main-thread block over 100 ms during a run is a bug.
- How it is checked: `npx vitest run test/main-thread.test.ts` (no heavy call on the UI thread) and `node test/e2e/longtasks.mjs --profile` (measured long tasks per path, big models with `--models`); see PROGRESS.md "No UI freezes" for the latest table and what still blocks.

**Audit criteria (added to the independent audit)**
1. Accuracy vs Ladybug reference tables and published test cases.
2. Reproducibility: can a result be re-created from its saved file and export alone?
3. Robustness on large and messy real models.
4. Professional output quality (exports, legends, labels, Arabic).
5. Student clarity: defaults, plain-language help, no dead ends.
6. No frozen UI: progress, Cancel and a navigable view on every long task.

## 12. Materials: one shared material system (Irfan, 2026-12-08)

Goal: wherever a material changes a result, Noor uses the surface's real material, from one library, and says which one it used. Stage **M1**, built **before R2 daylight** (daylight is meaningless without reflectances).

**Where materials matter (and where they don't)**

| Analysis | Uses material? | How |
|---|---|---|
| Sun hours, shadows, sun path | Only glass (passes sun or not) | Geometry only; same as Ladybug |
| Incident radiation | Optional | Default = Ladybug-compatible (black sky, no reflections, context opaque). New option: "include reflections" via Radiance (rcontrib, -ab ≥ 1) using reflectances and glass transmittance |
| Daylight (DF, illuminance, annual, glare) | Essential | Radiance plastic/metal/glass/trans materials from reflectance, specularity, roughness, VT |
| Energy (EnergyPlus) | Essential | Constructions as layers (thickness, conductivity, density, specific heat, absorptance, emissivity); glazing by U-value, SHGC, VT |
| Surface temperature, MRT, comfort maps | Essential | Emissivity, absorptance, thermal mass |
| Solar/PV | Panel and ground albedo | Albedo + module data |

**Library**
- Every entry has optical properties (visible reflectance, specularity, roughness, solar absorptance, emissivity; for glass: visible transmittance VT, SHGC, U-value) and thermal properties (conductivity, density, specific heat), plus a source citation per value.
- Iraqi set first: fired brick (tabouk), concrete block, poured concrete, juss/gypsum plaster, cement plaster, limestone/marble (Mosul marble), stone cladding, wooden shanasheel screens (as a perforated layer with openness factor), mashrabiya, timber, steel, aluminium, typical single and double clear glazing, tinted and low-e glazing, roof build-ups (concrete slab + soil/bitumen/tiles), common ground covers (soil, sand, asphalt, grass, water).
- Sources to cite: ASHRAE Handbook Fundamentals (2021) ch. 26 and 33, CIBSE Guide A (2015), ISO 10456, the Iraqi thermal insulation code, the LBNL IGDB/WINDOW data for glazing, and the OpenStudio Standards data (BSD-licensed data, cited). Measured Iraqi values from published papers where available. No Honeybee code.
- Users can add their own materials and save them in the project or in a personal library.

**Accuracy rules (Irfan, 2026-12-08)**
- Every value has a primary source (standard, handbook table or peer-reviewed measurement) with table/page reference. No secondary blog or vendor values unless the product is named.
- Users see ONE value per property (Irfan: no ranges shown). Where sources disagree (e.g. ISO 10456 vs CIBSE Guide A vs ASHRAE), the value chosen is the one most representative of typical Iraqi construction (not a blind midpoint), with a written justification. The range and reasoning are kept in the library's source notes, shown only on the Methods page / source detail, never in normal UI or results.
- An independent Opus verification pass re-checks every number against its cited source and cross-checks between sources before the library ships; its discrepancy list is reported to Irfan.
- Properties in scope: optical (reflectance, specularity, roughness, solar absorptance, emissivity, VT, SHGC), thermal (conductivity, density, specific heat, U-value), and water-vapour resistance factor μ (ISO 10456) for later condensation/moisture checks. Thermal expansion is out of scope.

**Mapping**
- Auto-map on import by material name, layer name, IFC material (IfcMaterial / layer sets), colour and transparency; each object shows its material and how it was chosen (by name / by IFC / default).
- Per-object override by click (same Assign tool as roles and glass) and per-layer.
- Unmapped surfaces get a stated default (e.g. 35 % reflectance generic wall, as Honeybee), never silently.

**Reproducibility**
- Materials and every value used are saved in the .noor project and stamped on results and exports (CSV comments, PDF settings box), with the library version.

**Effort:** about 15–20 agent-days (library + citations ~6, mapping + UI ~6, Radiance/energy wiring and tests ~6).

## 13. Urban design track (Irfan, 2026-12-08)

Goal: Noor works as well for urban designers (streets, squares, blocks, districts) as for single buildings. Two parts: the existing analyses scaled to district size, and urban-specific analyses. Ordered by value for Iraqi practice, where summer heat stress outdoors is the dominant problem.

| # | Feature | What it gives an urban designer | Builds on | Effort (agent-days) |
|---|---|---|---|---|
| U1 | **Outdoor thermal comfort maps: UTCI (and PET) with shaded MRT** on a ground grid, hourly / typical summer day / hours-of-heat-stress | Where people can and cannot stand in July; effect of trees, arcades, canopies, street orientation | UTCI formula (done), radiation engine, MRT from sky view + surface temps (materials M1) | 12 |
| U2 | **Sky view factor + street canyon H/W and orientation** maps | Classic urban-climate indicators; night cooling potential | Ray engine (cheap) | 3 |
| U3 | **Trees and vegetation** (hidden in the app since 2026-12-18; trees saved in a project stay in the file): tree objects (crown shape, seasonal transmittance), palms, simple placement tool | Shade design; Iraq relies on palms and street trees | Glass-style transmittance in shadows/radiation/MRT | 6 |
| U4 | **Ground and paving albedo** from the material library; surface temperature of pavements (simplified energy balance) | Cool-pavement and material choices for squares | M1 materials, radiation | 5 |
| U5 | **Solar access / rights to light**: hours of sun on facades/windows/open spaces at a date; envelope that keeps a given access (solar envelope) | Planning rules, courtyard and alley design | Sun hours (done) | 6 |
| U6 | **Context import**: buildings and roads from OpenStreetMap; terrain from Copernicus DEM GLO-30 | Real surroundings in minutes, not hours of modelling | Online fetch on user request only | 8 |
| U7 | **Urban heat island**: own UWG-style model (Bueno et al. 2013/2014) producing an urban EPW from the rural ERA5 file | Realistic in-city air temperature for comfort and energy | Already planned as D1 item | (6, in D1) |
| U8 | **Pedestrian wind comfort**: stage 1 simplified (wind-rose based exposure, channelling/sheltering indicators by street orientation and H/W, Lawson criteria classes as estimates, clearly labelled); stage 2 CFD with OpenFOAM | Breeze in summer, dust/wind discomfort | Wind rose (done); CFD = D4 | 6 + (25, in D4) |
| U9 | **Rooftop and facade PV potential** per building/district | Energy planning | Radiation (done) + PV model (solar energy item) | 5 |
| U10 | **District-scale performance**: 1–5 km² sites, level-of-detail context, tiled grids, results per block/street | Make all of the above usable on real masterplans | Native core N1 | 8 |
| U11 | **Urban reports**: per-street / per-square summaries, comparison of design options side by side | Design reviews, competitions | Exports | 5 |

**Total new work ≈ 64 agent-days** (U7 and the CFD part of U8 are already counted in D1/D4). Proposed order: U2 → U5 → U1 → U3 → U4 → U6 → U10 → U9 → U8 stage 1 → U11, with U7 and CFD following the D-stages. U1 waits for materials M1 (surface temperatures).

**Added by Irfan (2026-12-08, 11:55-11:56), all in V2, to be researched before building** (research report extension first: methods, validation, standards, accuracy, engine/data licences):

| # | Feature | Candidate methods (to be confirmed by research) |
|---|---|---|
| U12 | Urban energy balance (SUEWS-style: radiation, sensible/latent/storage heat per surface) | SUEWS / LUMPS / OHM (Grimmond, Järvi); own implementation |
| U13 | Air pollution dispersion (traffic, point sources) | Gaussian plume / street-canyon models (OSPM-type) for screening; OpenFOAM for detailed |
| U14 | Seasonal shade timeline: animation through days/seasons, video export | Existing sun/shadow engine + frame export |
| U15 | Courtyard microclimate (air temperature, MRT, comfort inside courtyards) | Courtyard energy balance + MRT; validation vs Iraqi courtyard measurements |
| U16 | Water and evaporative cooling (fountains, pools, misting, wet surfaces) | Evaporation/psychrometric models; effect on air temperature and UTCI |
| U17 | Before/after design comparison (difference maps for any analysis) | Same grid, Δ maps, paired statistics |
| U18 | Noise mapping (road/traffic, façade levels) | CNOSSOS-EU (Directive 2015/996), ISO 9613-2 |
| U19 | Walkability and street-network analysis | Space syntax (integration, choice), network centrality, walk-shed/isochrones on OSM streets |
| U20 | Reflected solar glare and solar convergence from glazed/curved facades onto streets and neighbours | Specular ray tracing (Radiance), glare criteria for pedestrians/drivers |
| U21 | View analysis: what each window/space sees (sky, river, landmarks), view obstruction % | EN 17037 view criteria, view percent, isovists |
| U22 | Shaded walking routes: draw a route, hourly shade share and heat exposure along it, shadier alternatives | Sun/shade engine + UTCI/MRT + street network |

**Updated after the research report (2026-12-08, project files research/urban-analysis.md)**
- Build order: U2 → U5 → U3 → U4 → U1 → U6 → U10 → U9 → U7 → U8 (indicators, then CFD) → U11. Trees and ground surface temperature come before comfort maps, because MRT (driven by shade and hot ground) decides outdoor comfort in Iraqi summer.
- U1: compute ground and wall surface temperatures from the material library (Ladybug assumes ground = air temperature). UTCI uses the weather-file 10 m wind; PET once CFD gives local wind. Default map = heat-stress hours (UTCI ≥ 38 °C) and "cooler than open ground". Official UTCI/PET scales by default; local calibrations (e.g. Cairo) only in Advanced. Targets: UTCI ±0.05 °C vs Ladybug; MRT RMSE ≤ 4 °C vs SOLWEIG, ≤ 5 °C vs measurements.
- U4: always show surface temperature and felt (MRT) temperature together (reflective paving can cool the surface but heat pedestrians).
- U8 stage 1: exposure indicators only, no Lawson comfort classes without CFD.
- U7 (UHI): off by default, labelled indicative, ships only if it reproduces the Baghdad Mustansiriyah-vs-airport record (ERA5 may already include some urban warmth).
- U6: OSM building completeness in Middle-East cities is low (~12 % average); flatten DEM under OSM buildings (Copernicus DEM is a surface model with buildings).
- Uncertainty without ranges: a three-level confidence badge, rounding to known accuracy, one "most sensitive to" line, hatching on guessed inputs.
- PV: Baghdad soiling preset.

**Licences**
- **OpenStreetMap (ODbL 1.0):** analysis images, numbers and reports made using OSM data are "Produced Works": allowed commercially with the attribution "© OpenStreetMap contributors". Share-alike applies only if a modified *database* derived from OSM is distributed publicly (e.g. if Noor shipped a cleaned Iraqi building database). Plan: never bundle OSM data; fetch on the user's request (Overpass API or an extract service, respecting their usage policies), keep it in the user's project, and stamp the attribution on every view/export that shows it.
- **Copernicus DEM GLO-30:** free licence allowing commercial use and redistribution with attribution (verify the current licence text before shipping). SRTM is public domain as a fallback.
- **OpenFOAM (GPL-3):** running it as a separate, unmodified program that Noor launches and exchanges files with is generally treated as "mere aggregation", so Noor can stay closed. Caveats: ship its source offer and licence, don't link it into Noor, and get a lawyer's confirmation before selling. Already planned as D4.

**Decided (Irfan, 2026-12-08): OpenFOAM and OSM will be used**, on these conditions:
- OpenFOAM: separate executable only, launched by Noor and exchanging files; never linked or modified-and-hidden; GPL-3 text shipped; source code or a written offer provided; lawyer check before sale.
- OSM: "© OpenStreetMap contributors" shown in the UI wherever OSM data appears and on every export; fetched on demand per project; no OSM database shipped; the data source is behind one interface so it can switch from the public Overpass API (fair use, fine for development and early users) to a paid provider or Noor's own server later.
- Both are recorded in THIRD_PARTY_NOTICES.md when they ship.

**Frank notes**
- Simplified wind indicators are estimates, not a substitute for CFD or a wind tunnel; the UI will say so on every wind map.
- OSM coverage of Iraqi cities is uneven (heights often missing). Noor will fill missing heights from storeys or a default and show which buildings were guessed.

## 14. Architect tools added for V2 (Irfan, 2026-12-08)

To be researched (urban research part 2 covers them) before building.

| # | Feature | Method (to be confirmed) |
|---|---|---|
| A1 | (hidden in the app since 2026-12-18) Shading device designer: overhangs, fins, louvres, egg-crate, mashrabiya/shanasheel screens sized for cut-off dates or performance targets; export back to Rhino (3DM) and Revit (IFC) | Shading masks (Olgyay), shade-benefit analysis, parametric sizing |
| A2 | (hidden in the app since 2026-12-18) Overheating risk check | CIBSE TM52 (free-running) and TM59 (homes); needs hourly operative temperature from the energy engine (E-stages) |
| A3 | (hidden in the app since 2026-12-18) Green building compliance **pre-checks** (not certification) | LEED v4.1 EQ Daylight sDA/ASE per IES LM-83 (Radiance annual), quality views; EDGE energy/water/materials pre-estimates per its published methodology; Iraqi energy code envelope limits. Labelled clearly as pre-checks; trademarks used only descriptively, per each owner's rules |

Live links with Rhino and Revit: built on branch `feature/live-links` (not merged); design, install and test plan in `docs/live-link.md`.

## Totals and order

- **v1 additions from this list:** sky matrix and incident radiation (done 2026-12-08), view percent, sky mask, daylight factor, illuminance. About 11 agent-days left. All of these sit on the Radiance stage already in the queue.
- **v1.x (right after v1):** sky dome first, then solar energy, UTCI and the extra comfort indices, the remaining charts, and annual daylight. About 100 agent-days.
- **v2:** energy core, PET and spatial comfort, shade designer. About 75 agent-days.
- **v3:** detailed HVAC, airflow network, Dragonfly-type urban work.

At the current two-agent pace, full Ladybug parity plus energy is **about 6–9 months** of build. That is an estimate, not a promise. The Opus review per milestone and the Ladybug validation runs on the laptop are the main pacing items.
