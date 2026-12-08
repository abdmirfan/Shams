import { describe, expect, it } from "vitest";
import { partAt, partsToRanges, setPartsOn } from "../src/import/pieces";
import { layerTransferables, prepareLayers } from "../src/import/split";
import { parseObjText } from "../src/import/pipeline";
import { blockCity, soupToObj } from "./perf/generators";
import { buildModel, objectAtFace } from "../src/import/importer";
import { layerStructure, objectCount } from "../src/import/objectroles";

describe("connected pieces as typed arrays (review S8)", () => {
  const p = { start: Uint32Array.of(0, 36, 72), count: Uint32Array.of(36, 36, 12) };

  it("finds the piece of an index position", () => {
    expect([0, 35, 36, 80, 83, 84].map((i) => partAt(p, i))).toEqual([0, 0, 1, 2, 2, -1]);
    expect(partsToRanges(p)[1]).toEqual({ id: "part1", name: "", start: 36, count: 36 });
  });

  it("userData.objects is made on first read and never copied or serialised", () => {
    const ud: Record<string, unknown> = { layer: "L" };
    setPartsOn(ud, p);
    expect(Object.keys(ud)).toEqual(["layer", "parts"]);
    expect({ ...ud }.objects).toBeUndefined();
    expect((ud.objects as unknown[]).length).toBe(3);
    ud.objects = [{ id: "a", name: "A", start: 0, count: 84 }];
    expect(ud.parts).toBeUndefined();
  });

  it("the worker sends the pieces as transferable arrays; objects work from them", () => {
    const parsed = parseObjText(soupToObj(blockCity(6_000)), "city.obj");
    prepareLayers(parsed);
    const l = parsed.layers[0];
    expect(l.objects).toEqual([]);
    expect(l.parts!.start.length).toBe(500);
    const tr = layerTransferables(l);
    expect(tr).toContain(l.parts!.start.buffer);
    expect(tr).toContain(l.parts!.count.buffer);
    const model = buildModel(structuredClone(parsed, { transfer: parsed.layers.flatMap(layerTransferables) }));
    const mesh = model.root.userData.raw.children[0];
    expect(objectAtFace(mesh, 13)).toEqual({ id: "part1", name: "", start: 36, count: 36 });
    expect(objectCount(model.root, mesh.userData.layer)).toBe(500);
    const s = layerStructure(model.root, mesh.userData.layer)!;
    expect(s.count).toBe(500);
    expect(s.ranges(2)).toEqual([{ start: 72, count: 36 }]);
    expect(s.ranges(500)).toBeNull();
    const owner = new Int32Array(mesh.userData.triangles).fill(-1);
    s.fillOwner(owner);
    expect([owner[0], owner[11], owner[12], owner[5999]]).toEqual([0, 0, 1, 499]);
  });
});
