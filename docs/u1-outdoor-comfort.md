# U1 Outdoor comfort maps (MRT, UTCI, PET): design

Status: design, 2026-12-11. Owner: V2 analyses thread. Research: project files
`research/urban-analysis.md` section U1 (read it first).

## Goal

A map of how hot it feels at pedestrian height (1.1 m) over the site, for a chosen day, with the
heat of sunlit paving and walls counted. This is where Noor can beat Ladybug, whose outdoor map
puts the ground and walls at air temperature. Targets: UTCI within 0.05 °C of the published
polynomial (pythermalcomfort as oracle); MRT aimed at within 4 °C RMSE of SOLWEIG-class references (no comparison run yet; wall and corner checked against a 400,000-direction quadrature: within 0.83 K), and
the target of 5 °C against measurements stated openly.

## Stages (each tested and reviewed before the next)

1. **UTCI** (`src/climate/utci.ts`, done: 210 terms, within 1e-10 °C of pythermalcomfort). Bröde et al. 2012 operational polynomial, coefficients
   entered as data with the source cited. Inputs: Ta, Tmrt, 10 m wind from the climate file
   (never a pedestrian wind), RH. Validity range checked per value (Ta −50..50 °C, Tmrt − Ta
   −30..70 K, wind 0.5..17 m/s, vapour pressure ≤ 5 kPa); out-of-range values are flagged and
   shown hatched, never extrapolated silently. Speed: for one hour, Ta, wind and vapour pressure
   are shared by every cell, so the polynomial collapses to 7 coefficients in D = Tmrt − Ta;
   each cell-hour is a 7-term Horner sum. Stress categories (Bröde/Błażejczyk).
2. **Surface temperatures of every surface**, not only the ground. U4's 1-D model generalised to
   any tilt: walls and roofs get their construction's layers from the material library and an
   inside boundary at a fixed indoor temperature through an inside film; DOE-2 convection with
   Walton's tilt term and the MoWiTT windward/leeward split. Each surface cell gets its own sun
   history, sky view and trees, as U4 cells do. Context without a construction: the default
   build-up of its kind (240 mm brick wall, roof slab), stated in the results. Done: EnergyPlus
   wall fixture RMSE 0.17 K. Walls, roofs and glass spin up 4 days (within 0.001 K of 60).
3. **MRT** (`src/urban/mrt*.ts`): standing person, six directions (Höppe 1992; Thorsson et al.
   2007; SOLWEIG): S = α_k Σ F_i K_i + ε_p Σ F_i L_i, F = 0.22 sides, 0.06 up and down,
   α_k 0.70, ε_p 0.95. From each person point, 290 directions (Tregenza 145 up, mirrored down)
   are traced once (closest hit). Each direction is sky (Perez patch radiance, sky infrared,
   through crowns at τ, crowns emitting at air temperature) or a surface hit: the hit point is
   matched to the nearest surface cell that faces the ray, lies on the hit's plane and sees the
   hit point (review B1), whose hourly temperature (stage 2) and irradiance × albedo (one bounce,
   Lambertian) give its longwave and shortwave radiance. Sides on the compass points; direct sun
   on a vertical cylinder (f_cyl 0.28) and the up plane, a sun ray per hour (trees as τ) (review B2). Plane irradiances K_i, L_i
   are sums over directions with the cosine to each plane, the weights normalised per plane to
   π. Done (src/urban/mrt.ts, mrtrays.ts, mrtrun.ts): closed forms exact; 0.3 ms per person.
4. **Panel**: "Felt temperature (UTCI)" for a chosen day: hour map, hours of very strong heat
   stress or worse (UTCI > 38 °C) in the day, "cooler than open ground by" against a computed open reference
   point, MRT among the map choices. Maps are continuous (the categories' bounds are uneven, so
   a stepped palette cannot show them); the share of area per stress category is a table.
   Sensor height fixed at 1.1 m, wind fixed at the file's 10 m, posture standing. Calm hours
   (wind under 0.5 m/s) are evaluated at 0.5 and counted; other out-of-range values are blank.
   Done: src/urban/comfortrun.ts, src/ui/analyses/comfortmap.ts.
5. **PET** (Advanced): Höppe's two-node model with the Walther & Goestchel 2018 corrections, one
   documented person shown in the settings. Becomes the recommended index once CFD wind exists.
   Model done (src/climate/pet.ts, matches pythermalcomfort to 5e-5 K on 2121 points; no steady
   state reported where none exists) and per person-hour in the workers (src/urban/comfortpet.ts).
   In the panel: "PET at an hour" and "Hottest PET of the day", classes of Matzarakis & Mayer 1996,
   clothing and activity in Advanced, CSV columns pet_HH_c, wind at 1.1 m by a log profile
   (z0 0.03 m). Tower panel, 21 July 16:00: west 50.9, open 48.6, east 42.9 °C; no blank values.
6. **Periods**: heat-stress hours over June–September 9:00–18:00 (surface models run per day
   in sequence; rays reused).

## Validation plan

- UTCI and PET: pythermalcomfort 4.8 (MIT) in a test-only venv, on a grid of inputs including
  Baghdad extremes; Ladybug reference value 52.19 °C (parity doc section 4).
- MRT: closed-form cases (open flat ground: MRT from sky, sun and ground only; a person inside a
  uniform enclosure gives MRT = the enclosure temperature; a person beside one infinite wall);
  then SOLWEIG-class comparison on a canyon (published cases), stated as model-to-model.
- Wall surface temperature: EnergyPlus fixture as for U4 (a sunlit west wall, Baghdad July).
