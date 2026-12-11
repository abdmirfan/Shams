# BESTEST: Noor's EnergyPlus path against ANSI/ASHRAE Standard 140-2023

The building thermal envelope and fabric load tests (Standard 140 Section 7, the "BESTEST" cases 600-995), built through Noor's own pipeline. Each case goes through these steps:
1. Box and glass geometry.
2. `makeRooms`.
3. `EnergyModel`.
4. `writeIdf`.
5. EnergyPlus 25.2, with the Denver TMY3 weather the standard uses.

The results are compared with the standard's acceptance limits and with the seven reference programs.

## How to run

```
tools/engines/bestest/run.sh <energyplus> <USA_CO_Denver.Intl.AP.725650_TMY3.epw> <work dir>
```
- The script writes the inputs (`NOOR_BESTEST_OUT`), runs every case, and writes `<work dir>/results.md`.
- It exits with 1 if any annual load is outside its acceptance limits.
- `npx vitest run test/energy-bestest.test.ts` checks the geometry and the written inputs without EnergyPlus.
- Weather: the TMY3 file is public domain (NREL). A copy ships with the Modelica Buildings Library at `Buildings/Resources/weatherdata/`.

## Sources

**Case inputs.** Standard 140-2023 Section 7, as encoded in the Modelica Buildings Library's validation models (`Buildings.ThermalZones.Detailed.Validation.BESTEST`, BSD-3). The standard's own files on data.ashrae.org are blocked from the build machine. Only values were taken from that library, no code.

**Reference results.** `reference.json`, from `Std140_TF_Results.xlsx` and Addendum b Tables A3-1 to A3-4, as listed in the same library's User's Guide. Three acceptance-limit rows there look mistyped, so they are flagged and not used:
- 660 heating;
- 900 cooling;
- 910 cooling.

Before release, check `reference.json` against the standard's own spreadsheet.

## How Noor builds the cases

**Geometry**
- The room is 8 × 6 × 2.7 m, made by `makeRooms` from a closed box.
- Windows are glass panes 5 cm outside the wall, placed on it by `makeRooms`.
- Shading is overhangs and fins, as shade objects.
- Volume, face areas, glass area and shade area are tested.

**Constructions and floor**
- Constructions are the standard's layers. Solar absorptance is 0.6 and long-wave absorptance 0.9 on both faces.
- Floor insulation is massless (new `noMass` layer, EnergyPlus `Material:NoMass`).
- The floor is raised over outside air, with no sun and no wind.

**Windows**
- Windows use the EnergyPlus simple glazing model, as every Noor window does.
- U, SHGC and VT are EnergyPlus's own Envelope Summary values for the standard's detailed glass layers:

| Glazing | U (W/m²K) | SHGC | VT |
|---|---|---|---|
| Glass 600 | 2.74 | 0.760 | 0.70 |
| Glass 660 | 1.38 | 0.438 | 0.39 |
| Glass 670 | 5.904 | 0.859 | 0.834 |

- The detailed layers themselves were also run for cases 600, 660 and 670. The tables are below.

**Loads and controls**
- Internal gains: 200 W, 60 % radiant (new `radiantFraction` on equipment).
- Infiltration: 0.414 ACH. EnergyPlus's exterior area includes the raised floor.
- Ideal loads with no limits. The sensible heating and cooling outputs are what the standard reports.

**Site**
- Terrain is "Country" (open flat site; new `terrain` option on `writeIdf`).

## Result (EnergyPlus 25.2, 2026-12-11)

**Acceptance and warnings**
- All 33 annual heating and cooling loads that have usable acceptance limits are inside them.
- The 3 rows with mistyped limits are close to the reference programs:
  - 660 heating: 3.52 MWh, programs 3.57-3.82.
  - 900 cooling: 2.76 MWh, programs 2.27-2.71.
  - 910 cooling: 1.54 MWh, programs 1.19-1.62.
- EnergyPlus reports 0 severe errors in every case. The 4-5 warnings per case are psychrometric warnings on Denver's dry, low-pressure air (they appear in the free-floating cases too).

