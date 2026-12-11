//! Jobs on NCB1 buffers (wire.rs): the shared entry points of the Tauri
//! commands (src-tauri/src/core.rs) and the test CLI. Each takes the input
//! container and returns the output container.

use crate::bvh::{self, BuildOptions, Strategy, Triangles};
use crate::progress::Progress;
use crate::ray::{self, CellOptions, Occluder};
use crate::wire::{Reader, Writer};
use serde_json::{json, Value};
use std::borrow::Cow;
use std::time::Instant;

/// Peak bytes per blocker triangle of a shading context (packed occluder,
/// BVH nodes and the build's scratch), with headroom; checked against the
/// memory budget before building (re-review S-4).
pub const CONTEXT_BYTES_PER_TRIANGLE: u64 = 160;

fn strategy_of(meta: &Value) -> Option<Strategy> {
    match meta.get("strategy").and_then(|s| s.as_str()) {
        Some("sah") | Some("SAH") => Some(Strategy::Sah),
        Some("center") | Some("CENTER") => Some(Strategy::Center),
        _ => None,
    }
}

/// Triangles from `positions` (+ optional `index`), validated; borrowed from
/// the request when aligned (no copy, re-review S-4).
pub fn read_triangles<'a>(r: &Reader<'a>) -> Result<(Cow<'a, [f32]>, Option<Cow<'a, [u32]>>), String> {
    let pos = r.f32_view("positions")?.ok_or("missing array positions")?;
    let index = r.u32_view("index")?;
    if pos.len() % 3 != 0 {
        return Err("positions length is not a multiple of 3".into());
    }
    if index.is_none() && pos.len() % 9 != 0 {
        return Err("non-indexed positions must hold whole triangles".into());
    }
    Triangles { pos: &pos, index: index.as_deref() }.validate()?;
    Ok((pos, index))
}

/// Builds the shading context of `positions`/`index` (TS buildContext).
/// Non-finite coordinates are refused (review S3): the caller then uses the
/// TypeScript workers, whose results the app treats as the reference.
pub fn context_from(r: &Reader, progress: &Progress) -> Result<(Occluder, f64), String> {
    let (pos, index) = read_triangles(r)?;
    if pos.iter().any(|v| !v.is_finite()) {
        return Err("context positions are not all finite numbers".into());
    }
    let count = index.as_ref().map_or(pos.len() / 9, |i| i.len() / 3) as u64;
    let budget = crate::mem::import_budget();
    if count.saturating_mul(CONTEXT_BYTES_PER_TRIANGLE) > budget {
        return Err("out of memory building the shading context".into());
    }
    progress.set_memory_budget(budget);
    let t0 = Instant::now();
    progress.stage("blockers", 0);
    let tris = Triangles { pos: &pos, index: index.as_deref() };
    let occ = if tris.count() == 0 {
        Occluder::empty()
    } else {
        match Occluder::try_build_context(&tris, strategy_of(&r.meta), progress) {
            Ok(o) => o,
            Err(bvh::BuildError::Cancelled) if progress.over_memory() => return Err("out of memory building the shading context".into()),
            Err(bvh::BuildError::Cancelled) => return Err("cancelled".into()),
            Err(bvh::BuildError::OutOfMemory) => return Err("out of memory building the shading context".into()),
            // The workers' TS build refuses it too, with a translated message (context.ts).
            Err(bvh::BuildError::LeafOverflow) => return Err("more than 65,535 blocker triangles in one place".into()),
        }
    };
    Ok((occ, t0.elapsed().as_secs_f64()))
}

fn cell_inputs(r: &Reader) -> Result<(Vec<f32>, Vec<f32>), String> {
    let points = r.need_f32("points")?;
    let normals = r.need_f32("normals")?;
    if points.len() % 3 != 0 || normals.len() != points.len() {
        return Err("points and normals must be xyz arrays of the same length".into());
    }
    Ok((points, normals))
}

fn cell_options(meta: &Value, default_offset: f64) -> CellOptions {
    CellOptions {
        offset: meta.get("offset").and_then(|v| v.as_f64()).unwrap_or(default_offset),
        two_sided: meta.get("twoSided").and_then(|v| v.as_bool()).unwrap_or(true),
        max_abs: meta.get("maxAbs").and_then(|v| v.as_f64()).unwrap_or(0.0),
    }
}

