// Re-review R2: cancelling (or failing) the model import while a project opens abandons the whole
// open. The previous project, its model and its file stay; a following Save writes the previous
// project, with its model, to the previous file.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Just enough DOM for the controller's chip, home screen, toasts and progress cards. */
class El {
  children: El[] = [];
  className = "";
  hidden = false;
  textContent = "";
  title = "";
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attrs: Record<string, string> = {};
  classList = { toggle() {}, add() {}, remove() {}, contains: () => false };
  parent: El | null = null;
  get firstChild() { return this.children[0] ?? null; }
  value = "";
  append(...c: (El | string)[]) { for (const x of c) if (typeof x === "string") this.textContent += x; else { x.parent = this; this.children.push(x); } }
  replaceChildren(...c: (El | string)[]) { this.children = []; this.append(...c); }
  removeChild(c: El) { this.children = this.children.filter((x) => x !== c); }
  remove() { this.parent?.removeChild(this); }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  addEventListener() {}
  querySelector() { return null; }
  querySelectorAll() { return []; }
  focus() {}
}

const toasts: string[] = [];
function stubDom() {
  const body = new El();
  body.append = (...c: (El | string)[]) => { for (const x of c) if (typeof x !== "string") { if (x.className.includes("toast")) toasts.push(x.textContent); x.parent = body; body.children.push(x); } };
  vi.stubGlobal("document", { createElement: () => new El(), body, documentElement: new El(), activeElement: null });
  vi.stubGlobal("window", { addEventListener() {} });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
}

const site = { id: "baghdad", lat: 33.3, lon: 44.4, tz: 3, elevation: 34 };
const baseState = (name: string, modelName?: string) => ({
  name, created: "2026-12-01T00:00:00Z", modified: "2026-12-01T00:00:00Z", site, north: 0,
  moment: { month: 6, day: 21, minutes: 720 }, timeOptions: {}, display: "shaded", showSunPath: true, showShadows: true,
  camera: { position: [0, 0, 0], target: [0, 0, 0] }, ...(modelName ? { modelName } : {}),
});

describe("opening a project is all or nothing (R2)", () => {
  let saved: { target: string | null; bytes: Uint8Array }[];
  let storageImpl: Record<string, unknown>;

  beforeEach(() => {
    vi.resetModules();
    stubDom();
    toasts.length = 0;
    saved = [];
    storageImpl = {
      native: true,
      save: async (build: (n: string) => Promise<Uint8Array>, suggested: string, opts: { target: string | null }) => {
        const bytes = await build(suggested);
        saved.push({ target: opts.target, bytes });
        const id = opts.target ?? "D:\\Jobs\\old.noor";
        return { id, path: id, fileName: id.split("\\").pop(), name: suggested };
      },
      read: async () => new Uint8Array(0),
      upsertRecent: async () => {},
      listRecent: async () => [],
      listAutosaves: async () => [],
      writeAutosave: async () => {},
    };
    vi.doMock("../src/project/storage", async (orig) => ({ ...(await orig<object>()), getStorage: () => storageImpl, isTauri: () => false }));
  });
  afterEach(() => {
    vi.doUnmock("../src/project/storage");
    vi.unstubAllGlobals();
  });

  async function setup(prepare: () => Promise<any>) {
    const { ProjectController } = await import("../src/ui/project");
    const { writeShams, readShams } = await import("../src/project/format");
    const calls: string[] = [];
    let state: any = baseState("Old", "old.obj");
    const host = {
      lastModel: { name: "old.obj", data: new Blob(["OLD MODEL"]) } as { name: string; data: Blob } | null,
      getProjectState: () => structuredClone(state),
      applyProjectState: (s: any) => { calls.push("apply"); state = s; },
      captureThumbnail: async () => null,
      prepareModel: async () => { calls.push("prepare"); return prepare(); },
      resetProject: () => { calls.push("reset"); host.lastModel = null; state = baseState(""); },
      pickModelFile: () => {},
    };
    const pc = new ProjectController(host as any, new El() as any);
    await pc.save(false); // the previous project now lives in D:\Jobs\old.noor
    saved.length = 0;
    // The project to open: another file with its own model.
    const towerBytes = writeShams(baseState("Tower", "tower.obj") as any, new TextEncoder().encode("TOWER MODEL"), null);
    storageImpl.read = async () => towerBytes.slice();
    const open = () => pc.openEntry({ id: "D:\\Jobs\\tower.noor", path: "D:\\Jobs\\tower.noor", name: "Tower", city: "", modified: "", autosave: false });
    const savedModel = async () => {
      await pc.save(false);
      const last = saved[saved.length - 1];
      const r = readShams(last.bytes);
      return { target: last.target, name: r.state.name, model: r.modelBytes ? new TextDecoder().decode(r.modelBytes) : null };
    };
    return { pc, host, calls, open, savedModel };
  }

  it("Cancel on the model import card: nothing changes, Ctrl+S writes the previous project with its model to its own file", async () => {
    const { host, calls, open, savedModel } = await setup(async () => ({ ok: false, cancelled: true, error: "Import cancelled." }));
    expect(await open()).toBeNull();
    expect(calls).toEqual(["prepare"]); // no reset, no state applied
    expect(host.lastModel?.name).toBe("old.obj");
    expect(toasts.some((t) => /Opening cancelled/.test(t))).toBe(true);
    expect(await savedModel()).toEqual({ target: "D:\\Jobs\\old.noor", name: "old", model: "OLD MODEL" });
  });

  it("a model that cannot be imported: the open fails the same way and says why", async () => {
    const { calls, open, savedModel } = await setup(async () => ({ ok: false, cancelled: false, error: "This file could not be read." }));
    expect(await open()).toBeNull();
    expect(calls).toEqual(["prepare"]);
    expect(await savedModel()).toEqual({ target: "D:\\Jobs\\old.noor", name: "old", model: "OLD MODEL" });
  });

  it("a successful open replaces the project only after the model is ready, and saves to the opened file", async () => {
    let host: any;
    const ctx = await setup(async () => ({ ok: true, commit: () => { ctx.calls.push("commit"); host.lastModel = { name: "tower.obj", data: new Blob(["TOWER MODEL"]) }; } }));
    host = ctx.host;
    expect(await ctx.open()).not.toBeNull();
    expect(ctx.calls).toEqual(["prepare", "reset", "commit", "apply"]);
    expect(await ctx.savedModel()).toEqual({ target: "D:\\Jobs\\tower.noor", name: "Tower", model: "TOWER MODEL" });
  });
});

