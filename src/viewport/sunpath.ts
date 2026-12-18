/**
 * 3D sun-path dome in the Ladybug/Rhino style (own drawing code):
 * compass ring with ticks and labels, altitude circles, day arcs for the 21st
 * of each month, hourly analemmas, and the sun at the current time.
 * Geometry is built in true-north axes; the group is turned by the north angle.
 */
import * as THREE from "three";
import { sunPosition, sunVector } from "../solar/noaa";
import { REF_YEAR } from "../solar/time";
import { viewColors } from "../theme";

export interface SunPathOptions {
  lat: number;
  lon: number;
  tz: number;
  labels: { N: string; E: string; S: string; W: string };
}

const SUN = 0xffc21a;

/**
 * Owners that hide every sun path while they draw something in its place (the sky & radiation domes stand at the
 * same spot): a sun path is shown only when its own switch is on and no owner hides it.
 */
const hiders = new Set<object>();
const sunPaths = new Set<SunPath>();
const hideListeners = new Set<() => void>();

/** Hide (on = true) or stop hiding every sun path for `owner`. The sun path's own switch is kept. */
export function hideSunPaths(owner: object, on: boolean) {
  if (on) hiders.add(owner);
  else hiders.delete(owner);
  sunPaths.forEach((p) => p.setVisible(p.wanted));
  hideListeners.forEach((f) => f());
}

/** True while an owner (the domes) hides every sun path. */
export function sunPathsHidden(): boolean {
  return hiders.size > 0;
}

/** Called after hideSunPaths changed who hides the sun paths (things drawn with the sun path follow it). */
export function onSunPathsHidden(f: () => void) {
  hideListeners.add(f);
}

/** Whether a sun path whose switch is `wanted` is drawn now. */
export function sunPathShown(wanted: boolean): boolean {
  return wanted && hiders.size === 0;
}

export class SunPath {
  readonly group = new THREE.Group();
  private sunMesh: THREE.Mesh;
  private sunHalo: THREE.Sprite;
  private radius = 10;
  /** Last sun position set, so a rebuild at another radius puts the sun back on the dome. */
  private sun: { altitude: number; azimuth: number } | null = null;
  private content = new THREE.Group();
  /** The sun path's own switch (hideSunPaths may still keep it off). */
  wanted = true;

  constructor(private opts: SunPathOptions) {
    this.sunMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshBasicMaterial({ color: SUN, toneMapped: false }));
    this.sunHalo = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTexture(), depthWrite: false, transparent: true }));
    this.sunMesh.userData.noAO = true;
    this.group.add(this.content, this.sunMesh, this.sunHalo);
    this.group.name = "sunpath";
    sunPaths.add(this);
  }

  /** Rebuild for a site, centre, radius and labels. */
  build(centre: THREE.Vector3, radius: number, opts?: Partial<SunPathOptions>) {
    Object.assign(this.opts, opts);
    this.radius = radius;
    this.group.position.set(centre.x, centre.y, 0);
    disposeTree(this.content);
    this.content.clear();
    const R = radius;
    const { lat, lon, tz } = this.opts;
    const C = viewColors(); // theme-aware: lines and label sprites are rebuilt on theme change

    // Compass ring: inner and outer circle, ticks every 5 deg, longer every 30 deg.
    this.content.add(circle(R, 0, C.ring, 1), circle(R * 1.06, 0, C.ring, 1));
    const ticks: number[] = [];
    for (let a = 0; a < 360; a += 5) {
      const len = a % 30 === 0 ? 0.1 : 0.04;
      const r = (a * Math.PI) / 180;
      const sx = Math.sin(r), sy = Math.cos(r);
      ticks.push(sx * R * 1.06, sy * R * 1.06, 0, sx * R * (1.06 + len), sy * R * (1.06 + len), 0);
    }
    this.content.add(segments(ticks, C.tick, 1));
    // Labels: N/E/S/W letters and every 30 deg in degrees.
    for (let a = 0; a < 360; a += 30) {
      const r = (a * Math.PI) / 180;
      const card = a % 90 === 0;
      const text = card ? [this.opts.labels.N, this.opts.labels.E, this.opts.labels.S, this.opts.labels.W][a / 90] : String(a);
      const s = label(text, card ? C.labelCard : C.labelDeg, card ? 64 : 40, card);
      const d = R * (card ? 1.27 : 1.22);
      s.position.set(Math.sin(r) * d, Math.cos(r) * d, 0);
      s.scale.multiplyScalar(R * (card ? 0.11 : 0.07));
      this.content.add(s);
    }
    // Altitude circles at 30 and 60 deg on the dome.
    for (const alt of [30, 60]) {
      const a = (alt * Math.PI) / 180;
      this.content.add(circle(R * Math.cos(a), R * Math.sin(a), C.altCircle, 0.45));
    }

    // Day arcs: 21st of each month (Dec and Jun solstices drawn darker).
    for (let m = 1; m <= 12; m++) {
      const pts: THREE.Vector3[] = [];
      const t0 = Date.UTC(REF_YEAR, m - 1, 21) - tz * 3600000;
      for (let min = 0; min <= 1440; min += 4) {
        const p = sunPosition(t0 + min * 60000, lat, lon);
        if (p.altitude < -0.5) continue;
        pts.push(onDome(p.altitude, p.azimuth, R));
      }
      const solstice = m === 6 || m === 12;
      if (pts.length > 1) this.content.add(polyline(pts, solstice ? C.solstice : C.monthArc, solstice ? 1 : 0.85));
    }

    // Analemmas: one figure-eight per clock hour, split where the sun is below the horizon.
    for (let h = 0; h < 24; h++) {
      let run: THREE.Vector3[] = [];
      const flush = () => {
        if (run.length > 1) this.content.add(polyline(run, C.analemma, 0.55));
        run = [];
      };
      for (let d = 0; d <= 365; d += 2) {
        const t = Date.UTC(REF_YEAR, 0, 1 + d, h) - tz * 3600000;
        const p = sunPosition(t, lat, lon);
        if (p.altitude < 0) {
          flush();
          continue;
        }
        run.push(onDome(p.altitude, p.azimuth, R));
      }
      flush();
    }

    this.sunMesh.scale.setScalar(R * 0.03);
    this.sunHalo.scale.setScalar(R * 0.16);
    if (this.sun) this.setSun(this.sun.altitude, this.sun.azimuth);
  }

  /** Turn the dome so true north matches the site's north angle (CCW from +Y). */
  setNorth(northDeg: number) {
    this.group.rotation.z = (northDeg * Math.PI) / 180;
  }

  /** Place the sun (true-north axes). Hidden when below the horizon. */
  setSun(altitude: number, azimuth: number) {
    this.sun = { altitude, azimuth };
    const up = altitude > 0;
    this.sunMesh.visible = up;
    this.sunHalo.visible = up;
    if (!up) return;
    const p = onDome(altitude, azimuth, this.radius);
    this.sunMesh.position.copy(p);
    this.sunHalo.position.copy(p);
  }

  setVisible(v: boolean) {
    this.wanted = v;
    this.group.visible = sunPathShown(v);
  }
}

