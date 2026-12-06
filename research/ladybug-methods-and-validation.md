# Shams: how Ladybug Tools calculates, and how Shams matches it

Date: 2026-12-06. Status: research only, no app code written.

**Licence decision (Irfan, 2026-12-06, final): Shams is written independently. No Ladybug code is copied or ported, so Shams is not bound by AGPL.** The installed Ladybug is used only as a black box: it is run to produce reference numbers, and its documentation is read. Version tested: ladybug-core 0.44.36, ladybug-comfort 0.18.104, ladybug-radiance 0.2.11.

**Revision 2 (same day):** the three unconfirmed points are now settled by running the installed copy, and reference tables are saved in `research/ladybug-reference/` (also at `D:\Shams\research\ladybug-reference`). See section 2a.

How to read the confidence marks:
- **[doc]** read today in Ladybug's published documentation or forum.
- **[known]** from the published paper or standard, and my prior knowledge of Ladybug. Reliable but not re-read today.
- **[tested]** confirmed on 2026-12-06 by running the Ladybug installed on the laptop, or by reading the documentation text built into it.

---

## 1. The frank summary

1. **Ladybug is not one algorithm.** It is a thin Python layer over published methods (NOAA sun position, Perez sky, ASHRAE psychrometrics, Fanger PMV, UTCI polynomial) plus two outside engines: **Rhino** for ray intersection and **Radiance** (`gendaymtx`) for the sky. Shams has neither engine in a browser, so those two parts must be written fresh whatever the licence.
2. **"As accurate as Ladybug" is achievable for everything in v1 and v2.** Sun position, sun hours, psychrometrics, comfort models and wind rose are closed-form maths. Shams can match Ladybug to rounding error. Radiation maps can match to roughly 1 to 2 percent on unobstructed surfaces.
3. **Matching Ladybug is not the same as being right.** Ladybug's own radiation study ignores reflected sunlight, treats the sun as a point, and smears the sun across sky patches about 12 degrees wide. Shams should offer a Ladybug-compatible mode for validation and can do better on direct sun at no extra cost (section 4.4).
4. **The weather file will dominate the error, not the maths.** ERA5-derived radiation for Iraq can differ from ground measurement by 5 to 15 percent, mostly because of dust. No algorithm work removes that. This is the weakest link in the accuracy claim and the app should say so.
5. **Licence.** Every method below has a public primary source, so Shams is written without Ladybug code and stays free to license any way.
6. **Proof it works.** I wrote the NOAA sun position from NOAA's published equations alone and compared it with the installed Ladybug at 2,880 times across five Iraqi cities. Largest difference: 0.0017° in altitude and 0.0023° in azimuth. An independent implementation matches Ladybug.

---

## 2. Method map

| Shams analysis | What Ladybug uses | Primary source to implement from | Needs outside engine in Ladybug? |
|---|---|---|---|
| Sun position, sun path | NOAA solar calculator equations (after Meeus) [doc] | NOAA GML "Solar Calculation Details"; Meeus, *Astronomical Algorithms* (1998) | No |
| Shadows, direct sun hours | One ray per sun vector per grid point, hit or miss [doc] | Möller and Trumbore (1997) ray-triangle test; any BVH text | Rhino ray intersection |
| Radiation map | Cumulative sky matrix from Radiance `gendaymtx`, 145 or 577 patches, times a visibility-and-cosine matrix [doc] | Perez et al. (1990, 1993); Tregenza (1987); Bourgeois, Reinhart, Ward (2008); Robinson and Stone (2004) | Radiance and Rhino |
| Shading design (overhang, fins, screens) | Same ray engine, plus shade-benefit and shading-mask tools | Olgyay and Olgyay (1957); Szokolay (2008) shadow angles | Rhino |
| Clear-sky radiation (no EPW) | ASHRAE clear sky and ASHRAE revised "tau" model [doc] | Threlkeld and Jordan (1958); ASHRAE Handbook Fundamentals 2017 ch. 14 | No |
| Psychrometric chart | ASHRAE formulations, in the PsychroLib style [tested] | ASHRAE Handbook Fundamentals 2017 ch. 1; Meyer and Thevenard (2019) | No |
| Comfort polygons | PMV polygon plus physics-based passive strategy polygons [doc] | Fanger (1970); ASHRAE 55; Givoni (1969, 1992); Milne and Givoni (1979) | No |
| Adaptive comfort | ASHRAE 55 and EN adaptive models [known] | de Dear and Brager (1998); ASHRAE 55-2017/2020; EN 16798-1:2019 | No |
| Outdoor comfort | UTCI polynomial [doc] | Bröde et al. (2009, 2012) | No |
| Wind rose | Direction binning of EPW wind data [doc] | EPW format definition; ASHRAE Fundamentals ch. 24 for height correction | No |

