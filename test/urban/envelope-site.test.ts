/**
 * Context on the site and the ground (review PB1): the importer gives the Context role to the
 * ground, the terrain and existing buildings, and a protected ground under the site made every
 * rights height 0. The envelope now leaves out context triangles over the site and the ground.
 */
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { contextExclusion, GROUND_TOLERANCE, runEnvelope, SiteFootprint } from "../../src/urban/envelope";
import { contextTriangles } from "../../src/ui/analyses/envelopecore";
import { Slicer } from "../../src/ui/analyses/urbancommon";
import { fakePool } from "./fakes";

const rad = Math.PI / 180;
const sun = (az: number, alt: number) => [Math.sin(az * rad) * Math.cos(alt * rad), Math.cos(az * rad) * Math.cos(alt * rad), Math.sin(alt * rad)];
const max = (a: Float32Array) => a.reduce((m, v) => Math.max(m, v), 0);

// The reviewer's repro: one 9 m neighbouring facade 25 m north, three winter suns, a 20 x 20 m site, a context ground plane.
const GROUND = [-200, -200, 0, 200, -200, 0, 200, 200, 0, -200, -200, 0, 200, 200, 0, -200, 200, 0];
const FACADE = [-20, 25, 0, 20, 25, 0, 20, 25, 9, -20, 25, 0, 20, 25, 9, -20, 25, 9];
const SUNS = Float32Array.from([...sun(150, 25), ...sun(180, 33), ...sun(210, 25)]);
const POLY = [-10, -10, 10, -10, 10, 10, -10, 10];

describe("site footprint overlap", () => {
  const site = new SiteFootprint(POLY);
  it("inside, outside, a party wall on the boundary, a chord, a triangle around the site, a wall across it", () => {
    expect(site.overlaps(0, 0, 1, 0, 0, 1)).toBe(true); // inside
    expect(site.overlaps(20, 20, 21, 20, 20, 21)).toBe(false); // outside
    expect(site.overlaps(-10, 10, 10, 10, 10, 10)).toBe(false); // a vertical wall standing on the north boundary line
    expect(site.overlaps(-10, 10, 10, 10.5, 10, 10)).toBe(false); // a neighbour's sliver touching the boundary from outside
    expect(site.overlaps(-10, 0, 0, -10, 10, 0)).toBe(true); // vertices on the boundary, interior inside
    expect(site.overlaps(-100, -100, 100, -100, 0, 100)).toBe(true); // a large ground triangle around the site
    expect(site.overlaps(-30, 0, 30, 0, 30, 0)).toBe(true); // a vertical wall crossing the site, both ends outside
    expect(site.overlaps(9.995, 0, 9.999, 1, 9.995, 1)).toBe(false); // within 1 cm of the boundary only
  });
  it("a courtyard hole is not the site", () => {
    const withHole = new SiteFootprint(POLY, [[-3, -3, 3, -3, 3, 3, -3, 3]]);
    expect(withHole.overlaps(-1, -1, 1, -1, 0, 1)).toBe(false); // inside the courtyard
    expect(withHole.overlaps(-5, -5, -4, -5, -5, -4)).toBe(true);
  });
});

