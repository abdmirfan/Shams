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
   (z0 0.03 m). Tower panel, 21 July 16:00: west 50.9, open 48.6, east 42.9 °C; no blank values (51.2, 48.6, 42.9 after the second review round).
6. **Periods**: heat-stress hours over June–September 9:00–18:00 (surface models run per day
   in sequence; rays reused).

## Validation plan

- UTCI and PET: pythermalcomfort 4.8 (MIT) in a test-only venv, on a grid of inputs including
  Baghdad extremes; Ladybug reference value 52.19 °C (parity doc section 4).
- MRT: closed-form cases (open flat ground: MRT from sky, sun and ground only; a person inside a
  uniform enclosure gives MRT = the enclosure temperature; a person beside one infinite wall);
  then SOLWEIG-class comparison on a canyon (published cases), stated as model-to-model.
- Wall surface temperature: EnergyPlus fixture as for U4 (a sunlit west wall, Baghdad July).

## Review U1 fixes, second round (S3, S5–S8), 2026-12-11

- **S8, glass per pane.** A library glazing unit is now its panes and gaps as layers (gap: EN 673
  conductance at 283 K mean, 15 K across, as the library U value). Each pane takes its own solar
  absorptance (EN 410 / ISO 15099 per-pane values with the inter-reflections, glazing.ts
  `paneAbs`): the outer pane's on the outside node, the inner pane's on the inner pane's outer
  face (`GroundProfile.innerAbs`), from where most of it flows inwards. Glass without panes (the
  generic window, custom glass) stays one pane with the whole absorptance. Checks
  (buildingprofile.test.ts): per-pane absorptances equal a bounce-by-bounce trace (double clear
  6-12-6: 0.1625 outer, 0.1200 inner); the model's steady state equals a hand-solved three-node
  network to 0.001 K; a sunlit west double-clear facade in Baghdad, 21 July, peaks 2.0 K cooler
  (44.6 against 46.6 °C).
- **S5, free-standing elements and single sheets** (`src/urban/surfaceclass.ts`, in the workers
  with the model's context). Behind each wall, roof and soffit cell a ray from 2 cm behind the
  face: a closed solid thinner than 0.5 m (or thinner than that across the face: a wall's top or
  end), or a single sheet, is free-standing when the space just behind it is outdoors (one of 21
  rays from there gets out of the model: up, level, 15°, 50°). A room behind an exterior-wall
  solid sends none out; thicker solids (massing) keep the room. Free-standing cells exchange
  through the ISO 6946 outside resistance (R_se 0.04) with the outdoor air of each time step
  (`inner.outdoor`) in place of the 25 °C room; the back face's own sun is not modelled. Single
  sheets are matched from both sides in the MRT (`MrtField.twoSided`), at the same temperature,
  reflecting no sunlight from behind. Checks: surfaceclass.test.ts (block, garden wall solid and
  sheet, a room of wall solids and slabs, canopy slab and sheet, parapet; the same on the pool); a
  free-standing brick wall's steady state equals a hand-solved network (54.978 °C both; 54.181 °C
  with a room behind); mrt-quadrature.test.ts: a person under a single-sheet canopy, 50.14 °C
  two-sided against 50.14 from the code's 290 directions on the true geometry and 51.06 from
  400,000 (the rest is the directions' error); one-sided it was 39.84 °C, 115 rays unmatched.
  Closest hits now keep the face hit from behind when two faces coincide (a solid on a ground sheet).
- **S6, raised and sloping ground.** An upward cell (within 30°) more than 0.3 m above the lowest
  ground is still ground, with persons, unless the column under it (a ray straight down, followed
  through the faces it crosses; `groundColumns`) holds more than 2 m of closed solid (a volume that
  can hold a room: a roof) or an air gap of more than 0.3 m (a canopy, balcony, a slab over a room;
  under a solid that ends in the air, the ground level counts as the face below). A sheet with
  nothing under it is terrain. So raised plazas, plinths, steps (solids or stacked)
  and sloping terrain sheets carry persons; roofs do not. Not told apart: terrain modelled as a
  solid more than 2 m deep (a roof), and a single-sheet canopy with no ground modelled under it
  (ground). The result warns with the area of ground materials (paving, grass, soil...) on upward
  faces left as roofs (EN, AR: `raisedDropped`); the CSV states the raised ground taken. Only the
  comfort panel uses it (`groundCellSet(..., raisedGround)`); the ground-temperature panel (U4) is
  unchanged. Checks: surfaceclass.test.ts (terrain sheet, block, plaza, stacked steps, slab over a
  room, canopy sheet over a ground sheet, plinth on a ground sheet, 3 m mound);
  comfortmap-panel.test.ts: a 1 m paved plaza gets 100 persons, the 0.45 m step 4, a paved 12 m
  tower roof none and the 64 m² warning.
- **S7, glass on sun and sky rays** (`src/urban/glass.ts`). All glass, context glass that lets sun
  through included (`glassMeshInputs`; the shared `collectMeshInputs` drops it), gets cells and is
  left out of the opaque occluder (prepare with `blocker: false`). In the workers it is traced
  apart, as tree crowns are: sun and sky-patch rays pass τ_sol of each glazing unit they cross
  (faces within 0.1 m count once: two sheets or a thin solid), for the ground and wall cells' sun and
  sky and the persons' direct sun and diffuse sky; for longwave and for what a person sees first it
  is opaque (closest hits over both, `withGlass`): a person sees the glass at its temperature and
  reflectance, plus τ_sol of the sky's light or of the sunlit surface behind it. A ray through glass
  sees no longwave sky (cell sky view). τ_sol per glass triangle from the material of the face it
  lies on (`solarTransmittance`: library glass its EN 410 value; the generic window 0.355, the solar
  transmittance of Honeybee's Generic Double Pane whose VT 0.64 it already takes (the agent first gave it 0.82 from a
  single clear pane, inconsistent with its VT; changed on merge); a non-glass material on a glass object 0). The S5 and S6 rays
  count glass as a face. Checks (glass.test.ts): one sheet, two sheets 2 cm apart and a 24 mm solid
  pass τ once, two facades τ²; a ground cell under a 800 m glass canopy (τ 0.6) gets 0.6 of the open
  cell's irradiance every hour (worst 7e-8), sky view 0, paving peak 61.0 °C against 66.2; a person
  under it equals the open person with sun and sky × 0.6 and the canopy's longwave for the sky's
  (0.000 K). Panel (comfortmap-panel.test.ts, 11:00): under a 12 m generic-glass canopy 73.7 °C,
  under the same opaque canopy 52.1, open 74.5 (73.8 and 52.8 with the S3 coupling pass).