/// Sun hours on a given occluder.
pub fn sun_hours(occ: &Occluder, r: &Reader, progress: &Progress) -> Result<Vec<u8>, String> {
    let (points, normals) = cell_inputs(r)?;
    let sun = r.need_f32("sun")?;
    let weights = r.need_f32("weights")?;
    if sun.len() / 3 < weights.len() {
        return Err("fewer sun vectors than weights".into());
    }
    let opts = cell_options(&r.meta, 0.01);
    progress.stage("rays", points.len() as u64 / 3);
    let t0 = Instant::now();
    let mut rays = 0u64;
    let hours = crate::pool().install(|| ray::sun_hours(occ, &points, &normals, &sun, &weights, opts, progress, &mut rays)).ok_or("cancelled")?;
    let secs = t0.elapsed().as_secs_f64();
    let used = ray::effective_ray_offset(opts.offset, ray::job_max_abs(occ, &points, opts.max_abs));
    let mut w = Writer::new(json!({ "rays": rays, "seconds": secs, "threads": crate::pool().current_num_threads(), "offset": used }));
    w.f32s_owned("hours", hours);
    w.try_finish().map_err(|_| "out of memory".to_string())
}

/// Radiation visibility bits on a given occluder.
pub fn visibility(occ: &Occluder, r: &Reader, progress: &Progress) -> Result<Vec<u8>, String> {
    let (points, normals) = cell_inputs(r)?;
    let dirs = r.need_f32("dirs")?;
    let opts = cell_options(&r.meta, 0.1);
    progress.stage("rays", points.len() as u64 / 3);
    let t0 = Instant::now();
    let mut rays = 0u64;
    let bits = crate::pool().install(|| ray::visibility(occ, &points, &normals, &dirs, opts, progress, &mut rays)).ok_or("cancelled")?;
    let secs = t0.elapsed().as_secs_f64();
    let used = ray::effective_ray_offset(opts.offset, ray::job_max_abs(occ, &points, opts.max_abs));
    let mut w = Writer::new(json!({ "rays": rays, "seconds": secs, "wordsPerCell": ray::words_per_cell(dirs.len() / 3), "offset": used }));
    w.u32s_owned("bits", bits);
    w.try_finish().map_err(|_| "out of memory".to_string())
}

/// First-hit distance per ray on a given occluder (MRT, view): arrays `origins` and `dirs`
/// (f32 xyz); meta `pairs` (one direction per origin) or else every origin along every
/// direction. Returns `dist` (f32, infinity = no hit) and meta {rays, seconds}.
pub fn closest(occ: &Occluder, r: &Reader, progress: &Progress) -> Result<Vec<u8>, String> {
    let origins = r.need_f32("origins")?;
    let dirs = r.need_f32("dirs")?;
    let pairs = r.meta.get("pairs").and_then(|v| v.as_bool()).unwrap_or(false);
    if origins.len() % 3 != 0 || dirs.len() % 3 != 0 || (pairs && dirs.len() != origins.len()) {
        return Err("origins and dirs must be xyz arrays (of the same length with pairs)".into());
    }
    if origins.iter().chain(dirs.iter()).any(|v| !v.is_finite()) {
        return Err("origins and dirs must be finite".into());
    }
    let rays = if pairs { origins.len() / 3 } else { (origins.len() / 3) * (dirs.len() / 3) } as u64;
    if rays.saturating_mul(4) > crate::mem::import_budget() {
        return Err("out of memory for the ray results".into());
    }
    progress.stage("rays", origins.len() as u64 / 3);
    let t0 = Instant::now();
    let mut oom = false;
    let dist = crate::pool().install(|| ray::closest_hits(occ, &origins, &dirs, pairs, progress, &mut oom));
    let Some(dist) = dist else {
        return Err(if oom { "out of memory for the ray results" } else { "cancelled" }.into());
    };
    let mut w = Writer::new(json!({ "rays": rays, "seconds": t0.elapsed().as_secs_f64(), "threads": crate::pool().current_num_threads() }));
    w.f32s_owned("dist", dist);
    w.try_finish().map_err(|_| "out of memory".to_string())
}

