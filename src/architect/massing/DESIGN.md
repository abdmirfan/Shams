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
| `module.ts` | Registry entry (tab `sun`), host wiring, structural use of the hook below |
| `placement.ts` | Massing coordinates ↔ world (`world = massing + shift − sourceOrigin`) |

**No freeze.** Pointer moves only run pure operations on a few boxes and rebuild a few
hundred triangles (measured 0.7 ms mean, 2 ms max per move in Chromium). Radiation runs
in the massing worker, 200 ms after edits pause, latest input only. The model import runs
in the app's import worker, 1.2 s after edits pause (and at once when the panel is left).

**While the panel is shown** the editor draws the blocks itself and hides the model's
`Massing` layers (restored when the panel is hidden), so a drag is live without an import
per frame. Other panels and tools see the last imported massing.

**Never replaces another model on its own.** When the project's model is another file,
the panel only offers "Replace the model with the massing" behind a confirmation.

## Hooks needed from the main build

### 1. `HostServices.replaceModel` (required for "massing becomes the model")

File: `src/ui/analyses/services.ts` (interface `HostServices`) and `src/ui/app.ts`
(where `makeServices` deps are built).

```ts
/**
 * Imports `file` as the project's model in place of the current one, like a live-link
 * update: in the import worker, the view kept (keepView) and the settings of layers and
 * objects carried by name and id (link/carry.ts), marking the project changed. Resolves
 * { ok: false, held: true } without changing anything while an analysis runs.
 */
replaceModel?(file: File, opts?: { keepView?: boolean }): Promise<{ ok: boolean; held?: boolean; cancelled?: boolean; error?: string }>;
```

Behaviour, the same path as a live-link update (`linkHost().importLinked`), as a sketch
for `app.ts` (inside the object passed to `makeServices`, or added to its result):

```ts
replaceModel: async (file, opts) => {
  const prev = this.s.model;
  // Carry settings only from an earlier massing (same source), as the link controller does.
  const same = !!prev && prev.report.fileName === file.name && prev.report.format === "noorlink";
  let captured: CarriedSettings | null = null;
  const carry: LinkCarry | null = same
    ? { capture: (root) => { captured = captureSettings(root); }, apply: (root) => { if (captured) applySettings(root, captured); } }
    : null;
  const r = await this.importStaged(file, [], this.parseOpts, { quiet: true, carry, keepView: (opts?.keepView ?? true) && same, displayUnit: "m" });
  if (r.ok && this.analysisRunning()) return { ok: false, held: true };
  if (r.ok) r.commit();
  this.renderPanel();
  this.renderHeader();
  return r.ok ? { ok: true } : { ok: false, cancelled: r.cancelled, error: r.error };
},
```

`quiet: true` matters: the rail stays on the massing panel. The project notices the change
itself (its poll compares `getProjectState`, which holds the model hash). Without this service the editor still
works (own drawing, live radiation) and offers "Save as model file" (`.noorlink` through
`export/save.ts pickSaveTarget`), which the user opens as a model.

### 2. (Optional) `HostServices.saveFile` kind `"noorlink"`

`saveFile(fileName, data, kind: "3dm" | "ifc" | "epw" | "noorlink")` with the filter
name "Noor model (.noorlink)", so the fallback goes through the host like other panels
(today `module.ts` calls `pickSaveTarget` directly).

### 3. (Optional) Removing the model

When the user deletes every block, the scene keeps the last imported massing (an empty
`.noorlink` cannot be imported: no geometry). A `clearModel?(): void` service
(`resetProject` minus the settings reset) would let the panel remove it.

### 4. (Optional) Selection in the Model panel

A `selectObject?(layer, objectId)` service would let a click in the Model panel select the
block in the editor. Not needed today.

## Tests

- `test/architect-massing.test.ts`: closed solids and outward normals (8- and 24-vertex
  meshes, rotated, raised), volumes and areas, quantities, clamping; every operation and
  undo / redo; serialization round trip and bad input; the snapshot through Noor's import
  pipeline (roles, object ids, world positions with the placement offset, imported volume);
  radiation of a lone block equal to `unobstructedPlane`, a tall neighbour shading the
  south wall only, north angle, ray-box cases, cell budget, worker core and client.
- `test/architect-massing-panel.test.ts`: panel edits, drag previews (one history step),
  settings round trip, 60 drag moves → one radiation run, model commit after the pause,
  held retry, never replacing another model without confirmation, EN / AR parity.
- `test/architect-massing-editor.test.ts`: pointer math with a real camera: move with snap
  (with and without placement offset), face drag keeps the opposite face, roof drag whole
  floors, rotate snap / Alt free, deselect, keys.
