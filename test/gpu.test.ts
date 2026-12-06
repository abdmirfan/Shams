import { describe, expect, it } from "vitest";
import { classifyGpu, shortGpuName } from "../src/ui/gpu";

describe("GPU check", () => {
  const nv = "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Laptop GPU (0x00002820) Direct3D11 vs_5_0 ps_5_0, D3D11)";
  const intel = "ANGLE (Intel, Intel(R) UHD Graphics (0x0000A788) Direct3D11 vs_5_0 ps_5_0, D3D11)";
  const amdApu = "ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001681) Direct3D11 vs_5_0 ps_5_0, D3D11)";
  it("classifies", () => {
    expect(classifyGpu(nv)).toBe("discrete");
    expect(classifyGpu(intel)).toBe("integrated");
    expect(classifyGpu(amdApu)).toBe("integrated");
    expect(classifyGpu("ANGLE (AMD, AMD Radeon RX 7600S (0x000073F0) Direct3D11)")).toBe("discrete");
    expect(classifyGpu("ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))")).toBe("software");
  });
  it("shortens names", () => {
    expect(shortGpuName(nv)).toBe("NVIDIA GeForce RTX 4070 Laptop GPU");
  });
});