function onDome(alt: number, az: number, R: number) {
  const [x, y, z] = sunVector(alt, az);
  return new THREE.Vector3(x * R, y * R, z * R);
}

function lineMat(color: number, opacity: number) {
  return new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity >= 1, toneMapped: false });
}

function polyline(pts: THREE.Vector3[], color: number, opacity: number) {
  return new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat(color, opacity));
}

export function segments(flat: number[], color: number, opacity: number) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(flat, 3));
  return new THREE.LineSegments(g, lineMat(color, opacity));
}

export function circle(r: number, z: number, color: number, opacity: number) {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 128; i++) {
    const a = (i / 128) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, z));
  }
  return polyline(pts, color, opacity);
}

interface LabelSpec { text: string; color: string; px: number; bold: boolean }

/** Canvas with the label text, no card behind it. */
function labelCanvas(spec: LabelSpec, scale = 1) {
  const px = spec.px * scale;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const font = `${spec.bold ? "600 " : ""}${px}px "Segoe UI", "Noto Sans Arabic", system-ui, sans-serif`;
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(spec.text).width) + px * 0.5;
  canvas.width = Math.max(w, px);
  canvas.height = Math.ceil(px * 1.4);
  ctx.font = font;
  ctx.fillStyle = spec.color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(spec.text, canvas.width / 2, canvas.height / 2);
  return canvas;
}

function labelTexture(canvas: HTMLCanvasElement) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Text label as a camera-facing sprite (works for Arabic too: the browser shapes the text). */
export function label(text: string, color: string, px: number, bold: boolean) {
  const spec: LabelSpec = { text, color, px, bold };
  const canvas = labelCanvas(spec);
  // depthTest off: no ground, grid or building can ever cut a label.
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTexture(canvas), transparent: true, depthWrite: false, depthTest: false, toneMapped: false }));
  s.scale.set(canvas.width / canvas.height, 1, 1);
  s.renderOrder = 10; // after the ground and grid, which do not write depth
  s.userData.label = spec;
  return s;
}

/**
 * Exports: give the sun-path labels a sharper texture, with no card behind
 * the text (Irfan, 2026-12-18: compass numbers and N/S/E/W stand on their own) (`scale` = export pixel ratio, capped at 4). apply() swaps the
 * textures of the labels that exist now (the dome may be rebuilt between
 * tiles when the theme flips), restore() puts the on-screen ones back,
 * dispose() frees the export textures.
 */
export function exportLabels(root: THREE.Object3D, scale: number) {
  const made = new Map<THREE.Sprite, THREE.Texture>();
  let swapped: { m: THREE.SpriteMaterial; map: THREE.Texture | null }[] = [];
  const k = Math.min(4, Math.max(1, scale));
  const restore = () => {
    swapped.forEach(({ m, map }) => (m.map = map));
    swapped = [];
  };
  return {
    apply() {
      restore();
      root.traverse((o) => {
        const spec = o.userData.label as LabelSpec | undefined;
        const sprite = o as THREE.Sprite;
        if (!spec || !sprite.isSprite) return;
        let tex = made.get(sprite);
        if (!tex) made.set(sprite, (tex = labelTexture(labelCanvas(spec, k))));
        swapped.push({ m: sprite.material, map: sprite.material.map });
        sprite.material.map = tex;
      });
    },
    restore,
    dispose() {
      restore();
      made.forEach((t) => t.dispose());
      made.clear();
    },
  };
}

function haloTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(255,214,90,0.85)");
  g.addColorStop(0.35, "rgba(255,190,40,0.35)");
  g.addColorStop(1, "rgba(255,180,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function disposeTree(o: THREE.Object3D) {
  o.traverse((c) => {
    const any = c as THREE.Mesh;
    any.geometry?.dispose();
    const m = any.material as THREE.Material | THREE.Material[] | undefined;
    (Array.isArray(m) ? m : m ? [m] : []).forEach((mm) => {
      (mm as THREE.SpriteMaterial).map?.dispose();
      mm.dispose();
    });
  });
}
