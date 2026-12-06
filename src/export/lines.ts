/**
 * Print line weights for exports.
 *
 * WebGL draws THREE.Line / LineSegments one device pixel wide whatever the
 * material says, so a 300 or 600 DPI export would show model edges, the grid
 * and the sun path as hairlines. For the length of one tile draw this module
 * hides those lines and draws fat copies instead (three's LineSegments2 /
 * LineMaterial: screen-space quads, width in pixels), scaled by the export's
 * pixel ratio against the on-screen view.
 *
 * The copies live in one top-level group marked `directDraw`, so in the
 * ambient-occlusion modes the display pipeline draws them after the
 * composer, depth-tested against the model (display.ts), never through the
 * AO or depth-only passes (those would draw a LineSegments2 as garbage).
 *
 * apply() is called before every tile and restore() right after it: the
 * sun path is rebuilt when the theme flips (an autosave thumbnail can do that
 * between tiles), and the copies follow whatever lines exist at that moment.
 * Geometries and materials are cached per source object and freed by
 * dispose(). See-through lines use the stencil buffer (the renderer is
 * created with one) so joints are not blended twice; the caller clears the
 * stencil before each draw.
 */
import * as THREE from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";

/** Lines are thickened only when the export is at least this much larger than the screen. */
export const MIN_LINE_SCALE = 1.5;

/**
 * Pixel ratio of an export against the on-screen view (CSS pixels): how many
 * output pixels one screen pixel becomes. The camera is widened to the
 * export's aspect, so the smaller ratio is the one the model is drawn at.
 */
export function lineScale(outW: number, outH: number, cssW: number, cssH: number): number {
  if (!(cssW > 0 && cssH > 0)) return 1;
  return Math.max(1, Math.min(outW / cssW, outH / cssH));
}

/** Segment end points (and colours) of a Line, LineLoop or LineSegments, in its local space. */
export function lineSegmentArrays(line: THREE.Line): { positions: Float32Array; colors: Float32Array | null } {
  const geo = line.geometry as THREE.BufferGeometry;
  const pos = geo.getAttribute("position");
  const col = (line.material as THREE.LineBasicMaterial).vertexColors ? geo.getAttribute("color") : undefined;
  const index = geo.getIndex();
  const n = index ? index.count : pos?.count ?? 0;
  const at = (i: number) => (index ? index.getX(i) : i);
  const pairs: [number, number][] = [];
  if ((line as THREE.LineSegments).isLineSegments) {
    for (let i = 0; i + 1 < n; i += 2) pairs.push([at(i), at(i + 1)]);
  } else {
    for (let i = 0; i + 1 < n; i++) pairs.push([at(i), at(i + 1)]);
    if ((line as THREE.LineLoop).isLineLoop && n > 2) pairs.push([at(n - 1), at(0)]);
  }
  const positions = new Float32Array(pairs.length * 6);
  const colors = col ? new Float32Array(pairs.length * 6) : null;
  pairs.forEach(([a, b], k) => {
    positions[6 * k] = pos.getX(a); positions[6 * k + 1] = pos.getY(a); positions[6 * k + 2] = pos.getZ(a);
    positions[6 * k + 3] = pos.getX(b); positions[6 * k + 4] = pos.getY(b); positions[6 * k + 5] = pos.getZ(b);
    if (colors && col) {
      colors[6 * k] = col.getX(a); colors[6 * k + 1] = col.getY(a); colors[6 * k + 2] = col.getZ(a);
      colors[6 * k + 3] = col.getX(b); colors[6 * k + 4] = col.getY(b); colors[6 * k + 5] = col.getZ(b);
    }
  });
  return { positions, colors };
}

export interface FatLineRoot {
  root: THREE.Object3D;
  /** Width of a 1 px screen line, in screen pixels (e.g. 0.7 for the grid). */
  weight: number;
}

