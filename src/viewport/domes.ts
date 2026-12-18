/**
 * Drawing of the sky dome, radiation dome and radiation rose around a point
 * (own code, Ladybug-like look). Each component is built in true-north axes
 * (x east, y north, z up) and turned by the site's north angle (counter-
 * clockwise from model +Y, as the sun path). Colours come from the result
 * material (per-pixel palette lookup of a "value" attribute), so the legend
 * and the colour set apply exactly as on the analysis grids.
 *
 * - Sky dome: each sky patch is a curved quad on a hemisphere of radius R,
 *   one flat colour per patch, thin outlines between patches.
 * - Radiation dome: a hemisphere whose vertices are the dome directions,
 *   coloured by the value of each direction (smooth between them); the best
 *   direction is marked by a line from the centre.
 * - Radiation rose: one petal per direction on the ground, its length
 *   proportional to the value (the largest reaches R).
 * domeScene places them: the drawings of one station share a compass ring
 * (N/E/S/W) and are turned together by the north angle.
 */
import * as THREE from "three";
import type { Legend } from "../analysis/colors";
import type { SkyPatches } from "../analysis/sky";
import { viewColors } from "../theme";
import { resultMaterial } from "./resultmaterial";
import { circle, disposeTree, label, segments } from "./sunpath";

const D2R = Math.PI / 180;
/** Default opacity of the coloured fills: the colours stay readable and the building inside reads through. */
export const DOME_OPACITY = 0.5;

/** Sets the opacity of every coloured fill (domes and rose) under `root`, live; outlines, markers and labels keep theirs. */
export function setDomeOpacity(root: THREE.Object3D, opacity: number) {
  root.traverse((o) => {
    if (!o.userData.domeFill) return;
    const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial;
    applyFillOpacity(m, opacity, !!o.userData.shell);
  });
}

function applyFillOpacity(mat: THREE.MeshBasicMaterial, opacity: number, shell: boolean) {
  const a = Math.min(1, Math.max(0.1, opacity));
  const transparent = shell || a < 1;
  if (mat.transparent !== transparent) mat.needsUpdate = true;
  mat.transparent = transparent;
  mat.opacity = a;
  // Shells never write depth (they are seen through from outside); the flat rose does once it is opaque.
  mat.depthWrite = !shell && a >= 1;
}

export interface CompassLabels { N: string; E: string; S: string; W: string }

/**
 * A mesh coloured by its "value" attribute. Domes (`shell`) are drawn see-through from outside, so the
 * building inside stays visible: their triangles wind inwards, so the near side is the back side.
 */
function valueMesh(pos: number[], val: number[], legend: Legend, index?: number[], shell = false, opacity = DOME_OPACITY): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("value", new THREE.Float32BufferAttribute(val, 1));
  if (index) g.setIndex(index);
  g.computeVertexNormals();
  const mat = resultMaterial(legend);
  if (shell) mat.side = THREE.BackSide;
  applyFillOpacity(mat, opacity, shell);
  const m = new THREE.Mesh(g, mat);
  m.userData.domeFill = true;
  m.userData.shell = shell;
  if (shell) m.renderOrder = 5;
  m.userData.noAO = true;
  m.castShadow = false;
  m.receiveShadow = false;
  return m;
}

const onSphere = (alt: number, az: number, R: number): [number, number, number] => {
  const c = Math.cos(alt);
  return [R * c * Math.sin(az), R * c * Math.cos(az), R * Math.sin(alt)];
};

/** Compass ring (two circles, ticks every 10 deg) and N/E/S/W letters around radius R, in true-north axes. */
export function compass(R: number, labels: CompassLabels): THREE.Group {
  const C = viewColors();
  const g = new THREE.Group();
  g.add(circle(R, 0, C.ring, 0.9), circle(R * 1.05, 0, C.ring, 0.9));
  const ticks: number[] = [];
  for (let a = 0; a < 360; a += 10) {
    const r = a * D2R, l = a % 90 === 0 ? 0.12 : 0.05;
    ticks.push(Math.sin(r) * R * 1.05, Math.cos(r) * R * 1.05, 0, Math.sin(r) * R * (1.05 + l), Math.cos(r) * R * (1.05 + l), 0);
  }
  g.add(segments(ticks, C.tick, 1));
  ["N", "E", "S", "W"].forEach((k, i) => {
    const s = label(labels[k as keyof CompassLabels], C.labelCard, 64, true);
    const r = i * 90 * D2R, d = R * 1.28;
    s.position.set(Math.sin(r) * d, Math.cos(r) * d, 0);
    s.scale.multiplyScalar(R * 0.12);
    s.userData.compass = k;
    g.add(s);
  });
  return g;
}

