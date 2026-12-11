//! "Does this ray hit anything?" over a BVH, and the two analyses built on
//! it: direct sun hours (src/analysis/sunhours.ts) and radiation
//! visibility (src/analysis/radiation.ts computeVisibility).
//!
//! The arithmetic is the TypeScript walker's, operation for operation, in
//! f64 on f32 triangle data, so for the same tree and the same inputs the
//! answers are identical (test/native-core.test.ts checks this against the
//! TS code through the CLI).
//!
//! Threads: cells are shared out in chunks over a rayon pool; every cell is
//! computed exactly as in the sequential loop, so the result does not
//! depend on the thread count.

use crate::bvh::{self, Bvh, BuildOptions, Strategy, Triangles, UINT32_PER_NODE};
use crate::jsnum;
use crate::progress::Progress;
use rayon::prelude::*;

const LEAF_FLAG: u32 = 0xFFFF;
/// Hits closer than this along the ray are ignored (numerical noise).
const T_MIN: f64 = 1e-9;

/// Shadow-casting geometry ready for rays: the tree plus the triangles'
/// corners copied in leaf order (9 floats per triangle), as packOccluder does.
#[derive(Clone, Debug, Default)]
pub struct Occluder {
    pub nodes: Vec<u32>,
    pub tris: Vec<f32>,
    pub max_abs_coord: f64,
}

/// TS `SAH_TRIANGLE_LIMIT` (context.ts): above it the context tree uses CENTER.
pub const SAH_TRIANGLE_LIMIT: usize = 1_000_000;

impl Occluder {
    pub fn empty() -> Self {
        Occluder::default()
    }

    /// Packs a built tree (TS packOccluder).
    pub fn pack(bvh: &Bvh, tris: &Triangles) -> Self {
        match Self::try_pack(bvh, tris) {
            Ok(o) => o,
            Err(_) => std::alloc::handle_alloc_error(std::alloc::Layout::new::<f32>()),
        }
    }

    /// `pack` that reports a failed allocation.
    pub fn try_pack(bvh: &Bvh, tris: &Triangles) -> Result<Self, crate::mem::OutOfMemory> {
        let n = bvh.order.len();
        let mut out = crate::mem::try_vec(n * 9, 0f32)?;
        out.par_chunks_mut(9 * 4096).enumerate().for_each(|(ci, chunk)| {
            for (k, dst) in chunk.chunks_exact_mut(9).enumerate() {
                let t = bvh.order[ci * 4096 + k] as usize;
                for c in 0..3 {
                    let v = tris.corner(t, c);
                    dst[3 * c..3 * c + 3].copy_from_slice(&tris.pos[3 * v..3 * v + 3]);
                }
            }
        });
        // Largest absolute finite coordinate (TS packOccluder; order does not matter for a max).
        let max_abs = out.par_chunks(9 * 4096).map(|c| c.iter().fold(0f64, |m, &v| max_finite_abs(m, v as f64))).reduce(|| 0.0, f64::max);
        let nodes = crate::mem::try_copy(&bvh.nodes)?;
        Ok(Occluder { nodes, tris: out, max_abs_coord: max_abs })
    }

    /// TS buildContext + packOccluder: merged triangles, SAH up to
    /// SAH_TRIANGLE_LIMIT triangles, CENTER above, leaves of 8.
    pub fn build_context(tris: &Triangles, strategy: Option<Strategy>) -> (Bvh, Self) {
        let n = tris.count();
        let strategy = strategy.unwrap_or(if n > SAH_TRIANGLE_LIMIT { Strategy::Center } else { Strategy::Sah });
        let b = bvh::build(tris, BuildOptions { strategy, target_leaf_size: 8, ..Default::default() });
        let occ = Occluder::pack(&b, tris);
        (b, occ)
    }

    /// `build_context` that stops when `progress` is cancelled and reports a failed allocation.
    pub fn try_build_context(tris: &Triangles, strategy: Option<Strategy>, progress: &Progress) -> Result<Self, bvh::BuildError> {
        let n = tris.count();
        let strategy = strategy.unwrap_or(if n > SAH_TRIANGLE_LIMIT { Strategy::Center } else { Strategy::Sah });
        let b = bvh::try_build(tris, BuildOptions { strategy, target_leaf_size: 8, ..Default::default() }, Some(progress))?;
        Ok(Occluder::try_pack(&b, tris)?)
    }

    pub fn is_empty(&self) -> bool {
        self.nodes.is_empty()
    }

