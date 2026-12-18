/** Rendered mode keeps dark file colours (door frames) and metals from showing as black. */
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { renderedLook, RENDERED_MAX_METALNESS, RENDERED_MIN_LIGHTNESS } from "../src/viewport/rendered-colour";

const hslOf = (c: THREE.Color) => c.getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);

describe("rendered mode file colours", () => {
  it("lifts a near-black frame colour to a mid-dark tone, keeping its hue", () => {
    const { color } = renderedLook(new THREE.Color(0x1a1410), 0);
    expect(hslOf(color).l).toBeCloseTo(RENDERED_MIN_LIGHTNESS, 2);
    expect(hslOf(color).h).toBeCloseTo(hslOf(new THREE.Color(0x1a1410)).h, 2);
  });
  it("leaves ordinary colours alone and caps metalness", () => {
    const r = renderedLook(new THREE.Color(0x8c6a4a), 1);
    expect(r.color.getHex()).toBe(0x8c6a4a);
    expect(r.metalness).toBe(RENDERED_MAX_METALNESS);
    expect(renderedLook(new THREE.Color(0x8c6a4a), undefined).metalness).toBe(0);
  });
});
