/**
 * Display modes, Rhino-style: Shaded (default), Rendered, Arctic, Ghosted, Wireframe.
 *
 * This module owns which material every model mesh uses. It respects each
 * mesh's role (userData.role: "analysis" | "context"): context geometry is
 * drawn lighter so the building being studied stands out. Rendered uses the
 * file's own colours (userData.sourceMaterial), physically based shading,
 * soft shadows, a sky that follows the sun, and ambient occlusion. All of it
 * is real-time GPU drawing; analysis results never depend on the display mode.
 */
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";

/** Adds +-0.5 of an 8-bit step of triangular noise per pixel, so gradients show no bands. */
const DITHER_SHADER = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
  fragmentShader: `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float n = h(gl_FragCoord.xy) + h(gl_FragCoord.xy + 17.31) - 1.0;
      c.rgb += n / 255.0 * c.a; // scaled by alpha: the canvas is transparent over the CSS sky
      gl_FragColor = c;
    }`,
};
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { renderedLook } from "./rendered-colour";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { Viewport } from "./viewport";
import { onTheme, setBackdropDark, theme, viewColors, viewportDark } from "../theme";

/** GTAO that also leaves sprites, shadow-only planes and marked overlays out of the AO buffers. */
class ShamsGTAOPass extends GTAOPass {
  _overrideVisibility() {
    // @ts-expect-error: private helper of GTAOPass, extended on purpose
    super._overrideVisibility();
    // @ts-expect-error: same private cache GTAOPass restores afterwards
    const cache: THREE.Object3D[] = this._visibilityCache;
    this.scene.traverse((o) => {
      const shadowOnly = (o as THREE.Mesh).isMesh && ((o as THREE.Mesh).material as THREE.Material)?.type === "ShadowMaterial";
      if (o.visible && ((o as THREE.Sprite).isSprite || o.userData.noAO || shadowOnly)) {
        o.visible = false;
        cache.push(o);
      }
    });
  }
}

export type DisplayMode = "shaded" | "rendered" | "arctic" | "ghosted" | "wireframe";
export const DISPLAY_MODES: DisplayMode[] = ["shaded", "rendered", "arctic", "ghosted", "wireframe"];

interface SourceMaterial {
  color?: number | string;
  opacity?: number;
  roughness?: number;
  metalness?: number;
}

// dithering: hides 8-bit banding in soft shading gradients.
const flat = { side: THREE.DoubleSide, flatShading: true, dithering: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 } as const;

const SHADED = {
  analysis: new THREE.MeshLambertMaterial({ ...flat, color: 0xdcdcd8 }),
  context: new THREE.MeshLambertMaterial({ ...flat, color: 0xb4bac3, transparent: true, opacity: 0.82 }),
};
const ARCTIC = {
  analysis: new THREE.MeshLambertMaterial({ ...flat, color: 0xf6f6f4 }),
  context: new THREE.MeshLambertMaterial({ ...flat, color: 0xe2e5ea }),
};
const GHOSTED = {
  analysis: new THREE.MeshLambertMaterial({ ...flat, color: 0xd8dade, transparent: true, opacity: 0.32, depthWrite: false }),
  context: new THREE.MeshLambertMaterial({ ...flat, color: 0xc4c9d0, transparent: true, opacity: 0.18, depthWrite: false }),
};
/** Glass (userData.glass, import/glass.ts): pale blue and see-through, so a student sees what was detected as glass. */
const GLASS: Record<string, THREE.Material> = {
  shaded: new THREE.MeshLambertMaterial({ ...flat, color: 0x8fc3e3, transparent: true, opacity: 0.45, depthWrite: false }),
  arctic: new THREE.MeshLambertMaterial({ ...flat, color: 0xd6e9f5, transparent: true, opacity: 0.6, depthWrite: false }),
  ghosted: new THREE.MeshLambertMaterial({ ...flat, color: 0xa9d0ea, transparent: true, opacity: 0.22, depthWrite: false }),
};
/** Depth prepass for drawing overlays after the composer (same offset as the model surfaces). */
const DEPTH_ONLY = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
/** Wireframe: surfaces draw nothing but still cast shadows (depth pass ignores colorWrite). */
const INVISIBLE = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
const RENDERED_CONTEXT = new THREE.MeshStandardMaterial({ ...flat, color: 0xd5d8dd, roughness: 0.95, metalness: 0 });
const RENDERED_DEFAULT = new THREE.MeshStandardMaterial({ ...flat, color: 0xe9e4da, roughness: 0.85, metalness: 0 });

const EDGES = {
  dark: new THREE.LineBasicMaterial({ color: 0x2b2f36, transparent: true, opacity: 0.75 }),
  light: new THREE.LineBasicMaterial({ color: 0x8a919c, transparent: true, opacity: 0.5 }),
  wire: new THREE.LineBasicMaterial({ color: 0x1d2430 }),
  wireContext: new THREE.LineBasicMaterial({ color: 0x8a919c }),
};

