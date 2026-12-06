/**
 * Checks which GPU WebGL is using. On hybrid gaming laptops (Intel/AMD iGPU +
 * NVIDIA dGPU) Windows may start the app on the iGPU; the installer sets the
 * Windows "High performance" preference, and this check catches the rest.
 */
export type GpuClass = "discrete" | "integrated" | "software" | "unknown";

export function classifyGpu(renderer: string): GpuClass {
  const r = renderer.toLowerCase();
  if (/swiftshader|llvmpipe|basic render|software/.test(r)) return "software";
  if (/nvidia|geforce|rtx|gtx|quadro/.test(r)) return "discrete";
  if (/intel.*\barc\b/.test(r)) return "discrete"; // Intel Arc A-series cards
  // AMD discrete cards are named "Radeon RX ..."; "Radeon(TM) Graphics" / "Vega" are APUs.
  if (/radeon.*rx\s?\d|radeon pro/.test(r)) return "discrete";
  if (/intel|uhd|iris|radeon\(tm\) graphics|radeon graphics|vega|780m|680m/.test(r)) return "integrated";
  return "unknown";
}

/** Short readable name, e.g. "NVIDIA GeForce RTX 4070 Laptop GPU". */
export function shortGpuName(renderer: string) {
  const m = renderer.match(/ANGLE \([^,]*,\s*([^(]+?)\s*(\(|Direct3D|,|$)/);
  return (m ? m[1] : renderer).trim();
}