describe("PB1: context ground and on-site buildings", () => {
  it("the reviewer's repro: a context ground plane no longer makes the rights envelope 0", async () => {
    const pool = fakePool(1);
    const base = { pool, polygon: POLY, spacing: 1, baseZ: 0, suns: SUNS, obstacleTris: new Float32Array(), maxHeight: 30 };
    const raw = Float32Array.from([...GROUND, ...FACADE]);
    const before = await runEnvelope({ ...base, protectedTris: raw });
    expect(max(before.rights)).toBe(0); // the old behaviour, every context triangle protected
    const without = await runEnvelope({ ...base, protectedTris: Float32Array.from(FACADE) });
    const f = contextExclusion(raw, POLY, { baseZ: 0 });
    expect(f.onSite).toBe(2); // both ground triangles cover the site
    expect(f.tris.length).toBe(FACADE.length);
    const after = await runEnvelope({ ...base, protectedTris: f.tris });
    expect(max(after.rights)).toBeGreaterThan(18);
    expect(Array.from(after.rights)).toEqual(Array.from(without.rights));
    expect(after.rightsVolume).toBeCloseTo(without.rightsVolume, 6);
    pool.dispose();
  });

  it("ground around the site is left out unless protected; an on-site building is left out; roofs and walls stay", async () => {
    // A garden strip north of the site (outside it), at z = 0.1; an existing building on the site; a low flat roof at 3 m north.
    const garden = [-20, 12, 0.1, 20, 12, 0.1, 20, 20, 0.1];
    const onSite = [-2, -2, 0, 2, -2, 0, 2, -2, 8]; // a wall of an existing building on the site
    const roof = [-20, 30, 3, 20, 30, 3, 20, 40, 3];
    const T = Float32Array.from([...garden, ...onSite, ...roof, ...FACADE]);
    const f = contextExclusion(T, POLY, { baseZ: 0 });
    expect(f).toMatchObject({ onSite: 1, ground: 1, groundZ: 0 });
    expect(f.tris.length).toBe(9 * 3); // the roof and both facade triangles
    const g = contextExclusion(T, POLY, { baseZ: 0, protectGround: true });
    expect(g).toMatchObject({ onSite: 1, ground: 0 });
    // Protecting the garden 2 m north of the site lowers the envelope at the north edge.
    const pool = fakePool(1);
    const base = { pool, polygon: POLY, spacing: 1, baseZ: 0, suns: SUNS, obstacleTris: new Float32Array(), maxHeight: 30 };
    const free = await runEnvelope({ ...base, protectedTris: f.tris });
    const gardens = await runEnvelope({ ...base, protectedTris: g.tris });
    expect(max(gardens.rights)).toBeLessThan(max(free.rights));
    pool.dispose();
  });

  it("the ground level follows the terrain under the site when the base is left at 0", () => {
    // A model in real elevations: terrain at 35 m, base height left at 0; a neighbour's garden at 35.2 m, a roof at 41 m.
    const terrain = [-100, -100, 35, 100, -100, 35, 0, 100, 35];
    const garden = [-20, 12, 35.2, 20, 12, 35.2, 20, 20, 35.2];
    const roof = [-20, 30, 41, 20, 30, 41, 20, 40, 41];
    const f = contextExclusion(Float32Array.from([...terrain, ...garden, ...roof]), POLY, { baseZ: 0 });
    expect(f.groundZ).toBe(35);
    expect(f).toMatchObject({ onSite: 1, ground: 1 });
    expect(f.tris.length).toBe(9);
    // A flat face just above the tolerance is a roof, not ground.
    const low = [-20, 30, GROUND_TOLERANCE + 0.05, 20, 30, GROUND_TOLERANCE + 0.05, 20, 40, GROUND_TOLERANCE + 0.05];
    expect(contextExclusion(Float32Array.from(low), POLY, { baseZ: 0 }).ground).toBe(0);
  });

  it("the panel's contextTriangles applies the same filter on a model and makes one array", async () => {
    const root = new THREE.Group();
    const mesh = (tris: number[], role: string) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(tris), 3));
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
      m.userData.role = role;
      return m;
    };
    const ground = mesh(GROUND, "context");
    ground.position.set(0, 0, 0);
    root.add(ground, mesh(FACADE, "context"), mesh([0, 0, 0, 1, 0, 0, 0, 1, 5], "analysis"));
    const sl = new Slicer();
    const all = await contextTriangles(root, sl);
    expect(all.tris.length).toBe(GROUND.length + FACADE.length);
    expect(all.total).toBe(4);
    const kept = await contextTriangles(root, sl, undefined, { polygon: POLY, baseZ: 0 });
    expect(kept).toMatchObject({ total: 4, onSite: 2, ground: 0, groundZ: 0 });
    expect(Array.from(kept.tris)).toEqual(FACADE);
    expect(kept.tris.buffer.byteLength).toBe(4 * FACADE.length); // no oversized backing buffer
  });
});
