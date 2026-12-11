# Annual daylight: operable blinds as IES LM-83 asks (design)

Status: design, 2026-12-11. Owner: V2 analyses thread. Code: src/daylight/{model,glass,annual,reduce,pool-reducer,study}.ts,
src/ui/analyses/daylight.ts.

## What LM-83 asks (as far as it could be checked)

The standard itself (IES LM-83-12, revised as LM-83-23) is paywalled; what follows is from sources that quote it:

- **Trigger.** In every hour, a window group's blinds close when more than 2 % of the analysis points get more than
  1000 lux of **direct** sunlight through it (Radiance workshop 2017 slides; IBPSA SimBuild 2020 "per window group
  based on coplanar window and orientation"; ClimateStudio docs "reopen immediately once the condition is no longer
  met"). Analysis areas are taken by façade orientation and never exceed 10,000 sf (929 m²) (§2.2.6 as quoted in the
  2017 slides).
- **Closed blind when its properties are unknown** (§2.2.7 as quoted on the Ladybug forum, 2018, and by AIVC 2021):
  "model the shade using 5 % diffuse VLT with no specular transmittance". White louvre blinds (>80 % reflectance):
  "a 20 % VLT diffuse distribution for both sunlight and skylight".
- **sDA** is computed with the blinds operating; **ASE** with the blinds open (IDL case study; AIVC 2021).
- What changed in LM-83-23: not found. The Methods page will say so.

## Method in Noor

E(s,h) = base(s,h) + Σ_g [closed_g(h) ? C_g(s,h) : O_g(s,h)]

- **Window groups.** Exterior glass only. For each glass triangle (after thinGlass), rays from 1 cm off each face into
  that side's upper hemisphere (9 directions) are traced in an opaque-only octree (rtrace -oL, like the floor screen).
  The side with more rays escaping is outside. No escape on either side = interior glass; equal non-zero = free-standing
  glass (balustrade); both stay "base" glass (always clear, no blind). Outward normal (north-up frame): within 45° of
  straight up = roof group; else 8 compass sectors of 45° centred on N, NE, ... Each group's glass gets its own
  modifier names (m<i>_g<k>), written in a separate glass file after the test, so the opaque scene text is unchanged.
- **Runs per sensor chunk.** Base (all group glass black, opaque surfaces as usual): DCtot, DCdir, SUN as today.
  Per group g (other groups' glass black): DCtot_g, DCdir_g, SUN_g (open), and DCtot_g,closed with g's glass as
  `trans` of diffuse transmittance Tn·τ_shade and the glass's reflectance (no extra reflection from the shade, stated).
  O_g = DCtot_g·Stot − DCdir_g·Sdir + SUN_g; C_g = DCtot_g,closed·Stot (the shade is a diffuser: no exact-sun term).
  Octrees: 3 + 4G (disk ≈ (3 + 4G) × the scene's octree; stated).
- **Schedule (pass A).** For every chunk SUN_g alone (cheap: -ab 0) gives each sensor's direct illuminance through g.
  Zone of g = sensors whose nearest exterior glass triangle is in g (worker). closed_g(h) = count of zone sensors with
  direct > 1000 lx > 2 % of the zone. Pass B traces the full coefficients and combines with the schedule.
- **ASE** = base SUN + Σ_g SUN_g with blinds open (unchanged meaning).
- Settings (annual): "Operable blinds (IES LM-83)" on by default when the model has exterior glass; blind:
  unknown shade 5 % (default) / white louvres 20 % / custom %. Results: groups, share of occupied hours each was closed.
- Without exterior glass, or with blinds off: today's single run, bit for bit.

## Checks (tests, right after the feature)

1. Decomposition: blinds that never close (threshold set out of reach) give the same E as today's run within the MC
   spread (±2.5 %), and ASE equal to today's (exact sun, same rays).
2. Schedule unit tests on synthetic SUN coefficients (2 % edges, zones, per-group independence).
3. Outward test: box room with windows on four façades + skylight + interior glass partition: groups N/E/S/W/roof,
   partition = base.
4. One south-window room, Baghdad: sDA with blinds ≤ without; closed hours fall in sunny occupied hours on the south
   group only; closed-state DF ≈ 5 % × open DF of that window under overcast (closed form within MC spread).
5. Methods page EN/AR + formulas; limits: shade reflectance = glass, zone by nearest glass, LM-83-23 changes unknown.
