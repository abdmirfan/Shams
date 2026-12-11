/**
 * Format dispatch: bytes in, merged layers and an import report out.
 * Runs in the import worker; tests run it directly in Node.
 *
 * Pipeline for every format: read (file units, file axes, far-away models
 * moved near the origin in double precision) -> merge per layer, drop
 * degenerate faces, fill missing normals, build edges -> detect the up axis
 * and guess units where the file has none -> report.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import type { IfcAPI } from "web-ifc";
import { readDae, readFbx, readGltf, readPly, readStl, readTds } from "./formats";
import { readIfc } from "./ifc";
import { readRhino } from "./rhino";
import { readLinkSnapshot } from "../link/format";
import { checkSize, findMtl, finishParse, start, type ParseInput } from "./pipeline";
import { readObj, type ReadResult } from "./scene";
import { combinedSha256, sha256Hex } from "./hash";
import type { ParsedModel, ParseOptions, ProgressFn } from "./types";
import { ImportError } from "./types";

export { ACCEPT, FORMATS, formatOf, checkSize, parseObjText, type ParseInput } from "./pipeline";

/** Heavy wasm modules, loaded on demand; supplied by the worker (browser) or the tests (Node). */
export interface ParseEnv {
  rhino(): Promise<any>;
  ifc(): Promise<IfcAPI>;
  /** Optional Draco decoder for compressed glTF. */
  draco?(): DRACOLoader | null;
}

export async function parseModel(input: ParseInput, env: ParseEnv, onProgress?: ProgressFn, opts: ParseOptions = {}): Promise<ParsedModel> {
  checkSize(input.bytes.length);
  const { format, report, collector } = start(input.name);
  // SHA-256 of the source file, printed in exports so a result can be tied to the exact model.
  const sha256 = await sha256Hex(input.bytes);
  if (sha256) report.sha256 = sha256;
  const comp = input.companionBytes ?? Object.fromEntries(Object.entries(input.companions ?? {}).map(([n, t]) => [n, new TextEncoder().encode(t)]));
  if (sha256 && Object.keys(comp).length) {
    const combined = await combinedSha256({ name: input.name, sha256 }, comp);
    if (combined) { report.sha256Combined = combined; report.companionFiles = Object.keys(comp).sort(); }
  }
  const text = () => new TextDecoder().decode(input.bytes);
  onProgress?.("parse");
  let res: ReadResult;
  switch (format) {
    case "obj": {
      const t = text();
      if (!t.trim()) throw new ImportError("empty");
      res = readObj(t, collector, report, findMtl(t, input.companions));
      break;
    }
    case "stl": res = readStl(input.bytes, input.name, collector, report); break;
    case "gltf":
    case "glb": {
      const draco = env.draco?.() ?? null;
      try {
        res = await readGltf(input.bytes, input.name, collector, report, draco);
      } finally {
        draco?.dispose();
      }
      break;
    }
    case "fbx": res = readFbx(input.bytes, input.name, collector, report); break;
    case "dae": res = await readDae(input.bytes, input.name, collector, report); break;
    case "3ds": res = readTds(input.bytes, input.name, collector, report); break;
    case "ply": res = readPly(input.bytes, input.name, collector, report); break;
    case "3dm": res = readRhino(await env.rhino(), input.bytes, collector, report); break;
    case "ifc": res = readIfc(await env.ifc(), input.bytes, collector, report, onProgress, opts); break;
    case "noorlink": res = readLinkSnapshot(input.bytes, collector, report); break;
  }
  report.options = { ...opts };
  return finishParse(report, collector, res, onProgress);
}

