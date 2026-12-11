/**
 * Material library access: built-in entries (data.ts), glazing values derived
 * from their panes (glazing.ts), the project's custom materials and the
 * user's personal library (localStorage). Pure functions plus one small
 * registry of custom materials; no THREE, no DOM except localStorage.
 */
import { CONSTRUCTIONS, LIBRARY_VERSION, MATERIALS } from "./data";
import { glazingPerformance } from "./glazing";
import { MATERIAL_SOURCES } from "./sources";
import { constructionUValue, type UValueResult } from "./uvalue";
import { PROPERTY_UNITS, type Category, type Construction, type Material, type PropertyKey, type PropertyValue } from "./types";

export { LIBRARY_VERSION, MATERIAL_SOURCES, CONSTRUCTIONS };

const GLAZING_SRC = (what: string) => [
  { id: "igdb", where: "glass layers (spectral averages at normal incidence)" },
  { id: what === "u" ? "en673" : "en410", where: what === "u" ? "U value, vertical glazing, air gap" : "multiple reflections and secondary heat transfer (he 23, hi 8)" },
];

/** Fills VT, SHGC, U and outside reflectances of the glazing entries from their panes. */
function withGlazing(m: Material): Material {
  if (!m.glazing) return m;
  const r = glazingPerformance(m.glazing);
  const d = (value: number, what: string, note?: string): PropertyValue => ({ value: round(value, 3), status: "derived", sources: GLAZING_SRC(what), ...(note ? { note } : {}) });
  const outer = m.glazing.panes[0];
  return {
    ...m,
    props: {
      ...m.props,
      vt: d(r.vt, "vt"),
      shgc: d(r.shgc, "g", "EN 410 total solar energy transmittance g (= SHGC at normal incidence), centre of glass. Energy simulations use the panes in EnergyPlus's own window model, whose SHGC can differ by up to 0.02."),
      uValue: d(r.uValue, "u", "EN 673 centre-of-glass U value (vertical, 15 K, 283 K mean). Frames add to the window's U value. Energy simulations use the panes in EnergyPlus's own window model (NFRC-type conditions), whose U differs: double clear 2.69 against 2.87 W/m²K here."),
      solTrans: d(r.solTrans, "g"),
      solReflOut: d(r.solReflOut, "g"),
      visReflOut: d(r.visReflOut, "vt"),
      emissivity: { value: outer.irFront, status: "checked", sources: [{ id: "igdb", where: `${outer.name}: front hemispherical emissivity` }] },
    },
  };
}

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

const BUILTIN: Material[] = MATERIALS.map(withGlazing);
const builtinById = new Map(BUILTIN.map((m) => [m.id, m]));

// ---------------------------------------------------------------- custom materials

/** Custom materials of the open project (saved in the .noor file). */
let projectCustom: Material[] = [];
/** The user's personal library (localStorage), offered in every project. */
let personal: Material[] = loadPersonal();
const listeners = new Set<() => void>();
export const onLibraryChange = (f: () => void) => { listeners.add(f); return () => listeners.delete(f); };
const changed = () => listeners.forEach((f) => f());

export const PERSONAL_KEY = "noor.materials.personal";

