// Re-review R1 and R6: project saves, autosaves and recent.json are written atomically by the
// Rust command (src-tauri/src/savefile.rs). These tests drive TauriStorage against a fake of that
// command with the same contract (a failure leaves the target as it was) and check the TS side:
// errors reach the caller, nothing ever writes over the file directly, uploads are freed.
import { describe, expect, it } from "vitest";
import { ATOMIC_PIECE, writeFileAtomic, type InvokeFn } from "../src/project/atomic";
import { MAX_RECENT_THUMB_BYTES, pngSize, recentThumbnail, TauriStorage, tidyRecent, type TauriDeps } from "../src/project/storage";

const APPDATA = "C:\\Users\\a\\AppData\\Roaming\\noor";

/** Fake disk + fake Rust side. `failSave(kind, path)` returns an error to throw, or null. */
function fakeNative(failSave: (kind: string, path: string) => string | null = () => null, failPiece = -1) {
  const disk = new Map<string, Uint8Array>();
  const uploads = new Map<string, Uint8Array>();
  const calls: string[] = [];
  let pieces = 0;
  const invoke: InvokeFn = async (cmd, args, opts) => {
    calls.push(cmd);
    if (cmd === "save_upload_piece") {
      if (pieces++ === failPiece) throw new Error("IPC failed");
      const h = opts!.headers!;
      const id = h["noor-save"], off = Number(h["noor-offset"]), total = Number(h["noor-total"]);
      const buf = uploads.get(id) ?? new Uint8Array(total);
      buf.set(args as Uint8Array, off);
      uploads.set(id, buf);
      return;
    }
    if (cmd === "save_upload_free") return void uploads.delete((args as { uploadId: string }).uploadId);
    if (cmd === "save_file_atomic") {
      const { kind, path, uploadId } = args as { kind: string; path: string; uploadId: string };
      const bytes = uploads.get(uploadId);
      uploads.delete(uploadId);
      if (!bytes) throw new Error(`no upload ${uploadId}`);
      const err = failSave(kind, path);
      if (err) throw err; // like savefile.rs: the target is untouched
      disk.set(kind === "appdata" ? `${APPDATA}\\${path.replace("/", "\\")}` : path, bytes);
      return;
    }
    throw new Error(`unexpected command ${cmd}`);
  };
  /** Files whose modification time is two hours back. */
  const old = new Set<string>();
  /** Sizes reported by stat instead of the stored bytes' length (big autosaves). */
  const sizes = new Map<string, number>();
  return { disk, uploads, calls, invoke, old, sizes };
}

function storage(native: ReturnType<typeof fakeNative>, picked: string | null = "D:\\Jobs\\tower.noor", local = APPDATA) {
  const join = async (...p: string[]) => p.join("\\");
  const fs = {
    // No writeFile, writeTextFile or rename here: a direct write would throw.
    readFile: async (p: string) => { const b = native.disk.get(p); if (!b) throw new Error("not found"); return b; },
    readTextFile: async (p: string) => { const b = native.disk.get(p); if (!b) throw new Error("not found"); return new TextDecoder().decode(b); },
    readDir: async (dir: string) => [...native.disk.keys()].filter((k) => k.startsWith(dir + "\\")).map((k) => ({ name: k.slice(dir.length + 1), isFile: true, isDirectory: false, isSymlink: false })),
    remove: async (p: string) => void native.disk.delete(p),
    // Files named "*.old.tmp"-style leftovers in the tests are dated two hours back.
    stat: async (p: string) => ({ mtime: new Date(Date.now() - (native.old.has(p) ? 2 * 3600_000 : 0)), size: native.sizes.get(p) ?? native.disk.get(p)?.length ?? 0 }),
    exists: async (p: string) => native.disk.has(p),
  };
  const deps = {
    fs: async () => fs,
    path: async () => ({ appDataDir: async () => APPDATA, appLocalDataDir: async () => local, join, basename: async (p: string) => p.split(/[\\/]/).pop()! }),
    dialog: async () => ({ save: async () => picked, open: async () => picked }),
    invoke: native.invoke,
  } as unknown as TauriDeps;
  return new TauriStorage(deps);
}

