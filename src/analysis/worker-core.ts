/**
 * The work a sun-hours worker does, separated from the Worker wiring
 * (worker.ts) so tests can run it in-process without real Web Workers.
 */
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import type { ContextCopy, FromWorker, JobMessage, ToWorker, VisibilityJobMessage } from "./protocol";
import { computeVisibility, integrateRadiation } from "./radiation";
import { drawGrid, gridBuffers, gridDrawArrays, prepareAnalysis, type DrawArrays, type DrawGrid } from "./prepare";
import { cumulativeSky, type SkyOptions, type SkyPeriod, type SkyWeather } from "./sky";
import { DiffuseCache, orientToSky, pvCells, pvDirs, pvHours, pvSweep, type PvDirs, type PvHours, type PvSystemSpec, type PvTrees, type PvWeather } from "../solar/pvgrid";
import { skyExposure } from "../urban/svf";
import { envelopeAt, envelopeFrames, type EnvelopePiece, type EnvelopeSetup, type EnvelopeSetupMessage, type SunFrame } from "../urban/envelope";
import { buildTreeIndex, integrateTreeFiltered, treeRayScratch, type Tree, type TreeIndex, type TreeRay } from "../urban/trees";
import { splitSkyByLeaf } from "../urban/treesky";
import { groundCells, type GroundChunk, type GroundSetup } from "../urban/groundcells";
import { mrtCells, mrtTables, surfaceLwExcess, type MrtChunk, type MrtSetup, type MrtSurfaceChunk, type MrtTables } from "../urban/mrt";
import { makeClosestHit, type ClosestHit } from "../urban/mrtrays";
import { nearestTriangles } from "../urban/cellmaterial";
import { petWorkerCalls } from "../urban/comfortpet";
import { surfaceClassCalls } from "../urban/surfaceclass";
import { ventWorkerCalls } from "../ventilation/workercalls";
import { reduceChunk, reduceSetup, type ReduceSetup, type ReduceState, reduceSchedule, reduceTrigger } from "../daylight/reduce";
import type { ChunkCoefficients } from "../daylight/annual";
import { computeSunHours, emptyOccluder, packOccluder, type PackedOccluder } from "./sunhours";

export type Post = (msg: FromWorker, transfer?: Transferable[]) => void;

/** Buffers of typed arrays found in a value (one level of objects/arrays deep is enough here). */
/** CALLS whose result holds this worker's cached arrays: posted as copies. */
const COPY_RESULT = new Set(["sky", "skySplit"]);

function buffersOf(v: unknown, set = new Set<ArrayBuffer>(), depth = 0): Set<ArrayBuffer> {
  if (ArrayBuffer.isView(v)) set.add(v.buffer as ArrayBuffer);
  else if (v && typeof v === "object" && depth < 4) for (const x of Object.values(v)) buffersOf(x, set, depth + 1);
  return set;
}

/** A DrawGrid whose typed arrays are this worker's own copies (the originals are transferred away). */
function copyDrawGrid(g: DrawGrid): DrawGrid {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(g)) out[k] = ArrayBuffer.isView(v) ? (v as unknown as { slice(): unknown }).slice() : v;
  return out as unknown as DrawGrid;
}

/**
 * Small pure jobs run in a worker so the UI thread stays free (pool.call).
 * Each returns a value whose typed arrays are transferred back.
 */
/** Grids of the last drawn result (one worker per pool slot, so one entry is enough). */
let drawCache: { key: number; grids: DrawGrid[] } | null = null;
/** Hourly tables of the current PV run (pvSetup), reused by its pvChunk calls. */
let pvCache: { key: number; hours: PvHours; dirs: PvDirs; spec: PvSystemSpec; diffuse: DiffuseCache; trees?: PvTrees } | null = null;
let envCache: { key: number; frames: SunFrame[] } | null = null;
/** Triangle arrays of an envelope run sent in pieces (envelopePiece), with the floats received so far. */
let envTris: { key: number; arrays: Float32Array[]; got: number[]; seen: Set<number>[] } | null = null;
/** Tree filtering run (urban/treerun.ts): the index and the run's directions and values. */
let treeCache: {
  key: number; index: TreeIndex; scratch: TreeRay; dirs: { count: number; vectors: Float32Array };
  valsOn: Float64Array; valsOff: Float64Array; cosine: boolean; twoSided: boolean; offset: number; combine: "max" | "sum";
} | null = null;
/** Sky tables and settings of the current annual daylight run (dayReduceSetup), reused by its dayReduceChunk calls. */
let dayCache: { key: number; state: ReduceState } | null = null;