    /// Any hit along the half-line origin + t * dir, t > 1e-9 (both triangle faces count).
    #[inline]
    pub fn any_hit(&self, ox: f64, oy: f64, oz: f64, dx: f64, dy: f64, dz: f64) -> bool {
        if self.nodes.is_empty() {
            return false;
        }
        let nodes = &self.nodes[..];
        let tris = &self.tris[..];
        let ix = 1.0 / (if dx == 0.0 { 1e-30 } else { dx });
        let iy = 1.0 / (if dy == 0.0 { 1e-30 } else { dy });
        let iz = 1.0 / (if dz == 0.0 { 1e-30 } else { dz });
        let mut stack = [0usize; 256];
        let mut sp = 1usize;
        stack[0] = 0;
        let f = |i: usize| f32::from_bits(nodes[i]) as f64;
        while sp > 0 {
            sp -= 1;
            let n = stack[sp];
            let mut t0 = (f(n) - ox) * ix;
            let mut t1 = (f(n + 3) - ox) * ix;
            let mut tmin = if t0 < t1 { t0 } else { t1 };
            let mut tmax = if t0 < t1 { t1 } else { t0 };
            t0 = (f(n + 1) - oy) * iy;
            t1 = (f(n + 4) - oy) * iy;
            if t0 > t1 {
                std::mem::swap(&mut t0, &mut t1);
            }
            if t0 > tmin { tmin = t0; }
            if t1 < tmax { tmax = t1; }
            t0 = (f(n + 2) - oz) * iz;
            t1 = (f(n + 5) - oz) * iz;
            if t0 > t1 {
                std::mem::swap(&mut t0, &mut t1);
            }
            if t0 > tmin { tmin = t0; }
            if t1 < tmax { tmax = t1; }
            if tmax < 0.0 || tmin > tmax {
                continue;
            }
            let w7 = nodes[n + 7];
            if w7 >> 16 == LEAF_FLAG {
                let first = nodes[n + 6] as usize;
                let end = first + (w7 & 0xFFFF) as usize;
                for t in first..end {
                    let o = 9 * t;
                    let tr = &tris[o..o + 9];
                    let (ax, ay, az) = (tr[0] as f64, tr[1] as f64, tr[2] as f64);
                    let (e1x, e1y, e1z) = (tr[3] as f64 - ax, tr[4] as f64 - ay, tr[5] as f64 - az);
                    let (e2x, e2y, e2z) = (tr[6] as f64 - ax, tr[7] as f64 - ay, tr[8] as f64 - az);
                    let px = dy * e2z - dz * e2y;
                    let py = dz * e2x - dx * e2z;
                    let pz = dx * e2y - dy * e2x;
                    let det = e1x * px + e1y * py + e1z * pz;
                    if det == 0.0 {
                        continue;
                    }
                    let inv = 1.0 / det;
                    let (sx, sy, sz) = (ox - ax, oy - ay, oz - az);
                    let u = (sx * px + sy * py + sz * pz) * inv;
                    if u < 0.0 || u > 1.0 {
                        continue;
                    }
                    let qx = sy * e1z - sz * e1y;
                    let qy = sz * e1x - sx * e1z;
                    let qz = sx * e1y - sy * e1x;
                    let v = (dx * qx + dy * qy + dz * qz) * inv;
                    if v < 0.0 || u + v > 1.0 {
                        continue;
                    }
                    let dist = (e2x * qx + e2y * qy + e2z * qz) * inv;
                    if dist > T_MIN {
                        return true;
                    }
                }
            } else {
                let left = n + UINT32_PER_NODE;
                let right = n + nodes[n + 6] as usize * UINT32_PER_NODE;
                let axis = nodes[n + 7];
                let forward = (if axis == 0 { dx } else if axis == 1 { dy } else { dz }) >= 0.0;
                if sp + 2 > stack.len() {
                    // Cannot happen for trees of depth <= 40; never index out of range.
                    continue;
                }
                if forward {
                    stack[sp] = right;
                    stack[sp + 1] = left;
                } else {
                    stack[sp] = left;
                    stack[sp + 1] = right;
                }
                sp += 2;
            }
        }
        false
    }
}