const opts = { target: null, dialogTitle: "Save", namePrompt: "Name" };
const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b?: Uint8Array) => (b ? new TextDecoder().decode(b) : undefined);

describe("atomic project save (R1)", () => {
  it("saves to a folder outside Documents through the atomic command", async () => {
    const n = fakeNative();
    const res = await storage(n).save(async () => enc("new project"), "tower", opts);
    expect(res).toMatchObject({ path: "D:\\Jobs\\tower.noor", name: "tower" });
    expect(dec(n.disk.get("D:\\Jobs\\tower.noor"))).toBe("new project");
    expect(n.calls).toEqual(["save_upload_piece", "save_file_atomic"]);
  });

  it("disk full: the save fails, the user's file keeps its old bytes, nothing writes it directly", async () => {
    const n = fakeNative((kind) => (kind === "project" ? "No space left on device (os error 28)" : null));
    n.disk.set("D:\\Jobs\\tower.noor", enc("the only good copy"));
    await expect(storage(n).save(async () => enc("x".repeat(1000)), "tower", { ...opts, target: "D:\\Jobs\\tower.noor" })).rejects.toThrow(/No space left/);
    expect(dec(n.disk.get("D:\\Jobs\\tower.noor"))).toBe("the only good copy");
    expect(n.calls.filter((c) => c === "save_file_atomic")).toHaveLength(1); // no second, direct attempt
    expect(n.uploads.size).toBe(0);
  });

  it("a refused path (not chosen in the dialog) fails without any fallback write", async () => {
    const n = fakeNative(() => "this file was not chosen in the Save dialog");
    n.disk.set("D:\\Jobs\\tower.noor", enc("old"));
    await expect(storage(n).save(async () => enc("new"), "tower", { ...opts, target: "D:\\Jobs\\tower.noor" })).rejects.toThrow(/not chosen/);
    expect(dec(n.disk.get("D:\\Jobs\\tower.noor"))).toBe("old");
  });

  it("a native body is written by the core at the chosen path, never uploaded", async () => {
    const n = fakeNative();
    const writes: [string, string][] = [];
    const body = { native: true as const, write: async (kind: "project" | "appdata", path: string) => void writes.push([kind, path]) };
    const res = await storage(n).save(async () => body, "tower", opts);
    expect(res).toMatchObject({ path: "D:\\Jobs\\tower.noor" });
    expect(writes).toEqual([["project", "D:\\Jobs\\tower.noor"]]);
    expect(n.calls).toEqual([]);
    await storage(n).writeAutosave("House", body, { name: "House", city: "Baghdad", modified: "2026-12-08T10:00:00Z" });
    expect(writes[1]).toEqual(["appdata", "autosave/House.autosave.noor"]);
  });

  it("a name typed without the extension gets .noor", async () => {
    const n = fakeNative();
    await storage(n, "D:\\Jobs\\house").save(async () => enc("p"), "x", opts);
    expect(n.disk.has("D:\\Jobs\\house.noor")).toBe(true);
  });

  it("cancelling the Save dialog writes nothing", async () => {
    const n = fakeNative();
    expect(await storage(n, null).save(async () => enc("p"), "x", opts)).toBeNull();
    expect(n.calls).toEqual([]);
  });

  it("large files go in 8 MB pieces and arrive whole; an upload failure frees the upload and writes nothing", async () => {
    const big = new Uint8Array(ATOMIC_PIECE * 2 + 5);
    for (let i = 0; i < big.length; i += 4096) big[i] = (i / 4096) & 255;
    const n = fakeNative();
    await writeFileAtomic("project", "D:\\a.noor", big, n.invoke);
    expect(n.calls.filter((c) => c === "save_upload_piece")).toHaveLength(3);
    expect(Buffer.compare(Buffer.from(n.disk.get("D:\\a.noor")!), Buffer.from(big))).toBe(0);

    const m = fakeNative(() => null, 1);
    m.disk.set("D:\\a.noor", enc("old"));
    await expect(writeFileAtomic("project", "D:\\a.noor", big, m.invoke)).rejects.toThrow(/IPC failed/);
    expect(m.calls).not.toContain("save_file_atomic");
    expect(m.calls).toContain("save_upload_free");
    expect(m.uploads.size).toBe(0);
    expect(dec(m.disk.get("D:\\a.noor"))).toBe("old");
  });

  it("an empty file is still one (empty) upload", async () => {
    const n = fakeNative();
    await writeFileAtomic("project", "D:\\e.noor", new Uint8Array(0), n.invoke);
    expect(n.disk.get("D:\\e.noor")?.length).toBe(0);
  });
});

