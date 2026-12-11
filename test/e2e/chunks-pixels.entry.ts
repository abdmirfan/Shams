/** Page for test/e2e/chunks-pixels.mjs: the same scene drawn plain and as display chunks. */
import * as THREE from "three";
import { chunkLimits, DisplayChunker } from "../../src/viewport/chunks";

function grid(n: number) {
  const nv = (n + 1) * (n + 1);
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3);
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) {
    const v = y * (n + 1) + x;
    const z = Math.sin(x * 0.2) * 2 + Math.cos(y * 0.15) * 2;
    pos.set([x - n / 2, y - n / 2, z], v * 3);
  }
  const idx: number[] = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = y * (n + 1) + x, b = a + 1, c = a + n + 1, d = c + 1;
    idx.push(a, b, d, a, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
  g.computeVertexNormals();
  g.computeBoundingBox(); g.computeBoundingSphere();
  return g;
}

function scene(opaque: boolean) {
  const s = new THREE.Scene();
  const sun = new THREE.DirectionalLight(0xffffff, 2.5);
  sun.position.set(30, -20, 40); sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -50, right: 50, top: 50, bottom: -50, near: 1, far: 200 });
  sun.shadow.mapSize.set(1024, 1024);
  s.add(sun, new THREE.HemisphereLight(0xffffff, 0x444444, 0.7));
  const mat = opaque
    ? new THREE.MeshLambertMaterial({ color: 0xdcdcd8, side: THREE.DoubleSide })
    : new THREE.MeshLambertMaterial({ color: 0xc4c9d0, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide });
  const a = new THREE.Mesh(grid(80), mat); a.castShadow = a.receiveShadow = true;
  const b = new THREE.Mesh(grid(40), mat); b.position.set(10, 5, 6); b.castShadow = b.receiveShadow = true;
  s.add(a, b);
  return s;
}

function render(chunked: boolean, opaque: boolean) {
  const canvas = document.createElement("canvas");
  canvas.width = 400; canvas.height = 300;
  const r = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true });
  r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap;
  const cam = new THREE.PerspectiveCamera(50, 4 / 3, 0.5, 500);
  cam.up.set(0, 0, 1); cam.position.set(-50, -60, 50); cam.lookAt(0, 0, 0);
  const s = scene(opaque);
  if (chunked) {
    const ch = new DisplayChunker();
    while (ch.prepare(s));
  }
  r.render(s, cam);
  const gl = r.getContext();
  const px = new Uint8Array(400 * 300 * 4);
  gl.readPixels(0, 0, 400, 300, gl.RGBA, gl.UNSIGNED_BYTE, px);
  let chunks = 0;
  s.children.forEach((o) => o.children.forEach((c) => (chunks += c.children.length)));
  r.dispose();
  return { px, chunks };
}

(window as unknown as { run: () => unknown }).run = () => {
  chunkLimits.tris = 1500; chunkLimits.verts = 1200;
  const out: Record<string, unknown> = {};
  for (const opaque of [true, false]) {
    const plain = render(false, opaque), ch = render(true, opaque);
    let diff = 0, nonbg = 0;
    for (let i = 0; i < plain.px.length; i++) { if (plain.px[i] !== ch.px[i]) diff++; }
    for (let i = 0; i < plain.px.length; i += 4) if (plain.px[i + 3]) nonbg++;
    out[opaque ? "opaque" : "transparent"] = { diff, nonbg, chunks: ch.chunks, plainChunks: plain.chunks };
  }
  return out;
};
