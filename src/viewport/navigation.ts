/**
 * Mouse navigation that feels like the CAD tool the student already knows.
 *
 *  Rhino (default): right-drag orbit, Shift+right-drag pan, middle-drag pan, wheel zoom.
 *  SketchUp:        middle-drag orbit, Shift+middle-drag pan, wheel zoom.
 *  Revit:           middle-drag pan, Shift+middle-drag orbit, wheel zoom.
 *
 * Zoom goes towards the cursor in all schemes. Left button is left free for picking.
 * Built on three's OrbitControls (MIT), which already swaps orbit/pan with Shift.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

export type NavScheme = "rhino" | "sketchup" | "revit";

const SCHEMES: Record<NavScheme, OrbitControls["mouseButtons"]> = {
  rhino: { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE },
  sketchup: { LEFT: null, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: null },
  revit: { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: null },
};

export class Navigation {
  private controls: OrbitControls;
  private scheme: NavScheme = (localStorage.getItem("shams.nav") as NavScheme) || "rhino";

  constructor(
    camera: THREE.Camera,
    private dom: HTMLElement,
    private changed: () => void,
  ) {
    this.controls = this.make(camera, new THREE.Vector3());
    // Right-drag orbit must not open the browser menu.
    dom.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  private make(camera: THREE.Camera, target: THREE.Vector3) {
    const c = new OrbitControls(camera, this.dom);
    c.target.copy(target);
    c.enableDamping = false;
    c.zoomToCursor = true;
    c.screenSpacePanning = true;
    c.rotateSpeed = 0.9;
    c.zoomSpeed = 1.2;
    c.minDistance = 0.05;
    c.mouseButtons = { ...SCHEMES[this.scheme] };
    c.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    c.addEventListener("change", this.changed);
    c.update();
    return c;
  }

  get target() {
    return this.controls.target;
  }
  get currentScheme() {
    return this.scheme;
  }

  setScheme(s: NavScheme) {
    this.scheme = s;
    localStorage.setItem("shams.nav", s);
    this.controls.mouseButtons = { ...SCHEMES[s] };
  }

  /** Turns the view around the target: `az` around the vertical, `el` up or down (radians). */
  orbit(az: number, el: number) {
    if (az) this.controls.rotateLeft(az);
    if (el) this.controls.rotateUp(el);
  }

  /** Re-attach to a camera (after switching perspective/parallel or a standard view). */
  setCamera(camera: THREE.Camera, target: THREE.Vector3) {
    this.controls.dispose();
    this.controls = this.make(camera, target);
  }
}
