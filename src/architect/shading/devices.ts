/**
 * Shading devices as flat elements in window-local coordinates (see frame.ts).
 * Every element is a planar quad; its thickness is used for display and export
 * only (the shading maths treats elements as thin sheets, like Ladybug's and
 * Olgyay's methods).
 */
import type { Vec3 } from "./frame";

const RAD = Math.PI / 180;

export interface Overhang {
  type: "overhang";
  /** Projection from the wall (m), measured along the overhang. */
  depth: number;
  /** Height of the overhang's wall edge above the window head (m). */
  gap?: number;
  /** Extension past the left / right jamb (m). */
  extLeft?: number;
  extRight?: number;
  /** Tilt of the outer edge below horizontal (deg, 0 = horizontal, positive = drooping). */
  tilt?: number;
  thickness?: number;
}

export interface Fins {
  type: "fins";
  sides: "left" | "right" | "both";
  /** Projection from the wall (m). */
  depth: number;
  /** Distance of the fin from the jamb, sideways (m). */
  gap?: number;
  /** Extension above the head / below the sill (m). */
  extAbove?: number;
  extBelow?: number;
  /** Rotation about the vertical (deg); positive swings the outer edge to the right seen from outside. */
  angle?: number;
  thickness?: number;
}

export interface Louvres {
  type: "louvres";
  orientation: "horizontal" | "vertical";
  /** Number of blades (horizontal: top blade at the head, spacing height/count; vertical: first and last at the jambs). */
  count: number;
  /** Blade depth (m). */
  depth: number;
  /**
   * Distance from the glass plane to the blades' inner edge (m, >= 0).
   *
   * Every bank sits in a frame, as real louvre banks do (review B3): horizontal blades span
   * between two side members as deep as the blades; vertical blades hang from a head member as
   * deep as the blades. When the distance is > 0, plates also close the gap between the glass and
   * the blades at the top and the sides. Without them, sun reaches the glass through that gap or
   * past the blade ends whatever the blade depth.
   */
  standoff?: number;
  /** Horizontal blades: outer edge down (deg). Vertical blades: outer edge to the right (deg). */
  tilt?: number;
  /** Extension of each blade past the window on both ends (m). */
  ext?: number;
  thickness?: number;
}

export interface Screen {
  type: "screen";
  /** Distance from the glass plane (m). */
  standoff: number;
  /** Open fraction of the screen (0-1). Direct sun through the screen is multiplied by it (angle-independent equivalent). */
  openness: number;
  extTop?: number;
  extBottom?: number;
  extSides?: number;
  thickness?: number;
}

/** The window set back in the wall: head and jambs shade like a short overhang and fins. */
export interface Reveal {
  type: "reveal";
  depth: number;
}

export type DeviceSpec = Overhang | Fins | Louvres | Screen | Reveal;

export interface Element {
  kind: DeviceSpec["type"];
  /** Quad corners, local coordinates, in order round the edge. */
  pts: [Vec3, Vec3, Vec3, Vec3];
  /** Direct-sun transmittance of the element (0 = opaque). */
  tau: number;
  thickness: number;
  /**
   * Local direction the element is thickened towards in exports (the side away from the glass
   * or the opening): overhangs and horizontal blades up, fins and cheeks outward from the
   * jamb, vertical blades +x, screens outward. Only its sign against the quad normal matters.
   */
  side?: Vec3;
  /**
   * Member k of n equal blades, each the previous one moved by `step` (local). The coverage
   * code builds the union of such a set exactly in one pass (coverage.ts familyPieces).
   */
  family?: { id: number; k: number; n: number; step: Vec3 };
}

function check(cond: boolean, msg: string) {
  if (!cond) throw new RangeError(msg);
}

/** Largest number of louvre blades (a 1.6 m window with 100 blades has 16 mm spacing). */
export const MAX_BLADES = 100;

const UP: Vec3 = [0, 0, 1], LEFT: Vec3 = [-1, 0, 0], RIGHT: Vec3 = [1, 0, 0], OUT: Vec3 = [0, 1, 0];