describe("atomic autosave and recent.json (R6)", () => {
  const meta = { name: "House", city: "Baghdad", modified: "2026-12-08T10:00:00Z" };

  it("autosave and recent.json go through the app-data kind", async () => {
    const n = fakeNative();
    await storage(n).writeAutosave("House", enc("v1"), meta);
    expect(dec(n.disk.get(`${APPDATA}\\autosave\\House.autosave.noor`))).toBe("v1");
    const recent = JSON.parse(dec(n.disk.get(`${APPDATA}\\recent.json`))!);
    expect(recent[0]).toMatchObject({ name: "House", autosave: true });
  });

  it("a failed autosave write keeps the previous recovery copy and the recent list", async () => {
    let fail = false;
    const n = fakeNative((kind, path) => (fail && kind === "appdata" && path.startsWith("autosave/") ? "No space left on device" : null));
    const s = storage(n);
    await s.writeAutosave("House", enc("v1"), meta);
    const recentBefore = dec(n.disk.get(`${APPDATA}\\recent.json`));
    fail = true;
    await expect(s.writeAutosave("House", enc("v2, half written"), { ...meta, modified: "2026-12-08T11:00:00Z" })).rejects.toThrow(/No space/);
    expect(dec(n.disk.get(`${APPDATA}\\autosave\\House.autosave.noor`))).toBe("v1");
    expect(dec(n.disk.get(`${APPDATA}\\recent.json`))).toBe(recentBefore);
  });

  it("autosaves take at most MAX_AUTOSAVE_BYTES together; the newest is always kept", async () => {
    const n = fakeNative();
    const a = `${APPDATA}\\autosave\\A.autosave.noor`, b = `${APPDATA}\\autosave\\B.autosave.noor`;
    n.disk.set(a, enc("a"));
    n.sizes.set(a, 4.5 * 1024 ** 3);
    n.old.add(a); // older than B
    n.disk.set(b, enc("b"));
    n.sizes.set(b, 1024 ** 3);
    await storage(n).writeAutosave("House", enc("v1"), meta);
    expect(n.disk.has(`${APPDATA}\\autosave\\House.autosave.noor`)).toBe(true);
    expect(n.disk.has(b)).toBe(true);
    expect(n.disk.has(a)).toBe(false); // 1 GB + 4.5 GB > 5 GB
  });

  it("temporary files of an interrupted write are removed from the autosave folder", async () => {
    const n = fakeNative();
    n.disk.set(`${APPDATA}\\autosave\\Old.autosave.noor.1234-0.tmp`, enc("partial"));
    n.old.add(`${APPDATA}\\autosave\\Old.autosave.noor.1234-0.tmp`);
    // A fresh one may be another Noor window's write in progress: kept.
    n.disk.set(`${APPDATA}\\autosave\\Other.autosave.noor.999-1.tmp`, enc("writing"));
    await storage(n).writeAutosave("House", enc("v1"), meta);
    expect(n.disk.has(`${APPDATA}\\autosave\\Old.autosave.noor.1234-0.tmp`)).toBe(false);
    expect(n.disk.has(`${APPDATA}\\autosave\\Other.autosave.noor.999-1.tmp`)).toBe(true);
    expect(n.disk.has(`${APPDATA}\\autosave\\House.autosave.noor`)).toBe(true);
  });
});

