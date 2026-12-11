/**
 * When the import Web Worker fails (usually out of memory on a huge model),
 * running the same import on the UI thread would freeze or crash the window
 * on exactly the files that need the worker. So the main thread is only a
 * fallback for small inputs; anything else gets a clear error instead.
 */

/** Largest file the main thread may parse after a worker failure (bytes). */
export const FALLBACK_MAX_BYTES = 50 * 1024 * 1024;
/** Largest estimated triangle count the main thread may take on. */
export const FALLBACK_MAX_TRIANGLES = 1_000_000;

/** Rough bytes per triangle by extension (ASCII/binary mixes averaged); only used to decide the fallback. */
const BYTES_PER_TRIANGLE: Record<string, number> = {
  obj: 45, stl: 50, ply: 40, "3ds": 30, glb: 25, gltf: 25, fbx: 40, dae: 150, "3dm": 30, ifc: 100, noorlink: 24,
};

/** Estimated triangle count from the file size alone (before parsing). */
export function estimateTriangles(fileName: string, bytes: number): number {
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  return Math.round(bytes / (BYTES_PER_TRIANGLE[ext] ?? 40));
}

/** True when the main thread may re-run the import after a worker failure. */
export function canFallBackToMainThread(fileName: string, bytes: number): boolean {
  return bytes < FALLBACK_MAX_BYTES && estimateTriangles(fileName, bytes) < FALLBACK_MAX_TRIANGLES;
}