function loadPersonal(): Material[] {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(PERSONAL_KEY) : null;
    return raw ? cleanCustomMaterials(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

export function setProjectMaterials(list: Material[]) {
  projectCustom = cleanCustomMaterials(list);
  changed();
}
export const projectMaterials = (): Material[] => projectCustom.slice();
export const personalMaterials = (): Material[] => personal.slice();

/** Adds or replaces a custom material in the project (and, when asked, in the personal library). */
export function saveCustomMaterial(m: Material, alsoPersonal = false) {
  const clean = cleanCustomMaterials([m])[0];
  if (!clean) throw new Error("invalid material");
  projectCustom = [...projectCustom.filter((x) => x.id !== clean.id), clean];
  if (alsoPersonal) {
    personal = [...personal.filter((x) => x.id !== clean.id), clean];
    try { localStorage.setItem(PERSONAL_KEY, JSON.stringify(personal)); } catch { /* private mode: project copy is enough */ }
  }
  changed();
}

export function removePersonalMaterial(id: string) {
  personal = personal.filter((x) => x.id !== id);
  try { localStorage.setItem(PERSONAL_KEY, JSON.stringify(personal)); } catch { /* ignore */ }
  changed();
}

/** New id for a custom material (never clashes with the built-in ids). */
export function newCustomId(name: string): string {
  const base = "custom-" + (name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "material");
  let id = base, n = 2;
  while (getMaterial(id)) id = `${base}-${n++}`;
  return id;
}

const CATEGORIES: Category[] = ["masonry", "concrete", "plaster", "stone", "finish", "wood", "screen", "metal", "insulation", "membrane", "glazing", "ground", "fill", "generic"];
const RANGES: Partial<Record<PropertyKey, [number, number]>> = {
  visRefl: [0, 1], specularity: [0, 1], roughness: [0, 1], solAbs: [0, 1], emissivity: [0, 1], vt: [0, 1], shgc: [0, 1],
  solTrans: [0, 1], solReflOut: [0, 1], visReflOut: [0, 1], openness: [0, 1], uValue: [0, 10],
  conductivity: [0.001, 500], density: [1, 20000], specificHeat: [100, 5000], mu: [1, 1e6],
};

/**
 * Validates custom materials read from a project file or localStorage. A
 * custom value's source is what the user typed (citation), kept as given.
 */
export function cleanCustomMaterials(input: unknown): Material[] {
  if (!Array.isArray(input)) return [];
  const out: Material[] = [];
  const seen = new Set<string>();
  for (const x of input) {
    if (!x || typeof x !== "object") continue;
    const o = x as Record<string, any>;
    if (typeof o.id !== "string" || !/^custom-[a-z0-9-]{1,40}$/.test(o.id) || seen.has(o.id)) continue;
    const en = typeof o.names?.en === "string" ? o.names.en.slice(0, 120) : "";
    const ar = typeof o.names?.ar === "string" ? o.names.ar.slice(0, 120) : "";
    if (!en && !ar) continue;
    const props: Partial<Record<PropertyKey, PropertyValue>> = {};
    for (const [k, range] of Object.entries(RANGES) as [PropertyKey, [number, number]][]) {
      const p = o.props?.[k];
      if (!p || typeof p.value !== "number" || !Number.isFinite(p.value) || p.value < range[0] || p.value > range[1]) continue;
      const sources = Array.isArray(p.sources)
        ? p.sources.filter((s: any) => s && typeof s.id === "string").slice(0, 4).map((s: any) => ({ id: String(s.id).slice(0, 300), where: String(s.where ?? "").slice(0, 300) }))
        : [];
      props[k] = { value: p.value, status: "checked", sources, ...(typeof p.note === "string" ? { note: p.note.slice(0, 1000) } : {}) };
    }
    seen.add(o.id);
    out.push({
      id: o.id, custom: true,
      names: { en: en || ar, ar: ar || en },
      category: CATEGORIES.includes(o.category) ? o.category : "generic",
      props,
      ...(typeof o.note === "string" ? { note: o.note.slice(0, 1000) } : {}),
    });
  }
  return out;
}

// ---------------------------------------------------------------- lookup

export function getMaterial(id: string): Material | undefined {
  return builtinById.get(id) ?? projectCustom.find((m) => m.id === id) ?? personal.find((m) => m.id === id);
}
export const builtinMaterials = (): readonly Material[] => BUILTIN;
/** Every material offered in the picker: built-in, then project, then personal (project copy wins). */
export function allMaterials(): Material[] {
  const ids = new Set(projectCustom.map((m) => m.id));
  return [...BUILTIN, ...projectCustom, ...personal.filter((m) => !ids.has(m.id))];
}

/** One property value, or undefined when the material has none (unsourced). */
export function prop(id: string, key: PropertyKey): number | undefined {
  return getMaterial(id)?.props[key]?.value;
}
export const unitOf = (key: PropertyKey) => PROPERTY_UNITS[key];

/** Arabic and Latin folded for search: no diacritics or tatweel; alef, ya, ta marbuta and gaf variants merged. */
export function foldSearch(s: string): string {
  return s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[ً-ٰٕـ]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/[گڭ]/g, "ك").replace(/ؤ/g, "و").replace(/ئ/g, "ي");
}

/** Materials whose name (either language), id or category contains every word of the query. */
export function searchMaterials(query: string, list: Material[] = allMaterials()): Material[] {
  const words = foldSearch(query).split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter((m) => {
    const hay = foldSearch(`${m.names.en} ${m.names.ar} ${m.id} ${m.category}`);
    return words.every((w) => hay.includes(w));
  });
}

// ---------------------------------------------------------------- constructions

export const getConstruction = (id: string): Construction | undefined => CONSTRUCTIONS.find((c) => c.id === id);

export function constructionU(c: Construction): UValueResult {
  return constructionUValue(c.kind, c.layers, (id) => prop(id, "conductivity"), c.exposure);
}

/** Every source id a material uses (for the Methods page and the source detail). */
export function sourcesOf(m: Material): string[] {
  const ids = new Set<string>();
  for (const p of Object.values(m.props)) for (const s of p?.sources ?? []) ids.add(s.id);
  return [...ids];
}

/** Short value for display: the ONE value, rounded to what the source supports. */
export function formatValue(key: PropertyKey, value: number): string {
  const unit = PROPERTY_UNITS[key];
  let s: string;
  if (key === "density" || key === "specificHeat" || key === "mu") s = String(Math.round(value));
  else if (key === "conductivity") s = value >= 10 ? String(Math.round(value)) : String(+value.toPrecision(value < 0.1 ? 2 : 3));
  else s = value.toFixed(2);
  return unit === "–" ? s : `${s} ${unit}`;
}
