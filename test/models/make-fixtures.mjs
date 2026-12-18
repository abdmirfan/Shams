// Generates the small import fixtures in this folder. Run: node test/models/make-fixtures.mjs
// Shapes: a 10 x 10 x 6 m building on a 30 x 30 x 0.2 m ground slab, plus small items.
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = (name, data) => writeFileSync(join(here, name), data);

/** 12 triangles of an axis-aligned box (Z-up), outward winding. */
function box(x0, y0, z0, x1, y1, z1) {
  const p = (i) => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  const tris = [];
  for (const [a, b, c, d] of quads) tris.push([p(a), p(b), p(c)], [p(a), p(c), p(d)]);
  return tris;
}
const fmt = (v) => Number(v.toFixed(6)).toString();

// ---------------------------------------------------------------- OBJ (mm, Y-up) + MTL
{
  const groups = {
    Building: box(0, 0, 0, 10000, 10000, 6000),
    Context_Ground: box(-10000, -10000, -200, 20000, 20000, 0),
    Trees: [...box(15000, 2000, 0, 15300, 2300, 4000), ...box(15000, 6000, 0, 15300, 6300, 4000), ...box(-5000, 2000, 0, -4700, 2300, 4000)],
  };
  let s = "# Shams test fixture: millimetres, Y-up (x = east, y = up, -z = north)\nmtllib house_mm_yup.mtl\n";
  let n = 0;
  for (const [name, tris] of Object.entries(groups)) {
    s += `o ${name}\nusemtl ${name}\n`;
    for (const t of tris) {
      for (const [x, y, z] of t) s += `v ${fmt(x)} ${fmt(z)} ${fmt(-y)}\n`;
      s += `f ${n + 1} ${n + 2} ${n + 3}\n`;
      n += 3;
    }
  }
  // Two degenerate faces: a repeated vertex and three collinear points.
  s += "o Building\nv 0 0 0\nv 1000 0 0\nv 2000 0 0\nf 1 1 2\nf " + (n + 1) + " " + (n + 2) + " " + (n + 3) + "\n";
  out("house_mm_yup.obj", s);
  out("house_mm_yup.mtl", "newmtl Building\nKd 0.9255 0.9059 0.8627\nd 1\n\nnewmtl Context_Ground\nKd 0.549 0.5412 0.502\n\nnewmtl Trees\nKd 0.3333 0.549 0.2941\nTr 0.25\n");
}

// ---------------------------------------------------------------- ASCII STL (m, Z-up, two solids)
{
  let s = "";
  const solid = (name, tris) => {
    s += `solid ${name}\n`;
    for (const t of tris) {
      s += "  facet normal 0 0 0\n    outer loop\n";
      for (const [x, y, z] of t) s += `      vertex ${fmt(x)} ${fmt(y)} ${fmt(z)}\n`;
      s += "    endloop\n  endfacet\n";
    }
    s += `endsolid ${name}\n`;
  };
  solid("building", box(0, 0, 0, 10, 10, 6));
  solid("site", box(-10, -10, -0.2, 20, 20, 0));
  out("block_m_zup.stl", s);
}

// ---------------------------------------------------------------- glTF (m, Y-up, embedded buffer)
{
  // Box 2 (x) x 4 (y, up) x 3 (z) m, indexed.
  const pos = [], idx = [];
  const tris = box(0, 0, 0, 2, 3, 4).map((t) => t.map(([x, y, z]) => [x, z, -y]));
  for (const t of tris) for (const v of t) {
    idx.push(pos.length / 3);
    pos.push(...v);
  }
  const posBuf = Buffer.from(new Float32Array(pos).buffer);
  const idxBuf = Buffer.from(new Uint16Array(idx).buffer);
  const pad = Buffer.alloc((4 - (idxBuf.length % 4)) % 4);
  const bin = Buffer.concat([posBuf, idxBuf, pad]);
  const min = [0, 1, 2].map((k) => Math.min(...pos.filter((_, i) => i % 3 === k)));
  const max = [0, 1, 2].map((k) => Math.max(...pos.filter((_, i) => i % 3 === k)));
  const gltf = {
    asset: { version: "2.0", generator: "Shams test fixture" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    // Far from the origin, with half-metre detail, to check double-precision placement.
    nodes: [{ name: "Tower", mesh: 0, translation: [1000000.5, 0, -2000000.25] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ name: "Red glass", pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 0.5], roughness: 0.25, metallicFactor: 0, roughnessFactor: 0.25 }, alphaMode: "BLEND" }],
    buffers: [{ byteLength: bin.length, uri: `data:application/octet-stream;base64,${bin.toString("base64")}` }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBuf.length, target: 34962 },
      { buffer: 0, byteOffset: posBuf.length, byteLength: idxBuf.length, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: pos.length / 3, type: "VEC3", min, max },
      { bufferView: 1, componentType: 5123, count: idx.length, type: "SCALAR" },
    ],
  };
  out("tower_m.gltf", JSON.stringify(gltf, null, 1));
}

