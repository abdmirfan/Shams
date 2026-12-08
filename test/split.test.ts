import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseObjText } from "../src/import/pipeline";
import { prepareLayers } from "../src/import/split";
import { buildModel, importObj, layerMeshes, pickObject, prepareAssignable } from "../src/import/importer";

const ex = (f: string) => readFileSync(join(__dirname, "..", "examples", f), "utf8");

describe("worker-side preparation (split.ts)", () => {
  it("splits exactly like the main-thread fallback and never splits again", () => {
    const f = "02_baghdad_courtyard_row_house.obj";
    const main = importObj(ex(f), f);
    const infoMain = prepareAssignable(main.root);
    const parsed = parseObjText(ex(f), f);
    const phases = new Set<string>();
    prepareLayers(parsed, (p) => phases.add(p));
    expect(phases).toEqual(new Set(["split", "bvh"]));
    const worker = buildModel(parsed);
    const info = prepareAssignable(worker.root);
    expect(info.split).toBe(infoMain.split); // same layers made of pieces, found in the worker
    const a = layerMeshes(main.root), b = layerMeshes(worker.root);
    for (let i = 0; i < a.length; i++) {
      expect(b[i].userData.objects).toEqual(a[i].userData.objects);
      expect(Array.from(b[i].geometry.getIndex()!.array)).toEqual(Array.from(a[i].geometry.getIndex()!.array));
    }
  });

  it("the BVH built in the worker picks the same objects", () => {
    const f = "01_baghdad_detached_villa.obj";
    const main = importObj(ex(f), f);
    const parsed = parseObjText(ex(f), f);
    prepareLayers(parsed);
    const worker = buildModel(parsed);
    let hits = 0;
    for (let i = 0; i < 200; i++) {
      const a = (i / 200) * Math.PI * 2;
      const ray = new THREE.Ray(new THREE.Vector3(Math.cos(a) * 60, Math.sin(a) * 60, 3 + (i % 7)), new THREE.Vector3(-Math.cos(a), -Math.sin(a), -0.05).normalize());
      const p = pickObject(main.root, ray), q = pickObject(worker.root, ray);
      expect(q?.layer).toBe(p?.layer);
      expect(q?.index).toBe(p?.index);
      if (p) hits++;
    }
    expect(hits).toBeGreaterThan(20);
  });
});
