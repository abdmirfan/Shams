# Massing editor: design and hooks

Early-design massing for Noor: boxes ("blocks") with height = floors × floor height, edited
in the 3D view, with live sun, shadows and radiation, that become the project's normal
analysis model (roles "analysis" / "context") and are saved in the project.

## How Noor's pipeline works (what this builds on)

- **Model.** `app.ts importStaged()` imports a file in the import worker
  (`import/parse.ts` → `PartCollector` → `finishParse`), builds a THREE root
  (`buildModel`), centres it in plan with its base on z = 0 (`applyPlacement`: the
  collector subtracts `report.sourceOrigin`, the holder adds `report.shift`), and puts
  it in `vp.modelRoot`. `afterModelChange()` resets Sun hours / Radiation, tells
  every analysis panel (`onModelChange`), frees worker geometry, refreshes bounds,
  sun path and shadows.
- **Roles.** Every layer mesh carries `userData.role`; `analysisMeshes()` get
  results, `contextMeshes()` only cast shadows (`import/importer.ts`). Roles come
  from the file (`res.layerRoles`), else from the layer name (`defaultRole`).
- **Sun hours / Radiation** build their grids and BVH from those meshes in workers
  (`analysis/prepare.ts`, `analysis/pool.ts`); radiation uses the cumulative Perez
  sky (`analysis/sky.ts cumulativeSky`, Tregenza / Reinhart patches).
- **Project file.** The model bytes are saved under `model/<name>`; panel settings
  under `ProjectState.analyses[module.id]` (`getSettings` / `applySettings`).
- **Live link.** `.noorlink` (`link/format.ts`) is Noor's own model format: metres,
  Z up, layers with roles, objects with stable ids. A link update is a fresh import
  that keeps the view (`placementDelta`) and carries layer/object settings by name and
  id (`link/carry.ts`), and is held while an analysis runs.

## Design

The massing is written as a **.noorlink snapshot** (`mesh.ts massingSnapshot`,
file name `Massing.noorlink`, header `source: "noor-massing"`), two layers
`Massing` (role analysis) and `Massing context` (role context), one object per block
(id `massing-<id>`, 12 outward triangles). Imported like a live-link update, it is a
normal model: every analysis sees it, the Model panel lists each block, roles and
materials set there follow the block (carried by object id), and the project saves it
as its model file. The editable blocks are saved in `analyses.massing`
(`MassingSettings`: blocks, period, colour toggle, key of the massing last imported).

| File | Role |
| --- | --- |
| `model.ts` | Pure data: blocks, limits, corners, footprint, `parseMassing` / `serializeModel`, `modelKey` |
| `ops.ts` | Pure editing operations (add, duplicate, delete, move, resize a face, roof drag in whole floors, rotate, role) and `History` (undo / redo, 200 steps) |
| `mesh.ts` | Closed outward meshes, faces with normals and areas, volume / area / closedness checks, the `.noorlink` snapshot, block quantities (footprint, GFA, volume, envelope) |
| `solar.ts` | Live radiation (worker only): period sky × cosine per cell, patches hidden by other blocks removed (ray-box slab test), ground reflection added unobstructed; summary by N/E/S/W/roof |
| `compute.ts`, `worker.ts`, `client.ts` | Massing worker: keeps the parsed climate and period skies; climate text sent once per climate |
| `scheduler.ts` | `LiveScheduler`: debounce, one job at a time, latest input only, stale results dropped |
| `editor.ts` | 3D view: draws blocks (cells coloured by radiation), casts shadows, handles, pointer and key editing |
| `panel.ts` | Panel: list and fields, buttons, results, model link status; commits the massing as the model after edits pause |
| `module.ts` | Registry entry (tab `sun`), host wiring (services below) |
| `placement.ts` | Massing coordinates ↔ world (`world = massing + shift − sourceOrigin`) |

**No freeze.** Pointer moves only run pure operations on a few boxes; `sync()` rebuilds
only the blocks whose drawing changed (during a drag the dragged block alone: tested with
400 blocks, `lastBuilt ≤ 1` per move). Measured 0.7 ms mean, 2 ms max per move in Chromium
with a few blocks. Radiation runs in the massing worker, 200 ms after edits pause, latest
input only; a stale job older than 300 ms is stopped (the worker is terminated and
restarted, the climate resent) when newer input is due. A broad phase tests, per face,
only the blocks with a corner in front of the face's plane. The model import runs in the
app's import worker, 1.2 s after edits pause (and at once when the panel is left).

