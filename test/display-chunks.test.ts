/**
 * Display chunks (src/viewport/chunks.ts): large meshes drawn as several
 * smaller meshes. The chunks must draw exactly the source's triangles, in
 * order, with the same vertex values, and stay invisible to model traversals.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { chunkLimits, compactPositions, DisplayChunker, isDisplayChunk, needsChunks } from "../src/viewport/chunks";
import { collectMeshInputs } from "../src/analysis/prepare";

const saved = { ...chunkLimits };
beforeEach(() => {
  chunkLimits.tris = 50;
  chunkLimits.verts = 40;
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => setTimeout(() => f(0), 0));
});
afterEach(() => {
  Object.assign(chunkLimits, saved);
  vi.unstubAllGlobals();
});

/** A grid mesh of n x n quads with shared vertices, normals and two material groups; vertices shuffled. */
function gridMesh(n: number, shuffle = true) {
  const nv = (n + 1) * (n + 1);
  const order = Array.from({ length: nv }, (_, i) => i);
  if (shuffle) {
    let seed = 7;
    for (let i = nv - 1; i > 0; i--) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const j = seed % (i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
  }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3);
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) {
    const v = order[y * (n + 1) + x];
    pos.set([x, y, Math.sin(x * 0.3) + y * 0.01], v * 3);
    nor.set([x / n, y / n, 1], v * 3);
  }
  const idx: number[] = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = order[y * (n + 1) + x], b = order[y * (n + 1) + x + 1], c = order[(y + 1) * (n + 1) + x], d = order[(y + 1) * (n + 1) + x + 1];
    idx.push(a, b, d, a, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
  const half = Math.floor(idx.length / 6) * 3;
  g.addGroup(0, half, 0);
  g.addGroup(half, idx.length - half, 1);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial());
  mesh.userData = { layer: "L", role: "analysis" };
  return mesh;
}

/** Every corner of every triangle, as [x, y, z, nx, ny, nz], in draw order. */
function corners(g: THREE.BufferGeometry, src?: THREE.BufferGeometry) {
  const pos = g.getAttribute("position").array as Float32Array;
  const nor = g.getAttribute("normal")?.array as Float32Array | undefined;
  const idx = g.getIndex()!.array as Uint32Array;
  void src;
  const out: number[][] = [];
  for (const v of idx) out.push([pos[3 * v], pos[3 * v + 1], pos[3 * v + 2], ...(nor ? [nor[3 * v], nor[3 * v + 1], nor[3 * v + 2]] : [])]);
  return out;
}

function chunksOf(mesh: THREE.Object3D) {
  const set = mesh.children.find((c) => (c as unknown as { isChunkSet?: boolean }).isChunkSet);
  return (set?.children ?? []).filter((c) => c.userData.pass === "front") as THREE.Mesh[];
}
function backsOf(mesh: THREE.Object3D) {
  const set = mesh.children.find((c) => (c as unknown as { isChunkSet?: boolean }).isChunkSet);
  return (set?.children ?? []).filter((c) => c.userData.pass === "back") as THREE.Mesh[];
}

function buildAll(ch: DisplayChunker, scene: THREE.Object3D) {
  let frames = 0;
  while (ch.prepare(scene)) if (++frames > 1000) throw new Error("never finished");
  return frames;
}