**Against EnergyPlus's own Standard 140 result, as differences in Noor's results**
- Heating is 1-14 % lower; it is 23-27 % lower in 980/995, where the loads are small.
- Cooling is 1-13 % higher.
- Free-floating maximum temperatures are 2-7 °C higher.
- Noor is still inside the spread of the seven reference programs for most quantities.

**What drives the difference.** Each of these choices moves the results by 5-10 %. None is an error:
- terrain;
- outside convection model;
- inside convection model;
- simple or detailed glazing.

**Setback cases.** Peak heating in 640 and 940 is 23-39 % above the reference programs. Noor's ideal loads have no capacity limit, so the whole setback recovery falls in the 07:00-08:00 hour. The annual energy is not affected.

**Terrain**
- Noor's default terrain is "City", as in Honeybee.
- In the BESTEST box, "City" cuts the wind at the walls about 3×. It raises cooling by up to 10 % compared with "Country", and moves cooling out of the acceptance limits in 4 cases.
- Terrain must therefore be a site setting the user can see, not a fixed choice.

**Cases not run yet**
- 650/950: night ventilation fan. Noor has no plain scheduled ventilation fan yet.
- 960: sunspace (two zones).

## Results: Noor (simple glazing) against the reference

| Case | Quantity | Noor | Acceptance limits | In limits | Reference programs | In range | EnergyPlus ref | Noor - E+ |
| 600 | heat MWh | 4.032 | 3.75-4.98 | yes | 3.993-4.504 | yes | 4.324 | -0.292 (-6.8 %) |
| 600 | cool MWh | 6.288 | 5.00-6.83 | yes | 5.432-6.162 | no | 6.027 | +0.261 (+4.3 %) |
| 600 | peakHeat kW | 3.065 |  |  | 3.020-3.359 | yes | 3.204 | -0.139 (-4.3 %) |
| 600 | peakCool kW | 6.570 |  |  | 5.422-6.481 | no | 6.352 | +0.218 (+3.4 %) |
| 610 | heat MWh | 4.080 | 3.61-5.27 | yes | 4.066-4.592 | yes | 4.375 | -0.295 (-6.7 %) |
| 610 | cool MWh | 4.515 | 2.74-6.03 | yes | 4.117-4.812 | yes | 4.333 | +0.182 (+4.2 %) |
| 610 | peakHeat kW | 3.052 |  |  | 3.021-3.360 | yes | 3.192 | -0.140 (-4.4 %) |
| 610 | peakCool kW | 6.375 |  |  | 5.331-6.432 | yes | 6.135 | +0.240 (+3.9 %) |
| 620 | heat MWh | 4.160 | 3.67-5.38 | yes | 4.094-4.719 | yes | 4.485 | -0.325 (-7.2 %) |
| 620 | cool MWh | 4.250 | 2.76-5.19 | yes | 3.841-4.404 | yes | 4.060 | +0.190 (+4.7 %) |
| 620 | peakHeat kW | 3.092 |  |  | 3.038-3.385 | yes | 3.229 | -0.137 (-4.2 %) |
| 620 | peakCool kW | 4.788 |  |  | 3.955-4.797 | yes | 4.797 | -0.009 (-0.2 %) |
| 630 | heat MWh | 4.441 | 3.69-6.12 | yes | 4.356-5.139 | yes | 4.784 | -0.343 (-7.2 %) |
| 630 | cool MWh | 2.957 | 1.08-4.42 | yes | 2.573-3.318 | yes | 2.836 | +0.121 (+4.3 %) |
| 630 | peakHeat kW | 3.069 |  |  | 3.039-3.388 | yes | 3.207 | -0.138 (-4.3 %) |
| 630 | peakCool kW | 4.208 |  |  | 3.526-4.251 | yes | 4.212 | -0.004 (-0.1 %) |
| 640 | heat MWh | 2.624 | 1.58-3.76 | yes | 2.403-2.710 | yes | 2.662 | -0.038 (-1.4 %) |
| 640 | cool MWh | 6.086 | 4.44-6.86 | yes | 5.237-5.893 | no | 5.763 | +0.323 (+5.6 %) |
| 640 | peakHeat kW | 5.621 |  |  | 4.039-4.658 | no | 4.559 | +1.062 (+23.3 %) |
| 640 | peakCool kW | 6.533 |  |  | 5.365-6.429 | no | 6.297 | +0.236 (+3.8 %) |
| 660 | heat MWh | 3.516 | 2.68-4.82 (doubtful) |  | 3.574-3.821 | no | 3.707 | -0.191 (-5.2 %) |
| 660 | cool MWh | 3.423 | 1.91-4.33 | yes | 2.966-3.340 | no | 3.232 | +0.191 (+5.9 %) |
| 660 | peakHeat kW | 2.706 |  |  | 2.620-2.955 | yes | 2.831 | -0.125 (-4.4 %) |
| 660 | peakCool kW | 3.872 |  |  | 3.343-3.933 | yes | 3.770 | +0.102 (+2.7 %) |
| 670 | heat MWh | 5.355 | 4.00-7.96 | yes | 5.300-6.476 | yes | 5.616 | -0.261 (-4.6 %) |
| 670 | cool MWh | 6.846 | 5.05-7.67 | yes | 5.954-6.623 | no | 6.623 | +0.223 (+3.4 %) |
| 670 | peakHeat kW | 3.725 |  |  | 3.655-4.295 | yes | 3.854 | -0.129 (-3.4 %) |
| 670 | peakCool kW | 7.011 |  |  | 5.839-6.925 | no | 6.806 | +0.205 (+3.0 %) |
| 680 | heat MWh | 1.907 | 1.21-3.08 | yes | 1.732-2.286 | yes | 2.180 | -0.273 (-12.5 %) |
| 680 | cool MWh | 6.744 | 5.13-7.70 | yes | 5.932-6.529 | no | 6.444 | +0.300 (+4.7 %) |
| 680 | peakHeat kW | 1.928 |  |  | 1.778-2.126 | yes | 2.052 | -0.124 (-6.1 %) |
| 680 | peakCool kW | 6.996 |  |  | 5.761-7.051 | yes | 6.770 | +0.226 (+3.3 %) |
| 685 | heat MWh | 4.524 | 4.08-5.75 | yes | 4.532-5.042 | no | 4.877 | -0.353 (-7.2 %) |
| 685 | cool MWh | 9.216 | 7.70-10.14 | yes | 8.238-9.130 | no | 9.119 | +0.097 (+1.1 %) |
| 685 | peakHeat kW | 3.076 |  |  | 3.032-3.374 | yes | 3.223 | -0.147 (-4.6 %) |
| 685 | peakCool kW | 7.259 |  |  | 6.071-7.159 | no | 7.107 | +0.152 (+2.1 %) |
| 695 | heat MWh | 2.476 | 1.70-3.81 | yes | 2.385-2.892 | yes | 2.802 | -0.326 (-11.6 %) |
| 695 | cool MWh | 9.285 | 7.49-10.58 | yes | 8.386-9.172 | no | 9.172 | +0.113 (+1.2 %) |
| 695 | peakHeat kW | 1.925 |  |  | 1.795-2.138 | yes | 2.072 | -0.147 (-7.1 %) |
| 695 | peakCool kW | 7.495 |  |  | 6.232-7.541 | yes | 7.334 | +0.161 (+2.2 %) |
| 900 | heat MWh | 1.428 | 1.04-2.28 | yes | 1.379-1.814 | yes | 1.664 | -0.236 (-14.2 %) |
| 900 | cool MWh | 2.757 | 2.35-2.60 (doubtful) |  | 2.267-2.714 | no | 2.489 | +0.268 (+10.8 %) |
| 900 | peakHeat kW | 2.563 |  |  | 2.443-2.778 | yes | 2.687 | -0.124 (-4.6 %) |
| 900 | peakCool kW | 3.460 |  |  | 2.556-3.376 | no | 3.040 | +0.420 (+13.8 %) |
| 910 | heat MWh | 1.696 | 1.56-2.30 | yes | 1.648-2.163 | yes | 1.956 | -0.260 (-13.3 %) |
| 910 | cool MWh | 1.543 | 0.86-2.00 (doubtful) |  | 1.191-1.615 | yes | 1.383 | +0.160 (+11.5 %) |
| 910 | peakHeat kW | 2.578 |  |  | 2.469-2.799 | yes | 2.699 | -0.121 (-4.5 %) |
| 910 | peakCool kW | 2.739 |  |  | 2.081-2.722 | no | 2.222 | +0.517 (+23.2 %) |
| 920 | heat MWh | 2.998 | 2.55-4.20 | yes | 2.956-3.607 | yes | 3.337 | -0.339 (-10.2 %) |
| 920 | cool MWh | 2.898 | 2.43-3.08 | yes | 2.549-3.128 | yes | 2.731 | +0.167 (+6.1 %) |
| 920 | peakHeat kW | 2.643 |  |  | 2.512-2.895 | yes | 2.770 | -0.127 (-4.6 %) |
| 920 | peakCool kW | 3.239 |  |  | 2.710-3.481 | yes | 3.260 | -0.021 (-0.7 %) |
| 930 | heat MWh | 3.645 | 2.75-5.35 | yes | 3.524-4.384 | yes | 3.994 | -0.349 (-8.7 %) |
| 930 | cool MWh | 2.039 | 1.24-2.64 | yes | 1.654-2.174 | yes | 1.919 | +0.120 (+6.3 %) |
| 930 | peakHeat kW | 2.658 |  |  | 2.537-2.968 | yes | 2.785 | -0.127 (-4.6 %) |
| 930 | peakCool kW | 2.754 |  |  | 2.335-3.052 | yes | 2.782 | -0.028 (-1.0 %) |
| 940 | heat MWh | 0.985 | 0.22-1.91 | yes | 0.863-1.389 | yes | 1.067 | -0.082 (-7.7 %) |
| 940 | cool MWh | 2.696 | 2.24-3.14 | yes | 2.203-2.613 | no | 2.424 | +0.272 (+11.2 %) |
| 940 | peakHeat kW | 4.365 |  |  | 3.052-4.566 | yes | 3.143 | +1.222 (+38.9 %) |
| 940 | peakCool kW | 3.460 |  |  | 2.556-3.376 | no | 3.040 | +0.420 (+13.8 %) |
| 980 | heat MWh | 0.301 | -0.61-1.28 | yes | 0.246-0.720 | yes | 0.411 | -0.110 (-26.7 %) |
| 980 | cool MWh | 4.186 | 3.52-4.49 | yes | 3.418-3.995 | no | 3.712 | +0.474 (+12.8 %) |
| 980 | peakHeat kW | 1.389 |  |  | 1.254-1.693 | yes | 1.538 | -0.149 (-9.7 %) |
| 980 | peakCool kW | 3.657 |  |  | 2.930-3.668 | yes | 3.450 | +0.207 (+6.0 %) |
| 985 | heat MWh | 2.061 | 1.68-3.09 | yes | 2.120-2.801 | no | 2.369 | -0.308 (-13.0 %) |
| 985 | cool MWh | 6.476 | 5.95-7.26 | yes | 5.880-7.273 | yes | 6.359 | +0.117 (+1.8 %) |
| 985 | peakHeat kW | 2.562 |  |  | 2.452-2.785 | yes | 2.695 | -0.133 (-4.9 %) |
| 985 | peakCool kW | 4.234 |  |  | 3.208-4.225 | no | 3.915 | +0.319 (+8.1 %) |
| 995 | heat MWh | 0.779 | -0.15-2.02 | yes | 0.755-1.330 | yes | 1.006 | -0.227 (-22.6 %) |
| 995 | cool MWh | 7.394 | 6.58-8.41 | yes | 6.771-7.482 | yes | 7.203 | +0.191 (+2.7 %) |
| 995 | peakHeat kW | 1.488 |  |  | 1.370-1.711 | yes | 1.622 | -0.134 (-8.3 %) |
| 995 | peakCool kW | 4.292 |  |  | 3.315-4.224 | no | 4.177 | +0.115 (+2.8 %) |
| 600FF | minT °C | -12.395 |  |  | -13.800--9.900 | yes | -12.600 | +0.20 |
| 600FF | maxT °C | 68.946 |  |  | 62.400-68.400 | no | 63.800 | +5.15 |
| 600FF | meanT °C | 26.006 |  |  | 24.300-26.100 | yes |  |  |
| 680FF | minT °C | -6.435 |  |  | -8.100--5.700 | yes | -7.100 | +0.66 |
| 680FF | maxT °C | 77.348 |  |  | 69.200-78.500 | yes | 70.100 | +7.25 |
| 680FF | meanT °C | 33.144 |  |  | 30.200-33.300 | yes |  |  |
| 900FF | minT °C | 1.806 |  |  | 0.600-2.200 | yes | 1.200 | +0.61 |
| 900FF | maxT °C | 46.210 |  |  | 43.300-46.000 | no | 44.300 | +1.91 |
| 900FF | meanT °C | 26.103 |  |  | 24.500-25.700 | no |  |  |
| 980FF | minT °C | 11.580 |  |  | 7.300-12.500 | yes | 9.900 | +1.68 |
| 980FF | maxT °C | 52.996 |  |  | 48.500-52.800 | no | 49.600 | +3.40 |
| 980FF | meanT °C | 33.172 |  |  | 30.500-33.300 | yes |  |  |