impl Occluder {
    /// Distance along the ray origin + t * dir to the first triangle (t > 1e-9, both faces), or
    /// infinity: TS urban/mrtrays.ts makeClosestHit, the same box test, Möller–Trumbore and
    /// operation order in f64 as `any_hit`, without its early exit. Boxes farther than the best
    /// hit so far are skipped and the near child is visited first, which changes only the speed.
    #[inline]
    pub fn closest_hit(&self, ox: f64, oy: f64, oz: f64, dx: f64, dy: f64, dz: f64) -> f64 {
        let mut best = f64::INFINITY;
        if self.nodes.is_empty() {
            return best;
        }
        let nodes = &self.nodes[..];
        let tris = &self.tris[..];
        let ix = 1.0 / (if dx == 0.0 { 1e-30 } else { dx });
        let iy = 1.0 / (if dy == 0.0 { 1e-30 } else { dy });
        let iz = 1.0 / (if dz == 0.0 { 1e-30 } else { dz });
        let mut stack = [0usize; 256];
        let mut sp = 1usize;
        stack[0] = 0;
        let f = |i: usize| f32::from_bits(nodes[i]) as f64;
        while sp > 0 {
            sp -= 1;
            let n = stack[sp];
            let mut t0 = (f(n) - ox) * ix;
            let mut t1 = (f(n + 3) - ox) * ix;
            let mut tmin = if t0 < t1 { t0 } else { t1 };
            let mut tmax = if t0 < t1 { t1 } else { t0 };
            t0 = (f(n + 1) - oy) * iy;
            t1 = (f(n + 4) - oy) * iy;
            if t0 > t1 {
                std::mem::swap(&mut t0, &mut t1);
            }
            if t0 > tmin { tmin = t0; }
            if t1 < tmax { tmax = t1; }
            t0 = (f(n + 2) - oz) * iz;
            t1 = (f(n + 5) - oz) * iz;
            if t0 > t1 {
                std::mem::swap(&mut t0, &mut t1);
            }
            if t0 > tmin { tmin = t0; }
            if t1 < tmax { tmax = t1; }
            if tmax < 0.0 || tmin > tmax || tmin > best {
                continue;
            }
            let w7 = nodes[n + 7];
            if w7 >> 16 == LEAF_FLAG {
                let first = nodes[n + 6] as usize;
                let end = first + (w7 & 0xFFFF) as usize;
                for t in first..end {
                    let o = 9 * t;
                    let tr = &tris[o..o + 9];
                    let (ax, ay, az) = (tr[0] as f64, tr[1] as f64, tr[2] as f64);
                    let (e1x, e1y, e1z) = (tr[3] as f64 - ax, tr[4] as f64 - ay, tr[5] as f64 - az);
                    let (e2x, e2y, e2z) = (tr[6] as f64 - ax, tr[7] as f64 - ay, tr[8] as f64 - az);
                    let px = dy * e2z - dz * e2y;
                    let py = dz * e2x - dx * e2z;
                    let pz = dx * e2y - dy * e2x;
                    let det = e1x * px + e1y * py + e1z * pz;
                    if det == 0.0 {
                        continue;
                    }
                    let inv = 1.0 / det;
                    let (sx, sy, sz) = (ox - ax, oy - ay, oz - az);
                    let u = (sx * px + sy * py + sz * pz) * inv;
                    if u < 0.0 || u > 1.0 {
                        continue;
                    }
                    let qx = sy * e1z - sz * e1y;
                    let qy = sz * e1x - sx * e1z;
                    let qz = sx * e1y - sy * e1x;
                    let v = (dx * qx + dy * qy + dz * qz) * inv;
                    if v < 0.0 || u + v > 1.0 {
                        continue;
                    }
                    let dist = (e2x * qx + e2y * qy + e2z * qz) * inv;
                    if dist > T_MIN && dist < best {
                        best = dist;
                    }
                }
            } else {
                let left = n + UINT32_PER_NODE;
                let right = n + nodes[n + 6] as usize * UINT32_PER_NODE;
                let axis = nodes[n + 7];
                let forward = (if axis == 0 { dx } else if axis == 1 { dy } else { dz }) >= 0.0;
                if sp + 2 > stack.len() {
                    // Cannot happen for trees of depth <= 40; never index out of range.
                    continue;
                }
                // Near child last (popped first), so the best distance shrinks early.
                if forward {
                    stack[sp] = right;
                    stack[sp + 1] = left;
                } else {
                    stack[sp] = left;
                    stack[sp + 1] = right;
                }
                sp += 2;
            }
        }
        best
    }
}

/// Origins per work item of `closest_hits`.
const ORIGIN_CHUNK: usize = 16;

