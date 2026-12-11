# Natural (cross-) ventilation, simplified (design)

**Superseded by the code and the in-app Methods page (section "Natural ventilation").** This file is the
first design and is kept for its reasoning only. Where they differ, the code is right: the block is the
minimum-area rectangle around the rooms (not editable); each window is a large vertical opening
integrated over its height and the indoor pressure is found by regula falsi (not orifices and
bisection); single-sided rooms take max(pressure-model flow, 0.025·A·U); roof windows and skylights stay
shut; heights are measured from the ground level (set, or the top of the ground-contact faces, or the
lowest room point); rooms come from the app's room store.

Status: design, 2026-12-11. Owner: V2 analyses thread. Not EnergyPlus: a fast hourly airflow estimate for
every room with operable openings, for early design (which rooms cross-ventilate, how much, how often the
outdoor air is useful). EnergyPlus natural ventilation (engines thread, src/energy/idf.ts) stays the
detailed path; this tool uses the same opening rules so the two agree where they overlap.

## Inputs

- Rooms with operable openings: `EnergyRoom` / `EnergyAperture` (src/energy/model.ts, read only). Room
  making is not built yet (asked of the engines thread, 2026-12-11). Opening area = aperture area ×
  `openFraction` (default 0.5, as the engines thread). Doors between rooms: later (single zone per room first).
- Weather: the project's climate file (dry bulb, wind speed and direction at 10 m).
- Building: low-rise or high-rise and the plan's side ratio, found from the model's footprint (oriented
  bounding box of the analysis layers), shown and editable.

## Method

1. **Wind at the opening.** 10 m file wind brought to the opening height with the terrain's power law
   (EnergyPlus Site:HeightVariation defaults: met station exponent 0.14, boundary layer 270 m; site
   terrain city 0.33/460, suburbs 0.22/370, country 0.14/270, ocean 0.10/210), so it matches E+ AFN.
2. **Wind-pressure coefficient Cp** per façade: surface-averaged, from the wind's incidence angle on the
   façade's outward normal: low-rise Swami & Chandra (1988), high-rise and roofs Akins et al. (1979)
   tables, both as tabulated in the EnergyPlus Engineering Reference (AirflowNetwork, "surface average
   calculation", 30° steps, linear between). Sheltering by neighbours is not modelled (stated).
3. **Flow.** Single zone, every opening an orifice: q_i = C_d A_i sign(Δp_i) √(2|Δp_i|/ρ),
   Δp_i = ½ρ Cp_i U_i² − p_in − ρ_o g z_i (1 − T_o/T_i) (stack by the outdoor and indoor densities).
   The indoor pressure p_in is found by bisection so Σ q_i = 0 (mass balance); the room's flow is
   Σ max(q_i, 0). C_d 0.6 (E+ default for simple openings, CIBSE AM10). The indoor temperature is an
   input (default: outdoor + 2 K in occupied hours, the usual AM10 design assumption; stated).
   Single-sided rooms (all openings on one façade): the orifice model gives no wind flow there, so the
   CIBSE AM10 / BS 5925 single-sided correlations are used instead: wind 0.025 A U (Warren & Parkins),
   stack C_d (A/3) √(g h ΔT/T̄), the larger of the two.
4. **Results per room** (occupied hours, default 8:00–18:00, editable): air changes per hour (mean,
   median, 10th percentile), share of hours with at least a target ACH (default 5 ACH; editable), the
   hours when the outdoor air is useful for cooling (outdoor dry bulb between 20 °C and the adaptive
   upper limit of EN 16798-1 category II, taken from the running mean), and "cross-ventilated: yes/no"
   (openings on façades at least 90° apart, as the engines thread). Map: rooms coloured by the chosen
   metric. CSV: hourly flow per room.

## Validation (tests, right after the feature)

Done 2026-12-11, test/ventilation/airflow.test.ts:

1. Analytic: two equal openings, no stack: Q = C_d A U √(ΔCp/2) to 1e-6; two openings in series
   (effective area); stack through one tall opening = (C_d A/3)√(gHΔT/T) within 1 %; stack between two
   openings at two heights (exact); single-sided wind 0.025 A U.
2. EnergyPlus 24.2 AirflowNetwork, test/fixtures/eplus-afn (6 × 5 × 3 m room, 3 m² windows south and
   north, 1 m² east, SimpleOpening C_d 0.6, surface-average Cp, country terrain, Baghdad July):
   - Cp tables for side ratio 0.833 equal eplusout.eio to the printed two decimals.
   - Wind pressure on every opening within 3 % of E+'s external nodes, all 744 hours.
   - E+'s state at the end of each hour: on the 552 hours whose state solves E+'s own opening equations
     and mass balance, Noor's inflow is within 1.2 % (RMSE 0.7 % of the mean) and the room pressure
     within 0.1 Pa. Of the 192 others, Noor agrees within 3 % on 138; 51 are E+ states that
     contradict E+'s own pressures by over 10 % (e.g. 0.01 kg/s through 3 m² at 1.6 Pa); 3 don't
     balance mass.
   - Finding: E+ AFN hourly means are NOT a clean reference. With detailed output, the sub-hourly
     solver lands on such non-solutions in roughly one system time step in six (622 of 3368) (no warning, also with
     LinearInitializationMethod), which pulls some hourly mean flows down by up to 3×. Compare
     instantaneous states, never E+ hourly means.

## Limits to state on the Methods page

No neighbours' shelter (Cp of an isolated block), no internal partitions or doors between rooms (each
room alone), indoor temperature assumed not simulated, opening fraction assumed, air speed indoors not
derived (only flow and air changes).
