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
  /** Distance from the glass plane to the blades' inner edge (m). */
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
}

function check(cond: boolean, msg: string) {
  if (!cond) throw new RangeError(msg);
}

/** Elements of one device on a window of the given size. */
export function deviceElements(d: DeviceSpec, W: number, H: number): Element[] {
  const out: Element[] = [];
  switch (d.type) {
    case "overhang": {
      check(d.depth >= 0, "overhang depth must be >= 0");
      if (d.depth === 0) break;
      const z = H + (d.gap ?? 0), x0 = -(d.extLeft ?? 0), x1 = W + (d.extRight ?? 0);
      const t = (d.tilt ?? 0) * RAD;
      const dy = d.depth * Math.cos(t), dz = -d.depth * Math.sin(t);
      check(dy > 0, "overhang tilt must be below 90 deg");
      out.push({ kind: "overhang", pts: [[x0, 0, z], [x1, 0, z], [x1, dy, z + dz], [x0, dy, z + dz]], tau: 0, thickness: d.thickness ?? 0.1 });
      break;
    }
    case "fins": {
      check(d.depth >= 0, "fin depth must be >= 0");
      if (d.depth === 0) break;
      const g = d.gap ?? 0, z0 = -(d.extBelow ?? 0), z1 = H + (d.extAbove ?? 0);
      const a = (d.angle ?? 0) * RAD;
      const dx = d.depth * Math.sin(a), dy = d.depth * Math.cos(a);
      check(dy > 0, "fin angle must be within +-90 deg");
      const fin = (x: number): Element => ({ kind: "fins", pts: [[x, 0, z0], [x, 0, z1], [x + dx, dy, z1], [x + dx, dy, z0]], tau: 0, thickness: d.thickness ?? 0.1 });
      if (d.sides !== "right") out.push(fin(-g));
      if (d.sides !== "left") out.push(fin(W + g));
      break;
    }
    case "louvres": {
      check(Number.isInteger(d.count) && d.count >= 1, "louvre count must be a whole number >= 1");
      check(d.depth > 0, "louvre depth must be > 0");
      const s = d.standoff ?? 0, e = d.ext ?? 0, t = (d.tilt ?? 0) * RAD;
      const th = d.thickness ?? 0.02;
      if (d.orientation === "horizontal") {
        const dy = d.depth * Math.cos(t), dz = -d.depth * Math.sin(t);
        check(dy > 0, "louvre tilt must be within +-90 deg");
        for (let i = 0; i < d.count; i++) {
          const z = H - (i * H) / d.count;
          out.push({ kind: "louvres", pts: [[-e, s, z], [W + e, s, z], [W + e, s + dy, z + dz], [-e, s + dy, z + dz]], tau: 0, thickness: th });
        }
      } else {
        check(d.count >= 2, "vertical louvres need at least 2 blades");
        const dx = d.depth * Math.sin(t), dy = d.depth * Math.cos(t);
        check(dy > 0, "louvre tilt must be within +-90 deg");
        for (let i = 0; i < d.count; i++) {
          const x = (i * W) / (d.count - 1);
          out.push({ kind: "louvres", pts: [[x, s, -e], [x, s, H + e], [x + dx, s + dy, H + e], [x + dx, s + dy, -e]], tau: 0, thickness: th });
        }
      }
      break;
    }
    case "screen": {
      check(d.standoff > 0, "screen standoff must be > 0");
      check(d.openness >= 0 && d.openness <= 1, "screen openness must be between 0 and 1");
      const xs = d.extSides ?? 0, zb = -(d.extBottom ?? 0), zt = H + (d.extTop ?? 0), y = d.standoff;
      out.push({ kind: "screen", pts: [[-xs, y, zb], [W + xs, y, zb], [W + xs, y, zt], [-xs, y, zt]], tau: d.openness, thickness: d.thickness ?? 0.03 });
      break;
    }
    case "reveal": {
      check(d.depth >= 0, "reveal depth must be >= 0");
      if (d.depth === 0) break;
      const r = d.depth;
      out.push({ kind: "reveal", pts: [[0, 0, H], [W, 0, H], [W, r, H], [0, r, H]], tau: 0, thickness: 0 });
      out.push({ kind: "reveal", pts: [[0, 0, 0], [0, 0, H], [0, r, H], [0, r, 0]], tau: 0, thickness: 0 });
      out.push({ kind: "reveal", pts: [[W, 0, 0], [W, 0, H], [W, r, H], [W, r, 0]], tau: 0, thickness: 0 });
      break;
    }
  }
  return out;
}

export function elementsFor(devices: DeviceSpec[], W: number, H: number): Element[] {
  return devices.flatMap((d) => deviceElements(d, W, H));
}

/** Presets used by the panel. Depth 0 means "to be sized". */
export function eggCrate(depth: number, finDepth = depth): DeviceSpec[] {
  return [
    { type: "overhang", depth },
    { type: "fins", sides: "both", depth: finDepth },
  ];
}
