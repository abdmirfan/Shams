/**
 * Radiance scene description from Noor's model (daylight stage R2).
 *
 * Pure text generation, no THREE and no DOM, so it runs in a worker and the
 * scene never has to sit on the UI thread as one string: `sceneChunks`
 * yields pieces of at most ~1 MB that the caller streams into the engine's
 * job folder.
 *
 * Modifiers (Radiance reference manual, "Materials"):
 *  - opaque: plastic with grey reflectance ρ (visible reflectance of the
 *    material, or the stated generic default), specularity and roughness:
 *      void plastic m<i> 0 0 5 ρ ρ ρ spec rough
 *  - glazing: glass with transmissivity tn computed from the visible
 *    transmittance Tn at normal incidence by the formula in the Radiance
 *    reference manual (glass), which accounts for the two-surface
 *    reflections Radiance applies:
 *      tn = (√(0.8402528435 + 0.0072522239 Tn²) − 0.9166530661) / 0.0036261119 / Tn
 *      void glass m<i> 0 0 3 tn tn tn
 *  - screens with openness (shanasheel): not yet; they are written as their
 *    solid material and flagged by the caller.
 * Geometry: one polygon per triangle (`m<i> polygon p<t> 0 0 9 x y z ...`), except the triangles
 * the caller marks to leave out (the second face and the edges of a thin glass solid, glass.ts).
 * All names are ASCII and contain none of the characters the engine runner
 * refuses in scene files ('!', '/', '\', ':').
 *
 * Coordinates: the scene is written in a north-up frame (Radiance's +Y =
 * true north, as gensky / gendaylit / gendaymtx assume): model coordinates
 * are rotated about Z by −northDeg (the model's north angle is measured
 * counter-clockwise from model +Y to true north). Sensors use the same
 * rotation (`rotateNorthUp`).
 */

export interface RadModifier {
  kind: "plastic" | "glass";
  /** Plastic: grey visible reflectance 0..1. */
  reflectance?: number;
  specularity?: number;
  roughness?: number;
  /** Glass: visible transmittance at normal incidence, 0..1. */
  transmittance?: number;
}

export interface RadGeometry {
  /** Triangles, 9 floats each (metres, model axes, Z up). */
  positions: Float32Array;
  /** Modifier index per triangle. */
  modifier: Uint16Array | Uint32Array;
  count: number;
  /** Triangles to leave out (1), e.g. the second face of a thin glass solid (glass.ts). */
  skip?: Uint8Array | null;
}

/** Radiance glass transmissivity from normal-incidence transmittance (Radiance reference manual, glass). */
export function glassTransmissivity(tn: number): number {
  if (!(tn > 0 && tn < 1)) throw new Error(`glass transmittance ${tn} must be in (0, 1)`);
  return (Math.sqrt(0.8402528435 + 0.0072522239 * tn * tn) - 0.9166530661) / 0.0036261119 / tn;
}

const num = (x: number) => {
  // Radiance reads plain decimal or exponent forms; keep 6 significant digits (sub-mm at km scale needs more for positions).
  if (!Number.isFinite(x)) throw new Error("non-finite number in a Radiance scene");
  return Math.abs(x) < 1e-12 ? "0" : String(+x.toPrecision(9));
};

export const modifierName = (i: number) => `m${i}`;

/** The modifier definitions (small: one line per material). */
export function modifierText(mods: RadModifier[], opts: { black?: boolean } = {}): string {
  // black: opaque surfaces reflect nothing (glass unchanged), for direct-only coefficients.
  const out: string[] = [opts.black ? "# Noor daylight materials (black: direct view only)" : "# Noor daylight materials"];
  mods.forEach((m, i) => {
    if (m.kind === "glass") {
      const t = glassTransmissivity(m.transmittance ?? NaN);
      out.push(`void glass ${modifierName(i)} 0 0 3 ${num(t)} ${num(t)} ${num(t)}`);
    } else {
      const r0 = m.reflectance ?? NaN;
      if (!(r0 >= 0 && r0 <= 1)) throw new Error(`reflectance ${r0} of modifier ${i} must be in [0, 1]`);
      const r = opts.black ? 0 : r0;
      out.push(`void plastic ${modifierName(i)} 0 0 5 ${num(r)} ${num(r)} ${num(r)} ${num(opts.black ? 0 : m.specularity ?? 0)} ${num(m.roughness ?? 0)}`);
    }
  });
  return out.join("\n") + "\n";
}

