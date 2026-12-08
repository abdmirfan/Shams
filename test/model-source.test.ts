// B1 (review 2026-12-08): the model kept for saving is an in-memory copy made by the import
// worker from the bytes it read and hashed, never the user's disk-backed File.
import { describe, expect, it, vi } from "vitest";
import { sha256Hex } from "../src/import/hash";

const OBJ = "o a\nv 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nusemtl red\nf 1 2 3 4\n";
const MTL = "newmtl red\nKd 1 0 0\n";

/** Like a File picked from disk that the user then overwrites: readable once, then NotReadableError. */
function diskFile(text: string, name: string) {
  const bytes = new TextEncoder().encode(text);
  let reads = 0;
  return {
    name, size: bytes.length,
    arrayBuffer: async () => {
      if (reads++ > 0) throw new DOMException("The requested file could not be read", "NotReadableError");
      return bytes.slice().buffer;
    },
  } as unknown as File;
}

describe("model kept for saving (import worker)", () => {
  it("is an in-memory Blob of the hashed bytes that still reads after the source file changed", async () => {
    const posted: any[] = [];
    vi.stubGlobal("self", { postMessage: (m: unknown) => posted.push(m), onmessage: null });
    await import("../src/import/worker");
    const file = diskFile(OBJ, "tower.obj");
    const mtl = diskFile(MTL, "tower.mtl");
    await (self as any).onmessage({ data: { id: 1, file, companions: [mtl], options: {} } });
    const done = posted.find((m) => m.type === "done");
    expect(done, JSON.stringify(posted.filter((m) => m.type === "error"))).toBeTruthy();
    // the user's file is gone or changed now
    await expect(file.arrayBuffer()).rejects.toThrow(/could not be read/);
    const kept = new Uint8Array(await done.source.model.arrayBuffer());
    expect(new TextDecoder().decode(kept)).toBe(OBJ);
    expect(done.source.model).toBeInstanceOf(Blob);
    expect(done.source.model).not.toBe(file);
    // the stored SHA-256 is that of the bytes that will be saved
    expect(done.parsed.report.sha256).toBe(await sha256Hex(kept));
    expect(done.source.companions.map((c: { name: string }) => c.name)).toEqual(["tower.mtl"]);
    expect(await done.source.companions[0].data.text()).toBe(MTL);
    vi.unstubAllGlobals();
  });
});