- **S3, longwave between surfaces, one coupling pass** (`surfaceLwExcess` in `src/urban/mrt.ts`,
  `runSurfaceLw` in `mrtrun.ts`, `runComfort`). The first surface run takes everything a surface
  sees that is not sky at air temperature. Then each field cell (ground cells with persons and every
  wall, roof and glass cell; level cells with the whole sky skipped) traces the 290 directions of its
  hemisphere against the first run's field, as a person does, and gets
  E_ns(h) = Σ w_d (L_d(h) − σT_a⁴/π), w_d = cos θ_d Ω_d normalised to π: the longwave from the surfaces
  it sees (cells: emitted and reflected; open ground) above air temperature. Sky, surfaces with no
  cell and tree crowns add nothing (what is behind a crown counts by τ). Cells where ε·max_h |E_ns|
  is over 1 W/m² run the 1-D model again, same visibility (kept from the first run), same spin-up,
  with ε·E_ns(hour of day) added to the absorbed longwave every hour (`GroundOptions.lwExtra`, rounded
  to 0.25 W/m² so alike cells share a run). One Jacobi pass, not iterated: the second run's
  temperatures are what the persons see, but are not sent back to the neighbours; the shown day's
  excess stands for every spin-up day. `coupling: false` gives the first run alone. Checks
  (coupling.test.ts): a level cell 0.5–20 m in front of a 10 m wall at 60 °C against the analytic
  F = (1 − d/√(d²+H²))/2 within 6.1 W/m² (8 % at 0.5 m, under 2 W/m² from 2 m: the 290 directions'
  own error), a wall cell over open ground F = 0.5 exact. Effect, west wall over aged asphalt,
  Baghdad 21 July (1 m cells): wall at 1.5 m peak 56.6 → 58.7 °C, asphalt 0.5 m from the wall 63.0 →
  63.6, 14.5 m away 71.3 → 71.2 (the wall, shaded at the asphalt's noon peak, is under the air),
  largest change of a surface-hour 4.6 K; T_mrt at 16:00 0.5 m from the wall 70.1 → 71.0 °C, 4.5 m
  67.3 → 68.0 (largest 1.06 K, 15:00). Cost: 780 cells all near the wall run twice, about 2.5×
  (2.1 → 5.0–6.8 s on two in-process workers); an open site skips most cells. Other numbers moved
  by it: the cube at 16:00 (comfort.test.ts) west 68.4 → 69.1 °C, east 43.0 → 43.3; the panel case
  T_mrt west 69.2 → 69.9, east 42.4 → 42.7, UTCI west 49.7 → 49.8, east 44.2 → 44.3.
