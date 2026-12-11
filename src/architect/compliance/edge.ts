/**
 * EDGE input sheet: the values a user types into the EDGE app (IFC's EDGE, User Guide
 * for All Building Types v3.0: Design page "Location" and "Building Data", and the
 * envelope energy measures EEM01 window-to-wall ratio, EEM02 reflective roof, EEM03
 * reflective exterior walls, EEM04 external shading devices, EEM05 roof insulation,
 * EEM08 wall insulation, EEM09 efficiency of glass). Not an EDGE result: Noor computes
 * no EDGE savings and no certification outcome. Field names and measure codes follow
 * the v3 guide and may differ by building type and EDGE version; the sheet says so.
 *
 * Values come from Noor's model where it has them (energy-model surfaces, as the energy
 * thread's SurfaceSummary gives them); everything else is left blank for the user.
 */

/** The fields of src/energy/results.ts SurfaceSummary that the sheet reads. */
export interface EnvelopeSurface {
  kind: "wall" | "roof" | "floor" | "window" | "skylight" | "door";
  boundary: "outdoors" | "ground" | "adiabatic" | "surface";
  /** m², net of apertures for opaque faces. */
  area: number;
  /** Degrees clockwise from true north; NaN for horizontal surfaces. */
  azimuth: number;
  tilt: number;
  uValue: number;
  shgc?: number;
}

export interface EdgeModelData {
  country?: string;
  city?: string;
  /** EDGE building type as the user chose it (Homes, Offices, Retail, Hospitality, Hospitals, Education...). */
  typology?: string;
  /** Gross internal (built-up) area, m². */
  builtUpArea?: number;
  floorsAbove?: number;
  floorsBelow?: number;
  /** Floor-to-floor height including slab, m. */
  floorToFloor?: number;
  envelope?: EnvelopeSurface[];
}

export type Orientation = "N" | "E" | "S" | "W";
export const ORIENTATIONS: Orientation[] = ["N", "E", "S", "W"];

/** Quadrant of an azimuth (N = 315–45°, E = 45–135°, S = 135–225°, W = 225–315°). */
export function orientationOf(az: number): Orientation | null {
  if (!Number.isFinite(az)) return null;
  const a = ((az % 360) + 360) % 360;
  return a >= 315 || a < 45 ? "N" : a < 135 ? "E" : a < 225 ? "S" : "W";
}

export interface SheetRow {
  section: "location" | "building" | "envelope";
  code: string;
  field: string;
  value: string;
  unit: string;
  from: "model" | "project" | "blank";
  note: string;
}

const outdoorWall = (s: EnvelopeSurface) => s.kind === "wall" && s.boundary === "outdoors" && s.tilt > 60 && s.tilt < 120;
const outdoorWindow = (s: EnvelopeSurface) => s.kind === "window" && s.boundary === "outdoors";
const roof = (s: EnvelopeSurface) => s.kind === "roof" && s.boundary === "outdoors";
const sum = (a: EnvelopeSurface[]) => a.reduce((x, s) => x + s.area, 0);
const weighted = (a: EnvelopeSurface[], f: (s: EnvelopeSurface) => number | undefined) => {
  let w = 0, v = 0;
  for (const s of a) { const x = f(s); if (x != null && Number.isFinite(x)) { w += s.area; v += s.area * x; } }
  return w > 0 ? v / w : NaN;
};