/** Rotation that turns model coordinates into the north-up Radiance frame. */
export function northUp(northDeg: number): { c: number; s: number } {
  const a = (-northDeg * Math.PI) / 180;
  return { c: Math.cos(a), s: Math.sin(a) };
}

/** Rotates xyz triples in place (or into `out`) about Z into the north-up frame. */
export function rotateNorthUp(xyz: ArrayLike<number>, northDeg: number, out = new Float64Array(xyz.length)): Float64Array {
  const { c, s } = northUp(northDeg);
  for (let i = 0; i < xyz.length; i += 3) {
    const x = xyz[i], y = xyz[i + 1];
    out[i] = c * x - s * y; out[i + 1] = s * x + c * y; out[i + 2] = xyz[i + 2];
  }
  return out;
}

/** Triangle area (twice), to drop degenerate triangles Radiance would warn about. */
function degenerate(p: Float32Array, o: number): boolean {
  const ax = p[o + 3] - p[o], ay = p[o + 4] - p[o + 1], az = p[o + 5] - p[o + 2];
  const bx = p[o + 6] - p[o], by = p[o + 7] - p[o + 1], bz = p[o + 8] - p[o + 2];
  const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
  return cx * cx + cy * cy + cz * cz < 1e-16;
}

/**
 * The geometry as text pieces of about `chunkBytes` (default 1 MB), in the north-up frame.
 * `skipped` counts degenerate triangles left out.
 */
export function* sceneChunks(g: RadGeometry, northDeg: number, chunkBytes = 1 << 20): Generator<string, { skipped: number }> {
  const { c, s } = northUp(northDeg);
  let buf: string[] = [], size = 0, skipped = 0;
  const p = g.positions;
  for (let t = 0; t < g.count; t++) {
    const o = 9 * t;
    if (g.skip?.[t]) continue;
    if (degenerate(p, o)) { skipped++; continue; }
    let line = `${modifierName(g.modifier[t])} polygon p${t} 0 0 9`;
    for (let k = 0; k < 3; k++) {
      const x = p[o + 3 * k], y = p[o + 3 * k + 1];
      line += ` ${num(c * x - s * y)} ${num(s * x + c * y)} ${num(p[o + 3 * k + 2])}`;
    }
    buf.push(line);
    size += line.length + 1;
    if (size >= chunkBytes) { yield buf.join("\n") + "\n"; buf = []; size = 0; }
  }
  if (buf.length) yield buf.join("\n") + "\n";
  return { skipped };
}

/** Sensor file text (x y z dx dy dz per line) in the north-up frame. */
export function sensorText(points: ArrayLike<number>, normals: ArrayLike<number>, northDeg: number): string {
  const P = rotateNorthUp(points, northDeg), N = rotateNorthUp(normals, northDeg);
  const out: string[] = [];
  for (let i = 0; i < P.length; i += 3) out.push(`${num(P[i])} ${num(P[i + 1])} ${num(P[i + 2])} ${num(N[i])} ${num(N[i + 1])} ${num(N[i + 2])}`);
  return out.join("\n") + "\n";
}

/** Photopic illuminance (lux) from Radiance RGB irradiance: 179 · (0.265 R + 0.670 G + 0.065 B). */
export const illuminance = (r: number, g: number, b: number) => 179 * (0.265 * r + 0.67 * g + 0.065 * b);

/** Parses rtrace -I -h output (one "R G B" line per sensor) into lux. */
export function parseIlluminance(text: string, expected: number): Float64Array {
  const out = new Float64Array(expected);
  let i = 0;
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    const f = t.split(/\s+/).map(Number);
    if (f.length < 3 || f.some((x) => !Number.isFinite(x))) throw new Error(`bad rtrace line ${i + 1}: "${t.slice(0, 60)}"`);
    if (i >= expected) throw new Error(`rtrace returned more than ${expected} values`);
    out[i++] = illuminance(f[0], f[1], f[2]);
  }
  if (i !== expected) throw new Error(`rtrace returned ${i} of ${expected} values`);
  return out;
}
