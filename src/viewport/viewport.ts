/**
 * The 3D viewport: renderer, cameras, lights, ground, grid and the render loop.
 *
 * World axes follow Rhino and the solar code: x = east, y = north, z = up
 * (model axes; true north can be rotated with the site's north angle).
 * Rendering is on demand: nothing is drawn until something changes.
 */
import { fitRadius } from "./fitradius";
import * as THREE from "three";
import { DisplayChunker, needsChunks, type ChunkProgress } from "./chunks";
import { toModelAxes } from "../solar/time";
import { Navigation, type NavScheme } from "./navigation";
import { MotionQuality } from "./motion";
import { onTheme, viewColors } from "../theme";

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

export type ViewName = "top" | "north" | "east" | "south" | "west" | "isoSW" | "isoSE" | "isoNE" | "isoNW" | "persp";

/** Camera direction (from target towards camera) and projection for each standard view. */
const VIEWS: Record<ViewName, { dir: [number, number, number]; ortho: boolean }> = {
  top: { dir: [0, -1e-4, 1], ortho: true }, // tiny south offset keeps north up on screen
  north: { dir: [0, 1, 0], ortho: true }, // looking at the north facade
  east: { dir: [1, 0, 0], ortho: true },
  south: { dir: [0, -1, 0], ortho: true },
  west: { dir: [-1, 0, 0], ortho: true },
  isoSW: { dir: [-1, -1, 1], ortho: true },
  isoSE: { dir: [1, -1, 1], ortho: true },
  isoNE: { dir: [1, 1, 1], ortho: true },
  isoNW: { dir: [-1, 1, 1], ortho: true },
  persp: { dir: [-1, -1.4, 0.8], ortho: false },
};

export class Viewport {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly persp: THREE.PerspectiveCamera;
  readonly ortho: THREE.OrthographicCamera;
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  readonly nav: Navigation;
  /** Imported model goes here. */
  readonly modelRoot = new THREE.Group();
  /** Overlays such as the sun path go here (not part of zoom extents). */
  readonly overlayRoot = new THREE.Group();
  readonly sun = new THREE.DirectionalLight(0xffffff, 2.6);
  readonly hemi = new THREE.HemisphereLight(0xf4f6ff, 0x8a8577, 0.75);
  private ground: THREE.Mesh;
  readonly grid = new THREE.Group();
  private dirty = true;
  private sunDir: THREE.Vector3 | null = new THREE.Vector3(0, -0.5, 1).normalize();
  private onRenderHooks: (() => void)[] = [];
  private onResizeHooks: ((w: number, h: number) => void)[] = [];
  /** Display modes can take over drawing (e.g. ambient occlusion passes). */
  renderOverride: ((r: THREE.WebGLRenderer, s: THREE.Scene, c: THREE.Camera) => void) | null = null;
  /** Set by display modes that manage light intensities themselves. */
  lightingLocked = false;
  private radius = 20;
  private domeFit = 20;
  /** Overlays (sun path) that zoom extents should include. */
  fitExtra = 0;
  /** Extra things zoom-extents must include (the sky domes), by name: a sphere each, anywhere in the scene. */
  private fitSpheres = new Map<string, { c: THREE.Vector3; r: number }>();
  private centre = new THREE.Vector3();

  constructor(readonly container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true, // transparent background: CSS gradient behind, transparent PNG export later
      powerPreference: "high-performance", // ask for the NVIDIA GPU on hybrid laptops
      preserveDrawingBuffer: false,
      stencil: true, // exports: see-through fat lines blend once per line, not twice at every joint (src/export/lines.ts)
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // Shadows only change with the sun or the model, not while orbiting:
    // re-render the shadow map only when told to (halves the cost of navigation).
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.style.setProperty("--dither", `url(${ditherNoiseUrl()})`);
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.classList.add("viewport-canvas");

    this.persp = new THREE.PerspectiveCamera(40, 1, 0.05, 5000);
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -5000, 5000);
    this.camera = this.persp;

    // Lights: sky hemisphere for soft fill, one directional light as the sun.
    this.scene.add(this.hemi);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    // Filtered shadow edges (Vogel-disk PCF): soft, anti-aliased, no stair steps.
    this.sun.shadow.radius = 2.5;
    this.sun.shadow.bias = -0.0002;
    this.scene.add(this.sun, this.sun.target);