---

## 2a. What running the installed Ladybug confirmed

| Question | Finding [tested] |
|---|---|
| Is refraction added to sun altitude? | Yes, NOAA's piecewise correction. With it, my independent NOAA code matches Ladybug to 0.0017°. Without it, the gap is up to 0.57° near the horizon. |
| Default year | Non-leap year. Daylight saving is optional and off by default. Time zone may be fractional; if omitted, Ladybug uses solar time from longitude. |
| Sunrise and sunset | Default "depression" is 0.5334° (sun's disc just clear of the horizon, no refraction). 0.833° gives the usual NOAA apparent sunrise. Results are rounded to the minute. Baghdad, 21 June, 0.833°: rise 04:54, noon 12:04, set 19:15. |
| Hour convention for radiation | Confirmed. The weather table handed to the sky generator stamps each hour at its midpoint (0.5, 1.5, ... 23.5). |
| How the sky generator is called | Twice per study: once for sun only and once for diffuse sky only, both in solar-radiation units and summed over the period, at density 1 (145 patches) or 2 (577). Direct and diffuse stay separate. |
| Psychrometric formulas | ASHRAE Handbook Fundamentals 2017 ch. 1: equations 5 and 6 (saturation pressure), 20 (humidity ratio), 30 (enthalpy), 33 and 35 (wet bulb), 36. Credited to PsychroLib (Meyer et al. 2019). Faster approximate dew-point and wet-bulb variants exist (Sullivan and Sanders, NOAA) but are not the default. |
| PMV | Fanger (1970) with the Pierce SET model (Nishi and Gagge 1977) for air speed above 0.1 m/s, per ASHRAE 55-2017 and the CBE tool. ISO 7730 case (22 °C, 0.1 m/s, 60 %, 1.2 met, 0.5 clo) returns PMV −0.752, PPD 16.9 %, matching the standard's −0.75 and 17 %. |
| UTCI | Bröde et al. (2009) polynomial. Default category limits: −40, −27, −13, 0, 9, 26, 28, 32, 38, 46 °C. Note 26 to 28 °C is labelled "slight heat stress", a Ladybug addition to the standard UTCI scale. |
| Adaptive comfort | ASHRAE 55: ±2.5 °C at 90 %, ±3.5 °C at 80 %; limits 10 to 33.5 °C. EN: limits 10 to 30 °C; running mean with alpha 0.8. Sources cited: de Dear and Brager (2002), Nicol and McCartney SCATs (2001), CIBSE Guide A. Ladybug only warns when out of range, it still returns a value. |
| Clear-sky and split models | ASHRAE clear sky (2005 Handbook ch. 31), revised tau model (2009 Handbook, optional 2017 form), DISC (Maxwell 1987), DIRINT (Perez et al. 1992), Zhang-Huang (2002), Kasten-Young air mass, Spencer extraterrestrial radiation with solar constant 1366.1 W/m², sky infrared by Clark and Allen (1978). |
| Passive strategy polygons | Night flush default: daily peak up to 12 °C above the comfort range. Fans 1.0 m/s. Internal heat balance point 12.8 °C. Passive solar depends on a computed temperature rise. |
| Wind rose | The library default is 8 directions; the Grasshopper component default is 36. |
| Sky patches | 145 and 577 patch centre directions and weights exported to the reference folder. Patch 0 points north, 6° above the horizon (Tregenza). |

Spot values from the installed copy, for quick checks:
- Baghdad, 21 June, 12:00 clock time: altitude 80.0763°, azimuth 174.2013°.
- Baghdad, 21 December, 12:00: altitude 33.2744°, azimuth 179.8185°.
- Baghdad, 21 March, 12:00: altitude 56.9896°, azimuth 175.5648°.
- Baghdad, 21 June, 05:00: altitude 0.7882° (0.354° before refraction), azimuth 61.8443°.
- 25 °C, 50 % RH, 101 325 Pa: saturation pressure 3169.216 Pa, humidity ratio 0.0098810, enthalpy 50.322 kJ/kg, dew point 13.864 °C, wet bulb 17.909 °C.
- UTCI at 45 °C air, 75 °C radiant, 1 m/s, 15 % RH: 52.19 °C.

**Not yet tested:** the cumulative sky values and the radiation and sun-hours studies. The sky generator is a Windows program and the ray casting needs Rhino, so these need a run on the laptop itself (tests R2 to R4, H2, H3) once a Baghdad EPW is chosen.

---

## 3. Sun position and sun path

**What Ladybug does**
- Uses the NOAA solar calculator equations, which are a simplified form of Meeus. [doc]
- Default year is a non-leap year (2017 per the developers), or 2016 when a leap year is requested. [doc, tested]
- A Ladybug developer states the NOAA method is accurate to about 0.008 degrees or two minutes of time, and that this is smaller than the year-to-year drift of the sun, so a higher-precision method such as NREL SPA adds nothing for typical-year work. [doc]
- Adds an atmospheric refraction correction to altitude, using NOAA's piecewise formula by altitude band. [tested]
- North is rotated by a user angle, counter-clockwise from the +Y axis. [doc]
- Supports solar time or clock time, and daylight saving periods (off by default). [tested]

**The calculation chain (all in NOAA's public documents)**
1. Julian day and Julian century from date, time and time zone.
2. Geometric mean longitude and mean anomaly of the sun; eccentricity of Earth's orbit.
3. Equation of centre, giving true longitude, then apparent longitude.
4. Mean obliquity of the ecliptic, corrected for nutation.
5. Solar declination and equation of time.
6. True solar time from clock time, longitude, time zone and equation of time; then hour angle.
7. Zenith and azimuth from latitude, declination and hour angle.
8. Refraction correction to give apparent altitude.
9. Sunrise and sunset use a zenith of 90.833 degrees (sun radius plus standard refraction).

**Published accuracy**
- NOAA: sunrise and sunset within about one minute between latitudes ±72 degrees; valid for years 1901 to 2099 in spreadsheet form.
- NREL SPA (Reda and Andreas 2004) is ±0.0003 degrees. Not needed for Shams. It could be an optional "high precision" switch later.

**Decisions for Shams**
- Implement NOAA. Fix the same default year as Ladybug (2017) for typical-year studies so outputs match.
- Iraq is UTC+3 with no daylight saving since 2008. Store the time zone from the EPW header, never from the device clock.
- **Pitfall that causes most mismatches:** EPW radiation for "hour 12" is the total from 11:00 to 12:00. The sun position paired with it must be taken at 11:30. Ladybug and `gendaymtx` do this. For the sun-path diagram and shadows at a clock time, use the exact instant instead.

---

## 4. Radiation maps (incident radiation)

### 4.1 What Ladybug does [doc]
1. **Builds a cumulative sky.** Radiance's `gendaymtx` reads hourly direct-normal and diffuse-horizontal radiation and produces, for every hour, the radiance of each sky patch. Ladybug sums the selected hours into one value per patch in kWh/m², keeping direct and diffuse separate.
2. **Sky subdivision.** Default is the Tregenza sky with 145 patches (rows of 30, 30, 24, 24, 18, 12, 6 and 1 at the zenith, each row 12 degrees high). The high-density option is the Reinhart sky with 577 patches (each Tregenza patch split in four).
3. **Ground.** A mirror set of patches below the horizon forms an emissive ground, with brightness set by ground reflectance (default 0.2). Adding real ground geometry blocks it.
4. **Intersection matrix.** From each sensor point, moved 10 cm off the surface, one ray goes to the centre of every patch. The stored value is zero if blocked, otherwise the cosine of the angle between the ray and the surface normal.
5. **Result.** Radiation at a point is the sum over patches of patch energy times its matrix value. Total is that times face area.
6. **Stated limits.** No reflections of solar energy at all. Geometry is opaque. Ray tests use Rhino and get slow on big models.

### 4.2 The sky model inside gendaymtx [known]
- Perez all-weather sky (Perez, Seals and Michalsky 1993). Each hour's sky is described by sky clearness (epsilon) and sky brightness (delta), computed from direct-normal and diffuse-horizontal irradiance, solar zenith and relative air mass (Kasten and Young 1989).
- Five coefficients, chosen from a table of eight clearness bins, shape the luminance distribution: horizon brightening, circumsolar region and so on.
- The distribution is normalised so its integral over the sky equals the measured diffuse horizontal value. This is why an unobstructed horizontal sensor reproduces the weather file.
- The direct sun is not kept as a point. Its energy is shared among the nearest few patches around the true sun position.

### 4.3 Known accuracy
- Unobstructed surfaces: annual totals agree with the weather file to within about 1 percent, because of the normalisation.
- Shaded surfaces: a Tregenza patch is about 12 degrees wide and the sun is 0.53 degrees. Shadow edges are therefore blurred, and a small shade can be wrongly counted as fully blocking or fully missing the sun. Errors of 5 to 15 percent at single points near shadow edges are normal. The Reinhart sky roughly halves this. (Robinson and Stone 2004; Bourgeois, Reinhart and Ward 2008.)
- Perez against measured tilted-surface irradiance: typically 5 to 10 percent RMS for hourly values, lower for annual totals.
- No inter-reflection: in a deep courtyard or narrow alley with light walls this can under-predict by 10 to 30 percent. That matters for Iraqi courtyard houses and must be stated in the app.

### 4.4 Decision for Shams
- **Mode A, "Ladybug-compatible":** Perez sky onto 145 or 577 patches, direct sun shared into patches, ground hemisphere, 10 cm offset, cosine weighting. Used for validation, and as the default until validated.
- **Mode B, "exact sun":** diffuse part as in Mode A, but direct radiation uses the true hourly sun vectors that Shams already traces for sun hours. Sharper shadows, same cost. This is the same idea as Radiance's two-phase method with direct sun coefficients. Results will differ from Ladybug near shadow edges, in the more accurate direction.
- Ray casting: triangle meshes with a bounding volume hierarchy. Do not use Three.js shadow maps for numbers. They are for display only.
- Reflections stay out of v1 and v2. Say so on the results page.

---

## 5. Direct sun hours and shadows

**What Ladybug does [doc]**
- Takes sun vectors from the sun path for the chosen period, one per timestep, only when the sun is above the horizon.
- From each grid point, moved 10 cm along the normal, casts one ray toward each sun vector. A hit on any geometry means shaded.
- Hours of sun equals visible vectors divided by timesteps per hour.
- The sun is a point, not a disc. No atmosphere, no cloud. This is a geometry result, not a weather result.

**Accuracy**
- The only error is time sampling. At one sample per hour a point can be wrong by up to half an hour at each shadow crossing. At four per hour it is about 7 minutes. Ladybug defaults to one. Shams should default to four and allow one for like-for-like checks.
- Grid size sets spatial resolution. Ladybug requires the user to give it. Sensible Shams defaults: 0.5 m for a site, 0.25 m for a facade, 0.1 m for a window or screen.

**Shadows on screen**
- Shadow outlines at a moment are exact projections of geometry along the sun vector. Any shadow drawn with the real-time renderer must be labelled as illustration. Numbers always come from the ray caster.

---

## 6. Shading design

- **Shadow angles (Olgyay; Szokolay).** Vertical shadow angle (profile angle) sizes horizontal overhangs: tan(VSA) = tan(altitude) / cos(azimuth difference between sun and wall normal). Horizontal shadow angle sizes vertical fins and is the azimuth difference itself. Overhang depth = window height / tan(VSA) at the design cut-off time.
- **Shading mask.** The overhang and fins are drawn onto the sun-path diagram as the region of sky they block. This is the classic Olgyay method and is exact geometry.
- **Screens (mashrabiya, brise-soleil).** No closed formula. Use the ray caster on the real geometry and report percent of window sunlit per hour, and radiation reduction.
- **When to shade.** Ladybug's "benefit" sky marks each hour as helpful or harmful by outdoor temperature against a balance temperature (default 15 °C with a ±2 °C neutral band) [doc]. Shams can use the same rule. For Baghdad, harmful hours will dominate from April to October.

---

## 7. Psychrometrics and the comfort chart

### 7.1 Moist-air properties
Ladybug's current module follows the ASHRAE Handbook of Fundamentals 2017, chapter 1, in the form published openly as PsychroLib (Meyer and Thevenard 2019). [tested] An old 2018 web page shows earlier, simpler formulas; the installed version does not use them by default.

Implement from ASHRAE 2017 ch. 1:
- Saturation vapour pressure over ice and over water: the Hyland and Wexler (1983) forms, ASHRAE equations 5 and 6.
- Humidity ratio W = 0.621945 × pw / (p − pw).
- Moist-air enthalpy h = 1.006 t + W (2501 + 1.86 t), kJ/kg dry air.
- Dew point: invert the saturation curve (iterative), or ASHRAE equations 37 and 38.
- Wet bulb: iterate on the ASHRAE energy balance (equations 33 and 35).
- Specific volume v = 0.287042 (t + 273.15)(1 + 1.607858 W) / p, with p in kPa.
- Pressure: default 101 325 Pa; Ladybug recommends the EPW station pressure at altitude [doc]. Baghdad is about 34 m, so the effect is under 0.5 percent. For Sulaymaniyah (about 850 m) it is about 10 percent on humidity ratio and must not be skipped.

### 7.2 Comfort region and passive strategy polygons
**What Ladybug does [doc]**
- The comfort polygon is the set of temperature and humidity points where Fanger PMV gives no more than 10 percent dissatisfied. Defaults: 1.1 met, 0.7 clo, air speed 0.1 m/s, radiant temperature equal to air temperature.
- Strategy polygons are computed from simple physics, not copied from a hand-drawn chart: evaporative cooling; thermal mass with night flush (daily peak up to 12 °C above the comfort range by default); occupant fans (1.0 m/s); capture of internal heat (balance temperature 12.8 °C); passive solar heating (50 W/m² of sun per °C, 8 hour time constant).

**The classical alternative**
- Givoni (1969), revised in Givoni (1992), and the Milne and Givoni (1979) version used by Climate Consultant, draw fixed boundaries on the chart. Givoni (1992) gives wider limits for people in hot developing countries, which fits Iraq.

**Decision for Shams**
- Draw the Givoni (1992) zones as the default, because that is what Iraqi architecture courses teach and examine.
- Offer the PMV-based polygon as a second mode that matches Ladybug.
- Report percent of hours inside each zone. This needs a point-in-polygon test only.

### 7.3 Comfort models
- **PMV and PPD.** Fanger (1970), as standardised in ISO 7730:2005 and ASHRAE 55. Above 0.1 m/s Ladybug applies the ASHRAE 55 elevated air speed method through the SET model (Gagge, Fobelets and Berglund 1986), following the CBE Thermal Comfort Tool (Hoyt et al.; Tartarini et al. 2020). [doc]
- **Adaptive, ASHRAE 55.** Comfort temperature = 0.31 × prevailing mean outdoor temperature + 17.8 °C, ±2.5 °C for 90 percent and ±3.5 °C for 80 percent acceptability. Valid only for prevailing mean between 10 and 33.5 °C (de Dear and Brager 1998). **Baghdad's July and August means are above 33.5 °C, so the model is out of range then.** The app must show that, not extrapolate silently.
- **Adaptive, EN 16798-1.** Comfort temperature = 0.33 × running mean outdoor temperature + 18.8 °C, with category bands; valid for running mean 10 to 30 °C.
- **UTCI.** The sixth-order polynomial approximation of Bröde et al. (2012), same as the reference Fortran program. [doc] Published validity: air temperature −50 to +50 °C, radiant minus air temperature −30 to +70 °C, wind at 10 m from 0.5 to 17 m/s. Categories: above 46 extreme, 38 to 46 very strong, 32 to 38 strong, 26 to 32 moderate heat stress, 9 to 26 none. Ladybug splits 26 to 28 off as "slight" heat stress. Polynomial error against the full model is about 1 °C RMS.

---

## 8. Wind rose

**What Ladybug does [doc]**
- Bins hourly wind direction into equal sectors, centred on north: 36 by default in the Grasshopper component, 8 in the underlying library. [tested] Frequency rings every 50 hours by default.
- Calm hours are those with zero speed. They can be shown as a centre circle, shared evenly across directions.
- Can show frequency, or the mean of any other variable per direction. Reports the prevailing direction.

**Decisions for Shams**
- Default 16 sectors, which is the convention in architecture teaching, with 36 as an option for Ladybug comparison.
- EPW convention: direction is where the wind comes from, degrees clockwise from north; 0 with zero speed means calm, 360 means north.
- EPW wind is at 10 m in open terrain. For pedestrian or courtyard height use the ASHRAE Fundamentals power-law profile with terrain exponents. Label any height-corrected value as an estimate.
- ERA5 wind is a 30 km grid average. It will miss local effects such as the Tigris valley or city roughness. Say so.

---

## 9. Building blocks Shams may use (no AGPL)

Shams writes its own code. Where a permissively licensed library already implements the same published method, Shams may use or follow it:

| Need | Permissive option | Licence |
|---|---|---|
| Psychrometrics | PsychroLib (has a JavaScript version) | MIT |
| PMV, SET, adaptive, UTCI | pythermalcomfort / CBE comfort tool | MIT |
| Solar position, Perez, DISC, DIRINT, clear sky | pvlib (Python, as a second reference and a guide) | BSD-3 |
| Ray casting acceleration | three-mesh-bvh | MIT |
| Rhino file import (possible later) | rhino3dm.js | MIT |

Written fresh from the papers: NOAA sun position (already proven above), Perez all-weather sky onto 145 or 577 patches, the radiation and sun-hours studies, shading masks, chart polygons, wind rose.

Rules to keep Shams clean:
- Nobody writing Shams code copies or translates Ladybug source. Implement from the paper or standard named in section 12.
- Ladybug is run only to produce numbers. Its outputs are facts and carry no licence.
- Radiance is also not copied (it has its own licence).

---

## 10. Validation plan

Principle: every calculation is tested against two independent references, one of them not Ladybug. Reference tables are generated once and stored with the project.

### 10.1 Reference generators
- **Ladybug on the laptop.** A short script using the installed Ladybug prints tables for the cases below. Running Ladybug to get numbers does not affect Shams's licence.
- **Independent:** NOAA online solar calculator; pvlib (BSD) for SPA sun position and Perez tilted irradiance; PsychroLib (MIT); pythermalcomfort (MIT); the published UTCI and ISO 7730 tables.

### 10.1a Reference tables already generated
In `research/ladybug-reference/`: `sun_positions.csv` (S2), `sunrise_sunset.csv` (S3), `psychrometrics.csv` (P2), `pmv.csv` (C1, C2), `utci.csv` (C3), `adaptive.csv` (C4), `sky_patches_tregenza.csv` and `sky_patches_reinhart.csv` (patch layout for R2). Still to generate on the laptop: sky matrix, radiation and sun-hours cases, wind rose and chart-zone hours, all of which need an EPW.

### 10.2 Test cases and tolerances

| # | Test | Case | Pass tolerance |
|---|---|---|---|
| S1 | Solar noon altitude, Baghdad 33.315°N 44.366°E | Analytic check: about 80.1° on 21 June, 56.7° at the equinoxes, 33.2° on 21 December (before refraction) | 0.05° |
| S2 | Altitude and azimuth, every hour for one year | Baghdad, Basra, Mosul, Erbil, Sulaymaniyah against Ladybug and pvlib SPA | 0.02° vs Ladybug, 0.05° vs SPA, for sun above 5° |
| S3 | Sunrise and sunset | 21st of each month, five cities, against NOAA | 1 minute |
| S4 | Equation of time and declination | 12 dates against NOAA | 5 s; 0.01° |
| H1 | Sun hours, open ground | Count must equal hours with sun above horizon | Exact |
| H2 | Sun hours behind a wall | 10 m wall, 3 m high, running east to west; ground points 1, 2, 4, 8 m north; 21 Dec, 21 Mar, 21 Jun; compare with hand trigonometry and Ladybug | Exact at same timestep |
| H3 | Courtyard floor | 8 × 8 m court, 6 m walls, 0.5 m grid, 21 Dec and 21 Jun | Exact vs Ladybug at same timestep and grid |
| R1 | Energy conservation | Unobstructed horizontal sensor, full year, vs sum of global horizontal in the EPW | 1 % |
| R2 | Sky patch totals | 145 and 577 patch cumulative values vs Ladybug's sky matrix, direct and diffuse separately | 2 % per patch for patches above 1 % of total; 0.5 % on the sum |
| R3 | Unobstructed tilted planes | Vertical N, E, S, W and 30° south tilt, annual and monthly, vs Ladybug and pvlib Perez | 2 % annual vs Ladybug; 5 % vs pvlib |
| R4 | Shaded radiation | H2 and H3 geometry, annual, Mode A vs Ladybug | 3 % mean over grid; 10 % at any point |
| R5 | Mode B sanity | Mode B mean within 3 % of Mode A on R4; differences confined to shadow edges | As stated |
| P1 | Psychrometric spot check | 25 °C, 50 % RH, 101 325 Pa: saturation pressure 3169.216 Pa, humidity ratio 9.8810 g/kg, enthalpy 50.322 kJ/kg, dew point 13.864 °C, wet bulb 17.909 °C [tested] | 0.1 % ; 0.05 °C |
| P2 | Psychrometric sweep | −10 to 55 °C by 5 °C, RH 5 to 100 %, pressures 101 325 and 91 500 Pa, vs PsychroLib and Ladybug | 0.1 %; 0.05 °C |
| P3 | Hours in each chart zone | Baghdad EPW, PMV polygon mode vs Ladybug | 0.5 % of hours |
| C1 | PMV and PPD | ISO 7730 Annex D table and ASHRAE 55 validation table. Example: 22 °C air and radiant, 0.1 m/s, 60 % RH, 1.2 met, 0.5 clo gives PMV −0.752, PPD 16.9 % in Ladybug [tested]; the standard prints −0.75 and 17 % | PMV 0.01; PPD 0.5 |
| C2 | SET and elevated air speed | ASHRAE 55 SET validation table | 0.1 °C |
| C3 | UTCI | Reference table shipped with the UTCI program, plus 1000 random in-range points vs Ladybug | 0.01 °C vs Ladybug |
| C4 | Adaptive | Comfort temperature and band for prevailing means 10 to 33.5 °C; out-of-range flag above | Exact |
| W1 | Wind rose | Baghdad EPW, 36 sectors: hours per sector, calm hours, prevailing direction vs Ladybug | Exact counts |

### 10.3 Order of work when the build resumes
1. S1 to S4, then H1 to H3. These give the sun path, shadows and sun hours of v1.
2. R1 to R3, then R4 and R5.
3. P1 to P3, C1 to C4, W1 for v2.

Every test value and its source goes on the in-app "Methods" page, as the project rules require.

---

## 11. Open items

- Done: the three unconfirmed points are settled (section 2a).
- Generate the remaining reference tables (sky matrix, radiation, sun hours, wind rose) on the laptop itself. Needs a Baghdad EPW and a Windows run of the sky generator; the geometry cases need either Rhino or Ladybug's Radiance-based intersection.
- Buy or borrow access to ISO 7730 and ASHRAE 55 validation tables to confirm C1 and C2 values. pythermalcomfort reproduces them and is a workable stand-in.

---

## 12. References

- ASHRAE (2017). *Handbook of Fundamentals*, ch. 1 Psychrometrics, ch. 14 Climatic Design Information, ch. 24 Airflow Around Buildings.
- ASHRAE Standard 55-2017 / 2020. *Thermal Environmental Conditions for Human Occupancy.*
- Bourgeois, D., Reinhart, C.F., Ward, G. (2008). Standard daylight coefficient model for dynamic daylighting simulations. *Building Research & Information* 36(1).
- Bröde, P. et al. (2012). Deriving the operational procedure for the Universal Thermal Climate Index (UTCI). *Int. J. Biometeorology* 56. Also Bröde et al. (2009), Proc. 13th ICEE.
- de Dear, R., Brager, G. (1998). Developing an adaptive model of thermal comfort and preference. *ASHRAE Transactions* 104(1).
- EN 16798-1:2019. Energy performance of buildings, indoor environmental input parameters.
- Fanger, P.O. (1970). *Thermal Comfort.* Danish Technical Press.
- Gagge, A.P., Fobelets, A.P., Berglund, L.G. (1986). A standard predictive index of human response to the thermal environment. *ASHRAE Transactions* 92(2).
- Givoni, B. (1969). *Man, Climate and Architecture.* Elsevier. Givoni, B. (1992). Comfort, climate analysis and building design guidelines. *Energy and Buildings* 18(1).
- Hyland, R.W., Wexler, A. (1983). Formulations for the thermodynamic properties of the saturated phases of H2O. *ASHRAE Transactions* 89(2A).
- ISO 7730:2005. Ergonomics of the thermal environment.
- Kasten, F., Young, A.T. (1989). Revised optical air mass tables and approximation formula. *Applied Optics* 28(22).
- Meeus, J. (1998). *Astronomical Algorithms*, 2nd ed. Willmann-Bell.
- Meyer, D., Thevenard, D. (2019). PsychroLib. *Journal of Open Source Software* 4(33).
- Milne, M., Givoni, B. (1979). Architectural design based on climate. In Watson (ed.), *Energy Conservation Through Building Design.*
- Möller, T., Trumbore, B. (1997). Fast, minimum storage ray-triangle intersection. *Journal of Graphics Tools* 2(1).
- NOAA Global Monitoring Laboratory. Solar Calculation Details. https://gml.noaa.gov/grad/solcalc/calcdetails.html and https://gml.noaa.gov/grad/solcalc/solareqns.PDF
- Olgyay, A., Olgyay, V. (1957). *Solar Control and Shading Devices.* Princeton.
- Perez, R., Ineichen, P., Seals, R., Michalsky, J., Stewart, R. (1990). Modeling daylight availability and irradiance components from direct and global irradiance. *Solar Energy* 44(5).
- Perez, R., Seals, R., Michalsky, J. (1993). All-weather model for sky luminance distribution. *Solar Energy* 50(3).
- Reda, I., Andreas, A. (2004). Solar position algorithm for solar radiation applications. *Solar Energy* 76(5).
- Robinson, D., Stone, A. (2004). Irradiation modelling made simple: the cumulative sky approach. Proc. PLEA 2004.
- Szokolay, S. (2008). *Introduction to Architectural Science*, 2nd ed.
- Tartarini, F. et al. (2020). CBE Thermal Comfort Tool. *SoftwareX* 12.
- Threlkeld, J.L., Jordan, R.C. (1958). Direct solar radiation available on clear days. *ASHRAE Transactions* 64.
- Tregenza, P.R. (1987). Subdivision of the sky hemisphere for luminance measurements. *Lighting Research & Technology* 19(1).

Ladybug documentation read on 2026-12-06:
- https://discourse.ladybug.tools/t/sun-position-algoritm-noaa-vs-spa/17459
- https://www.ladybug.tools/ladybug-radiance/docs/ladybug_radiance.skymatrix.html
- https://www.ladybug.tools/ladybug-radiance/docs/ladybug_radiance.intersection.html
- https://docs.ladybug.tools/ladybug-primer/components/3_analyzegeometry/incident_radiation
- https://docs.ladybug.tools/ladybug-primer/components/3_analyzegeometry/direct_sun_hours
- https://docs.ladybug.tools/ladybug-primer/components/2_visualizedata/psychrometric_chart
- https://docs.ladybug.tools/ladybug-primer/components/2_visualizedata/wind_rose
- https://www.ladybug.tools/ladybug-comfort/docs/ladybug_comfort.chart.polygonpmv.html
- https://www.ladybug.tools/ladybug-comfort/docs/ladybug_comfort.utci.html
- https://www.ladybug.tools/ladybug-comfort/docs/ladybug_comfort.pmv.html
- https://floyd.lbl.gov/radiance/man_html/gendaymtx.1.html
