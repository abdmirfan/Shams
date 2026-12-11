/**
 * Review B2: a native import must not hold the UI thread. With the Tauri IPC
 * mocked (no app needed), a 160 MB file goes in and a ~160 MB result comes
 * back through src/native (nativeImport -> callCore -> core_blob_write /
 * core_blob_read), while a timer measures the longest stretch the thread
 * was busy between two turns. The rule is 100 ms; the budget here is 60 ms
 * so a slower machine still passes. Before the fix, the file was read whole,
 * copied into a Blob and into one body, and the result was copied array by
 * array from one buffer: each step one synchronous copy of the whole size.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { encodeWire, decodeWire } from "../src/native/wire";

const FILE_MB = 160;
const RESULT_TRIS = 2_000_000; // position and normal 72 MB each, index 24 MB: 168 MB (160 MiB)
const BUDGET_MS = 60;

/** The core, mocked: uploads are stored, the import answers a kept result read back in pieces. */
const blobs = new Map<string, Uint8Array>();
let uploaded = 0;
let result: Uint8Array;
const calls: string[] = [];

vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string, args?: unknown, opts?: { headers?: Record<string, string> }) => {
    calls.push(cmd);
    await new Promise((r) => setTimeout(r, 0)); // the IPC answers on a later turn
    const h = opts?.headers ?? {};
    switch (cmd) {
      case "core_info": return { version: "test", threads: 4, wire: "NCB1" };
      case "core_blob_write": {
        const bytes = args as Uint8Array;
        let b = blobs.get(h["noor-blob"]);
        if (!b) blobs.set(h["noor-blob"], (b = new Uint8Array(Number(h["noor-total"]))));
        b.set(bytes, Number(h["noor-offset"]));
        uploaded += bytes.length;
        return null;
      }
      case "core_import": {
        expect(h["noor-blob"]).toBeTruthy(); // a large body goes as an upload, never in one message
        blobs.delete(h["noor-blob"]);
        blobs.set("r1", result);
        return encodeWire({ blobId: "r1", length: result.length }, {}).buffer;
      }
      case "core_blob_read": {
        const { blobId, offset, length } = args as { blobId: string; offset: number; length: number };
        const b = blobs.get(blobId)!;
        return b.slice(offset, offset + length).buffer;
      }
      case "core_blob_free": blobs.delete((args as { blobId: string }).blobId); return null;
      case "core_cancel": return null;
      default: throw new Error(`unexpected ${cmd}`);
    }
  },
}));

beforeAll(() => {
  (globalThis as { window?: unknown }).window = { __TAURI_INTERNALS__: {} };
  const position = new Float32Array(9 * RESULT_TRIS).map((_, i) => i % 1000);
  const normal = new Float32Array(9 * RESULT_TRIS).fill(1);
  const index = new Uint32Array(3 * RESULT_TRIS).map((_, i) => i);
  result = encodeWire({
    report: { triangles: RESULT_TRIS },
    layers: [{ name: "L", groups: [], materials: [], objects: [{ id: "o", name: "o", start: 0, count: 3 * RESULT_TRIS }] }],
  }, { "l0.position": position, "l0.normal": normal, "l0.index": index });
});
afterAll(() => { delete (globalThis as { window?: unknown }).window; });

/** Longest time between two timer turns while `work` runs. */
async function longestBusy<T>(work: () => Promise<T>): Promise<{ value: T; worst: number }> {
  let worst = 0, last = performance.now(), on = true;
  const tick = () => {
    const now = performance.now();
    worst = Math.max(worst, now - last);
    last = now;
    if (on) setTimeout(tick, 0);
  };
  setTimeout(tick, 0);
  try {
    const value = await work();
    return { value, worst };
  } finally {
    on = false;
  }
}

describe("native import keeps the UI thread free (review B2)", () => {
  it(`${FILE_MB} MB in, ~${Math.round((RESULT_TRIS * 84) / 2 ** 20)} MB out: no stretch over ${BUDGET_MS} ms`, { timeout: 120_000, retry: 2 }, async () => {
    const { nativeImport } = await import("../src/native/import");
    const data = new Uint8Array(FILE_MB * 2 ** 20);
    for (let i = 0; i < data.length; i += 4096) data[i] = i & 255;
    const file = new File([data], "big.obj");
    const mtl = new File([new TextEncoder().encode("newmtl a\n")], "big.mtl");
    const { value, worst } = await longestBusy(() => nativeImport(file, { companions: [mtl] }));
    console.log(`[B2] longest busy stretch ${worst.toFixed(1)} ms; ${calls.filter((c) => c === "core_blob_write").length} writes, ${calls.filter((c) => c === "core_blob_read").length} reads`);
    expect(value).not.toBeNull();
    const { parsed, source } = value!;
    // Everything arrived, and each array has its own buffer.
    expect(uploaded).toBeGreaterThan(FILE_MB * 2 ** 20);
    const l = parsed.layers[0];
    expect(l.position.length).toBe(9 * RESULT_TRIS);
    expect(l.position.buffer.byteLength).toBe(l.position.byteLength);
    expect(l.index[12345]).toBe(12345);
    // The bytes kept for saving are the file's, and the companion's.
    expect(source.model.size).toBe(data.length);
    expect(new Uint8Array(await source.model.slice(4096, 4097).arrayBuffer())[0]).toBe(data[4096]);
    expect(source.companions.map((c) => [c.name, c.data.size])).toEqual([["big.mtl", 9]]);
    await new Promise((r) => setTimeout(r, 20));
    expect(blobs.size).toBe(0); // the upload was taken and the result freed
    expect(worst).toBeLessThan(BUDGET_MS);
    // A busy machine (the whole suite in parallel) can stretch one turn past the budget
    // (Windows triage 2026-12-11: 117 ms once, ~20 ms alone): retried, a real block fails every time.
  });

  it("an abort rejects at once, during the upload", async () => {
    const { callCore } = await import("../src/native/core");
    const ctrl = new AbortController();
    const big = new Blob([new Uint8Array(64 * 2 ** 20)]);
    const p = callCore("core_import", { name: "x.obj" }, { file: big }, { signal: ctrl.signal });
    await new Promise((r) => setTimeout(r, 5));
    const t0 = performance.now();
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ code: "cancelled" });
    expect(performance.now() - t0).toBeLessThan(50);
    await new Promise((r) => setTimeout(r, 50));
    expect([...blobs.keys()].filter((k) => k.startsWith("up"))).toEqual([]); // the partial upload was freed
  });

  it("decodes what it reads back", () => {
    expect(decodeWire(result).meta.report).toEqual({ triangles: RESULT_TRIS });
  });
});