    // Ground that only shows shadows (keeps the gradient background visible).
    this.ground = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.ShadowMaterial({ color: 0x1d2430, opacity: 0.28, depthWrite: false, dithering: true }), // never hides labels or lines at ground level
    );
    this.ground.receiveShadow = true;
    this.ground.renderOrder = -1;
    this.scene.add(this.ground, this.grid, this.modelRoot, this.overlayRoot);
    onTheme(() => this.applyTheme());
    this.applyTheme();

    this.nav = new Navigation(this.camera, this.renderer.domElement, () => {
      this.motion.moved();
      this.requestRender();
    });
    // Double-click the middle button (wheel) = zoom extents, as in Rhino and Revit.
    this.renderer.domElement.addEventListener("auxclick", (e) => {
      if (e.button === 1 && e.detail === 2) this.fit();
    });
    // A lost GPU context (driver reset, video memory exhausted): three.js keeps the
    // scene; the chunks' GPU copies are rebuilt from the model on restore.
    this.renderer.domElement.addEventListener("webglcontextlost", () => {
      this.gpuLost = true;
      this.onGpuState?.("lost");
    });
    this.renderer.domElement.addEventListener("webglcontextrestored", () => {
      this.gpuLost = false;
      this.chunks.reset();
      this.invalidateShadows();
      this.onGpuState?.("restored");
    });
    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    this.setBounds(new THREE.Box3(new THREE.Vector3(-10, -10, 0), new THREE.Vector3(10, 10, 6)));
    this.setView("persp");
    this.loop();
  }

  requestRender() {
    this.dirty = true;
  }
  /**
   * Simplified view while the camera moves on a slow machine (motion.ts): pixel ratio 1 here;
   * edges and ambient occlusion are dropped by whoever registered `onLightweight` (display.ts).
   */
  readonly motion = new MotionQuality((light) => {
    if (!this.exportSize) this.renderer.setPixelRatio(light ? 1 : Math.min(window.devicePixelRatio, 2));
    this.lightweightHooks.forEach((f) => f(light));
    this.resize(); // composer and overlays follow the pixel ratio; the full view is drawn once more on the way back
  });
  private lightweightHooks: ((light: boolean) => void)[] = [];
  /** Called when the simplified view while moving starts (true) and ends (false). */
  onLightweight(f: (light: boolean) => void) {
    this.lightweightHooks.push(f);
  }
  private lastTick = 0;
  private lastTickDrew = false;
  /**
   * About how many bytes of video memory the model's geometry takes: shown meshes and lines
   * uploaded as they are, plus the chunks of large ones (their source is never uploaded).
   * Textures, the shadow map and the frame buffers come on top.
   */
  displayBytes(): number {
    let n = this.chunks.bytes;
    const seen = new Set<object>(); // parts share their layer's arrays: count each array once
    const add = (a: { array?: { byteLength: number } | null } | null | undefined) => {
      const arr = a?.array;
      if (arr && !seen.has(arr)) {
        seen.add(arr);
        n += arr.byteLength;
      }
    };
    this.modelRoot.traverseVisible((o) => {
      const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
      if (!g?.isBufferGeometry || needsChunks(g)) return;
      for (const a of Object.values(g.attributes)) add(a as unknown as Parameters<typeof add>[0]);
      add(g.index as unknown as Parameters<typeof add>[0]);
    });
    return n;
  }
  /** Large meshes are drawn as chunks built a few per frame (chunks.ts). */
  readonly chunks = new DisplayChunker();
  /** GPU context lost (driver reset, out of video memory): nothing is drawn until it is restored. */
  private gpuLost = false;
  /** Told when the GPU context is lost or restored (the app shows a notice). */
  onGpuState: ((s: "lost" | "restored") => void) | null = null;
  /** Progress of the chunk builds (null when done), for a quiet notice on large models. */
  set onDisplayProgress(f: ((p: ChunkProgress | null) => void) | null) {
    this.chunks.onProgress = f;
  }
  /** Resolves when the whole model is on the GPU (exports wait for it). */
  displayReady(): Promise<void> {
    this.requestRender();
    return this.chunks.whenReady();
  }
  /** Theme changed: recolour the grid and the shadow-only ground (darker, stronger shadow on a dark backdrop). */
  private applyTheme() {
    const vc = viewColors();
    const gm = this.ground.material as THREE.ShadowMaterial;
    gm.color.setHex(vc.shadow);
    gm.opacity = vc.shadowOpacity;
    this.grid.children.forEach((c, i) => ((c as THREE.LineSegments).material as THREE.LineBasicMaterial).color.setHex(i === 0 ? vc.gridMinor : vc.gridMajor));
    this.requestRender();
  }
  /** Sun, model or materials changed: redraw the shadow map on the next frame. */
  invalidateShadows() {
    this.renderer.shadowMap.needsUpdate = true;
    this.dirty = true;
  }
  onResize(f: (w: number, h: number) => void) {
    this.onResizeHooks.push(f);
  }
  onRender(f: () => void) {
    this.onRenderHooks.push(f);
  }

  private loop = (now = performance.now()) => {
    requestAnimationFrame(this.loop);
    const drewBefore = this.lastTickDrew;
    const dt = now - this.lastTick;
    this.lastTick = now;
    this.lastTickDrew = false;
    if (!this.dirty || this.gpuLost) return;
    this.dirty = false;
    this.lastTickDrew = true;
    if (drewBefore) this.motion.frame(dt); // frames back to back: the interval is what one frame costs
    // Large meshes: build this frame's chunks first (they upload in this draw); more frames until all are built.
    const v = this.chunks.version;
    if (this.chunks.prepare(this.scene)) this.dirty = true;
    if (v !== this.chunks.version) this.renderer.shadowMap.needsUpdate = true; // new chunks cast shadows too
    if (this.renderOverride) this.renderOverride(this.renderer, this.scene, this.camera);
    else this.renderer.render(this.scene, this.camera);
    this.onRenderHooks.forEach((f) => f());
  };

  /** Set while an export draws tiles into the canvas: window resizes wait until it ends. */
  private exportSize: { w: number; h: number } | null = null;

  /**
   * Export (src/export/render.ts): size the drawing buffer to w x h pixels at
   * pixel ratio 1 for offscreen tiles; null goes back to the screen size.
   */
  setExportSize(size: { w: number; h: number } | null) {
    if (size) this.motion.settle(); // exports always draw the full view
    this.exportSize = size;
    if (size) {
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(size.w, size.h, false);
      this.onResizeHooks.forEach((f) => f(size.w, size.h));
    } else {
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      this.resize();
    }
  }

  private resize() {
    if (this.exportSize) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.persp.aspect = w / h;
    this.persp.updateProjectionMatrix();
    this.updateOrthoFrustum();
    this.onResizeHooks.forEach((f) => f(w, h));
    this.requestRender();
  }

  /** Ortho frustum keeps the same visible height as the perspective camera at the target distance. */
  private updateOrthoFrustum(halfHeight?: number) {
    const aspect = this.persp.aspect;
    const hh = halfHeight ?? (this.ortho.top - this.ortho.bottom) / 2 / 1;
    this.ortho.top = hh;
    this.ortho.bottom = -hh;
    this.ortho.left = -hh * aspect;
    this.ortho.right = hh * aspect;
    this.ortho.updateProjectionMatrix();
  }

  /**
   * Size of the scene: sets grid, ground, shadow box and clipping planes. `groundZ`: the model's
   * ground (z = 0 for an imported model, whose basement may lie below it); else the lowest point
   * when it is below 0.
   */
  setBounds(box: THREE.Box3, groundZ?: number) {
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    this.radius = Math.max(sphere.radius, 2);
    this.centre.copy(sphere.center);
    // The sun-path dome stands on z = 0 at the sphere centre's plan position, so the radius
    // that encloses the model is measured from there (a tower's top is not within the
    // bounding sphere's radius of that point).
    this.domeFit = box.isEmpty()
      ? 2
      : Math.max(Math.hypot(
          Math.max(Math.abs(box.min.x - sphere.center.x), Math.abs(box.max.x - sphere.center.x)),
          Math.max(Math.abs(box.min.y - sphere.center.y), Math.abs(box.max.y - sphere.center.y)),
          Math.max(Math.abs(box.min.z), Math.abs(box.max.z)),
        ), 2);
    const r = this.radius;
    this.persp.near = r / 500;
    this.persp.far = r * 200;
    this.persp.updateProjectionMatrix();
    this.ortho.near = -r * 100;
    this.ortho.far = r * 100;
    this.ortho.updateProjectionMatrix();

    const extent = niceCeil(r * 6);
    this.ground.scale.set(extent * 2, extent * 2, 1);
    const gz = box.isEmpty() ? 0 : groundZ ?? Math.min(box.min.z, 0);
    this.ground.position.set(this.centre.x, this.centre.y, gz - r * 1e-4);
    this.buildGrid(extent, gz);
    this.updateSunLight();
    this.invalidateShadows();
  }

  /** Smallest radius of a dome on z = 0 at the scene centre that encloses the whole model. */
  get domeFitRadius() {
    return this.domeFit;
  }
  get sceneRadius() {
    return this.radius;
  }
  get sceneCentre() {
    return this.centre.clone();
  }

  private buildGrid(extent: number, z: number) {
    this.grid.clear();
    const step = extent > 2000 ? 50 : extent > 400 ? 10 : extent > 80 ? 5 : 1; // metres
    const major = step * 10;
    const minorPts: number[] = [];
    const majorPts: number[] = [];
    const cx = Math.round(this.centre.x / major) * major;
    const cy = Math.round(this.centre.y / major) * major;
    const n = Math.ceil(extent / step);
    for (let i = -n; i <= n; i++) {
      const v = i * step;
      const target = Math.abs(v % major) < 1e-9 ? majorPts : minorPts;
      target.push(cx + v, cy - extent, z, cx + v, cy + extent, z);
      target.push(cx - extent, cy + v, z, cx + extent, cy + v, z);
    }
    const mk = (pts: number[], color: number, opacity: number) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
      const m = new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false });
      const l = new THREE.LineSegments(g, m);
      l.renderOrder = -2;
      return l;
    };
    const vc = viewColors();
    this.grid.add(mk(minorPts, vc.gridMinor, 0.22), mk(majorPts, vc.gridMajor, 0.45));
    this.grid.userData = { step };
  }

  /** Direction towards the sun in model axes, or null when the sun is down. */
  setSunDirection(dir: THREE.Vector3 | null) {
    this.sunDir = dir ? dir.clone().normalize() : null;
    this.updateSunLight();
    this.invalidateShadows();
  }

  setShadows(on: boolean) {
    this.sun.castShadow = on;
    this.ground.visible = on;
    this.invalidateShadows();
  }

  private updateSunLight() {
    const r = this.radius;
    if (!this.sunDir) {
      this.sun.visible = false;
      return;
    }
    this.sun.visible = true;
    this.sun.target.position.copy(this.centre);
    this.sun.position.copy(this.centre).addScaledVector(this.sunDir, r * 2);
    const cam = this.sun.shadow.camera;
    // Long shadows at low sun need a bigger box.
    // In light space every shadow lies inside the casters' footprint, so the
    // shadow box only needs to cover the scene's bounding sphere (any sun height).
    const span = r * 1.05;
    cam.left = -span;
    cam.right = span;
    cam.top = span;
    cam.bottom = -span;
    cam.near = 0.1;
    cam.far = r * 40; // long low-sun shadows on the ground stay inside the depth range
    cam.updateProjectionMatrix();
    // Bias scaled to the shadow-map texel size: removes striping ("acne") on
    // ground and roofs at low sun without detaching shadows from walls.
    const texel = (2 * span) / this.sun.shadow.mapSize.x;
    this.sun.shadow.normalBias = texel * 1.5;
    this.sun.shadow.bias = -0.0004;
  }

  setScheme(s: NavScheme) {
    this.nav.setScheme(s);
  }

  get isOrtho() {
    return this.camera === this.ortho;
  }

  /** Switch between perspective and parallel projection, keeping the view. */
  setProjection(ortho: boolean) {
    if (ortho === this.isOrtho) return;
    const from = this.camera;
    const target = this.nav.target.clone();
    const dist = from.position.distanceTo(target);
    if (ortho) {
      const hh = dist * Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2)) / (this.persp.zoom || 1);
      this.ortho.position.copy(from.position);
      this.ortho.quaternion.copy(from.quaternion);
      this.ortho.zoom = 1;
      this.updateOrthoFrustum(hh);
      this.camera = this.ortho;
    } else {
      const hh = (this.ortho.top - this.ortho.bottom) / 2 / this.ortho.zoom;
      const d = hh / Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2));
      const dir = from.position.clone().sub(target).normalize();
      this.persp.position.copy(target).addScaledVector(dir, d);
      this.persp.quaternion.copy(from.quaternion);
      this.camera = this.persp;
    }
    this.nav.setCamera(this.camera, target);
    this.requestRender();
  }

  /**
   * Standard view: plan, elevations, isometrics or the default perspective.
   * Directions are compass directions, turned by the site's north angle, so
   * "North elevation" always faces the true-north facade.
   */
  setView(name: ViewName, northDeg = 0) {
    const v = VIEWS[name];
    const dir = name === "top" ? v.dir : toModelAxes(v.dir, northDeg);
    if (name === "top") {
      // Plan: keep true north up on screen.
      const n = toModelAxes([0, -1e-4, 1], northDeg);
      this.lookFrom(new THREE.Vector3(...n), true);
      return;
    }
    this.lookFrom(new THREE.Vector3(...dir), v.ortho);
  }

  /** Look at the scene from a direction (target to camera), e.g. from the sun. */
  lookFrom(dir: THREE.Vector3, ortho: boolean) {
    const d = dir.clone().normalize();
    const target = this.centre.clone();
    const halfFov = THREE.MathUtils.degToRad(this.persp.fov / 2);
    const aspect = this.persp.aspect;
    const fitR = this.fitRadius * 1.05;
    const dist = fitR / Math.sin(Math.min(halfFov, Math.atan(Math.tan(halfFov) * aspect)));
    if (ortho) {
      this.camera = this.ortho;
      this.ortho.zoom = 1;
      this.updateOrthoFrustum(aspect < 1 ? fitR / aspect : fitR);
      this.ortho.position.copy(target).addScaledVector(d, fitR * 3);
    } else {
      this.camera = this.persp;
      this.persp.position.copy(target).addScaledVector(d, dist);
    }
    this.camera.up.set(0, 0, 1);
    this.camera.lookAt(target);
    this.nav.setCamera(this.camera, target);
    this.requestRender();
  }

  /** Adds (or with null removes) a sphere that Zoom extents and the standard views keep in view. */
  setFitSphere(key: string, sphere: { c: THREE.Vector3; r: number } | null) {
    if (sphere) this.fitSpheres.set(key, sphere);
    else this.fitSpheres.delete(key);
  }

  /** Radius around the scene centre that holds the model, the margin set by the app and every fit sphere. */
  get fitRadius(): number {
    return fitRadius(this.radius, this.fitExtra, this.centre, this.fitSpheres.values());
  }

  /** Zoom extents: keep the viewing direction, fit everything. */
  fit() {
    const dir = this.camera.position.clone().sub(this.nav.target);
    if (dir.lengthSq() < 1e-12) dir.set(-1, -1, 1);
    this.lookFrom(dir, this.isOrtho);
  }

  /** Camera for saving in a project file. */
  getCameraState() {
    const c = this.camera;
    const tg = this.nav.target;
    return {
      position: [c.position.x, c.position.y, c.position.z] as [number, number, number],
      target: [tg.x, tg.y, tg.z] as [number, number, number],
      ortho: this.isOrtho,
      zoom: c.zoom,
      orthoHalfHeight: this.isOrtho ? (this.ortho.top - this.ortho.bottom) / 2 : undefined,
    };
  }

  /** Restores a camera saved by getCameraState. */
  setCameraState(s: { position: number[]; target: number[]; ortho: boolean; zoom: number; orthoHalfHeight?: number }) {
    const target = new THREE.Vector3(...(s.target as [number, number, number]));
    this.setProjection(s.ortho);
    if (s.ortho && s.orthoHalfHeight && s.orthoHalfHeight > 0) this.updateOrthoFrustum(s.orthoHalfHeight);
    this.camera.position.set(s.position[0], s.position[1], s.position[2]);
    this.camera.zoom = s.zoom > 0 ? s.zoom : 1;
    this.camera.up.set(0, 0, 1);
    this.camera.lookAt(target);
    this.camera.updateProjectionMatrix();
    this.nav.setCamera(this.camera, target);
    this.requestRender();
  }

  /** Projects a model-space point to CSS pixels in the viewport. */
  toScreen(p: THREE.Vector3): { x: number; y: number; behind: boolean } {
    const v = p.clone().project(this.camera);
    const el = this.renderer.domElement;
    return { x: ((v.x + 1) / 2) * el.clientWidth, y: ((1 - v.y) / 2) * el.clientHeight, behind: v.z > 1 };
  }

  /** WebGL renderer string, used to check that the NVIDIA GPU is in use. */
  gpuName(): string {
    const gl = this.renderer.getContext();
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  }
}

function niceCeil(x: number) {
  const p = Math.pow(10, Math.floor(Math.log10(x)));
  for (const m of [1, 2, 5, 10]) if (m * p >= x) return m * p;
  return 10 * p;
}

let noiseUrl: string | null = null;
/**
 * A 128 px tile of soft grey noise, laid over the CSS background gradients
 * (soft-light, low opacity) so they show no 8-bit bands.
 */
export function ditherNoiseUrl(): string {
  if (noiseUrl) return noiseUrl;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d");
  if (!ctx) return (noiseUrl = "");
  const img = ctx.createImageData(128, 128);
  for (let i = 0; i < img.data.length; i += 4) {
    const g = 128 + (Math.random() + Math.random() - 1) * 64;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = g;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return (noiseUrl = c.toDataURL("image/png"));
}