**Gumball.** The selected block carries a Rhino-style gumball (`gumball.ts`, own code, no
TransformControls: Rhino shows arrows, scale boxes and the rotate arc at once, which
TransformControls does in separate modes). Red / green arrows move along the block's own
x / y, the blue arrow raises the base (never below 0); boxes on ±x, ±y scale the block about
its centre, both faces moving (`scaleAxis`, as Rhino; taken from the laptop gumball), and with
Shift move that face only with the opposite face fixed (`resizeFace`); the blue box sets whole
floors; the blue ring
rotates about Z only. 0.5 m / 5° snaps, Alt free; one undo step per drag; the typed fields
stay. It is drawn in the editor group under `vp.overlayRoot` with depth test off, aligned to
the block's rotation, and scaled to a constant 100 px arrow from each part's
`onBeforeRender` (three builds the model-view matrix after it), so orbit and zoom need no
viewport hook. Hover turns the part yellow and calls `requestRender`.

**Navigation while dragging.** `Navigation` has no `enabled` flag, and none is needed: the
left button is unassigned in every scheme (`navigation.ts SCHEMES`), and the editor takes
the press in a window capture listener and stops it, so OrbitControls never sees a gumball
drag. Touch is the same: OrbitControls starts from its own `pointerdown` on the canvas, which
never arrives. No viewport hook is requested.

**While the panel is shown** the editor draws the blocks itself and hides the model's
`Massing` layers (restored when the panel is hidden), so a drag is live without an import
per frame. Other panels and tools see the last imported massing. While another tool is
open and the scene does not hold the current massing yet (an import held by a running
analysis, or no `replaceModel`), the editor keeps drawing the blocks without handles.

**Live links.** A connected live link (Rhino, Revit, SketchUp) replaces the model on its
next update, massing included; the panel says so. The blocks stay in the panel and can be
used as the model again.

**Quantities.** Footprint, GFA and volume are sums over blocks (labelled so; a note
appears when analysis blocks overlap in plan and height). With a radiation result the
panel also shows the exposed envelope (cells not inside another block) and the party
walls / covered roofs; compactness then uses the exposed envelope. Buried cells are left
out of the means and of "lost to neighbours".

**Never replaces another model on its own.** When the project's model is another file,
the panel only offers "Replace the model with the massing" behind a confirmation.

## Host services (main 7f8e950, `src/ui/analyses/services.ts`)

- `replaceModel(file, { keepView: true })`: the panel sends `Massing.noorlink`
  (`MASSING_FILE`) after edits pause. `{ held: true }` while an analysis runs (retried after
  `COMMIT_DELAY`), `{ cancelled }`, or `{ error }` (shown; `modelBusy` while an import runs).
  The host fires `modelChanged()` for our own replace too: `onModelChange` sees `isMassing`
  stay true and keeps the committed key, so it is not taken as an outside change.
- `clearModel()`: when every block is deleted and the scene's model is the massing, the
  panel takes it out (an empty `.noorlink` has no geometry). `false` while busy: retried.
- `saveFile(name, bytes, "noorlink")`: "Save as model file" when `replaceModel` is missing
  (`export/save.ts pickSaveTarget` directly when even `saveFile` is missing).
- Not needed today: a `selectObject(layer, objectId)` service so that a click in the Model
  panel selects the block in the editor.

## Tests

- `test/architect-massing.test.ts`: closed solids and outward normals (8- and 24-vertex
  meshes, rotated, raised), volumes and areas, quantities, clamping; every operation and
  undo / redo; serialization round trip and bad input; the snapshot through Noor's import
  pipeline (roles, object ids, world positions with the placement offset, imported volume);
  radiation of a lone block equal to `unobstructedPlane`, a tall neighbour shading the
  south wall only, north angle, ray-box cases, party walls left out of means, broad phase,
  cell budget, worker core and client, scheduler abort of stale long jobs.
- `test/architect-massing-panel.test.ts`: panel edits, drag previews (one history step),
  settings round trip, 60 drag moves → one radiation run, model commit after the pause,
  held retry, clearModel when every block is deleted (retried while busy), old colours dropped
  on settings / period change, overlap note, never replacing another model without
  confirmation, EN / AR parity and Arabic isolates.
- `test/architect-massing-editor.test.ts`: pointer math with a real camera: move with snap
  (with and without placement offset), face drag keeps the opposite face, roof drag whole
  floors, rotate snap / Alt free, gumball arrows / boxes / ring (rotated block, constant screen size, hover), deselect, keys by `e.code` (Arabic layout) and not from
  buttons or dialogs, incremental sync with 400 blocks, passive drawing.
