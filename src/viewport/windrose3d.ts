/**
 * The site's wind rose drawn flat on the ground around the model (as Ladybug
 * draws its wind rose at a centre point), with our own drawing code.
 *
 * The numbers are the 2D chart's: the same binning call (roseFor) and the same
 * layout (roseLayout: % of the filtered hours per sector and speed band, ring
 * ticks, calm %), and the same speed-band colours (bandColor). Only the radial
 * scale differs: the chart's calm circle is 11 % of the radius, here it is
 * large enough to hold the model's footprint, so the petals start outside the
 * building. Petal length stays proportional to the % of hours above the calm
 * circle, as in the chart.
 *
 * Directions: EPW wind direction is where the wind comes FROM, degrees
 * clockwise from true north; a petal points towards that direction, like the
 * chart. Geometry is built in true-north axes (x east, y north, z up) and the
 * group is turned by the project's north angle (counter-clockwise from +Y),
 * exactly as the sun path is.
 */
import * as THREE from "three";
import type { RoseLayout } from "../climate/charts/windrose";
import type { WindRose } from "../climate/stats";
import { compassPoint, ringLabelBearing, roseBandRgb, roseRadius, roseWedges } from "./windrosegeom";
import { viewColors, viewportDark } from "../theme";

export { PETAL_FILL, compassPoint, compassToModel, ringLabelBearing, roseBandRgb, roseRadius, roseWedges, type Wedge } from "./windrosegeom";

export interface SiteRoseText {
  /** 16 direction names, N first, clockwise. */
  dirs: string[];
  /** Text in the calm circle, e.g. "Calm 12.3 %". */
  calm: string;
  /** Draw the direction names: false while the sun path is on (its compass is kept, not doubled). */
  compass: boolean;
}

export class SiteWindRose {
  readonly group = new THREE.Group();
  private content = new THREE.Group();

  constructor() {
    this.group.name = "site-windrose";
    this.group.add(this.content);
    this.group.visible = false;
  }