// ---------------------------------------------------------------- Collada (inches, Z-up, like SketchUp)
{
  const tris = box(0, 0, 0, 120, 240, 96); // 10 ft x 20 ft x 8 ft
  const pos = tris.flat().flat().map(fmt).join(" ");
  const p = tris.map((_, i) => `${i * 3} ${i * 3 + 1} ${i * 3 + 2}`).join(" ");
  const dae = `<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
  <asset><unit meter="0.0254" name="inch"/><up_axis>Z_UP</up_axis></asset>
  <library_effects><effect id="wall-fx"><profile_COMMON><technique sid="common"><lambert><diffuse><color>0.5 0.25 0 1</color></diffuse></lambert></technique></profile_COMMON></effect></library_effects>
  <library_materials><material id="wall" name="wall"><instance_effect url="#wall-fx"/></material></library_materials>
  <library_geometries><geometry id="g"><mesh>
    <source id="g-pos"><float_array id="g-pos-a" count="${tris.length * 9}">${pos}</float_array>
      <technique_common><accessor source="#g-pos-a" count="${tris.length * 3}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
    <vertices id="g-v"><input semantic="POSITION" source="#g-pos"/></vertices>
    <triangles count="${tris.length}" material="wall"><input semantic="VERTEX" source="#g-v" offset="0"/><p>${p}</p></triangles>
  </mesh></geometry></library_geometries>
  <library_visual_scenes><visual_scene id="scene"><node id="SketchUp" name="SketchUp"><node id="shed" name="Shed">
    <instance_geometry url="#g"><bind_material><technique_common><instance_material symbol="wall" target="#wall"/></technique_common></bind_material></instance_geometry>
  </node></node></visual_scene></library_visual_scenes>
  <scene><instance_visual_scene url="#scene"/></scene>
</COLLADA>
`;
  out("shed_in_zup.dae", dae);
}

// ---------------------------------------------------------------- ASCII PLY (m, Z-up, indexed)
{
  const v = [], f = [];
  for (const t of [...box(0, 0, 0, 10, 10, 6), ...box(-10, -10, -0.2, 20, 20, 0)]) {
    f.push([v.length, v.length + 1, v.length + 2]);
    v.push(...t);
  }
  const s = `ply\nformat ascii 1.0\nelement vertex ${v.length}\nproperty float x\nproperty float y\nproperty float z\nelement face ${f.length}\nproperty list uchar int vertex_indices\nend_header\n`
    + v.map((p) => p.map(fmt).join(" ")).join("\n") + "\n" + f.map((t) => `3 ${t.join(" ")}`).join("\n") + "\n";
  out("block_m_zup.ply", s);
}

// ---------------------------------------------------------------- 3DM (mm, block instances, a Brep without render mesh)
{
  const require = createRequire(import.meta.url);
  const rhino = await require("rhino3dm")();
  const doc = new rhino.File3dm();
  doc.settings().modelUnitSystem = rhino.UnitSystem.Millimeters;
  const layer = (name, color) => {
    const l = new rhino.Layer();
    l.name = name;
    l.color = color;
    return doc.layers().add(l);
  };
  const building = layer("Building", { r: 236, g: 231, b: 220, a: 255 });
  const context = layer("Context", { r: 150, g: 150, b: 150, a: 255 });
  const meshBox = (x0, y0, z0, x1, y1, z1) => {
    const m = new rhino.Mesh();
    for (const t of box(x0, y0, z0, x1, y1, z1)) {
      const base = m.vertices().count;
      for (const [x, y, z] of t) m.vertices().add(x, y, z);
      m.faces().addTriFace(base, base + 1, base + 2);
    }
    m.normals().computeNormals();
    return m;
  };
  // Block "Room": a 4 x 4 x 3 m box, defined at the origin.
  const idx = doc.instanceDefinitions().add("Room", "", "", "", [0, 0, 0], [meshBox(0, 0, 0, 4000, 4000, 3000)], [new rhino.ObjectAttributes()]);
  const idef = doc.instanceDefinitions().get(idx);
  const attrs = (layerIndex) => {
    const a = new rhino.ObjectAttributes();
    a.layerIndex = layerIndex;
    return a;
  };
  doc.objects().addInstanceObject(new rhino.InstanceReference(idef.id, rhino.Transform.translationXYZ(0, 0, 0)), attrs(building));
  doc.objects().addInstanceObject(new rhino.InstanceReference(idef.id, rhino.Transform.translationXYZ(6000, 0, 0)), attrs(building));
  // Ground slab mesh on the context layer: 20 x 10 m.
  doc.objects().addMesh(meshBox(-2000, -3000, -200, 18000, 7000, 0), attrs(context));
  // A Brep saved without a render mesh: planar, so Noor meshes it from its faces (review IMP-14).
  doc.objects().addBrep(rhino.Brep.createFromBoundingBox(new rhino.BoundingBox([0, 5000, 0], [1000, 6000, 1000])), attrs(building));
  out("rooms_block_mm.3dm", doc.toByteArray());
}
console.log("fixtures written");