/** Sky dome: one quad per patch (flat colour), outlines between patches. */
export function skyDomeObject(patches: SkyPatches, values: ArrayLike<number>, legend: Legend, R: number, opacity = DOME_OPACITY): THREE.Group {
  const pos: number[] = [], val: number[] = [], lines: number[] = [];
  const C = viewColors();
  for (const row of patches.rows) {
    const cap = row.count === 1;
    if (cap) {
      const v = values[row.first];
      const seg = 36;
      for (let s = 0; s < seg; s++) {
        const a0 = (2 * Math.PI * s) / seg, a1 = (2 * Math.PI * (s + 1)) / seg;
        pos.push(...onSphere(row.low, a0, R), ...onSphere(row.low, a1, R), 0, 0, R);
        val.push(v, v, v);
      }
      continue;
    }
    const w = (2 * Math.PI) / row.count;
    const sub = Math.max(1, Math.ceil(w / (4 * D2R)));
    const lsub = 3;
    for (let j = 0; j < row.count; j++) {
      const v = values[row.first + j];
      const az0 = patches.azimuth[row.first + j] - w / 2;
      for (let s = 0; s < sub; s++) {
        const a0 = az0 + (w * s) / sub, a1 = az0 + (w * (s + 1)) / sub;
        for (let k = 0; k < lsub; k++) {
          const h0 = row.low + ((row.high - row.low) * k) / lsub, h1 = row.low + ((row.high - row.low) * (k + 1)) / lsub;
          const p00 = onSphere(h0, a0, R), p01 = onSphere(h0, a1, R), p10 = onSphere(h1, a0, R), p11 = onSphere(h1, a1, R);
          pos.push(...p00, ...p01, ...p11, ...p00, ...p11, ...p10);
          for (let q = 0; q < 6; q++) val.push(v);
        }
      }
      // Outline: the patch's left edge, and its lower edge.
      const Ro = R * 1.002;
      for (let k = 0; k < lsub; k++) {
        const h0 = row.low + ((row.high - row.low) * k) / lsub, h1 = row.low + ((row.high - row.low) * (k + 1)) / lsub;
        lines.push(...onSphere(h0, az0, Ro), ...onSphere(h1, az0, Ro));
      }
      for (let s = 0; s < sub; s++) lines.push(...onSphere(row.low, az0 + (w * s) / sub, Ro), ...onSphere(row.low, az0 + (w * (s + 1)) / sub, Ro));
    }
  }
  // Lower edge of the zenith cap.
  const capRow = patches.rows[patches.rows.length - 1];
  for (let s = 0; s < 48; s++) lines.push(...onSphere(capRow.low, (2 * Math.PI * s) / 48, R * 1.002), ...onSphere(capRow.low, (2 * Math.PI * (s + 1)) / 48, R * 1.002));
  const g = new THREE.Group();
  g.add(valueMesh(pos, val, legend, undefined, true, opacity));
  g.add(segments(lines, C.ring, 0.55));
  return g;
}

/** Radiation dome: hemisphere through the dome directions (rows from the horizon up, zenith last), smooth colours. */
export function radiationDomeObject(azimuthCount: number, altitudeCount: number, vectors: ArrayLike<number>, values: ArrayLike<number>, legend: Legend, R: number, best: number, opacity = DOME_OPACITY): THREE.Group {
  const n = azimuthCount * altitudeCount + 1;
  const pos: number[] = [];
  for (let i = 0; i < n; i++) pos.push(vectors[3 * i] * R, vectors[3 * i + 1] * R, vectors[3 * i + 2] * R);
  const val = Array.from({ length: n }, (_, i) => values[i]);
  const idx: number[] = [];
  const at = (r: number, j: number) => r * azimuthCount + (j % azimuthCount);
  for (let r = 0; r < altitudeCount - 1; r++) for (let j = 0; j < azimuthCount; j++) idx.push(at(r, j), at(r, j + 1), at(r + 1, j + 1), at(r, j), at(r + 1, j + 1), at(r + 1, j));
  const top = altitudeCount - 1, z = n - 1;
  for (let j = 0; j < azimuthCount; j++) idx.push(at(top, j), at(top, j + 1), z);
  const g = new THREE.Group();
  g.add(valueMesh(pos, val, legend, idx, true, opacity));
  // Thin altitude rings every 30 deg for reading the dome.
  const C = viewColors();
  for (const alt of [30, 60]) {
    const ring: number[] = [];
    for (let s = 0; s < 96; s++) ring.push(...onSphere(alt * D2R, (2 * Math.PI * s) / 96, R * 1.003), ...onSphere(alt * D2R, (2 * Math.PI * (s + 1)) / 96, R * 1.003));
    g.add(segments(ring, C.ring, 0.3));
  }
  g.add(bestMarker([vectors[3 * best], vectors[3 * best + 1], vectors[3 * best + 2]], R * 1.12));
  return g;
}