  /** Rebuild at a centre (ground height z), outer radius R and calm-circle radius r0. */
  build(centre: THREE.Vector3, z: number, R: number, r0: number, rose: WindRose, L: RoseLayout, text: SiteRoseText) {
    this.clear();
    this.group.position.set(centre.x, centre.y, z);
    const C = viewColors();
    const nb = rose.limits.length - 1;
    const lift = R * 0.0015; // over the ground grid and shadow plane

    // Petals: one mesh, vertex colours by speed band.
    const pos: number[] = [], col: number[] = [], edges: number[] = [];
    const c = new THREE.Color();
    const dark = viewportDark();
    const z2 = lift * 1.2;
    for (const w of roseWedges(rose, L, R, r0)) {
      const rgb = roseBandRgb(w.band, nb, dark);
      c.setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace);
      // Outline: outer arc and the two sides, so pale bands keep an edge on any backdrop.
      const [s0x, s0y] = compassPoint(w.az - w.half, w.rIn), [s1x, s1y] = compassPoint(w.az - w.half, w.rOut);
      const [e0x, e0y] = compassPoint(w.az + w.half, w.rIn), [e1x, e1y] = compassPoint(w.az + w.half, w.rOut);
      edges.push(s0x, s0y, z2, s1x, s1y, z2, e0x, e0y, z2, e1x, e1y, z2);
      const steps = Math.max(2, Math.ceil((2 * w.half) / 3));
      for (let k = 0; k < steps; k++) {
        const a0 = w.az - w.half + (2 * w.half * k) / steps, a1 = w.az - w.half + (2 * w.half * (k + 1)) / steps;
        const [ix0, iy0] = compassPoint(a0, w.rIn), [ix1, iy1] = compassPoint(a1, w.rIn);
        const [ox0, oy0] = compassPoint(a0, w.rOut), [ox1, oy1] = compassPoint(a1, w.rOut);
        pos.push(ix0, iy0, lift, ox0, oy0, lift, ox1, oy1, lift, ix0, iy0, lift, ox1, oy1, lift, ix1, iy1, lift);
        edges.push(ox0, oy0, z2, ox1, oy1, z2);
        for (let v = 0; v < 6; v++) col.push(c.r, c.g, c.b);
      }
    }
    if (pos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
        vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 0.88, depthWrite: false, toneMapped: false,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
      }));
      m.renderOrder = 2;
      m.userData.noAO = true;
      this.content.add(m);
      const eg = new THREE.BufferGeometry();
      eg.setAttribute("position", new THREE.Float32BufferAttribute(edges, 3));
      const el = new THREE.LineSegments(eg, lineMat(dark ? 0x0b0f16 : 0x2b3340, dark ? 0.7 : 0.45));
      el.renderOrder = 3;
      this.content.add(el);
    }

    // Frequency rings, the calm circle and the spokes.
    const ring = (r: number, opacity: number) => this.content.add(circle(r, lift * 1.5, C.ring, opacity));
    for (const p of L.ticks) ring(roseRadius(p, L, R, r0), p === L.ringMax ? 0.75 : 0.4);
    ring(r0, 0.75);
    const spokes: number[] = [];
    for (let s = 0; s < rose.sectors; s++) {
      const [x0, y0] = compassPoint((s * 360) / rose.sectors, r0), [x1, y1] = compassPoint((s * 360) / rose.sectors, R);
      spokes.push(x0, y0, lift * 1.5, x1, y1, lift * 1.5);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute("position", new THREE.Float32BufferAttribute(spokes, 3));
    this.content.add(new THREE.LineSegments(sg, lineMat(C.ring, 0.25)));

    // Direction names outside the outer ring (all 16 with 16 sectors, else 8), cardinals bold.
    const labelN = rose.sectors === 16 ? 16 : 8;
    for (let k = 0; text.compass && k < labelN; k++) {
      const az = (k * 360) / labelN;
      const card = k % (labelN / 4) === 0;
      const s = label(text.dirs[(k * 16) / labelN], card ? C.labelCard : C.labelDeg, card ? 64 : 40, card);
      const [x, y] = compassPoint(az, R * (card ? 1.1 : 1.08));
      s.position.set(x, y, lift);
      s.scale.multiplyScalar(R * (card ? 0.075 : 0.05));
      this.content.add(s);
    }
    // Ring values near the quietest direction, on a bearing between the sun path's azimuth labels.
    const qa = ringLabelBearing(L.quiet, rose.sectors);
    for (const p of L.ticks) {
      const s = label(`${fmtPct(p)}%`, C.labelDeg, 40, false);
      const [x, y] = compassPoint(qa, roseRadius(p, L, R, r0));
      s.position.set(x, y, lift);
      s.scale.multiplyScalar(R * 0.042);
      this.content.add(s);
    }
    // Calm share, on the calm circle towards the viewer's usual south side (stays clear of the model's centre).
    const cs = label(text.calm, C.labelCard, 44, true);
    const [cx, cy] = compassPoint(180, r0 * 0.82);
    cs.position.set(cx, cy, lift);
    cs.scale.multiplyScalar(R * 0.045);
    this.content.add(cs);
  }

  /** Turn the rose so true north matches the site's north angle (CCW from +Y), as the sun path does. */
  setNorth(northDeg: number) {
    this.group.rotation.z = (northDeg * Math.PI) / 180;
  }

  setVisible(v: boolean) {
    this.group.visible = v;
  }

  clear() {
    this.content.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material | undefined;
      (mat as THREE.SpriteMaterial | undefined)?.map?.dispose();
      mat?.dispose();
    });
    this.content.clear();
  }
}

function fmtPct(p: number) {
  return p < 10 && !Number.isInteger(p) ? p.toFixed(1) : p.toFixed(0);
}

function lineMat(color: number, opacity: number) {
  return new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false });
}

function circle(r: number, z: number, color: number, opacity: number) {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 128; i++) {
    const a = (i / 128) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, z));
  }
  const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat(color, opacity));
  l.renderOrder = 3;
  return l;
}

/** Camera-facing text sprite (the browser shapes Arabic); never hidden by the ground or the model. */
export function label(text: string, color: string, px: number, bold: boolean) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const font = `${bold ? "600 " : ""}${px}px "Segoe UI", "Noto Sans Arabic", system-ui, sans-serif`;
  ctx.font = font;
  canvas.width = Math.max(Math.ceil(ctx.measureText(text).width) + px * 0.5, px);
  canvas.height = Math.ceil(px * 1.4);
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false, toneMapped: false }));
  s.scale.set(canvas.width / canvas.height, 1, 1);
  s.renderOrder = 10;
  s.userData.label = { text, color, px, bold }; // export: sharper texture (sunpath.ts exportLabels) when under the sun-path root
  return s;
}