/** Ground surface-temperature run (groundSetup). */
let groundCache: { key: number; setup: GroundSetup; trees: { index: TreeIndex; scratch: TreeRay } | null } | null = null;

/** Mean radiant temperature run (mrtSetup): the run's tables, and the caster made for this worker's context. */
let mrtCache: { key: number; setup: MrtSetup; tables: MrtTables; trees: { index: TreeIndex; scratch: TreeRay } | null; occ: PackedOccluder | null; hit: ClosestHit | null } | null = null;

/** What a call may use of its worker besides its arguments: the ray context (the model) it holds. */
export interface CallContext { occluder: PackedOccluder }

export const CALLS: Record<string, (args: any, ctx: CallContext) => unknown> = {
  /** Tree index and run constants for integrateWithTrees (urban/treerun.ts). */
  treeSetup: (a: { key: number; trees: Tree[]; dirs: { count: number; vectors: Float32Array }; valsOn: Float64Array; valsOff: Float64Array; cosine: boolean; twoSided: boolean; offset: number; combine?: "max" | "sum" }) => {
    const index = buildTreeIndex(a.trees);
    treeCache = { key: a.key, index, scratch: treeRayScratch(index), dirs: a.dirs, valsOn: a.valsOn, valsOff: a.valsOff, cosine: a.cosine, twoSided: a.twoSided, offset: a.offset, combine: a.combine ?? "max" };
    return index.count;
  },
  treeIntegrate: (a: { key: number; points: Float32Array; normals: Float32Array; bits: Uint32Array }) => {
    const t = treeCache;
    if (!t || t.key !== a.key) throw new Error("treeIntegrate: run tables not in this worker");
    return integrateTreeFiltered({ points: a.points, normals: a.normals, dirs: t.dirs, bits: a.bits, twoSided: t.twoSided, offset: t.offset, combine: t.combine }, t.index, t.valsOn, t.valsOff, t.cosine, t.scratch);
  },
  /** Ground surface-temperature run (urban/groundrun.ts): the run's weather, sky and profiles, kept per worker under `key`. */
  groundSetup: (a: { key: number; setup: GroundSetup; trees: Tree[] | null }) => {
    const index = a.trees?.length ? buildTreeIndex(a.trees) : null;
    groundCache = { key: a.key, setup: a.setup, trees: index ? { index, scratch: treeRayScratch(index) } : null };
    return true;
  },
  groundChunk: (a: GroundChunk & { key: number }) => {
    const g = groundCache;
    if (!g || g.key !== a.key) throw new Error("groundChunk: run tables not in this worker");
    return groundCells(g.setup, a, g.trees);
  },
  groundRelease: () => { groundCache = null; return true; },
  /** Mean radiant temperature run (urban/mrtrun.ts): the field's radiances, cell hash and plane weights, per worker under `key`. */
  mrtSetup: (a: { key: number; setup: MrtSetup; trees: Tree[] | null }) => {
    const index = a.trees?.length ? buildTreeIndex(a.trees) : null;
    mrtCache = { key: a.key, setup: a.setup, tables: mrtTables(a.setup), trees: index ? { index, scratch: treeRayScratch(index) } : null, occ: null, hit: null };
    return true;
  },
  /** Needs the model's context in this worker (mapChunks with `contexts: true`). */
  mrtChunk: (a: MrtChunk & { key: number }, ctx) => {
    const m = mrtCache;
    if (!m || m.key !== a.key) throw new Error("mrtChunk: run tables not in this worker");
    if (m.occ !== ctx.occluder) { m.occ = ctx.occluder; m.hit = makeClosestHit(ctx.occluder); }
    // Surface cells (normals given): the longwave of what they see (review S3); persons: T_mrt.
    return "normals" in a ? surfaceLwExcess(m.setup, m.tables, a as unknown as MrtSurfaceChunk, m.hit!, m.trees) : mrtCells(m.setup, m.tables, a, m.hit!, m.trees);
  },
  mrtRelease: () => { mrtCache = null; return true; },
  /** The triangle each cell lies on (urban/cellmaterial.ts); the positions arrive moved, not copied. */
  nearestTriangles: (a: { positions: Float32Array; points: Float32Array; maxDist: number }) => nearestTriangles(a.positions, a.points, a.maxDist),
  /** PET of a comfort day (urban/comfortpet.ts): petSetup, petChunk, petRelease. */
  ...petWorkerCalls,
  /** What lies behind and below comfort surface cells (urban/surfaceclass.ts): needs the model's context. */
  ...surfaceClassCalls,
  /** Cross-ventilation years of rooms (ventilation/workercalls.ts): ventSetup, ventChunk, ventRelease. */
  ...ventWorkerCalls,
  /** The period's sky split into leaf-on and leaf-off months, for trees (urban/treesky.ts). */
  skySplit: (a: { weather: SkyWeather; period: SkyPeriod; options: SkyOptions; leafOff: Uint8Array }) => splitSkyByLeaf(a.weather, a.period, a.options, a.leafOff),
  /** Cumulative sky of a period (sky.ts): ~90-200 ms for a year. */
  sky: (a: { weather: SkyWeather; period: SkyPeriod; options: SkyOptions }) => cumulativeSky(a.weather, a.period, a.options),
  /** Result mesh arrays per grid (prepare.ts). The grids are kept for redraws: pool.draw sends them only when they change. */
  draw: (a: { key: number; grids?: DrawGrid[]; values: Float32Array[]; smooth: boolean }): DrawArrays[] => {
    if (a.grids) drawCache = { key: a.key, grids: a.grids };
    if (!drawCache || drawCache.key !== a.key) throw new Error("draw: grids not in this worker");
    const grids = drawCache.grids;
    return grids.map((g, i) => gridDrawArrays(g, a.values[i], a.smooth));
  },
  /** PV run setup: builds the hourly sky/sun/weather tables once per worker (~0.2 s for a year). */
  pvSetup: (a: { key: number; weather: PvWeather; density: 1 | 2; north: number; albedo: number; roofAlbedo?: number; spec: PvSystemSpec; trees?: { list: Tree[]; leafOff: Uint8Array; offset: number } }) => {
    if (pvCache?.key !== a.key) {
      const { hours, patches } = pvHours(a.weather, a.density, a.north, a.albedo, a.roofAlbedo ?? a.albedo);
      let trees: PvTrees | undefined;
      if (a.trees?.list.length) {
        const index = buildTreeIndex(a.trees.list);
        trees = { index, scratch: treeRayScratch(index), leafOff: a.trees.leafOff, offset: a.trees.offset };
      }
      pvCache = { key: a.key, hours, dirs: pvDirs(patches, a.north), spec: a.spec, diffuse: new DiffuseCache(), trees };
    }
    // Sun directions for the run's sun-visibility rays (a copy: the cache keeps its own).
    return { sunDirs: pvCache.hours.sunDirs.slice(), sunCount: pvCache.hours.sunCount, hours: pvCache.hours.count };
  },
  /** PV yield of one chunk of cells (solar/pvgrid.ts pvCells) with the tables of pvSetup. */
  pvChunk: (a: { key: number; normals: Float32Array; heights: Float32Array; capacity: Float32Array; rack?: Uint8Array; skyBits: Uint32Array; sunBits: Uint32Array; minSpecific?: number; points?: Float32Array }) => {
    if (!pvCache || pvCache.key !== a.key) throw new Error("pvChunk: run tables not in this worker");
    return pvCells(a, pvCache.hours, pvCache.dirs, pvCache.spec, pvCache.diffuse, pvCache.trees);
  },
  /** Panel face of each cell of a chunk (pvgrid.ts orientToSky), with the tables of pvSetup. */
  pvOrient: (a: { key: number; normals: Float32Array; skyBits: Uint32Array }) => {
    if (!pvCache || pvCache.key !== a.key) throw new Error("pvOrient: run tables not in this worker");
    return orientToSky(a.normals, a.skyBits, pvCache.dirs);
  },
  /** Sky + ground patch directions of the run (model axes). */
  pvDirections: (a: { key: number }) => {
    if (!pvCache || pvCache.key !== a.key) throw new Error("pvDirections: run tables not in this worker");
    return pvCache.dirs.vectors.slice();
  },
  /** Hour of year and month of each hour the run kept. */
  pvHourIndex: (a: { key: number }) => {
    if (!pvCache || pvCache.key !== a.key) throw new Error("pvHourIndex: run tables not in this worker");
    return { hoy: pvCache.hours.hoy.slice(), month: pvCache.hours.month.slice() };
  },
  /** Unshaded tilt x azimuth sweep and optimum (pvgrid.ts pvSweep). */
  pvSweep: (a: { key: number; north: number; tiltStep?: number; azStep?: number; windHeight?: number; openRack?: boolean }) => {
    if (!pvCache || pvCache.key !== a.key) throw new Error("pvSweep: run tables not in this worker");
    // The best free orientation is an open-rack plane when the run uses racks.
    const spec = a.openRack ? { ...pvCache.spec, tNoct: pvCache.spec.tNoctRack ?? pvCache.spec.tNoct } : pvCache.spec;
    return pvSweep(pvCache.hours, pvCache.dirs, spec, a.north, a.tiltStep, a.azStep, a.windHeight);
  },
  /** Frees the hourly tables and the diffuse cache of the finished run (a few tens of MB per worker). */
  pvRelease: () => { pvCache = null; return true; },
  /**
   * Solar envelope tables for one run (urban/envelope.ts), kept per worker under `key`: per counted sun only
   * the kept triangle indices; the frames share this message's triangle arrays (one copy per worker).
   */
  envelopeSetup: (a: EnvelopeSetupMessage) => {
    let setup: EnvelopeSetup = a;
    if (a.pieces) {
      const t = envTris;
      const arr = (w: number) => {
        if (!t || t.key !== a.key || !t.arrays[w] || t.got[w] !== t.arrays[w].length) throw new Error("envelopeSetup: triangles not in this worker");
        return t.arrays[w];
      };
      setup = { ...a, protectedTris: arr(a.pieces.protectedTris), obstacleTris: arr(a.pieces.obstacleTris) };
    }
    envCache = { key: a.key, frames: envelopeFrames(setup) };
    return envCache.frames.length;
  },
  /** One piece of a run's triangle array (urban/envelope.ts sendTriangles); the whole array is made on the first piece. */
  envelopePiece: (a: EnvelopePiece) => {
    if (!envTris || envTris.key !== a.key) envTris = { key: a.key, arrays: [], got: [], seen: [] };
    const w = a.which;
    if (!envTris.arrays[w]) { envTris.arrays[w] = new Float32Array(a.length); envTris.got[w] = 0; envTris.seen[w] = new Set(); }
    envTris.arrays[w].set(a.data, a.offset);
    // A piece sent twice (a retry) counts once.
    if (!envTris.seen[w].has(a.offset)) { envTris.seen[w].add(a.offset); envTris.got[w] += a.data.length; }
    return true;
  },
  /** Frees the envelope tables and triangle copies of the finished run. */
  envelopeRelease: () => { envCache = null; envTris = null; return true; },
  envelopeChunk: (a: { key: number; points: Float64Array }) => {
    if (!envCache || envCache.key !== a.key) throw new Error("envelopeChunk: run tables not in this worker");
    return envelopeAt(envCache.frames, a.points);
  },
  /** Annual daylight: sky tables of the run (src/daylight/reduce.ts), kept under `key`. */
  dayReduceSetup: (a: ReduceSetup & { key: number }) => {
    const r = reduceSetup(a);
    dayCache = { key: a.key, state: r.state };
    return { sunCount: r.sunCount, litHours: r.litHours };
  },
  /** Annual daylight: combine and metrics of one sensor chunk; only the per-sensor metrics come back. */
  dayReduceChunk: (a: { key: number; count: number; c: ChunkCoefficients }) => {
    if (!dayCache || dayCache.key !== a.key) throw new Error("dayReduceChunk: run tables not in this worker");
    return reduceChunk(dayCache.state, a.count, a.c);
  },
  /** Annual daylight with blinds, pass A: trigger counts of a chunk's suns per window group. */
  dayReduceTrigger: (a: { key: number; first: number; count: number; sun: Float32Array[] }) => {
    if (!dayCache || dayCache.key !== a.key) throw new Error("dayReduceTrigger: run tables not in this worker");
    reduceTrigger(dayCache.state, a.first, a.count, a.sun);
    return true;
  },
  /** Annual daylight with blinds: the schedule from the trigger counts. */
  dayReduceSchedule: (a: { key: number }) => {
    if (!dayCache || dayCache.key !== a.key) throw new Error("dayReduceSchedule: run tables not in this worker");
    return reduceSchedule(dayCache.state);
  },
  /** Frees the sky tables of the finished run (~50 MB). */
  dayReduceRelease: () => { dayCache = null; return true; },
  /** Sky exposure per cell (urban/svf.ts). */
  skyExposure: (a: { bits: Uint32Array; normals: Float32Array; dirs: { count: number; vectors: Float32Array }; twoSided: boolean }) =>
    skyExposure(a.bits, a.normals, a.dirs, a.twoSided),
  /** Radiation per cell from visibility bits (radiation.ts), times `scale`. */
  integrate: (a: { bits: Uint32Array[]; normals: Float32Array[]; twoSided: boolean[]; dirs: { count: number; vectors: Float32Array }; vals: Float64Array; scale: number }) =>
    a.bits.map((b, i) => {
      const v = integrateRadiation(b, a.normals[i], a.dirs, a.vals, a.twoSided[i]);
      if (a.scale !== 1) for (let k = 0; k < v.length; k++) v[k] *= a.scale;
      return v;
    }),
};