## Detailed glazing layers (the same cases with WindowMaterial:Glazing instead of simple glazing)

| Case | Quantity | Noor | Acceptance limits | In limits | Reference programs | In range | EnergyPlus ref | Noor - E+ |
| 600 | heat MWh | 4.032 | 3.75-4.98 | yes | 3.993-4.504 | yes | 4.324 | -0.292 (-6.8 %) |
| 600-detailed | heat MWh | 4.513 | 3.75-4.98 | yes | 3.993-4.504 | no | 4.324 | +0.189 (+4.4 %) |
| 600-detailed | cool MWh | 6.644 | 5.00-6.83 | yes | 5.432-6.162 | no | 6.027 | +0.617 (+10.2 %) |
| 600-detailed | peakHeat kW | 3.332 |  |  | 3.020-3.359 | yes | 3.204 | +0.128 (+4.0 %) |
| 600-detailed | peakCool kW | 6.817 |  |  | 5.422-6.481 | no | 6.352 | +0.465 (+7.3 %) |
| 660-detailed | heat MWh | 3.959 | 2.68-4.82 (doubtful) |  | 3.574-3.821 | no | 3.707 | +0.252 (+6.8 %) |
| 660-detailed | cool MWh | 3.744 | 1.91-4.33 | yes | 2.966-3.340 | no | 3.232 | +0.512 (+15.8 %) |
| 660-detailed | peakHeat kW | 2.977 |  |  | 2.620-2.955 | no | 2.831 | +0.146 (+5.1 %) |
| 660-detailed | peakCool kW | 4.087 |  |  | 3.343-3.933 | no | 3.770 | +0.317 (+8.4 %) |
| 670-detailed | heat MWh | 5.575 | 4.00-7.96 | yes | 5.300-6.476 | yes | 5.616 | -0.041 (-0.7 %) |
| 670-detailed | cool MWh | 7.349 | 5.05-7.67 | yes | 5.954-6.623 | no | 6.623 | +0.726 (+11.0 %) |
| 670-detailed | peakHeat kW | 3.911 |  |  | 3.655-4.295 | yes | 3.854 | +0.057 (+1.5 %) |
| 670-detailed | peakCool kW | 7.350 |  |  | 5.839-6.925 | no | 6.806 | +0.544 (+8.0 %) |
