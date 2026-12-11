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

/** A graphics adapter as the desktop app reports it (src-tauri/src/gpu.rs). */
export interface GpuAdapter {
  name: string;
  dedicated: number;
  shared: number;
}

/**
 * Video memory, in bytes, of the adapter WebGL draws with: the adapter whose
 * name appears in the WebGL renderer string, else the one with the most
 * dedicated memory (Noor asks for the high-performance GPU). An integrated
 * chip reports a small "dedicated" carve-out (often 128 MB) and draws from
 * shared system memory: under 1 GB dedicated, both count. Null if unknown.
 */
export function videoMemory(adapters: GpuAdapter[], renderer: string): number | null {
  if (!adapters.length) return null;
  const r = renderer.toLowerCase();
  const named = adapters.find((a) => a.name.trim() && r.includes(a.name.trim().toLowerCase()));
  const a = named ?? [...adapters].sort((x, y) => y.dedicated - x.dedicated)[0];
  const bytes = a.dedicated >= 2 ** 30 ? a.dedicated : a.dedicated + a.shared;
  return bytes > 0 ? bytes : null;
}

/** The adapters, from the desktop app (empty in a browser or off Windows). */
export async function gpuAdapters(): Promise<GpuAdapter[]> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<GpuAdapter[]>("gpu_adapters");
  } catch {
    return [];
  }
}