/// First-hit distances for MRT and view rays (urban/mrtrun.ts). `pairs`: ray i is origin i
/// along direction i; otherwise every origin is cast along every direction, origin-major
/// (`out[o * dirs + d]`). Directions are used as given (callers pass unit vectors for metres).
/// Infinity where nothing is hit. None when cancelled or out of memory (`oom` set).
pub fn closest_hits(occ: &Occluder, origins: &[f32], dirs: &[f32], pairs: bool, progress: &Progress, oom: &mut bool) -> Option<Vec<f32>> {
    let no = origins.len() / 3;
    let nd = dirs.len() / 3;
    let per = if pairs { 1 } else { nd };
    let Ok(mut out) = crate::mem::try_vec(if pairs { no.min(nd) } else { no * nd }, f32::INFINITY) else {
        *oom = true;
        return None;
    };
    progress.set_total(no as u64);
    if per == 0 {
        return Some(out);
    }
    out.par_chunks_mut(ORIGIN_CHUNK * per).enumerate().for_each(|(ci, chunk)| {
        if progress.cancelled() {
            return;
        }
        for (k, row) in chunk.chunks_mut(per).enumerate() {
            let o = ci * ORIGIN_CHUNK + k;
            let (ox, oy, oz) = (origins[3 * o] as f64, origins[3 * o + 1] as f64, origins[3 * o + 2] as f64);
            for (j, d) in row.iter_mut().enumerate() {
                let r = if pairs { o } else { j };
                *d = occ.closest_hit(ox, oy, oz, dirs[3 * r] as f64, dirs[3 * r + 1] as f64, dirs[3 * r + 2] as f64) as f32;
            }
        }
        progress.add(chunk.len().div_ceil(per) as u64);
    });
    if progress.cancelled() {
        None
    } else {
        Some(out)
    }
}

/// TS effectiveRayOffset: the nominal offset raised to ~32 float32 steps at the largest coordinate.
#[inline]
pub fn effective_ray_offset(nominal: f64, max_abs: f64) -> f64 {
    let floor = max_abs * 4e-6;
    if floor.is_finite() && floor > nominal {
        floor
    } else {
        nominal
    }
}

/// Unit vectors in f64 as the TS loops make them (`Math.hypot(x, y, z) || 1`).
fn unit_vectors(v: &[f32], count: usize) -> Vec<f64> {
    let mut out = vec![0f64; 3 * count];
    for s in 0..count {
        let (x, y, z) = (v[3 * s] as f64, v[3 * s + 1] as f64, v[3 * s + 2] as f64);
        let mut l = jsnum::hypot3(x, y, z);
        if l == 0.0 || l.is_nan() {
            l = 1.0;
        }
        out[3 * s] = x / l;
        out[3 * s + 1] = y / l;
        out[3 * s + 2] = z / l;
    }
    out
}

#[derive(Clone, Copy, Debug)]
pub struct CellOptions {
    /// Nominal ray start offset (m): 0.01 sun hours, 0.1 radiation.
    pub offset: f64,
    /// Test the reverse face when the direction is behind the normal.
    pub two_sided: bool,
    /// Largest finite |coordinate| of the whole run's cells when the caller
    /// sends them in parts (TS SunHoursOptions.maxAbs, review N1); 0 = none.
    pub max_abs: f64,
}

/// Ray starts for a cell (TS loop prologue). Returns (normal, front start, back start).
#[inline]
fn cell_frame(points: &[f32], normals: &[f32], c: usize, offset: f64) -> ([f64; 3], [f64; 3], [f64; 3]) {
    let (px, py, pz) = (points[3 * c] as f64, points[3 * c + 1] as f64, points[3 * c + 2] as f64);
    let (mut nx, mut ny, mut nz) = (normals[3 * c] as f64, normals[3 * c + 1] as f64, normals[3 * c + 2] as f64);
    let nl = jsnum::hypot3(nx, ny, nz);
    if nl > 0.0 {
        nx /= nl;
        ny /= nl;
        nz /= nl;
    }
    (
        [nx, ny, nz],
        [px + nx * offset, py + ny * offset, pz + nz * offset],
        [px - nx * offset, py - ny * offset, pz - nz * offset],
    )
}

/// `max(m, |v|)` that skips NaN and infinities (TS maxFiniteAbs, review S3):
/// one bad coordinate must not decide the ray offset of every cell.
#[inline]
pub fn max_finite_abs(m: f64, v: f64) -> f64 {
    let a = v.abs();
    if a.is_finite() && a > m {
        a
    } else {
        m
    }
}

/// Largest finite |coordinate| of the occluder, the caller's `max_abs` and
/// the cell points (TS computeSunHours: cellsMaxAbs from max(occluder, maxAbs)).
pub fn job_max_abs(occ: &Occluder, points: &[f32], max_abs: f64) -> f64 {
    let from = if max_abs.is_finite() { occ.max_abs_coord.max(max_abs) } else { occ.max_abs_coord };
    points.iter().fold(from, |m, &v| max_finite_abs(m, v as f64))
}