describe("core save and open errors in the user's language (review S6)", () => {
  beforeEach(() => stubDom());
  afterEach(() => vi.unstubAllGlobals());

  it("maps every code with its numbers, in English and Arabic", async () => {
    const { coreErrorText } = await import("../src/ui/project");
    const { CoreError } = await import("../src/native/core");
    const { setLang } = await import("../src/i18n");
    const err = (code: string, params: Record<string, string | number> = {}) => coreErrorText(new CoreError("english detail", code, params));
    setLang("en");
    expect(err("diskFull", { gb: "2.4", drive: "project" })).toMatch(/drive you are saving to.*2\.4 GB/);
    expect(err("diskFull", { gb: "3.0", drive: "data" })).toMatch(/3\.0 GB.*usually C:/);
    expect(err("diskFull", { gb: "0.0", drive: "project" })).toBe("There is not enough free disk space. Free some space and try again.");
    expect(err("notAllowed")).toMatch(/Open or Save as/);
    expect(err("refused")).toMatch(/did not open it/);
    expect(err("workingCopy", { damaged: 0 })).toMatch(/working copy of the model is gone/);
    expect(err("workingCopy", { damaged: 1 })).toMatch(/changed on disk/);
    // A plain io error: the system's words inside a sentence in the user's language.
    expect(err("io")).toMatch(/^Noor could not read or write a file \(english detail\)/);
    expect(coreErrorText(new Error("plain"))).toBeNull();
    setLang("ar");
    const ar = err("diskFull", { gb: "2.4", drive: "project" })!;
    expect(ar).toContain("2.4");
    expect(ar).not.toMatch(/[A-Za-z]{3}/);
    for (const [code, p] of [["notAllowed", {}], ["refused", {}], ["workingCopy", { damaged: 0 }], ["workingCopy", { damaged: 1 }]] as const) {
      expect(err(code, p)).not.toMatch(/[A-Za-z]{3}/);
    }
    expect(err("io")!.replace("english detail", "")).not.toMatch(/[A-Za-z]{3}/);
    setLang("en");
  });
});
