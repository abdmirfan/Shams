/**
 * Optional services the app offers analysis and report panels (AnalysisHost
 * .services): climate data, picking a glass object, temporary preview solids,
 * saving a file, the rhino3dm module, and the map from Noor's world back to
 * the imported file's own axes and units. A panel checks for each service and
 * hides what is missing. Owned by the main build.
 */
import * as THREE from "three";
import { builtinClimateText, loadBuiltinClimate } from "../../climate/builtin";
import { browserEnv } from "../../import/env-browser";
import { glassState, layerWorldMatrix, objectGeometry, pickObject } from "../../import/objectroles";
import { pickSaveTarget } from "../../export/save";
import type { Viewport } from "../../viewport/viewport";

/** A temporary solid drawn in the viewport: 8 corners (world xyz) and 6 quads as corner indices. */
export interface PreviewSolid {
  name: string;
  corners: number[];
  quads: [number, number, number, number][];
}

export interface HostClimate {
  /** Direct normal irradiance, W/m², 8760 hours (NaN where missing). */
  dni: Float32Array;
  /** Dry-bulb temperature, °C, 8760 hours. */
  dryBulb: Float32Array;
  /** Dew-point temperature, °C, 8760 hours. */
  dewPoint: Float32Array;
  /** Relative humidity, %, 8760 hours. */
  rh: Float32Array;
  /** The climate file's label, e.g. "Baghdad ERA5 2026.2". */
  label: string;
}

export interface PickedGlass {
  /** Layer and object, as the Model panel names them. */
  name: string;
  /** World xyz, 9 numbers per triangle. */
  triangles: Float32Array;
}

export interface HostServices {
  /** The project's climate file: its site and climate release (the one Radiation uses). */
  climate?(): Promise<HostClimate>;
  /** The user clicks one glass object in the viewport (Esc cancels: null). */
  pickGlass?(): Promise<PickedGlass | null>;
  /** Draws temporary solids (never analysed, never saved); null clears them. */
  preview?(solids: PreviewSolid[] | null): void;
  /** Saves a file through the save dialog. Returns the label shown to the user, or null if cancelled. */
  saveFile?(fileName: string, data: Uint8Array | string, kind: "3dm" | "ifc" | "epw"): Promise<string | null>;
  /** The project's climate file as text, exactly as shipped (its site and climate release). */
  climateText?(): Promise<string>;
  /** The rhino3dm module (MIT), loaded once. */
  rhino?(): Promise<unknown>;
  /** A world point in the imported file's own axes and units (identity before any import). */
  toFile?(p: THREE.Vector3): THREE.Vector3;
  /**
   * A named group for a panel's own viewport objects (the Trees panel's trees), made on first use and
   * the same group on every later call with that name. It sits under the overlay root, so model
   * traversals (analysis context, exports, chunking) never see it. The panel fills and empties it
   * and disposes what it put in; dispose() below removes and disposes whatever is left.
   */
  sceneGroup?(name: string): THREE.Group;
  /** Removes and disposes the preview solids and every scene group. Called when the app closes its panels. */
  dispose?(): void;
}

export interface ServiceDeps {
  vp: Viewport;
  model(): THREE.Object3D | null;
  siteId(): string;
  release(): string | null;
  /** Shows (text) or hides (null) a one-line hint over the viewport. */
  hint(text: string | null): void;
  pickHint(): string;
  notGlass(): string;
  saveTitle(): string;
}