/** Elements of one device on a window of the given size. `familyId` tags louvre blades (see Element.family). */
export function deviceElements(d: DeviceSpec, W: number, H: number, familyId = 0): Element[] {
  const out: Element[] = [];
  switch (d.type) {
    case "overhang": {
      check(d.depth >= 0, "overhang depth must be >= 0");
      if (d.depth === 0) break;
      const z = H + (d.gap ?? 0), x0 = -(d.extLeft ?? 0), x1 = W + (d.extRight ?? 0);
      const t = (d.tilt ?? 0) * RAD;
      const dy = d.depth * Math.cos(t), dz = -d.depth * Math.sin(t);
      check(dy > 0, "overhang tilt must be below 90 deg");
      out.push({ kind: "overhang", pts: [[x0, 0, z], [x1, 0, z], [x1, dy, z + dz], [x0, dy, z + dz]], tau: 0, thickness: d.thickness ?? 0.1, side: UP });
      break;
    }
    case "fins": {
      check(d.depth >= 0, "fin depth must be >= 0");
      if (d.depth === 0) break;
      const g = d.gap ?? 0, z0 = -(d.extBelow ?? 0), z1 = H + (d.extAbove ?? 0);
      const a = (d.angle ?? 0) * RAD;
      const dx = d.depth * Math.sin(a), dy = d.depth * Math.cos(a);
      check(dy > 0, "fin angle must be within +-90 deg");
      const fin = (x: number, side: Vec3): Element => ({ kind: "fins", pts: [[x, 0, z0], [x, 0, z1], [x + dx, dy, z1], [x + dx, dy, z0]], tau: 0, thickness: d.thickness ?? 0.1, side });
      if (d.sides !== "right") out.push(fin(-g, LEFT));
      if (d.sides !== "left") out.push(fin(W + g, RIGHT));
      break;
    }
    case "louvres": {
      check(Number.isInteger(d.count) && d.count >= 1 && d.count <= MAX_BLADES, `louvre count must be a whole number from 1 to ${MAX_BLADES}`);
      check(d.depth > 0, "louvre depth must be > 0");
      check((d.standoff ?? 0) >= 0, "louvre distance from the glass must be >= 0 (blades behind the glass are not modelled)");
      check((d.ext ?? 0) >= 0, "louvre extension must be >= 0");
      const s = d.standoff ?? 0, e = d.ext ?? 0, t = (d.tilt ?? 0) * RAD;
      const th = d.thickness ?? 0.02;
      const n = d.count;
      if (d.orientation === "horizontal") {
        const dy = d.depth * Math.cos(t), dz = -d.depth * Math.sin(t);
        check(dy > 0, "louvre tilt must be within +-90 deg");
        const step: Vec3 = [0, 0, -H / n];
        for (let i = 0; i < n; i++) {
          const z = H - (i * H) / n;
          out.push({ kind: "louvres", pts: [[-e, s, z], [W + e, s, z], [W + e, s + dy, z + dz], [-e, s + dy, z + dz]], tau: 0, thickness: th, side: UP, family: { id: familyId, k: i, n, step } });
        }
        // Frame: side members at both ends of the bank, as deep as the blades (low sun from the side
        // would otherwise pass between the blades past their ends), and a head plate over the gap.
        for (const [x, side] of [[-e, LEFT], [W + e, RIGHT]] as [number, Vec3][]) {
          if (s > 0) out.push({ kind: "louvres", pts: [[x, 0, 0], [x, 0, H], [x, s, H], [x, s, 0]], tau: 0, thickness: th, side });
          out.push({ kind: "louvres", pts: [[x, s, 0], [x, s, H], [x, s + dy, H + dz], [x, s + dy, dz]], tau: 0, thickness: th, side });
        }
        if (s > 0) out.push({ kind: "louvres", pts: [[-e, 0, H], [W + e, 0, H], [W + e, s, H], [-e, s, H]], tau: 0, thickness: th, side: UP });
      } else {
        check(n >= 2, "vertical louvres need at least 2 blades");
        const dx = d.depth * Math.sin(t), dy = d.depth * Math.cos(t);
        check(dy > 0, "louvre tilt must be within +-90 deg");
        const step: Vec3 = [W / (n - 1), 0, 0];
        for (let i = 0; i < n; i++) {
          const x = (i * W) / (n - 1);
          out.push({ kind: "louvres", pts: [[x, s, -e], [x, s, H + e], [x + dx, s + dy, H + e], [x + dx, s + dy, -e]], tau: 0, thickness: th, side: RIGHT, family: { id: familyId, k: i, n, step } });
        }
        // Frame: a head member as deep as the blades (high sun would otherwise pass down between
        // the blades past their tops), and cheeks closing the gap at both jambs.
        const zt = H + e;
        if (s > 0) out.push({ kind: "louvres", pts: [[0, 0, zt], [W, 0, zt], [W, s, zt], [0, s, zt]], tau: 0, thickness: th, side: UP });
        out.push({ kind: "louvres", pts: [[0, s, zt], [W, s, zt], [W + dx, s + dy, zt], [dx, s + dy, zt]], tau: 0, thickness: th, side: UP });
        if (s > 0) {
          out.push({ kind: "louvres", pts: [[0, 0, -e], [0, 0, zt], [0, s, zt], [0, s, -e]], tau: 0, thickness: th, side: LEFT });
          out.push({ kind: "louvres", pts: [[W, 0, -e], [W, 0, zt], [W, s, zt], [W, s, -e]], tau: 0, thickness: th, side: RIGHT });
        }
      }
      break;
    }
    case "screen": {
      check(d.standoff > 0, "screen standoff must be > 0");
      check(d.openness >= 0 && d.openness <= 1, "screen openness must be between 0 and 1");
      const xs = d.extSides ?? 0, zb = -(d.extBottom ?? 0), zt = H + (d.extTop ?? 0), y = d.standoff;
      out.push({ kind: "screen", pts: [[-xs, y, zb], [W + xs, y, zb], [W + xs, y, zt], [-xs, y, zt]], tau: d.openness, thickness: d.thickness ?? 0.03, side: OUT });
      break;
    }
    case "reveal": {
      check(d.depth >= 0, "reveal depth must be >= 0");
      if (d.depth === 0) break;
      const r = d.depth;
      out.push({ kind: "reveal", pts: [[0, 0, H], [W, 0, H], [W, r, H], [0, r, H]], tau: 0, thickness: 0, side: UP });
      out.push({ kind: "reveal", pts: [[0, 0, 0], [0, 0, H], [0, r, H], [0, r, 0]], tau: 0, thickness: 0, side: LEFT });
      out.push({ kind: "reveal", pts: [[W, 0, 0], [W, 0, H], [W, r, H], [W, r, 0]], tau: 0, thickness: 0, side: RIGHT });
      break;
    }
  }
  return out;
}

export function elementsFor(devices: DeviceSpec[], W: number, H: number): Element[] {
  return devices.flatMap((d, i) => deviceElements(d, W, H, i));
}

/** Presets used by the panel. Depth 0 means "to be sized". */
export function eggCrate(depth: number, finDepth = depth): DeviceSpec[] {
  return [
    { type: "overhang", depth },
    { type: "fins", sides: "both", depth: finDepth },
  ];
}
