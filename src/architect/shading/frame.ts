/**
 * Window frames for the shading device designer.
 *
 * Local coordinates of a window (metres):
 *   x along the wall, to the RIGHT as seen from outside, 0 at the left edge;
 *   y along the OUTWARD normal, 0 on the glass plane;
 *   z up the glass, 0 at the sill.
 * The glass occupies [0, width] x {0} x [0, height].
 *
 * A frame lives in the same axes as the sun vectors it is used with
 * (true-north axes for a typed-in window, model axes for a model window).
 */
export type Vec3 = [number, number, number];

export interface WindowFrame {
  /** World position of the bottom-left corner seen from outside. */
  origin: Vec3;
  /** Unit vector along the width (to the right seen from outside). */
  u: Vec3;
  /** Unit vector up the glass. */
  v: Vec3;
  /** Unit outward normal. */
  n: Vec3;
  width: number;
  height: number;
}

const RAD = Math.PI / 180;

export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  if (!(l > 0)) throw new RangeError("zero-length vector");
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** In-plane "up" and "right" for an outward normal. Horizontal glass (skylight) uses +Y as its up. */
export function axesForNormal(nIn: Vec3): { u: Vec3; v: Vec3; n: Vec3 } {
  const n = norm(nIn);
  let v: Vec3;
  if (Math.abs(n[2]) > 0.999999) {
    v = norm([-n[1] * n[0], 1 - n[1] * n[1], -n[1] * n[2]]);
  } else {
    v = norm([-n[2] * n[0], -n[2] * n[1], 1 - n[2] * n[2]]);
  }
  const u = cross(v, n);
  return { u, v, n };
}

/**
 * A vertical window typed in by the user.
 * @param azimuthDeg compass direction the window FACES (outward normal), clockwise from north (180 = south).
 * @param sill height of the sill above ground (m); only moves the frame, not the shading maths.
 */
export function verticalWindow(azimuthDeg: number, width: number, height: number, sill = 0): WindowFrame {
  if (!(width > 0 && height > 0)) throw new RangeError("window width and height must be positive");
  const a = azimuthDeg * RAD;
  const { u, v, n } = axesForNormal([Math.sin(a), Math.cos(a), 0]);
  return { origin: [-(width / 2) * u[0], -(width / 2) * u[1], sill], u, v, n, width, height };
}

/** Facing azimuth of a frame's normal, clockwise from the +Y axis of its axes (deg, 0-360). */
export function facingAzimuth(f: WindowFrame): number {
  const az = Math.atan2(f.n[0], f.n[1]) / RAD;
  return (az + 360) % 360;
}

/** World direction -> local (x, y, z). */
export function toLocalDir(f: WindowFrame, d: Vec3): Vec3 {
  return [dot(d, f.u), dot(d, f.n), dot(d, f.v)];
}

/** Local point -> world. */
export function toWorld(f: WindowFrame, p: Vec3): Vec3 {
  const o = f.origin;
  return [
    o[0] + p[0] * f.u[0] + p[1] * f.n[0] + p[2] * f.v[0],
    o[1] + p[0] * f.u[1] + p[1] * f.n[1] + p[2] * f.v[1],
    o[2] + p[0] * f.u[2] + p[1] * f.n[2] + p[2] * f.v[2],
  ];
}

export interface FittedWindow {
  frame: WindowFrame;
  /** Glass area / frame rectangle area: below ~0.95 the glass is not a rectangle and results are for its bounding rectangle. */
  fill: number;
  /** Largest distance of a vertex from the fitted plane (m). */
  planarity: number;
}

/**
 * Fit a window frame to glass triangles (xyz interleaved, 9 floats per triangle).
 * The normal is the area-weighted triangle normal, so winding decides which side is "outside";
 * pass flip = true to turn it round.
 */
export function windowFromTriangles(tris: ArrayLike<number>, flip = false): FittedWindow {
  const nt = Math.floor(tris.length / 9);
  if (nt < 1) throw new RangeError("no glass triangles");
  let nx = 0, ny = 0, nz = 0, area = 0, cx = 0, cy = 0, cz = 0;
  for (let t = 0; t < nt; t++) {
    const o = t * 9;
    const ax = tris[o + 3] - tris[o], ay = tris[o + 4] - tris[o + 1], az = tris[o + 5] - tris[o + 2];
    const bx = tris[o + 6] - tris[o], by = tris[o + 7] - tris[o + 1], bz = tris[o + 8] - tris[o + 2];
    const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx;
    const a2 = Math.hypot(x, y, z);
    nx += x; ny += y; nz += z;
    area += a2 / 2;
    cx += ((tris[o] + tris[o + 3] + tris[o + 6]) / 3) * a2;
    cy += ((tris[o + 1] + tris[o + 4] + tris[o + 7]) / 3) * a2;
    cz += ((tris[o + 2] + tris[o + 5] + tris[o + 8]) / 3) * a2;
  }
  if (!(area > 0)) throw new RangeError("glass triangles have no area");
  const twice = area * 2;
  const c: Vec3 = [cx / twice, cy / twice, cz / twice];
  let n: Vec3;
  try { n = norm([nx, ny, nz]); } catch { throw new RangeError("glass faces point both ways; select one pane"); }
  if (flip) n = [-n[0], -n[1], -n[2]];
  const { u, v } = axesForNormal(n);
  let umin = Infinity, umax = -Infinity, vmin = Infinity, vmax = -Infinity, dev = 0;
  for (let i = 0; i + 2 < tris.length; i += 3) {
    const d: Vec3 = [tris[i] - c[0], tris[i + 1] - c[1], tris[i + 2] - c[2]];
    const a = dot(d, u), b = dot(d, v);
    umin = Math.min(umin, a); umax = Math.max(umax, a);
    vmin = Math.min(vmin, b); vmax = Math.max(vmax, b);
    dev = Math.max(dev, Math.abs(dot(d, n)));
  }
  const width = umax - umin, height = vmax - vmin;
  const origin: Vec3 = [c[0] + umin * u[0] + vmin * v[0], c[1] + umin * u[1] + vmin * v[1], c[2] + umin * u[2] + vmin * v[2]];
  return { frame: { origin, u, v, n, width, height }, fill: area / (width * height), planarity: dev };
}