export class Display {
  mode: DisplayMode = (localStorage.getItem("shams.display") as DisplayMode) || "shaded";
  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private aoPass: GTAOPass | null = null;
  private envTex: THREE.Texture | null = null;
  private renderedCache = new Map<string, THREE.MeshStandardMaterial>();
  private sunAltitude = 45;
  private lightweight = false;

  constructor(private vp: Viewport) {
    vp.renderOverride = (renderer, scene, camera) => this.render(renderer, scene, camera);
    vp.onResize((w, h) => {
      // Exports render at pixel ratio 1 (src/export/render.ts): follow the renderer's ratio.
      this.composer?.setPixelRatio(vp.renderer.getPixelRatio());
      this.composer?.setSize(w, h); // sizes every pass at w x h times the pixel ratio (the AO pass too)
    });
    vp.modelRoot.addEventListener("childadded", () => this.refresh());
    // Simplified view while the camera moves on a slow machine (motion.ts): no edges (except in
    // wireframe, where they are the model) and no ambient occlusion until it stops.
    vp.onLightweight((light) => {
      this.lightweight = light;
      for (const m of [EDGES.dark, EDGES.light]) m.visible = !light;
      for (const m of [EDGES.wire, EDGES.wireContext]) m.visible = true;
      if (this.aoPass) this.aoPass.enabled = !light;
      vp.requestRender();
    });
    onTheme(() => {
      this.applyEdgeColors();
      this.updateBackground();
      vp.requestRender();
    });
  }

  /** Edge line colours: dark lines on light surfaces, light lines when the backdrop is dark and surfaces are see-through. */
  private applyEdgeColors() {
    const vc = viewColors();
    const seeThrough = viewportDark() && (this.mode === "ghosted" || this.mode === "wireframe");
    EDGES.dark.color.setHex(seeThrough ? vc.edgeMain : 0x2b2f36);
    EDGES.dark.opacity = seeThrough ? vc.edgeMainOpacity : 0.75;
    EDGES.wire.color.setHex(vc.edgeWire);
  }

  /** Rendered mode: context layers in plain white (default, the building stands out) or in the file's colours. */
  contextColours: "white" | "file" = localStorage.getItem("shams.contextColours") === "file" ? "file" : "white";

  setContextColours(v: "white" | "file") {
    this.contextColours = v;
    localStorage.setItem("shams.contextColours", v);
    this.refresh();
  }

  set(mode: DisplayMode) {
    this.mode = mode;
    localStorage.setItem("shams.display", mode);
    this.refresh();
  }

  /** Re-assign materials (after a mode change, an import or a role change). */
  refresh() {
    const m = this.mode;
    const vp = this.vp;
    const pbr = m === "rendered";
    const ao = m === "rendered" || m === "arctic";
    this.updateBackground(); // first: sets the theme's idea of the backdrop, which edge colours depend on
    this.applyEdgeColors();

    vp.modelRoot.traverse((o) => {
      const role = (o.userData.role as string) === "context" ? "context" : "analysis";
      if ((o as THREE.LineSegments).isLineSegments && (o.userData.isEdges || o.parent?.type === "Group")) {
        const l = o as THREE.LineSegments;
        l.visible = m !== "rendered";
        l.material = m === "wireframe" ? (role === "context" ? EDGES.wireContext : EDGES.wire) : role === "context" || m === "arctic" ? EDGES.light : EDGES.dark;
        return;
      }
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.material =
        m === "shaded" ? SHADED[role]
        : m === "arctic" ? ARCTIC[role]
        : m === "ghosted" ? GHOSTED[role]
        : m === "wireframe" ? INVISIBLE
        : role === "context" && this.contextColours === "white" ? RENDERED_CONTEXT
        : this.renderedMaterial(mesh.userData.sourceMaterial as SourceMaterial | undefined);
      if (mesh.userData.glass && GLASS[m]) mesh.material = GLASS[m];
      mesh.castShadow = !mesh.userData.letsSunThrough; // "Glass lets sunlight through" (off by default: glass casts shadows)
      mesh.receiveShadow = m !== "wireframe" && m !== "ghosted";
    });

    // Renderer look.
    const r = vp.renderer;
    r.toneMapping = pbr ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    r.toneMappingExposure = pbr ? 0.95 : 1;
    if (pbr && !this.envTex) {
      const pm = new THREE.PMREMGenerator(r);
      this.envTex = pm.fromScene(new RoomEnvironment(), 0.04).texture;
      pm.dispose();
    }
    vp.scene.environment = pbr ? this.envTex : null;
    vp.scene.environmentIntensity = 0.22;
    vp.sun.shadow.radius = pbr || m === "arctic" ? 3 : 2.5; // filtered edge (2.5 = the Viewport default; 1 brought back the stair steps)
    vp.hemi.intensity = m === "arctic" ? 1.25 : pbr ? 0.3 : 0.75;
    vp.sun.intensity = m === "arctic" ? 1.6 : pbr ? 2.4 : 2.6;
    vp.lightingLocked = m === "arctic" || pbr;

    if (ao && !this.composer) this.buildComposer();
    if (this.aoPass) this.aoPass.blendIntensity = m === "arctic" ? 1.0 : 0.8;
    vp.requestRender();
  }

