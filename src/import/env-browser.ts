/**
 * Browser/worker side of the import environment: the wasm modules are bundled
 * by Vite (`?url` assets next to the app), so everything works offline.
 * A failed load resets its cached promise so the next import can retry.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { IfcAPI } from "web-ifc";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import type { ParseEnv } from "./parse";

let rhinoPromise: Promise<any> | null = null;
let ifcPromise: Promise<IfcAPI> | null = null;

export const browserEnv: ParseEnv = {
  rhino() {
    rhinoPromise ??= (async () => {
      const [{ default: factory }, { default: wasmUrl }] = await Promise.all([
        import("rhino3dm/rhino3dm.module.js"),
        import("rhino3dm/rhino3dm.wasm?url"),
      ]);
      return factory({ locateFile: () => wasmUrl });
    })().catch((e) => {
      rhinoPromise = null;
      throw e;
    });
    return rhinoPromise;
  },
  ifc() {
    ifcPromise ??= (async () => {
      const [{ IfcAPI }, { default: wasmUrl }] = await Promise.all([import("web-ifc"), import("web-ifc/web-ifc.wasm?url")]);
      const api = new IfcAPI();
      // Single-threaded: no SharedArrayBuffer, no extra workers or blob: URLs needed.
      await api.Init(() => wasmUrl, true);
      return api;
    })().catch((e) => {
      ifcPromise = null;
      throw e;
    });
    return ifcPromise;
  },
  draco() {
    if (typeof Worker === "undefined") return null; // nested workers unavailable
    // three 0.187's DRACOLoader points at its bundled decoder files (new URL(..., import.meta.url)),
    // so Vite ships them with the app: no network needed.
    return new DRACOLoader();
  },
};

/** Forget loaded modules (e.g. after an aborted import). */
export function resetModules() {
  rhinoPromise = null;
  ifcPromise = null;
}
