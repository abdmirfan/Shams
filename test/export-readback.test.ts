import { describe, expect, it, vi } from "vitest";
import { startReadback, unpremultiply } from "../src/export/readback";

describe("export read-back (review S4)", () => {
  it("un-premultiplies only partly transparent pixels", () => {
    const d = new Uint8ClampedArray([100, 50, 0, 255, 0, 0, 0, 0, 64, 32, 0, 128]);
    unpremultiply(d, 0, d.length);
    expect([...d]).toEqual([100, 50, 0, 255, 0, 0, 0, 0, 128, 64, 0, 128]);
  });

  it("WebGL1 (no fences) keeps the one-step copy", async () => {
    const canvas = {} as HTMLCanvasElement;
    const r = { getContext: () => ({}), domElement: canvas } as never;
    const drawImage = vi.fn();
    const finish = startReadback(r, { x: 1, y: 2, w: 3, h: 4 }, { drawImage } as never, 5, 6, async () => {});
    expect(drawImage).toHaveBeenCalledWith(canvas, 1, 2, 3, 4, 5, 6, 3, 4);
    await finish();
  });
});