export class FatLines {
  readonly group = new THREE.Group();
  private geos = new Map<THREE.BufferGeometry, LineSegmentsGeometry>();
  private mats = new Map<string, LineMaterial>();
  private hidden: THREE.Object3D[] = [];
  private resolution = new THREE.Vector2(1, 1);

  constructor(private scene: THREE.Scene, private roots: FatLineRoot[], private scale: number) {
    this.group.name = "export-fat-lines";
    this.group.userData.directDraw = true;
  }

  /** Render buffer size in pixels (LineMaterial needs it to turn pixel widths into clip space). */
  setResolution(w: number, h: number) {
    this.resolution.set(w, h);
    this.mats.forEach((m) => m.resolution.copy(this.resolution));
  }

  private material(src: THREE.LineBasicMaterial, width: number, vertexColors: boolean): LineMaterial {
    const key = `${src.uuid}|${width}|${vertexColors}`;
    let m = this.mats.get(key);
    if (!m) {
      m = new LineMaterial({
        color: src.color.getHex(), linewidth: width, worldUnits: false,
        transparent: src.transparent, opacity: src.opacity, depthTest: src.depthTest, depthWrite: src.depthWrite,
        vertexColors, toneMapped: src.toneMapped,
      });
      m.resolution.copy(this.resolution);
      if (m.transparent && m.opacity < 1) {
        // Segment quads overlap at every joint; a see-through line would show
        // a darker bead there. The stencil lets each line cover a pixel once.
        m.stencilWrite = true;
        m.stencilRef = (this.mats.size % 255) + 1;
        m.stencilFunc = THREE.NotEqualStencilFunc;
        m.stencilZPass = THREE.ReplaceStencilOp;
        m.stencilFail = THREE.KeepStencilOp;
        m.stencilZFail = THREE.KeepStencilOp;
      }
      this.mats.set(key, m);
    } else {
      // The source may have changed colour since (theme flip).
      m.color.set(src.color);
      m.opacity = src.opacity;
    }
    return m;
  }

  private geometry(line: THREE.Line): LineSegmentsGeometry | null {
    const src = line.geometry as THREE.BufferGeometry;
    let g = this.geos.get(src);
    if (!g) {
      const { positions, colors } = lineSegmentArrays(line);
      if (!positions.length) return null;
      g = new LineSegmentsGeometry();
      g.setPositions(positions);
      if (colors) g.setColors(colors);
      this.geos.set(src, g);
    }
    return g;
  }

  /** Hide the thin lines and add fat copies. Call restore() after the draw. */
  apply() {
    this.restore();
    this.scene.updateMatrixWorld();
    for (const { root, weight } of this.roots) {
      if (!root.visible) continue;
      root.traverseVisible((o) => {
        const line = o as THREE.Line;
        if (!line.isLine || Array.isArray(line.material)) return;
        const src = line.material as THREE.LineBasicMaterial;
        if (!(src as THREE.Material).visible || !src.color) return;
        const geo = this.geometry(line);
        if (!geo) return;
        const fat = new LineSegments2(geo, this.material(src, Math.max(1, this.scale * weight), !!src.vertexColors && !!geo.getAttribute("instanceColorStart")));
        fat.matrixAutoUpdate = false;
        fat.matrix.copy(line.matrixWorld);
        fat.matrixWorldNeedsUpdate = true;
        fat.renderOrder = line.renderOrder;
        fat.frustumCulled = false;
        this.group.add(fat);
        line.visible = false;
        this.hidden.push(line);
      });
    }
    if (this.group.children.length) this.scene.add(this.group);
  }

  /** Back to the thin lines (as on screen). */
  restore() {
    for (const o of this.hidden) o.visible = true;
    this.hidden = [];
    this.group.clear();
    this.group.removeFromParent();
  }

  dispose() {
    this.restore();
    this.geos.forEach((g) => g.dispose());
    this.mats.forEach((m) => m.dispose());
    this.geos.clear();
    this.mats.clear();
  }
}