export function makeServices(d: ServiceDeps): HostServices {
  const previewGroup = new THREE.Group();
  previewGroup.name = "analysis-preview";
  d.vp.overlayRoot.add(previewGroup);
  const previewMat = new THREE.MeshLambertMaterial({ color: 0xc9a46a, transparent: true, opacity: 0.85, side: THREE.DoubleSide });

  const groups = new Map<string, THREE.Group>();
  const disposeTree = (o: THREE.Object3D) => {
    o.traverse((c) => {
      (c as THREE.Mesh).geometry?.dispose();
      const m = (c as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      for (const x of Array.isArray(m) ? m : m ? [m] : []) x.dispose();
      (c as THREE.InstancedMesh).dispose?.();
    });
  };

  return {
    async climate() {
      // Always the project's own site and climate release (loaded once, then cached): the
      // most recently loaded file can be another city's after the site changed.
      const src = await loadBuiltinClimate(d.siteId(), d.release() ?? undefined);
      return { dni: src.data.dni, dryBulb: src.data.dryBulb, dewPoint: src.data.dewPoint, rh: src.data.rh, label: src.label };
    },

    climateText: () => builtinClimateText(d.siteId(), d.release() ?? undefined),

    pickGlass() {
      return new Promise((resolve) => {
        const dom = d.vp.renderer.domElement;
        const ray = new THREE.Raycaster();
        d.hint(d.pickHint());
        const done = (v: PickedGlass | null) => {
          dom.removeEventListener("pointerdown", onDown, true);
          window.removeEventListener("keydown", onKey, true);
          d.hint(null);
          resolve(v);
        };
        const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") done(null); };
        const onDown = (e: PointerEvent) => {
          if (e.button !== 0) return;
          const root = d.model();
          if (!root) return done(null);
          const r = dom.getBoundingClientRect();
          ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), d.vp.camera);
          const hit = pickObject(root, ray.ray);
          if (!hit) return; // a click on empty space: keep waiting
          e.stopPropagation();
          if (glassState(root, hit.layer, hit.index).state === "none") return d.hint(d.notGlass());
          const g = objectGeometry(root, hit.layer, hit.index);
          if (!g) return done(null);
          const m = layerWorldMatrix(root);
          const pos = g.getAttribute("position");
          const idx = g.getIndex()!.array;
          const tri = new Float32Array(idx.length * 3);
          const v = new THREE.Vector3();
          for (let i = 0; i < idx.length; i++) {
            v.fromBufferAttribute(pos, idx[i]).applyMatrix4(m);
            tri[i * 3] = v.x; tri[i * 3 + 1] = v.y; tri[i * 3 + 2] = v.z;
          }
          g.setIndex(null); // the position attribute is the layer's: only the index is ours
          g.dispose();
          done({ name: `${hit.layer} #${hit.index + 1}`, triangles: tri });
        };
        dom.addEventListener("pointerdown", onDown, true);
        window.addEventListener("keydown", onKey, true);
      });
    },

    preview(solids) {
      for (const c of [...previewGroup.children]) {
        (c as THREE.Mesh).geometry.dispose();
        previewGroup.remove(c);
      }
      for (const s of solids ?? []) {
        if (s.corners.length !== 24) continue;
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(s.corners, 3));
        g.setIndex(s.quads.flatMap(([a, b, c, e]) => [a, b, c, a, c, e]));
        g.computeVertexNormals();
        const mesh = new THREE.Mesh(g, previewMat);
        mesh.name = s.name;
        previewGroup.add(mesh);
      }
      d.vp.requestRender();
    },

    sceneGroup(name) {
      let g = groups.get(name);
      if (!g) {
        g = new THREE.Group();
        g.name = name;
        groups.set(name, g);
        d.vp.overlayRoot.add(g);
      }
      return g;
    },

    dispose() {
      for (const c of [...previewGroup.children]) {
        (c as THREE.Mesh).geometry.dispose();
        previewGroup.remove(c);
      }
      previewMat.dispose();
      previewGroup.removeFromParent();
      for (const g of groups.values()) {
        disposeTree(g);
        g.removeFromParent();
      }
      groups.clear();
      d.vp.requestRender();
    },

    async saveFile(fileName, data, kind) {
      const target = await pickSaveTarget(fileName, { name: kind === "epw" ? "EnergyPlus weather (EPW)" : kind.toUpperCase(), ext: kind }, d.saveTitle());
      if (!target) return null;
      await target.write(new Blob([data as BlobPart]));
      return target.label;
    },

    rhino: () => browserEnv.rhino(),

    toFile(p) {
      const holder = d.model()?.userData.holder as THREE.Object3D | undefined;
      if (!holder) return p.clone();
      holder.updateWorldMatrix(true, false);
      return p.clone().applyMatrix4(holder.matrixWorld.clone().invert());
    },
  };
}
