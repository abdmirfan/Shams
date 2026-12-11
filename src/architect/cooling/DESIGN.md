# Traditional cooling (design, paused before implementation)

Status: design only. No code yet. Work stopped at the research step on request (project pause).
Owner: src/architect/cooling/**. One panel, "Traditional cooling" / "التبريد التقليدي".

## Panel

- Tab: **climate**. All three tools read only the project's weather file (host.services.weatherText(),
  else climateText(), else the built-in file, as booklet/module.ts does); none needs the 3D model.
  They answer the early question "which passive/low-energy cooling fits this site", which sits with
  the climate charts, not with the report outputs.
- AnalysisModule contract as booklet/overheating: isRunning() false (never reads the model),
  getSettings/applySettings (undefined = defaults, normalised), exportData null (no grid map;
  a CSV button instead), dispose terminates the worker.
- Hourly work (8760 wet-bulb bisections, ground model) runs in a worker (client.ts/worker.ts,
  copying booklet/client.ts: compute module imported by a name Vite does not follow, in-place
  fallback only where Worker is undefined).
- EN + AR strings with identical keys; numbers with their symbol units wrapped in LRI…PDI
  (powercut/format.ts iso()). Charts as SVG text from numbers only, colours from
  src/climate/charts/style.ts inkFor().
- Label: "Pre-design estimate". The detailed path is the EnergyPlus run (mode "hvac" with an
  evaporative system).

## 1. Evaporative cooler sizing (مبردة الهواء)

Inputs never copied from engines; all imported:
- Presets: `DEFAULT_HVAC_SYSTEMS` (src/energy/assemble.ts) filtered on
  `template === "evaporative-cooler"`: ids "evaporative-wood-wool" (ε 0.7) and
  "evaporative-honeycomb" (ε 0.8), 30 ACH, EN + AR names. Type `EvaporativeCooler` (src/energy/model.ts).
- From src/energy/hvac/evaporative.ts: `FAN_EFFICIENCY`, `FAN_PRESSURE_PA`, `PUMP_W_PER_M3S` (on main),
  and `padOutletTemp(dryBulbIn, wetBulbIn, effectiveness)`, `padWaterLitresPerHour(dryAirKgPerS, wIn, wOut)`,
  `BLOWDOWN_CONCENTRATION` (engines branch claude/project-thread-9imgcm at 2bf03e3, NOT on main
  10f8ad6 yet). **Request to engines:** merge those exports to main; this tool imports them and
  must not be built before they land (no local copy of the formulas or the blowdown ratio).

Method, per hour of the EPW:
1. Outdoor humidity ratio: `hourlyHumidityRatio` (src/climate/stats.ts, station pressure per hour).
2. Fan heat before the pad (blow-through, as the E+ unit): ΔT_fan = FAN_PRESSURE_PA / (ρ·c_p·FAN_EFFICIENCY)
   ≈ 0.09 K; W unchanged.
3. Wet-bulb at the pad inlet: `wetBulb(t, W, p)` (src/climate/psychro.ts, ASHRAE Fundamentals 2017
   ch. 1 eqs. 33/35, solved by bisection). No approximate formula needed.
4. Supply T_s = padOutletTemp(T_in, WBT_in, ε) = T_in − ε·(T_in − WBT_in).
5. Supply humidity: adiabatic pad, so W_s = wFromWetBulb(T_s, WBT_in, p) (same wet-bulb line).
6. Useful-hours criterion: Givoni 1992 §4.7.1 direct evaporative zone (WBT ≤ 24 °C, DBT ≤ 44 °C,
   W ≤ 17 g/kg), via `givoniZoneMask` (src/climate/givoni.ts, already cited and on the Methods page),
   counted only on hours that need cooling (outdoor DBT above the target).
   Second, engineering criterion reported beside it: the unit holds the target,
   T_s + Q/(ρ·c_p·V) ≤ T_target.
7. Airflow for a load: V = Q_sens / (ρ·c_p·(T_target − T_s)); room-size path uses the preset ACH
   (V = volume × ACH / 3600, as engines' E+ model). Runtime fraction r = min(1, needed/available),
   as the E+ unit cycles.
8. Water: padWaterLitresPerHour(ṁ_da, W_in, W_s) × r, summed per day, month and season.
9. Hours it cannot reach the target: T_s ≥ T_target, or required airflow above the unit's.

Caveats shown in the panel (from engines' runs): supply air cannot go below outdoor wet-bulb
(Baghdad afternoons about 30–32 °C supply); humid sites (Basra summer) build up room humidity,
their E+ run reached 91–93 % RH, and the presets have no RH shut-off.
Gain held at its peak every hour: overstates failure hours at night and in spring (stated).

## 2. Sardab ground cooling

Soil temperature T(z, t):
- When the EPW "GROUND TEMPERATURES" line has data (depth, conductivity, density, specific heat,
  12 monthly values per depth; usually 0.5/2/4 m), interpolate in depth and use it.
  The shipped Noor files (data/epw/2026.2d) have `GROUND TEMPERATURES,0`, so Baghdad uses the model.
- Otherwise Kusuda–Achenbach (1965), periodic conduction in a semi-infinite solid:
  T(z,t) = T̄ − A·exp(−z/d)·cos(2π/τ·(t − t₀) − z/d), d = √(α·τ/π), τ = 365 d,
  T̄, A, t₀ = annual mean, amplitude (half the range of monthly means) and day of the coldest month
  of the EPW dry-bulb (air used in place of surface temperature: stated limit).
  Sources read: EnergyPlus Engineering Reference, "Undisturbed ground temperature model: Kusuda"
  (bigladdersoftware.com/epx/docs/9-6/engineering-reference/undisturbed-ground-temperature-model-kusuda.html;
  its printed equation omits the depth phase lag); the depth lag z/d and damping depth from
  T. Oschner, *Rain or Shine*, §13.4 eqs. 13-4/13-5 (open.library.okstate.edu/rainorshine).
  Test value from that book: annual wave, α = 0.50×10⁻⁶ m²/s → d = 2.24 m.
- Soil diffusivity α = k/(ρ·c_p) from the materials library (src/materials/data.ts):
  "ground-soil-dry" (0.25 / 1450 / 800 → 2.2×10⁻⁷ m²/s), "ground-sand" (1.8×10⁻⁷),
  and the moist silty-clay soil properties of "grass" (1.5 / 1800 / 1670 → 5.0×10⁻⁷).
  **Request to materials owner:** a "ground-soil-moist" entry, so the moist case is not read off "grass".
- Sardab air: steady/periodic estimate = soil temperature at room mid-depth, plus a ventilation
  mixing term with outdoor air at a user ACH (heat balance on the room). Limits stated: no
  occupant/solar gains, no moisture, no wall-to-soil disturbance by the building itself.

Published measurements found (read):
- Lattieff et al. 2022, *Frontiers in Built Environment* 8:981946, Baghdad, sandy soil, average soil
  temperatures: January 0/1/2/3/4 m = 14.9/11.2/16.6/20.9/23.8 °C; June = 44.1/41.4/32.6/28.5/25.7 °C.
  Averaging basis and sensor depths not stated clearly: use as a band, not a fit.
- Kharrufa 2008, JAABE 7(2) 411-417, Iraq: a basement peaked around 35 °C for two weeks in summer
  (abstract only; the PDF could not be read).
- Moosavi & Vakilinezhad 2021, JHMTR 8(1) 1-11, Yazd: in one sardab July air 21–23 °C while outdoor
  swung 32–41 °C (text only; figures not readable).

## 3. Badgir (wind catcher), design only

Airflow must come from the analyses thread's src/ventilation/airflow.ts (not on main). Interface
to implement when it lands, no code before:

    interface BadgirInput { openingArea: number; height: number; orientationDeg: number; cd?: number }
    // airflowFor(input, windSpeed, windDir, tOut, tIn) -> m³/s, from src/ventilation/airflow.ts
    // then supply temperature = outdoor (dry tower) or evaporative (wet tower, reuse §1).

## Requests to main build

- Register the panel: one import + one entry in src/ui/analyses/index.ts (allowed to this thread).
- Methods page: add a "Traditional cooling" group from this module's methods strings.
- Tests live in test/architect-cooling*.test.ts (vitest include is test/**).

## Still to do (not started)

compute.ts, worker/client, panel, strings, tests (formulas vs hand values; presets follow engines;
Kusuda vs d = 2.24 m and an independent Python computation; panel contract), Baghdad numbers.
