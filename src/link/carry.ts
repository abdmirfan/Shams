/**
 * What the user set on a linked model survives its updates (docs/live-link.md
 * section 7). Every update is a fresh import of the new snapshot, so before
 * the old model goes its settings are captured, and after the new one is in
 * they are applied again with the same functions a project file uses:
 *
 *  - layer roles and layer materials by layer name;
 *  - clicked roles, glass marks, clicked materials and "one building" groups
 *    by object id (Rhino object GUID, Revit UniqueId), so they follow their
 *    object when other objects are added or removed. On a layer that Noor
 *    split into connected pieces (no source ids) they are kept only when the
 *    number of pieces did not change, as when a project reopens;
 *  - "glass lets sunlight through", the dismissed grouping hint, the
 *    project's custom materials.
 *
 * `placementDelta` keeps the view still: the new model is centred again on
 * import, so the camera moves by the same amount as the model did.
 */
import type * as THREE from "three";
import { applyProjectGlass, applyProjectGroups, applyProjectRoles, objectCount, objectIds } from "../import/objectroles";
import type { ImportReport, Role } from "../import/types";
import { UNIT_SCALE } from "../import/types";
import type { ProjectMaterials } from "../materials/project";
import { applyProjectMaterials, projectMaterialsState } from "../materials/scene";

type ByIndex<T> = Record<string, Record<string, T>>;

export interface CarriedSettings {
  layerRoles: Record<string, Role>;
  objectRoles: ByIndex<Role>;
  objectGlass: ByIndex<boolean>;
  objectGroups: [string, number][][];
  glassTransmits: boolean;
  groupHintDismissed: boolean;
  materials: ProjectMaterials;
  /** Ids (index order) and object counts of the layers the object-level settings name. */
  ids: Record<string, string[] | null>;
  counts: Record<string, number>;
}

const reportOf = (root: THREE.Object3D) => root.userData.report as ImportReport | undefined;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x ?? {}));

/** The settings of a model, as plain data (taken before the model is disposed). */
export function captureSettings(root: THREE.Object3D): CarriedSettings | null {
  const r = reportOf(root);
  if (!r) return null;
  const materials = projectMaterialsState(root);
  const objectRoles = clone(r.objectRoles ?? {}) as ByIndex<Role>;
  const objectGlass = clone(r.objectGlass ?? {}) as ByIndex<boolean>;
  const objectGroups = clone(r.objectGroups ?? []) as [string, number][][];
  const layers = new Set<string>([...Object.keys(objectRoles), ...Object.keys(objectGlass), ...Object.keys(materials.objects ?? {})]);
  for (const g of objectGroups) for (const [l] of g) layers.add(l);
  const ids: Record<string, string[] | null> = {};
  const counts: Record<string, number> = {};
  for (const l of layers) {
    ids[l] = objectIds(root, l);
    counts[l] = objectCount(root, l);
  }
  return {
    layerRoles: { ...r.layerRoles },
    objectRoles, objectGlass, objectGroups,
    glassTransmits: !!r.glassTransmits,
    groupHintDismissed: !!r.groupHintDismissed,
    materials, ids, counts,
  };
}

/** Maps an old object index of `layer` to its index in the new model, or undefined when the object is gone. */
type Remap = (layer: string, index: number) => number | undefined;

function remapper(c: CarriedSettings, root: THREE.Object3D): Remap {
  const cache = new Map<string, ((i: number) => number | undefined)>();
  return (layer, index) => {
    let f = cache.get(layer);
    if (!f) {
      const oldIds = c.ids[layer];
      const newIds = objectIds(root, layer);
      const n = objectCount(root, layer);
      if (oldIds && newIds) {
        const at = new Map<string, number>();
        newIds.forEach((id, i) => { if (!at.has(id)) at.set(id, i); });
        f = (i) => (i >= 0 && i < oldIds.length ? at.get(oldIds[i]) : undefined);
      } else if (!oldIds && !newIds && n > 0 && n === c.counts[layer]) {
        f = (i) => (i >= 0 && i < n ? i : undefined); // same pieces: kept as they are
      } else {
        f = () => undefined;
      }
      cache.set(layer, f);
    }
    return f(index);
  };
}

function remapMap<T>(m: ByIndex<T>, remap: Remap): { out: ByIndex<T>; dropped: number } {
  const out: ByIndex<T> = {};
  let dropped = 0;
  for (const [layer, map] of Object.entries(m)) {
    for (const [k, v] of Object.entries(map)) {
      const j = remap(layer, Number(k));
      if (j === undefined) { dropped++; continue; }
      (out[layer] ??= {})[j] = v;
    }
  }
  return { out, dropped };
}

/**
 * Applies captured settings to the new model. Returns how many object-level settings were
 * kept and dropped (their object is gone).
 */
export function applySettings(root: THREE.Object3D, c: CarriedSettings): { kept: number; dropped: number } {
  const remap = remapper(c, root);
  const roles = remapMap(c.objectRoles, remap);
  const glass = remapMap(c.objectGlass, remap);
  const mats = remapMap(c.materials.objects ?? {}, remap);
  let droppedGroups = 0;
  const groups: [string, number][][] = [];
  for (const g of c.objectGroups) {
    const members = g.map(([l, i]) => [l, remap(l, i)] as [string, number | undefined]).filter((x): x is [string, number] => x[1] !== undefined);
    if (members.length >= 2) groups.push(members);
    else droppedGroups++;
  }
  // Counts of the new model, so the project-file checks accept the remapped indices.
  const counts: Record<string, number> = {};
  for (const m of [roles.out, glass.out, mats.out]) for (const l of Object.keys(m)) counts[l] = objectCount(root, l);
  for (const g of groups) for (const [l] of g) counts[l] = objectCount(root, l);
  const layers = new Set(Object.keys(reportOf(root)?.layerRoles ?? {}));
  const layerRoles = Object.fromEntries(Object.entries(c.layerRoles).filter(([l]) => layers.has(l)));
  applyProjectRoles(root, layerRoles, roles.out, counts);
  applyProjectGroups(root, groups, counts, c.groupHintDismissed);
  applyProjectGlass(root, glass.out, counts, c.glassTransmits);
  applyProjectMaterials(root, { ...c.materials, objects: mats.out, objectCounts: counts });
  const count = (m: ByIndex<unknown>) => Object.values(m).reduce((n, x) => n + Object.keys(x).length, 0);
  return {
    kept: count(roles.out) + count(glass.out) + count(mats.out) + groups.length,
    dropped: roles.dropped + glass.dropped + mats.dropped + droppedGroups,
  };
}

/**
 * How far a point of the source moved in Noor's view between two imports (metres): the
 * import centres each model again (report.sourceOrigin, report.shift). Null when the two
 * are not comparable (other units or up axis).
 */
export function placementDelta(before: ImportReport, after: ImportReport): [number, number, number] | null {
  if (before.units !== after.units || before.upAxis !== "z" || after.upAxis !== "z") return null;
  const s = UNIT_SCALE[after.units];
  const o0 = before.sourceOrigin ?? [0, 0, 0], o1 = after.sourceOrigin ?? [0, 0, 0];
  return [0, 1, 2].map((k) => (o0[k] - o1[k]) * s + (after.shift[k] - before.shift[k])) as [number, number, number];
}