describe("display chunks", () => {
  it("chunks only meshes above twice the chunk size", () => {
    expect(needsChunks(gridMesh(7).geometry)).toBe(false); // 98 tris, 64 verts
    expect(needsChunks(gridMesh(8).geometry)).toBe(true); // 128 tris > 100
  });

  it("draws the same corners in the same order, within the limits, with the groups kept", () => {
    const scene = new THREE.Scene();
    const mesh = gridMesh(20); // 800 triangles, 441 vertices, shuffled
    scene.add(mesh);
    const ch = new DisplayChunker();
    buildAll(ch, scene);
    const parts = chunksOf(mesh);
    expect(parts.length).toBeGreaterThan(16);
    const drawn: number[][] = [];
    let groupTris = [0, 0];
    for (const c of parts) {
      const g = c.geometry;
      expect(g.getIndex()!.count / 3).toBeLessThanOrEqual(chunkLimits.tris);
      expect(g.getAttribute("position").count).toBeLessThanOrEqual(chunkLimits.verts);
      drawn.push(...corners(g));
      for (const gr of g.groups) groupTris[gr.materialIndex!] += gr.count / 3;
    }
    expect(drawn).toEqual(corners(mesh.geometry));
    expect(groupTris).toEqual(mesh.geometry.groups.map((g) => g.count / 3));
    expect(ch.ready).toBe(true);
  });

  it("never uploads or draws the source, and chunks follow its material, shadows and order", () => {
    const scene = new THREE.Scene();
    const mesh = gridMesh(10);
    scene.add(mesh);
    const ch = new DisplayChunker();
    buildAll(ch, scene);
    const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().makeOrthographic(-100, 100, 100, -100, -100, 100));
    expect(mesh.intersectsFrustum(frustum)).toBe(false);
    const c = chunksOf(mesh)[0];
    expect(c.intersectsFrustum(frustum)).toBe(true);
    const m2 = new THREE.MeshBasicMaterial();
    mesh.material = m2;
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    mesh.renderOrder = 4;
    expect(c.material).toBe(m2);
    expect([c.castShadow, c.receiveShadow, c.renderOrder]).toEqual([true, false, 4]);
    (c as THREE.Mesh).material = new THREE.MeshNormalMaterial(); // display code writing a chunk changes nothing
    expect(c.material).toBe(m2);
    // Sorted like the source (same sphere) and never picked.
    expect((c as unknown as { boundingSphere: THREE.Sphere }).boundingSphere).toBe(mesh.geometry.boundingSphere);
    const hits: THREE.Intersection[] = [];
    c.raycast(new THREE.Raycaster(new THREE.Vector3(1, 1, 10), new THREE.Vector3(0, 0, -1)), hits);
    expect(hits).toEqual([]);
    // A chunk far outside the view is culled.
    const off = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().makeOrthographic(500, 600, 600, 500, -1, 1));
    expect(chunksOf(mesh).some((k) => k.intersectsFrustum(off))).toBe(false);
  });

  it("draws a transparent double-sided layer as all back faces, then all front faces, like one mesh", () => {
    const scene = new THREE.Scene();
    const mesh = gridMesh(10);
    scene.add(mesh);
    const ch = new DisplayChunker();
    buildAll(ch, scene);
    const backs = backsOf(mesh), fronts = chunksOf(mesh);
    expect(backs.length).toBe(fronts.length);
    expect(Math.max(...backs.map((b) => b.id))).toBeLessThan(Math.min(...fronts.map((f) => f.id)));
    backs.forEach((b, i) => expect(b.geometry).toBe(fronts[i].geometry));
    // Opaque: back objects are not drawn; fronts draw with the material untouched.
    mesh.castShadow = true;
    expect(backs.every((b) => !b.visible && !b.castShadow)).toBe(true);
    const opaque = mesh.material as THREE.Material;
    fronts[0].onBeforeRender(null!, scene, null!, fronts[0].geometry, opaque, null!);
    expect(opaque.side).toBe(THREE.FrontSide);
    // Transparent double-sided: back objects draw back faces (no shadow), fronts front faces; restored after.
    const ghost = new THREE.MeshLambertMaterial({ transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false });
    mesh.material = ghost;
    expect(backs.every((b) => b.visible && !b.castShadow)).toBe(true);
    for (const [o, side] of [[backs[0], THREE.BackSide], [fronts[0], THREE.FrontSide]] as const) {
      o.onBeforeRender(null!, scene, null!, o.geometry, ghost, null!);
      expect(ghost.side).toBe(side);
      o.onAfterRender(null!, scene, null!, o.geometry, ghost, null!);
      expect(ghost.side).toBe(THREE.DoubleSide);
    }
    // An override material (depth or normal pass) is left alone.
    const over = new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide });
    backs[0].onBeforeRender(null!, scene, null!, backs[0].geometry, over, null!);
    expect(over.side).toBe(THREE.DoubleSide);
  });

  it("is invisible to model traversals and analyses", () => {
    const scene = new THREE.Scene();
    const mesh = gridMesh(10);
    scene.add(mesh);
    const before = collectMeshInputs(scene).length;
    const ch = new DisplayChunker();
    buildAll(ch, scene);
    expect(chunksOf(mesh).length).toBeGreaterThan(0);
    const seen: THREE.Object3D[] = [];
    scene.traverse((o) => seen.push(o));
    scene.traverseVisible((o) => expect(isDisplayChunk(o)).toBe(false));
    expect(seen.some(isDisplayChunk)).toBe(false);
    expect(collectMeshInputs(scene).length).toBe(before);
    // Bounds of the scene are unchanged by the chunks.
    const box = new THREE.Box3().setFromObject(scene);
    expect(box.equals(mesh.geometry.boundingBox!)).toBe(true);
  });

  it("drops copied arrays once uploaded", () => {
    const scene = new THREE.Scene();
    const mesh = gridMesh(10);
    scene.add(mesh);
    const ch = new DisplayChunker();
    buildAll(ch, scene);
    const g = chunksOf(mesh)[0].geometry;
    const pos = g.getAttribute("position") as THREE.BufferAttribute;
    pos.onUploadCallback();
    expect(pos.array).toBeNull();
    expect(pos.count).toBeGreaterThan(0); // count is kept for drawing
    expect(mesh.geometry.getAttribute("position").array).toBeInstanceOf(Float32Array);
  });

  it("chunks non-indexed lines as views into the source (no copy)", () => {
    const n = 300;
    const pos = new Float32Array(n * 6);
    for (let i = 0; i < pos.length; i++) pos[i] = i * 0.01;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial());
    const scene = new THREE.Scene();
    scene.add(lines);
    const ch = new DisplayChunker();
    buildAll(ch, scene);
    const parts = chunksOf(lines) as unknown as THREE.LineSegments[];
    expect(parts.length).toBeGreaterThan(1);
    let at = 0;
    for (const c of parts) {
      expect(c.isLineSegments).toBe(true);
      const a = c.geometry.getAttribute("position").array as Float32Array;
      expect(a.buffer).toBe(pos.buffer);
      expect(a.byteOffset).toBe(at * 4);
      at += a.length;
    }
    expect(at).toBe(pos.length);
  });

  it("frees chunks when the source is disposed, removed or hidden, and rebuilds after edits or a GPU reset", () => {
    const scene = new THREE.Scene();
    const mesh = gridMesh(10);
    scene.add(mesh);
    const ch = new DisplayChunker();
    buildAll(ch, scene);
    const first = chunksOf(mesh);
    const disposed = vi.fn();
    first[0].geometry.addEventListener("dispose", disposed);
    // Edit: positions changed -> rebuilt from the new values.
    const p = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    p.setZ(0, 42);
    p.needsUpdate = true;
    buildAll(ch, scene);
    expect(disposed).toHaveBeenCalled();
    expect(chunksOf(mesh).flatMap((c) => corners(c.geometry))).toEqual(corners(mesh.geometry));
    // GPU reset: all rebuilt.
    const v = ch.version;
    ch.reset();
    expect(chunksOf(mesh).length).toBe(0);
    buildAll(ch, scene);
    expect(ch.version).toBeGreaterThan(v);
    expect(chunksOf(mesh).length).toBeGreaterThan(0);
    // Hidden: freed; shown again: rebuilt.
    mesh.visible = false;
    ch.prepare(scene);
    expect(chunksOf(mesh).length).toBe(0);
    expect(mesh.intersectsFrustum).toBe(THREE.Mesh.prototype.intersectsFrustum);
    mesh.visible = true;
    buildAll(ch, scene);
    expect(chunksOf(mesh).length).toBeGreaterThan(0);
    // Removed from the scene: freed.
    scene.remove(mesh);
    ch.prepare(scene);
    expect(chunksOf(mesh).length).toBe(0);
    // Geometry disposed (model closed): freed at once.
    scene.add(mesh);
    buildAll(ch, scene);
    mesh.geometry.dispose();
    expect(chunksOf(mesh).length).toBe(0);
    expect(ch.bytes).toBe(0);
  });

  it("whenReady resolves after the last chunk", async () => {
    const scene = new THREE.Scene();
    scene.add(gridMesh(20));
    const ch = new DisplayChunker();
    let ok = false;
    const p = ch.whenReady().then(() => (ok = true));
    ch.prepare(scene); // first frame: some chunks only? (time budget) - keep going
    buildAll(ch, scene);
    ch.prepare(scene);
    await p;
    expect(ok).toBe(true);
  });

  it("copies an object's triangles for overlays without borrowing the layer's positions", () => {
    const mesh = gridMesh(12);
    const all = mesh.geometry.getIndex()!.array as Uint32Array;
    for (const idx of [all.slice(30, 36), all.slice(30, 300)]) { // hash-map path, dense-map path
      const g = compactPositions(mesh.geometry, idx);
      expect(g.getAttribute("position").array).not.toBe(mesh.geometry.getAttribute("position").array);
      const sub = new THREE.BufferGeometry();
      sub.setAttribute("position", mesh.geometry.getAttribute("position"));
      sub.setIndex(new THREE.BufferAttribute(idx, 1));
      expect(corners(g)).toEqual(corners(sub).map((c) => c.slice(0, 3)));
    }
  });
});