/** A line from the centre to `len` along the best direction, with a dot at its end. */
function bestMarker(d: [number, number, number], len: number): THREE.Group {
  const g = new THREE.Group();
  g.name = "best";
  g.userData.best = d;
  const color = viewColors().labelCard;
  const hex = new THREE.Color(color).getHex();
  const line = segments([0, 0, 0, d[0] * len, d[1] * len, d[2] * len], hex, 1);
  // A raised direction also gets its plumb line and its trace on the base plane, so its compass bearing reads on any view
  // (seen obliquely, a point high on the dome projects towards the far side of the compass).
  if (d[2] > 0.05 && Math.hypot(d[0], d[1]) > 0.05) {
    const fx = d[0] * len, fy = d[1] * len;
    g.add(segments([fx, fy, d[2] * len, fx, fy, 0, 0, 0, 0, fx, fy, 0], hex, 0.6));
  }
  const dot = new THREE.Mesh(new THREE.SphereGeometry(len * 0.025, 16, 12), new THREE.MeshBasicMaterial({ color, toneMapped: false }));
  dot.position.set(d[0] * len, d[1] * len, d[2] * len);
  dot.userData.noAO = true;
  g.add(line, dot);
  return g;
}

/** Radiation rose: a petal per direction on the ground, length proportional to the value (largest = R). */
export function radiationRoseObject(vectors: ArrayLike<number>, values: ArrayLike<number>, legend: Legend, R: number, best: number, markerLength = R * 1.12, opacity = DOME_OPACITY): THREE.Group {
  const n = Math.floor(vectors.length / 3);
  let vmax = 0;
  for (let i = 0; i < n; i++) vmax = Math.max(vmax, values[i]);
  const half = (0.8 * 2 * Math.PI) / n; // petal width: 80 % of its sector
  const pos: number[] = [], val: number[] = [];
  const z = R * 0.01;
  const r0 = R * 0.06;
  for (let i = 0; i < n; i++) {
    const az = Math.atan2(vectors[3 * i], vectors[3 * i + 1]);
    const L = vmax > 0 ? r0 + (R - r0) * (values[i] / vmax) : r0;
    const steps = 6;
    for (let s = 0; s < steps; s++) {
      const a0 = az - half / 2 + (half * s) / steps, a1 = az - half / 2 + (half * (s + 1)) / steps;
      pos.push(r0 * Math.sin(az), r0 * Math.cos(az), z, L * Math.sin(a0), L * Math.cos(a0), z, L * Math.sin(a1), L * Math.cos(a1), z);
      val.push(values[i], values[i], values[i]);
    }
  }
  const g = new THREE.Group();
  g.add(valueMesh(pos, val, legend, undefined, false, opacity));
  // Guide circles at 50 % and 100 % of the largest value.
  const C = viewColors();
  g.add(circle(R * 0.5, z, C.altCircle, 0.5));
  const bv = [vectors[3 * best], vectors[3 * best + 1], 0];
  const l = Math.hypot(bv[0], bv[1]) || 1;
  g.add(bestMarker([bv[0] / l, bv[1] / l, 0], markerLength));
  return g;
}

/** Text under a component (in model axes, not turned by north). */
export function caption(text: string, R: number): THREE.Sprite {
  const s = label(text, viewColors().labelCard, 48, true);
  s.position.set(0, -R * 1.55, 0);
  s.scale.multiplyScalar(R * 0.08);
  return s;
}

/** One place where drawings stand: their objects (true-north axes) share a compass; `offset` is along model +X, in radii. */
export interface DomeStation {
  parts: THREE.Object3D[];
  /** Caption under the station ("" = none). */
  caption: string;
  offset: number;
}

/**
 * The drawings, placed at `centre` (model axes): each station turned by the north angle (counter-clockwise from model
 * +Y, as the sun path and the shadows, solar/time.ts toModelAxes) with its own compass of radius R.
 */
export function domeScene(stations: DomeStation[], centre: THREE.Vector3, R: number, northDeg: number, labels: CompassLabels): THREE.Group {
  const root = new THREE.Group();
  for (const st of stations) {
    const g = new THREE.Group();
    const turned = new THREE.Group();
    turned.name = "turned";
    turned.rotation.z = (northDeg * Math.PI) / 180;
    turned.add(...st.parts, compass(R, labels));
    g.add(turned);
    if (st.caption) g.add(caption(st.caption, R));
    g.position.set(centre.x + st.offset * R, centre.y, centre.z + R * 0.002);
    g.traverse((o) => { o.castShadow = false; o.receiveShadow = false; o.userData.noAO = true; });
    root.add(g);
  }
  return root;
}

/** Frees the GPU objects of a drawing and removes it. */
export function disposeDomeObject(o: THREE.Object3D) {
  disposeTree(o);
  o.removeFromParent();
}

export { hideSunPaths } from "./sunpath";
