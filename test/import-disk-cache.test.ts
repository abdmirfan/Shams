// Review S7: a model the page parses itself (IFC, 3DM, glTF, ...) opened from disk in the desktop
// app is first copied into the model cache by the core; the imported model keeps cache references
// as its source, so saving and autosave take it from the cache, not from the page.
import { afterEach, describe, expect, it, vi } from "vitest";

const OBJ = "o a\nv 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf 1 2 3 4\n";
const ref = (cached: string, size: number) => ({ cached, size, sha256: cached.split(".")[0] });

afterEach(() => {
  vi.doUnmock("../src/native/import");
  vi.doUnmock("../src/native/modelcache");
  vi.resetModules();
});

async function load(cache: ((files: unknown[]) => unknown) | null) {
  const read: unknown[] = [];
  vi.doMock("../src/native/import", async (orig) => ({
    ...(await orig<object>()),
    nativeImportPath: async () => null,
    nativeCacheFiles: async (files: unknown[]) => (cache ? cache(files) : null),
  }));
  vi.doMock("../src/native/modelcache", async (orig) => ({
    ...(await orig<object>()),
    diskSize: async () => OBJ.length,
    readDiskFile: async (f: { name: string }) => { read.push(f); return new File([OBJ], f.name); },
  }));
  const { importDisk } = await import("../src/import/importer");
  return { importDisk, read };
}

describe("models parsed in the page keep a model-cache source (S7)", () => {
  it("reads the cache copy and keeps references to it", async () => {
    const m0 = ref("a".repeat(64) + ".obj", OBJ.length), c0 = ref("b".repeat(64) + ".mtl", 3);
    const { importDisk, read } = await load(() => [m0, c0]);
    const m = await importDisk({ path: "D:\\x\\house.obj", name: "house.obj" }, [{ path: "D:\\x\\house.mtl", name: "house.mtl" }]);
    expect(read).toEqual([{ cached: m0, name: "house.obj" }, { cached: c0, name: "house.mtl" }]);
    expect(m.source).toEqual({ model: m0, companions: [{ name: "house.mtl", data: c0 }] });
    expect(m.report.triangles).toBe(2);
  });

  it("keeps the bytes in memory when the core cannot copy", async () => {
    const { importDisk, read } = await load(null);
    const m = await importDisk({ path: "D:\\x\\house.obj", name: "house.obj" }, []);
    expect(read).toEqual([{ path: "D:\\x\\house.obj", name: "house.obj" }]);
    expect(m.source?.model).toBeInstanceOf(Blob);
  });
});