/// Cells per work item: small enough for progress and cancel, large enough to amortise.
const CELL_CHUNK: usize = 64;

/// Direct sun hours per cell (TS computeSunHours over all cells in one call).
/// `sun` = unit-ish vectors towards the sun, xyz; `weights` = hours per vector.
/// Returns None when cancelled. `rays` receives the number of rays cast.
pub fn sun_hours(
    occ: &Occluder,
    points: &[f32],
    normals: &[f32],
    sun: &[f32],
    weights: &[f32],
    opts: CellOptions,
    progress: &Progress,
    rays: &mut u64,
) -> Option<Vec<f32>> {
    let cells = points.len() / 3;
    let ns = weights.len().min(sun.len() / 3);
    let offset = effective_ray_offset(opts.offset, job_max_abs(occ, points, opts.max_abs));
    let sv = unit_vectors(sun, ns);
    let sw: Vec<f64> = weights[..ns].iter().map(|&w| w as f64).collect();
    let mut out = vec![0f32; cells];
    progress.set_total(cells as u64);
    let ray_count = std::sync::atomic::AtomicU64::new(0);
    out.par_chunks_mut(CELL_CHUNK).enumerate().for_each(|(ci, chunk)| {
        if progress.cancelled() {
            return;
        }
        let mut r = 0u64;
        for (k, o) in chunk.iter_mut().enumerate() {
            let c = ci * CELL_CHUNK + k;
            let (n, f, b) = cell_frame(points, normals, c, offset);
            let mut hours = 0f64;
            for s in 0..ns {
                let (dx, dy, dz) = (sv[3 * s], sv[3 * s + 1], sv[3 * s + 2]);
                let dot = n[0] * dx + n[1] * dy + n[2] * dz;
                if dot > 0.0 {
                    r += 1;
                    if !occ.any_hit(f[0], f[1], f[2], dx, dy, dz) {
                        hours += sw[s];
                    }
                } else if dot < 0.0 && opts.two_sided {
                    r += 1;
                    if !occ.any_hit(b[0], b[1], b[2], dx, dy, dz) {
                        hours += sw[s];
                    }
                }
            }
            *o = hours as f32;
        }
        ray_count.fetch_add(r, std::sync::atomic::Ordering::Relaxed);
        progress.add(chunk.len() as u64);
    });
    *rays += ray_count.into_inner();
    if progress.cancelled() {
        None
    } else {
        Some(out)
    }
}

/// Bits per cell -> 32-bit words per cell (TS wordsPerCell).
pub fn words_per_cell(directions: usize) -> usize {
    directions.div_ceil(32)
}

/// Radiation visibility bits (TS computeVisibility over all cells in one call):
/// bit j of a cell is set when the ray from the face looking towards
/// direction j hits nothing. Returns None when cancelled.
pub fn visibility(
    occ: &Occluder,
    points: &[f32],
    normals: &[f32],
    dirs: &[f32],
    opts: CellOptions,
    progress: &Progress,
    rays: &mut u64,
) -> Option<Vec<u32>> {
    let cells = points.len() / 3;
    let nd = dirs.len() / 3;
    let w = words_per_cell(nd);
    let offset = effective_ray_offset(opts.offset, job_max_abs(occ, points, opts.max_abs));
    let dv = unit_vectors(dirs, nd);
    let mut out = vec![0u32; cells * w];
    progress.set_total(cells as u64);
    let ray_count = std::sync::atomic::AtomicU64::new(0);
    if w > 0 {
        out.par_chunks_mut(CELL_CHUNK * w).enumerate().for_each(|(ci, chunk)| {
            if progress.cancelled() {
                return;
            }
            let mut r = 0u64;
            for (k, cell_bits) in chunk.chunks_exact_mut(w).enumerate() {
                let c = ci * CELL_CHUNK + k;
                let (n, f, b) = cell_frame(points, normals, c, offset);
                for j in 0..nd {
                    let (dx, dy, dz) = (dv[3 * j], dv[3 * j + 1], dv[3 * j + 2]);
                    let dot = n[0] * dx + n[1] * dy + n[2] * dz;
                    let mut seen = false;
                    if dot > 0.0 {
                        r += 1;
                        seen = !occ.any_hit(f[0], f[1], f[2], dx, dy, dz);
                    } else if dot < 0.0 && opts.two_sided {
                        r += 1;
                        seen = !occ.any_hit(b[0], b[1], b[2], dx, dy, dz);
                    }
                    if seen {
                        cell_bits[j >> 5] |= 1 << (j & 31);
                    }
                }
            }
            ray_count.fetch_add(r, std::sync::atomic::Ordering::Relaxed);
            progress.add((chunk.len() / w) as u64);
        });
    }
    *rays += ray_count.into_inner();
    if progress.cancelled() {
        None
    } else {
        Some(out)
    }
}