/** Returns the message handler for one worker. `post` sends a message back to the pool. */
export function createWorkerHandler(post: Post): (msg: ToWorker) => void {
  let occluder: PackedOccluder = emptyOccluder();
  let job: JobMessage | VisibilityJobMessage | null = null;
  /** Arrays arriving in parts for the next prepare (PartMessage). */
  const parts = new Map<number, Uint8Array>();

  return (msg) => {
    try {
      if (msg.type === "part") {
        let b = parts.get(msg.key);
        if (!b) parts.set(msg.key, (b = new Uint8Array(msg.byteLength)));
        b.set(new Uint8Array(msg.data), msg.offset);
        return;
      }
      if (msg.type === "prepare") {
        for (const r of msg.refs ?? []) {
          const b = parts.get(r.key);
          if (!b) throw new Error(`prepare: part ${r.key} missing`);
          const arr = r.kind === "f32" ? new Float32Array(b.buffer) : r.kind === "u32" ? new Uint32Array(b.buffer) : new Uint16Array(b.buffer);
          const m = msg.input.meshes[r.mesh];
          if (r.field === "position") m.position = arr as Float32Array;
          else m.index = arr as Uint32Array | Uint16Array;
        }
        parts.clear();
        const prep = prepareAnalysis(msg.input, (stage) => post({ type: "stage", jobId: msg.jobId, stage }));
        const contexts: ContextCopy[] = [];
        const transfer = new Set<ArrayBuffer>(gridBuffers(prep.grids));
        // Keep this worker's own copies of the draw fields (the grids themselves are moved to the
        // pool), so the first draw of this result does not send the grids back (review S10).
        if (msg.drawKey) drawCache = { key: msg.drawKey, grids: prep.grids.map((g) => copyDrawGrid(drawGrid(g))) };
        if (prep.bvh) {
          occluder = packOccluder(prep.bvh);
          const pos = prep.bvh.geometry.getAttribute("position").array as Float32Array;
          for (let i = 0; i < msg.copies; i++) {
            const bvh = MeshBVH.serialize(prep.bvh, { cloneBuffers: true });
            const positions = pos.slice();
            contexts.push({ bvh, positions });
            buffersOf(bvh, transfer);
            transfer.add(positions.buffer);
          }
        } else occluder = emptyOccluder();
        post({ type: "prepared", jobId: msg.jobId, grids: prep.grids, contexts, maxAbs: prep.maxAbs }, [...transfer]);
        return;
      }
      if (msg.type === "call") {
        const f = CALLS[msg.fn];
        if (!f) throw new Error(`unknown call ${msg.fn}`);
        const value = f(msg.args, { occluder });
        // The skies share their patch arrays with skyPatches' cache: copied, not moved (moving them
        // would detach the cache and break every later sky in this worker).
        post({ type: "callResult", jobId: msg.jobId, value }, COPY_RESULT.has(msg.fn) ? [] : [...buffersOf(value)]);
        return;
      }
      if (msg.type === "context") {
        if (!msg.bvh || !msg.positions) {
          occluder = emptyOccluder();
        } else {
          // Rebuild the BVH object around the transferred buffers (no tree
          // rebuild: deserialize just wraps the node buffers), then pack it
          // for the ray caster.
          const geometry = new THREE.BufferGeometry();
          geometry.setAttribute("position", new THREE.BufferAttribute(msg.positions, 3));
          const bvh = MeshBVH.deserialize(msg.bvh, geometry, { setIndex: true });
          occluder = packOccluder(bvh);
        }
      } else if (msg.type === "job" || msg.type === "visJob") {
        job = msg;
      } else if (msg.type === "chunk") {
        if (!job || job.jobId !== msg.jobId) throw new Error("chunk received before its job settings");
        let last = 0;
        const stats: { rays: number; offset?: number } = { rays: 0 };
        const progress = (done: number) => {
          // Throttled: at most ~10 progress messages a second per worker.
          const now = Date.now();
          if (now - last > 100) { last = now; post({ type: "progress", jobId: msg.jobId, chunkId: msg.chunkId, done }); }
        };
        if (job.type === "visJob") {
          const bits = computeVisibility(msg.points, msg.normals, { count: job.dirCount, vectors: job.dirs }, occluder,
            { offset: job.offset, twoSided: job.twoSided, maxAbs: job.maxAbs, stats, onProgress: progress });
          post({ type: "visResult", jobId: msg.jobId, chunkId: msg.chunkId, bits, rays: stats.rays, offset: stats.offset }, [bits.buffer]);
          return;
        }
        const j = job;
        const hours = computeSunHours(
          msg.points, msg.normals,
          { count: j.sunCount, vectors: j.sunVectors, weights: j.sunWeights },
          occluder,
          {
            offset: j.offset,
            twoSided: j.twoSided,
            maxAbs: j.maxAbs,
            stats,
            onProgress: progress,
          },
        );
        post({ type: "result", jobId: msg.jobId, chunkId: msg.chunkId, hours, rays: stats.rays, offset: stats.offset }, [hours.buffer]);
      }
    } catch (e) {
      post({ type: "error", jobId: msg.type === "context" || msg.type === "part" ? -1 : msg.jobId, message: e instanceof Error ? e.message : String(e) });
    }
  };
}
