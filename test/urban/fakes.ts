/** Shared fakes for the urban panel tests: a minimal DOM, in-process workers and a fake host. */
import * as THREE from "three";
import { SunHoursPool, type WorkerLike } from "../../src/analysis/pool";
import { createWorkerHandler } from "../../src/analysis/worker-core";
import type { FromWorker, ToWorker } from "../../src/analysis/protocol";
import { DEFAULT_SITE } from "../../src/site";

export class FakeEl {
  children: (FakeEl | string)[] = [];
  attrs: Record<string, string> = {};
  listeners: Record<string, ((e: unknown) => void)[]> = {};
  className = ""; hidden = false; value = ""; checked = false; disabled = false; selected = false; open = false;
  innerHTML = ""; textContent = ""; type = ""; placeholder = ""; style: Record<string, string> = {}; dir = ""; role = "";
  min = ""; max = ""; step = ""; title = ""; id = ""; href = ""; parentElement: FakeEl | null = null;
  constructor(readonly tagName: string) {}
  append(...n: (FakeEl | string)[]) { for (const c of n) { if (c instanceof FakeEl) c.parentElement = this; this.children.push(c); } }
  get firstChild() { return this.children[0] ?? null; }
  removeChild(c: FakeEl | string) { this.children = this.children.filter((x) => x !== c); return c; }
  remove() { this.parentElement?.removeChild(this); }
  addEventListener(n: string, f: (e: unknown) => void) { (this.listeners[n] ??= []).push(f); }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  text(): string { return this.innerHTML + this.children.map((c) => (typeof c === "string" ? c : c.text())).join(" "); }
  find(pred: (e: FakeEl) => boolean): FakeEl[] { return [...(pred(this) ? [this] : []), ...this.children.flatMap((c) => (typeof c === "string" ? [] : c.find(pred)))]; }
  button(label: string): FakeEl | undefined { return this.find((e) => e.tagName === "button" && e.text().includes(label))[0]; }
  fire(name: string, ev: unknown = {}) { for (const f of this.listeners[name] ?? []) f(ev); }
}

/**
 * An in-process worker that behaves like a real one: messages are structured-cloned and the
 * transfer lists are honoured both ways (a transferred array is detached on the sending side).
 */
export class FakeWorker implements WorkerLike {
  onmessage: ((ev: { data: FromWorker }) => void) | null = null;
  onerror: ((ev: { message?: string }) => void) | null = null;
  terminated = false;
  private handle = createWorkerHandler((msg, transfer) => {
    const data = structuredClone(msg, { transfer: (transfer ?? []) as Transferable[] });
    setTimeout(() => { if (!this.terminated) this.onmessage?.({ data }); }, 0);
  });
  postMessage(msg: ToWorker, transfer: Transferable[] = []): void {
    const data = structuredClone(msg, { transfer });
    setTimeout(() => { if (!this.terminated) this.handle(data); }, 0);
  }
  terminate(): void { this.terminated = true; }
}

export const fakePool = (workers = 2) => new SunHoursPool({ workers, createWorker: () => new FakeWorker() });

export function fakeHost(model: THREE.Object3D | null = null, north = 0) {
  const parent = new FakeEl("div");
  const container = new FakeEl("div");
  parent.append(container);
  const scene = new THREE.Scene();
  let renders = 0, dirty = 0, rerenders = 0;
  const tasks: string[] = [];
  const host = {
    viewport: { scene, container, sceneRadius: 40 } as never,
    model: () => model,
    site: () => ({ site: DEFAULT_SITE, north, release: null }),
    startTask: (title: string) => { tasks.push(title); return { update() {}, done() {} }; },
    rerenderPanel: () => { rerenders++; },
    requestRender: () => { renders++; },
    markDirty: () => { dirty++; },
  };
  return { host: host as never, scene, parent, tasks, count: () => ({ renders, dirty, rerenders }) };
}

export function installDom() {
  const g = globalThis as unknown as Record<string, unknown>;
  g.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  g.document = { createElement: (tag: string) => new FakeEl(tag), querySelector: () => null };
}

export function box(w: number, d: number, hgt: number, x: number, y: number, role: "analysis" | "context"): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, d, hgt).translate(x, y, hgt / 2), new THREE.MeshBasicMaterial());
  m.userData.role = role;
  return m;
}