/// TS insideFootprint: ground points whose vertical ray (from z + lift)
/// crosses the model an odd number of times, counting hits at distinct
/// distances (more than 1e-4 apart) once. Uses every hit, so it walks the
/// whole tree along the ray; three-mesh-bvh's raycast with DoubleSide is
/// the reference (a hit at distance >= 0 within the ray's near/far 0..inf).
pub fn inside_footprint(occ: &Occluder, centroids: &[f32], lift: f64) -> Vec<bool> {
    let n = centroids.len() / 3;
    let mut out = vec![false; n];
    out.par_chunks_mut(256).enumerate().for_each(|(ci, chunk)| {
        let mut hits: Vec<f64> = Vec::new();
        for (k, o) in chunk.iter_mut().enumerate() {
            let i = ci * 256 + k;
            hits.clear();
            occ.all_hits_up(centroids[3 * i] as f64, centroids[3 * i + 1] as f64, centroids[3 * i + 2] as f64 + lift, &mut hits);
            hits.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let mut cnt = 0;
            let mut last = f64::NEG_INFINITY;
            for &d in &hits {
                if d - last > 1e-4 {
                    cnt += 1;
                    last = d;
                }
            }
            *o = cnt % 2 == 1;
        }
    });
    out
}

impl Occluder {
    /// Distances of all hits of the ray origin + t * dir (three-mesh-bvh
    /// `raycast(ray, DoubleSide)`, near 0, far infinity): its box test
    /// (intersectsNodeBounds) and three.js's watertight Ray.intersectTriangle.
    pub fn all_hits(&self, o: [f64; 3], d: [f64; 3], hits: &mut Vec<f64>) {
        if self.nodes.is_empty() {
            return;
        }
        let nodes = &self.nodes[..];
        let inv = [1.0 / d[0], 1.0 / d[1], 1.0 / d[2]];
        let mut stack = [0usize; 256];
        let mut sp = 0usize;
        if node_bounds_hit(nodes, 0, o, inv, 0.0, f64::INFINITY) {
            stack[0] = 0;
            sp = 1;
        }
        while sp > 0 {
            sp -= 1;
            let n = stack[sp];
            let w7 = nodes[n + 7];
            if w7 >> 16 == LEAF_FLAG {
                let first = nodes[n + 6] as usize;
                let end = first + (w7 & 0xFFFF) as usize;
                for t in first..end {
                    let tr = &self.tris[9 * t..9 * t + 9];
                    if let Some(dist) = intersect_triangle_three(o, d, tr) {
                        if !(dist < 0.0 || dist > f64::INFINITY) {
                            hits.push(dist);
                        }
                    }
                }
            } else if sp + 2 <= stack.len() {
                let left = n + UINT32_PER_NODE;
                let right = n + nodes[n + 6] as usize * UINT32_PER_NODE;
                // Same set of hits whatever the visiting order (they are sorted afterwards).
                if node_bounds_hit(nodes, right, o, inv, 0.0, f64::INFINITY) {
                    stack[sp] = right;
                    sp += 1;
                }
                if node_bounds_hit(nodes, left, o, inv, 0.0, f64::INFINITY) {
                    stack[sp] = left;
                    sp += 1;
                }
            }
        }
    }

    fn all_hits_up(&self, ox: f64, oy: f64, oz: f64, hits: &mut Vec<f64>) {
        self.all_hits([ox, oy, oz], [0.0, 0.0, 1.0], hits)
    }
}