export function edgeSheet(d: EdgeModelData): SheetRow[] {
  const rows: SheetRow[] = [];
  const add = (section: SheetRow["section"], code: string, field: string, value: number | string | undefined, unit: string, from: "model" | "project", note = "", digits = 2) => {
    const has = value != null && value !== "" && !(typeof value === "number" && !Number.isFinite(value));
    rows.push({ section, code, field, value: has ? (typeof value === "number" ? value.toFixed(digits) : value) : "", unit, from: has ? from : "blank", note });
  };
  add("location", "", "Country", d.country, "", "project");
  add("location", "", "City", d.city, "", "project", "EDGE offers a list of cities; pick the nearest if this one is not listed.");
  add("building", "", "Building type", d.typology, "", "project");
  add("building", "", "Built Up Area", d.builtUpArea, "m²", "model", "Gross internal area.", 1);
  add("building", "", "No. of Floors Above Grade", d.floorsAbove, "", "project", "", 0);
  add("building", "", "No. of Floors Below Grade", d.floorsBelow, "", "project", "", 0);
  add("building", "", "Floor-to-floor Height", d.floorToFloor, "m", "model", "Including slab.");
  const env = d.envelope ?? [];
  const walls = env.filter(outdoorWall), wins = env.filter(outdoorWindow), roofs = env.filter(roof);
  add("building", "", "Roof Area", roofs.length ? sum(roofs) : undefined, "m²", "model", "", 1);
  for (const o of ORIENTATIONS) add("building", "", `Building Length, ${o}`, undefined, "m", "model", "Not derived: façade length per orientation is not in the energy model's surface list.");
  add("building", "", "Façade Area Exposed to Outside Air", undefined, "%", "model", "Not derived.");
  // EEM01: WWR = window / gross wall (wall areas are net of apertures).
  const gross = (o: Orientation | null) => sum(walls.filter((s) => o == null || orientationOf(s.azimuth) === o)) + sum(wins.filter((s) => o == null || orientationOf(s.azimuth) === o));
  const win = (o: Orientation | null) => sum(wins.filter((s) => o == null || orientationOf(s.azimuth) === o));
  const wwr = (o: Orientation | null) => (env.length && gross(o) > 0 ? (100 * win(o)) / gross(o) : undefined);
  add("envelope", "EEM01", "Window-to-Wall Ratio (whole building)", wwr(null), "%", "model", "Windows ÷ (walls + windows) on outdoor-facing vertical surfaces.", 1);
  for (const o of ORIENTATIONS) add("envelope", "EEM01", `Window-to-Wall Ratio, ${o}`, wwr(o), "%", "model", "For reference; EDGE asks per orientation in some building types.", 1);
  add("envelope", "EEM02", "Roof Solar Reflectance Index (SRI)", undefined, "", "model", "Not in Noor's material data yet: enter the finish's SRI.");
  add("envelope", "EEM03", "Exterior Wall Solar Reflectivity", undefined, "%", "model", "Not in Noor's material data yet.");
  add("envelope", "EEM04", "Average Annual Shading Factor (AASF)", undefined, "", "model", "Not computed: EDGE's own shading-factor tables apply.");
  add("envelope", "EEM05", "Roof U-value", roofs.length ? weighted(roofs, (s) => s.uValue) : undefined, "W/m²K", "model", "Area-weighted, with surface resistances (ISO 6946).", 3);
  add("envelope", "EEM08", "Exterior Wall U-value", walls.length ? weighted(walls, (s) => s.uValue) : undefined, "W/m²K", "model", "Area-weighted, with surface resistances (ISO 6946).", 3);
  add("envelope", "EEM09", "Glass U-value", wins.length ? weighted(wins, (s) => s.uValue) : undefined, "W/m²K", "model", "Area-weighted (EN 673 centre-of-glass as Noor shows it; EDGE may expect whole-window).", 3);
  add("envelope", "EEM09", "Glass Solar Heat Gain Coefficient (SHGC)", wins.length ? weighted(wins, (s) => s.shgc) : undefined, "", "model", "Area-weighted.", 2);
  return rows;
}

const cell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export function edgeCsv(rows: SheetRow[], footer: string[]): string {
  return [...footer.map((f) => `# ${f}`), "section,measure,field,value,unit,source,note", ...rows.map((r) => [r.section, r.code, r.field, r.value, r.unit, r.from, r.note].map(cell).join(","))].join("\n") + "\n";
}

export function edgeJson(rows: SheetRow[], footer: string[]): string {
  return JSON.stringify({ kind: "noor-edge-input-sheet", version: 1, notice: footer, rows }, null, 2) + "\n";
}