/// Ground cells inside building footprints (TS insideFootprint), 1 = inside.
pub fn footprint(occ: &Occluder, r: &Reader) -> Result<Vec<u8>, String> {
    let c = r.need_f32("centroids")?;
    let lift = r.meta.get("lift").and_then(|v| v.as_f64()).unwrap_or(0.05);
    let inside = crate::pool().install(|| ray::inside_footprint(occ, &c, lift));
    let mut w = Writer::new(json!({}));
    w.u8s("inside", &inside.iter().map(|&b| b as u8).collect::<Vec<_>>());
    Ok(w.finish())
}

/// A bare BVH (nodes + primitive order), three-mesh-bvh layout.
pub fn build_bvh(r: &Reader) -> Result<Vec<u8>, String> {
    let (pos, index) = read_triangles(r)?;
    let tris = Triangles { pos: &pos, index: index.as_deref() };
    let opts = BuildOptions {
        strategy: strategy_of(&r.meta).unwrap_or(Strategy::Center),
        target_leaf_size: r.meta.get("leafSize").and_then(|v| v.as_u64()).unwrap_or(10) as usize,
        max_depth: r.meta.get("maxDepth").and_then(|v| v.as_u64()).unwrap_or(40) as u32,
        parallel: r.meta.get("parallel").and_then(|v| v.as_bool()).unwrap_or(true),
    };
    let t0 = Instant::now();
    let b = crate::pool().install(|| bvh::build(&tris, opts));
    let secs = t0.elapsed().as_secs_f64();
    let mut w = Writer::new(json!({ "seconds": secs, "nodes": b.node_count() }));
    w.u32s("nodes", &b.nodes).u32s("order", &b.order);
    Ok(w.finish())
}

/// Stateless job by `meta.op` (CLI and tests): bvh, sunHours, visibility,
/// footprint, closest (the last four build the context from positions/index first).
pub fn run(bytes: &[u8], progress: &Progress) -> Result<Vec<u8>, String> {
    let r = Reader::parse(bytes)?;
    let op = r.meta.get("op").and_then(|v| v.as_str()).unwrap_or("").to_string();
    match op.as_str() {
        "bvh" => build_bvh(&r),
        "sunHours" | "visibility" | "footprint" | "closest" => {
            let (occ, build_s) = crate::pool().install(|| context_from(&r, progress))?;
            let out = match op.as_str() {
                "sunHours" => sun_hours(&occ, &r, progress)?,
                "visibility" => visibility(&occ, &r, progress)?,
                "closest" => closest(&occ, &r, progress)?,
                _ => footprint(&occ, &r)?,
            };
            // Add the context build time to the result's meta.
            let rr = Reader::parse(&out)?;
            let mut meta = rr.meta.clone();
            meta["contextSeconds"] = json!(build_s);
            let mut w = Writer::new(meta);
            for a in rr.arrays() {
                match a.ty.as_str() {
                    "f32" => { w.f32s(&a.name, &rr.need_f32(&a.name)?); }
                    "u32" => { w.u32s(&a.name, &rr.need_u32(&a.name)?); }
                    "u8" => { w.u8s(&a.name, &rr.u8s(&a.name)?.unwrap_or_default()); }
                    _ => {}
                }
            }
            Ok(w.finish())
        }
        "import" => crate::import::run(&r, progress)?.try_into_bytes().map_err(|_| "out of memory".to_string()),
        "gen" => {
            let tris = r.meta.get("triangles").and_then(|v| v.as_u64()).unwrap_or(1000) as usize;
            let seed = r.meta.get("seed").and_then(|v| v.as_i64()).unwrap_or(1) as i32;
            let soup = match r.meta.get("model").and_then(|v| v.as_str()) {
                Some("hospital") => crate::gen::hospital(tris, seed),
                _ => crate::gen::block_city(tris, seed),
            };
            let mut w = Writer::new(json!({}));
            w.f32s("positions", &soup.position).u32s("index", &soup.index);
            Ok(w.finish())
        }
        "hypot" => {
            // jsnum::hypot3 on xyz triples (test of the Math.hypot port).
            let v = r.f64s("xyz")?.unwrap_or_default();
            let out: Vec<f64> = v.chunks_exact(3).map(|c| crate::jsnum::hypot3(c[0], c[1], c[2])).collect();
            let mut w = Writer::new(json!({}));
            w.f64s("hypot", &out);
            Ok(w.finish())
        }
        other => Err(format!("unknown op {other:?}")),
    }
}