/// three-mesh-bvh intersectsNodeBounds (a Ray.intersectBox on the node's f32 box).
fn node_bounds_hit(nodes: &[u32], n: usize, o: [f64; 3], inv: [f64; 3], near: f64, far: f64) -> bool {
    let f = |i: usize| f32::from_bits(nodes[n + i]) as f64;
    let (minx, maxx, miny, maxy, minz, maxz) = (f(0), f(3), f(1), f(4), f(2), f(5));
    let (mut tmin, mut tmax);
    if inv[0] >= 0.0 {
        tmin = (minx - o[0]) * inv[0];
        tmax = (maxx - o[0]) * inv[0];
    } else {
        tmin = (maxx - o[0]) * inv[0];
        tmax = (minx - o[0]) * inv[0];
    }
    let (tymin, tymax);
    if inv[1] >= 0.0 {
        tymin = (miny - o[1]) * inv[1];
        tymax = (maxy - o[1]) * inv[1];
    } else {
        tymin = (maxy - o[1]) * inv[1];
        tymax = (miny - o[1]) * inv[1];
    }
    if tmin > tymax || tymin > tmax {
        return false;
    }
    if tymin > tmin || tmin.is_nan() {
        tmin = tymin;
    }
    if tymax < tmax || tmax.is_nan() {
        tmax = tymax;
    }
    let (tzmin, tzmax);
    if inv[2] >= 0.0 {
        tzmin = (minz - o[2]) * inv[2];
        tzmax = (maxz - o[2]) * inv[2];
    } else {
        tzmin = (maxz - o[2]) * inv[2];
        tzmax = (minz - o[2]) * inv[2];
    }
    if tmin > tzmax || tzmin > tmax {
        return false;
    }
    if tzmin > tmin || tmin.is_nan() {
        tmin = tzmin;
    }
    if tzmax < tmax || tmax.is_nan() {
        tmax = tzmax;
    }
    tmin <= far && tmax >= near
}

/// three.js r187 `Ray.intersectTriangle(a, b, c, backfaceCulling = false)`
/// (watertight, Woop et al. 2013), returning `origin.distanceTo(at(t))`.
fn intersect_triangle_three(o: [f64; 3], d: [f64; 3], tr: &[f32]) -> Option<f64> {
    let (dx, dy, dz) = (d[0], d[1], d[2]);
    let (aox, aoy, aoz) = (tr[0] as f64 - o[0], tr[1] as f64 - o[1], tr[2] as f64 - o[2]);
    let (box_, boy, boz) = (tr[3] as f64 - o[0], tr[4] as f64 - o[1], tr[5] as f64 - o[2]);
    let (cox, coy, coz) = (tr[6] as f64 - o[0], tr[7] as f64 - o[1], tr[8] as f64 - o[2]);
    let (adx, ady, adz) = (dx.abs(), dy.abs(), dz.abs());
    let (dkx, dky, dkz, akx, aky, akz, bkx, bky, bkz, ckx, cky, ckz);
    if adx >= ady && adx >= adz {
        dkz = dx; akz = aox; bkz = box_; ckz = cox;
        if dx >= 0.0 {
            dkx = dy; dky = dz; akx = aoy; aky = aoz; bkx = boy; bky = boz; ckx = coy; cky = coz;
        } else {
            dkx = dz; dky = dy; akx = aoz; aky = aoy; bkx = boz; bky = boy; ckx = coz; cky = coy;
        }
    } else if ady >= adz {
        dkz = dy; akz = aoy; bkz = boy; ckz = coy;
        if dy >= 0.0 {
            dkx = dz; dky = dx; akx = aoz; aky = aox; bkx = boz; bky = box_; ckx = coz; cky = cox;
        } else {
            dkx = dx; dky = dz; akx = aox; aky = aoz; bkx = box_; bky = boz; ckx = cox; cky = coz;
        }
    } else {
        dkz = dz; akz = aoz; bkz = boz; ckz = coz;
        if dz >= 0.0 {
            dkx = dx; dky = dy; akx = aox; aky = aoy; bkx = box_; bky = boy; ckx = cox; cky = coy;
        } else {
            dkx = dy; dky = dx; akx = aoy; aky = aox; bkx = boy; bky = box_; ckx = coy; cky = cox;
        }
    }
    if dkz == 0.0 {
        return None;
    }
    let (sx, sy, sz) = (dkx / dkz, dky / dkz, 1.0 / dkz);
    let (ax, ay) = (akx - sx * akz, aky - sy * akz);
    let (bx, by) = (bkx - sx * bkz, bky - sy * bkz);
    let (cx, cy) = (ckx - sx * ckz, cky - sy * ckz);
    let u = cx * by - cy * bx;
    let v = ax * cy - ay * cx;
    let w = bx * ay - by * ax;
    if (u < 0.0 || v < 0.0 || w < 0.0) && (u > 0.0 || v > 0.0 || w > 0.0) {
        return None;
    }
    let det = u + v + w;
    if det == 0.0 {
        return None;
    }
    let t_scaled = sz * (u * akz + v * bkz + w * ckz);
    if if det > 0.0 { t_scaled < 0.0 } else { t_scaled > 0.0 } {
        return None;
    }
    let t = t_scaled / det;
    // Ray.at: direction * t + origin; then distanceTo(origin).
    let p = [dx * t + o[0], dy * t + o[1], dz * t + o[2]];
    let (ex, ey, ez) = (p[0] - o[0], p[1] - o[1], p[2] - o[2]);
    Some((ex * ex + ey * ey + ez * ez).sqrt())
}

