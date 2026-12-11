// The graphics-memory notice picks the adapter WebGL draws with (src/ui/gpu.ts videoMemory).
import { describe, expect, it } from "vitest";
import { videoMemory } from "../src/ui/gpu";

const GB = 2 ** 30;
const intel = { name: "Intel(R) UHD Graphics", dedicated: 128 * 2 ** 20, shared: 8 * GB };
const rtx = { name: "NVIDIA GeForce RTX 4070 Laptop GPU", dedicated: 8 * GB, shared: 8 * GB };

describe("video memory of the drawing adapter", () => {
  it("matches the WebGL renderer by name", () => {
    expect(videoMemory([intel, rtx], "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Laptop GPU (0x00002860) Direct3D11 vs_5_0 ps_5_0, D3D11)")).toBe(8 * GB);
    expect(videoMemory([intel, rtx], "ANGLE (Intel, Intel(R) UHD Graphics (0x00009A60) Direct3D11 vs_5_0 ps_5_0, D3D11)")).toBe(8 * GB + 128 * 2 ** 20);
  });
  it("takes the largest card when the name does not match, and shared memory on an integrated-only machine", () => {
    expect(videoMemory([intel, rtx], "WebKit WebGL")).toBe(8 * GB);
    expect(videoMemory([{ ...intel, dedicated: 0 }], "WebKit WebGL")).toBe(8 * GB);
  });
  it("is unknown without adapters", () => {
    expect(videoMemory([], "anything")).toBeNull();
    expect(videoMemory([{ name: "", dedicated: 0, shared: 0 }], "x")).toBeNull();
  });
});