describe("autosaves moved out of the roaming folder (review NS4)", () => {
  const LOCAL = "C:\\Users\\a\\AppData\\Local\\noor";
  const entry = (id: string, autosave = true) => ({ id, path: id, name: "House", city: "Baghdad", modified: "2026-12-08T10:00:00Z", autosave });

  it("an entry follows its file once start-up has moved it; one not moved yet keeps its place", async () => {
    const n = fakeNative();
    const moved = `${APPDATA}\\autosave\\House.autosave.noor`, waiting = `${APPDATA}\\autosave\\Shed.autosave.noor`;
    n.disk.set(`${LOCAL}\\autosave\\House.autosave.noor`, enc("moved")); // savefile.rs move_autosaves did it
    n.disk.set(waiting, enc("still roaming")); // e.g. its copy from a server share is still running
    n.disk.set(`${APPDATA}\\recent.json`, enc(JSON.stringify([entry(moved), { ...entry(waiting), name: "Shed" }, entry("D:\\Jobs\\tower.noor", false)])));
    const list = await storage(n, null, LOCAL).listRecent();
    expect(list.map((e) => e.id).sort()).toEqual([`${LOCAL}\\autosave\\House.autosave.noor`, waiting].sort());
    expect(list.find((e) => e.name === "House")?.path).toBe(`${LOCAL}\\autosave\\House.autosave.noor`);
    // An autosave written now keeps both listed (the roaming one is moved later, never dropped).
    await storage(n, null, LOCAL).writeAutosave("New", enc("v1"), { name: "New", city: "Baghdad", modified: "2026-12-09T10:00:00Z" });
    const recent = JSON.parse(dec(n.disk.get(`${APPDATA}\\recent.json`))!) as { id: string }[];
    expect(recent.map((e) => e.id)).toEqual(expect.arrayContaining([waiting, `${LOCAL}\\autosave\\House.autosave.noor`]));
  });
});

describe("thumbnails kept in recent.json (review NS1)", () => {
  const png = (w: number, h: number, size = 64) => {
    const b = new Uint8Array(size);
    b.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
    new DataView(b.buffer).setUint32(16, w);
    new DataView(b.buffer).setUint32(20, h);
    return b;
  };

  it("a small PNG is kept; an outsized, huge or non-PNG one is left out", async () => {
    expect(pngSize(png(512, 320))).toEqual({ w: 512, h: 320 });
    expect(await recentThumbnail(png(512, 320))).toMatch(/^data:image\/png;base64,/);
    expect(await recentThumbnail(png(512, 320, MAX_RECENT_THUMB_BYTES + 1))).toBeUndefined(); // 64 MB in the review
    expect(await recentThumbnail(png(20000, 20000))).toBeUndefined(); // a decode bomb in a small file
    expect(await recentThumbnail(enc("GIF89a not a png at all, but long enough"))).toBeUndefined();
    expect(await recentThumbnail(null)).toBeUndefined();
  });

  it("an outsized thumbnail written before the limit leaves at the next write of recent.json", () => {
    const big = { id: "a", name: "A", modified: "2026-12-08T10:00:00Z", autosave: false, thumbnail: `data:image/png;base64,${"A".repeat(2 * MAX_RECENT_THUMB_BYTES)}` };
    const small = { id: "b", name: "B", modified: "2026-12-08T09:00:00Z", autosave: false, thumbnail: "data:image/png;base64,AAAA" };
    const out = tidyRecent([big, small]);
    expect(out[0].thumbnail).toBeUndefined();
    expect(out[1].thumbnail).toBe(small.thumbnail);
  });
});