#[cfg(test)]
mod closest_tests {
    use super::*;

    /// Möller–Trumbore over every triangle, both faces (the reference for closest_hit).
    fn brute(pos: &[f32], o: [f64; 3], d: [f64; 3]) -> f64 {
        let mut best = f64::INFINITY;
        for tr in pos.chunks_exact(9) {
            let a = [tr[0] as f64, tr[1] as f64, tr[2] as f64];
            let e1 = [tr[3] as f64 - a[0], tr[4] as f64 - a[1], tr[5] as f64 - a[2]];
            let e2 = [tr[6] as f64 - a[0], tr[7] as f64 - a[1], tr[8] as f64 - a[2]];
            let p = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
            let det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
            if det == 0.0 {
                continue;
            }
            let inv = 1.0 / det;
            let s = [o[0] - a[0], o[1] - a[1], o[2] - a[2]];
            let u = (s[0] * p[0] + s[1] * p[1] + s[2] * p[2]) * inv;
            if !(0.0..=1.0).contains(&u) {
                continue;
            }
            let q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
            let v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) * inv;
            if v < 0.0 || u + v > 1.0 {
                continue;
            }
            let t = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) * inv;
            if t > T_MIN && t < best {
                best = t;
            }
        }
        best
    }

    #[test]
    fn closest_hit_is_the_nearest_triangle_of_all() {
        let mut seed = 7u64;
        let mut r = || {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (seed >> 11) as f64 / (1u64 << 53) as f64
        };
        // 3,000 random triangles in a 100 m box (several BVH levels), plus a ground plane.
        let mut pos = Vec::new();
        for _ in 0..3000 {
            let (x, y, z) = (r() * 100.0, r() * 100.0, r() * 30.0);
            for _ in 0..3 {
                pos.extend_from_slice(&[(x + r() * 4.0) as f32, (y + r() * 4.0) as f32, (z + r() * 4.0) as f32]);
            }
        }
        pos.extend_from_slice(&[-500.0, -500.0, 0.0, 500.0, -500.0, 0.0, 0.0, 500.0, 0.0]);
        let (_, occ) = Occluder::build_context(&Triangles { pos: &pos, index: None }, None);
        let (mut hits, mut misses) = (0, 0);
        for _ in 0..2000 {
            let o = [r() * 120.0 - 10.0, r() * 120.0 - 10.0, r() * 40.0 + 0.5];
            let (a, b) = (r() * std::f64::consts::TAU, (r() * 2.0 - 1.0).acos());
            let d = [b.sin() * a.cos(), b.sin() * a.sin(), b.cos()];
            let want = brute(&pos, o, d);
            let got = occ.closest_hit(o[0], o[1], o[2], d[0], d[1], d[2]);
            assert_eq!(got.to_bits(), want.to_bits(), "origin {o:?} dir {d:?}");
            if got.is_finite() { hits += 1 } else { misses += 1 }
        }
        assert!(hits > 500 && misses > 100, "{hits} hits, {misses} misses");
        // Consistent with any_hit, and an empty occluder hits nothing.
        assert_eq!(Occluder::empty().closest_hit(0.0, 0.0, 1.0, 0.0, 0.0, -1.0), f64::INFINITY);
        assert!(occ.any_hit(50.0, 50.0, 10.0, 0.0, 0.0, -1.0));
        assert!(occ.closest_hit(50.0, 50.0, 10.0, 0.0, 0.0, -1.0) <= 10.0 + 1e-9);
    }

    #[test]
    fn closest_hits_grid_and_pairs_layouts() {
        let pos = [-10.0f32, -10.0, 0.0, 10.0, -10.0, 0.0, 0.0, 10.0, 0.0];
        let (_, occ) = Occluder::build_context(&Triangles { pos: &pos, index: None }, None);
        let origins = [0.0f32, 0.0, 2.0, 1.0, 1.0, 5.0];
        let dirs = [0.0f32, 0.0, -1.0, 0.0, 0.0, 1.0];
        let p = Progress::new();
        let mut oom = false;
        let grid = closest_hits(&occ, &origins, &dirs, false, &p, &mut oom).unwrap();
        assert_eq!(grid, vec![2.0, f32::INFINITY, 5.0, f32::INFINITY]);
        let pairs = closest_hits(&occ, &origins, &dirs, true, &p, &mut oom).unwrap();
        assert_eq!(pairs, vec![2.0, f32::INFINITY]);
    }
}