  /** Called by the app when the sun moves: the rendered sky follows it. */
  setSunAltitude(alt: number) {
    this.sunAltitude = alt;
    if (this.mode === "rendered") this.updateBackground();
  }

  private updateBackground() {
    const el = this.vp.container;
    if (this.mode !== "rendered") {
      setBackdropDark(this.mode === "arctic" ? false : null); // arctic is white on purpose; others follow the theme
      el.style.background = this.mode === "arctic" ? "linear-gradient(#e9ecf0, #ffffff)" : "";
      return;
    }
    const a = this.sunAltitude;
    const dark = theme() === "dark";
    // Day: clear blue; low sun: warm horizon; night: deep blue. Dark theme: the same sky, a little deeper.
    setBackdropDark(a <= 0);
    el.style.background =
      a > 12 ? (dark ? "linear-gradient(#4f78b0 0%, #7fa2cc 50%, #bccbdb 100%)" : "linear-gradient(#6f9fd8 0%, #a9c8ec 50%, #e6eef6 100%)")
      : a > 0 ? (dark ? "linear-gradient(#425f8f 0%, #c48760 70%, #d3b38f 100%)" : "linear-gradient(#5b7fb4 0%, #e5a577 70%, #f4d6b0 100%)")
      : "linear-gradient(#0f1a2e 0%, #24365a 100%)";
  }

  private renderedMaterial(src?: SourceMaterial) {
    if (!src || src.color == null) return RENDERED_DEFAULT;
    const color = new THREE.Color(src.color as THREE.ColorRepresentation);
    // Pure black/white CAD defaults read badly in a render: soften them.
    const hsl = color.getHSL({ h: 0, s: 0, l: 0 });
    if (hsl.l < 0.04 || hsl.l > 0.97) return RENDERED_DEFAULT;
    const { metalness } = renderedLook(color, src.metalness);
    const opacity = src.opacity ?? 1;
    const key = `${color.getHexString()}|${opacity}|${src.roughness ?? ""}|${metalness}`;
    let mat = this.renderedCache.get(key);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({
        ...flat,
        color,
        roughness: src.roughness ?? 0.8,
        metalness,
        transparent: opacity < 1,
        opacity,
        depthWrite: opacity >= 0.99,
      });
      this.renderedCache.set(key, mat);
    }
    return mat;
  }

  private buildComposer() {
    const vp = this.vp;
    const size = vp.renderer.getSize(new THREE.Vector2());
    // Float target keeps the transparent background (alpha) through the passes.
    const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(vp.renderer, target);
    this.composer.setPixelRatio(vp.renderer.getPixelRatio());
    this.composer.setSize(size.x, size.y);
    this.renderPass = new RenderPass(vp.scene, vp.camera);
    this.renderPass.clearAlpha = 0;
    this.aoPass = new ShamsGTAOPass(vp.scene, vp.camera, size.x, size.y);
    this.aoPass.enabled = !this.lightweight;
    this.aoPass.output = GTAOPass.OUTPUT.Default;
    this.aoPass.updateGtaoMaterial({ radius: Math.max(vp.sceneRadius * 0.04, 0.4), distanceExponent: 1.5, thickness: 2, scale: 1, samples: 24 });
    // Stronger denoise: AO shading reads as a smooth gradient, not grain.
    this.aoPass.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 8, rings: 2, samples: 24 });
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.aoPass);
    this.composer.addPass(new OutputPass());
    // The composer works in half float; dither once at the end, when it becomes 8-bit.
    this.composer.addPass(new ShaderPass(DITHER_SHADER));
  }

  private render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    const useComposer = (this.mode === "rendered" || this.mode === "arctic") && this.composer;
    if (!useComposer) {
      renderer.render(scene, camera);
      return;
    }
    this.renderPass!.camera = camera;
    this.aoPass!.camera = camera;
    // Analysis results, the grid and the sun path must keep their exact colours:
    // draw them after the composer, so neither AO nor tone mapping touches them.
    const vp = this.vp;
    const direct = scene.children.filter((o) => o === vp.grid || o === vp.overlayRoot || o.userData.directDraw);
    const shown = direct.filter((o) => o.visible);
    for (const o of shown) o.visible = false;
    this.composer!.render();
    // Depth of the model only, so the direct pass is hidden behind buildings.
    const others = scene.children.filter((o) => o.visible && o !== vp.modelRoot);
    for (const o of others) o.visible = false;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.clearDepth();
    scene.overrideMaterial = DEPTH_ONLY;
    renderer.render(scene, camera);
    scene.overrideMaterial = null;
    for (const o of others) o.visible = true;
    // Then the direct objects alone, straight to the screen.
    const rest = scene.children.filter((o) => o.visible);
    for (const o of rest) o.visible = false;
    for (const o of shown) o.visible = true;
    const bg = scene.background;
    scene.background = null;
    renderer.render(scene, camera);
    scene.background = bg;
    for (const o of rest) o.visible = true;
    renderer.autoClear = autoClear;
  }
}
