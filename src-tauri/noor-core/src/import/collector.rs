//! Parts from any reader merged into one geometry per layer: the port of
//! src/import/parts.ts PartCollector (bounds and centre in double precision,
//! bake, degenerate faces, normals, axis areas, feature size, merge by
//! material, edges) and of pipeline.ts finishParse (up axis, units, report).

use super::edges::edges_geometry;
use super::types::*;
use super::units;
use crate::jsnum;
use crate::mem::{self, OutOfMemory};
use crate::progress::Progress;
use std::collections::HashMap;

/// parts.ts MAX_LAYERS.
pub const MAX_LAYERS: usize = 200;
/// types.ts EDGE_TRIANGLE_LIMIT.
pub const EDGE_TRIANGLE_LIMIT: usize = 1_500_000;

/// One part (parts.ts PartInput). Positions are f32 as the TS loaders hold them.
#[derive(Clone, Debug)]
pub struct Part {
    pub layer: String,
    pub object_id: String,
    pub name: Option<String>,
    pub position: Vec<f32>,
    pub normal: Option<Vec<f32>>,
    pub index: Option<Vec<u32>>,
    /// Column-major 4x4 placement, or None for identity.
    pub matrix: Option<[f64; 16]>,
    pub material: SourceMaterial,
    /// Triangles the reader did not store because they are surely
    /// zero-area (a repeated source vertex, obj.rs `Skip`): counted as
    /// removed degenerate faces, and their corners still count in the bounds.
    pub skipped: usize,
    /// Bounds (min, max) of the skipped triangles' corners, in part coordinates.
    pub skipped_box: Option<([f64; 3], [f64; 3])>,
}

#[derive(Default)]
pub struct Collector {
    pub glass_by_layer_name: bool,
    parts: Vec<Part>,
    layer_order: Vec<String>,
    layer_set: std::collections::HashSet<String>,
}

pub struct CollectResult {
    pub layers: Vec<Layer>,
    pub origin: [f64; 3],
    pub size: [f64; 3],
    pub feature: f64,
    pub axis_area: [f64; 3],
    pub triangles: usize,
    pub degenerate: usize,
    /// Triangles dropped because a corner is NaN or infinite (review S3).
    pub non_finite: usize,
    pub edges_off: bool,
}

/// three.js identity matrixWorld (what an OBJ mesh carries).
pub const IDENTITY: [f64; 16] = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];

impl Collector {
    pub fn new() -> Self {
        Collector { glass_by_layer_name: true, ..Default::default() }
    }

    /// parts.ts add.
    pub fn add(&mut self, mut p: Part) {
        let n = match &p.index {
            Some(ix) => ix.len(),
            None => p.position.len() / 3 + 3 * p.skipped,
        };
        if n < 3 {
            return;
        }
        if p.material.glass.is_none() && is_glass_material(&p.material, if self.glass_by_layer_name { Some(&p.layer) } else { None }, p.name.as_deref()) {
            p.material.glass = Some(true);
        }
        if !self.layer_set.contains(&p.layer) {
            if self.layer_set.len() >= MAX_LAYERS {
                p.layer = "Other".into();
            }
            if !self.layer_set.contains(&p.layer) {
                self.layer_set.insert(p.layer.clone());
                self.layer_order.push(p.layer.clone());
            }
        }
        self.parts.push(p);
    }

    pub fn count(&self) -> usize {
        self.parts.len()
    }

    /// parts.ts bounds: box of all parts in placed (double) coordinates.
    fn bounds(&self) -> Option<([f64; 3], [f64; 3])> {
        let mut min = [f64::INFINITY; 3];
        let mut max = [f64::NEG_INFINITY; 3];
        for p in &self.parts {
            let mut lo = [f64::INFINITY; 3];
            let mut hi = [f64::NEG_INFINITY; 3];
            for c in p.position.chunks_exact(3) {
                // A vertex with a NaN or infinite coordinate is dropped with its triangles (review S3).
                if !(c[0].is_finite() && c[1].is_finite() && c[2].is_finite()) {
                    continue;
                }
                for k in 0..3 {
                    let v = c[k] as f64;
                    if v < lo[k] {
                        lo[k] = v;
                    }
                    if v > hi[k] {
                        hi[k] = v;
                    }
                }
            }
            if let Some((blo, bhi)) = &p.skipped_box {
                for k in 0..3 {
                    if blo[k] < lo[k] {
                        lo[k] = blo[k];
                    }
                    if bhi[k] > hi[k] {
                        hi[k] = bhi[k];
                    }
                }
            }
            if !(lo[0] <= hi[0]) {
                continue;
            }
            for c in 0..8 {
                let x = if c & 1 != 0 { hi[0] } else { lo[0] };
                let y = if c & 2 != 0 { hi[1] } else { lo[1] };
                let z = if c & 4 != 0 { hi[2] } else { lo[2] };
                let w = match &p.matrix {
                    Some(m) => [
                        m[0] * x + m[4] * y + m[8] * z + m[12],
                        m[1] * x + m[5] * y + m[9] * z + m[13],
                        m[2] * x + m[6] * y + m[10] * z + m[14],
                    ],
                    None => [x, y, z],
                };
                for k in 0..3 {
                    if !w[k].is_finite() {
                        continue;
                    }
                    if w[k] < min[k] {
                        min[k] = w[k];
                    }
                    if w[k] > max[k] {
                        max[k] = w[k];
                    }
                }
            }
        }
        if min[0] <= max[0] {
            Some((min, max))
        } else {
            None
        }
    }

    /// parts.ts finish. Stops with `aborted` when cancelled (checked per
    /// part and inside the edge pass) and `tooBigMemory` when a buffer
    /// cannot be reserved.
    pub fn finish(self, progress: &Progress) -> Result<CollectResult, ImportFail> {
        let mut out = self.finish_compact(progress)?;
        for l in out.layers.iter_mut() {
            l.expand_normals()?;
        }
        Ok(out)
    }

    /// `finish`, but a layer whose triangles all have three equal normals
    /// keeps one normal per triangle (`Layer::flat_normals`): the caller
    /// expands them once split and BVH are done (M2.8).
    pub fn finish_compact(mut self, progress: &Progress) -> Result<CollectResult, ImportFail> {
        let bx = self.bounds();
        let origin = match bx {
            Some((mn, mx)) => [(mn[0] + mx[0]) / 2.0, (mn[1] + mx[1]) / 2.0, (mn[2] + mx[2]) / 2.0],
            None => [0.0; 3],
        };
        let size = match bx {
            Some((mn, mx)) => [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]],
            None => [0.0; 3],
        };
        let mut degenerate = 0usize;
        let mut non_finite = 0usize;
        let layer_pos: HashMap<String, usize> = self.layer_order.iter().enumerate().map(|(i, l)| (l.clone(), i)).collect();
        let total = self.parts.len();
        progress.stage("mesh", total as u64);
        let parts = std::mem::take(&mut self.parts);

        // Which parts keep a triangle: material numbers count only those, as
        // parts.ts mergeLayer numbers the materials of the baked parts. Cheap:
        // a part stops at its first kept triangle.
        let mut keeps: Vec<bool> = mem::try_capacity(total)?;
        for p in &parts {
            keeps.push(has_kept_triangle(p, origin));
        }
        // Per layer: its materials in order of first use, and its parts in
        // the merged order (by material, then part order), as merge_layer sorted them.
        let mut plans: Vec<LayerPlan> = self.layer_order.iter().map(|_| LayerPlan { flat: true, materials: Vec::new(), mat_index: HashMap::new(), order: Vec::new() }).collect();
        for (i, p) in parts.iter().enumerate() {
            if !keeps[i] {
                continue;
            }
            let plan = &mut plans[layer_pos[&p.layer]];
            plan.flat = plan.flat && has_flat_normals(p);
            let key = material_key(&p.material);
            let mi = match plan.mat_index.get(&key) {
                Some(&m) => m,
                None => {
                    plan.materials.push(p.material.clone());
                    let m = (plan.materials.len() - 1) as u32;
                    plan.mat_index.insert(key, m);
                    m
                }
            };
            mem::grow(&mut plan.order, 1)?;
            plan.order.push((mi, i));
        }
        for plan in plans.iter_mut() {
            plan.order.sort_unstable();
        }

        // Each part is baked straight into its layer's arrays and freed: the
        // parts and the merged layers never both hold the whole model (M2.8).
        let mut parts: Vec<Option<Part>> = parts.into_iter().map(Some).collect();
        let mut done = 0usize;
        for (i, slot) in parts.iter_mut().enumerate() {
            if keeps[i] {
                continue;
            }
            if progress.cancelled() {
                return Err(ImportFail::aborted());
            }
            // Nothing of it is kept: only its removed triangles are counted.
            let p = slot.take().expect("part");
            let mut g = bake(&p, origin)?;
            non_finite += remove_non_finite(&mut g)?;
            degenerate += remove_degenerate(&mut g, MIN_AREA2)? + p.skipped;
            done += 1;
        }
        drop(keeps);
        // Where each kept part landed (output layer, first index, index count), by part order.
        let mut landed: Vec<(u32, u32, u32)> = mem::try_vec(total, (u32::MAX, 0, 0))?;
        let mut layers: Vec<Layer> = Vec::new();
        for (name, plan) in self.layer_order.iter().zip(plans) {
            if plan.order.is_empty() {
                continue;
            }
            let out = layers.len() as u32;
            let mut l = Layer { name: name.clone(), position: Vec::new(), normal: Vec::new(), index: Vec::new(), groups: Vec::new(), materials: plan.materials, objects: mem::try_capacity(plan.order.len())?, edges: None, pieces: false, bvh: None, flat_normals: plan.flat, parts: None };
            for &(mi, i) in &plan.order {
                if progress.cancelled() {
                    return Err(ImportFail::aborted());
                }
                let mut p = parts[i].take().expect("part");
                let start = l.index.len() as u32;
                let (nf, dg) = if l.position.is_empty() && p.index.is_none() { adopt_part(&mut l, &mut p, origin)? } else { append_part(&mut l, &p, origin)? };
                non_finite += nf;
                degenerate += dg + p.skipped;
                let count = l.index.len() as u32 - start;
                landed[i] = (out, start, count);
                l.objects.push(ObjectRange { id: p.object_id, name: p.name.unwrap_or_default(), start, count });
                match l.groups.last_mut() {
                    Some(g) if g.material_index == mi => g.count += count,
                    _ => l.groups.push(Group { start, count, material_index: mi }),
                }
                done += 1;
                if done.is_multiple_of(256) {
                    progress.set_done(done as u64);
                }
            }
            trim(&mut l.position);
            trim(&mut l.normal);
            trim(&mut l.index);
            layers.push(l);
        }
        drop(parts);
        // Axis areas and the unit guess's sample go part by part in part
        // order, as TS parts.ts does (not layer by layer): the sums are the same to the bit.
        let mut axis_area = [0f64; 3];
        let span = |&(lo, s, c): &(u32, u32, u32)| {
            let l = &layers[lo as usize];
            (&l.position[..], &l.index[s as usize..(s + c) as usize])
        };
        for r in landed.iter().filter(|r| r.0 != u32::MAX) {
            let (pos, ix) = span(r);
            units::add_axis_areas(pos, ix, &mut axis_area);
        }
        let feature = units::feature_size(landed.iter().filter(|r| r.0 != u32::MAX).map(span));
        drop(landed);
        let triangles: usize = layers.iter().map(|l| l.index.len() / 3).sum();
        let edges_off = triangles > EDGE_TRIANGLE_LIMIT;
        progress.stage("edges", layers.len() as u64);
        for (li, l) in layers.iter_mut().enumerate() {
            if progress.cancelled() {
                return Err(ImportFail::aborted());
            }
            if !edges_off {
                l.edges = Some(edges_geometry(&l.position, &l.index, progress).ok_or_else(ImportFail::aborted)?);
            }
            progress.set_done(li as u64 + 1);
        }
        Ok(CollectResult { layers, origin, size, feature, axis_area, triangles, degenerate, non_finite, edges_off })
    }
}

/// parts.ts removeDegenerate's threshold on the squared cross product.
const MIN_AREA2: f64 = 1e-20;

struct LayerPlan {
    /// Every kept part has three equal normals per triangle (or gets face normals).
    flat: bool,
    materials: Vec<SourceMaterial>,
    mat_index: HashMap<String, u32>,
    /// (material number, part number), sorted: the merged order.
    order: Vec<(u32, usize)>,
}

/// Gives back the spare room of a filled layer array (in place for big ones).
fn trim<T>(v: &mut Vec<T>) {
    if v.capacity() > v.len() {
        v.shrink_to_fit();
    }
}

/// A point placed as parts.ts bake does: matrix and origin in double precision, stored as f32.
#[inline]
fn bake_point(m: &Option<[f64; 16]>, s: &[f32], origin: [f64; 3]) -> [f32; 3] {
    let [ox, oy, oz] = origin;
    let (x, y, z) = (s[0] as f64, s[1] as f64, s[2] as f64);
    match m {
        Some(m) => [(m[0] * x + m[4] * y + m[8] * z + m[12] - ox) as f32, (m[1] * x + m[5] * y + m[9] * z + m[13] - oy) as f32, (m[2] * x + m[6] * y + m[10] * z + m[14] - oz) as f32],
        None => [(x - ox) as f32, (y - oy) as f32, (z - oz) as f32],
    }
}

/// A normal placed as parts.ts bake does: Vector3.applyMatrix3(nm).normalize(), stored as f32.
#[inline]
fn bake_normal(nm: &[f64; 9], v: &[f32]) -> [f32; 3] {
    let (x, y, z) = (v[0] as f64, v[1] as f64, v[2] as f64);
    let ax = nm[0] * x + nm[3] * y + nm[6] * z;
    let ay = nm[1] * x + nm[4] * y + nm[7] * z;
    let az = nm[2] * x + nm[5] * y + nm[8] * z;
    let l = (ax * ax + ay * ay + az * az).sqrt();
    // length() || 1: zero and NaN both become 1.
    let l = if l == 0.0 || l.is_nan() { 1.0 } else { l };
    let s = 1.0 / l;
    [(ax * s) as f32, (ay * s) as f32, (az * s) as f32]
}

#[inline]
fn finite3(c: &[f32; 3]) -> bool {
    c[0].is_finite() && c[1].is_finite() && c[2].is_finite()
}

/// parts.ts removeDegenerate's area test on three corners.
#[inline]
fn too_small(a: &[f32; 3], b: &[f32; 3], c: &[f32; 3], min_area2: f64) -> bool {
    let (ax, ay, az) = (a[0] as f64, a[1] as f64, a[2] as f64);
    let (ux, uy, uz) = (b[0] as f64 - ax, b[1] as f64 - ay, b[2] as f64 - az);
    let (vx, vy, vz) = (c[0] as f64 - ax, c[1] as f64 - ay, c[2] as f64 - az);
    let cx = uy * vz - uz * vy;
    let cy = uz * vx - ux * vz;
    let cz = ux * vy - uy * vx;
    cx * cx + cy * cy + cz * cz < min_area2
}

/// Will every triangle of the part have three equal normals (bit for bit)?
/// True for face normals (computed, or an STL facet's or an OBJ face's
/// normal repeated); placing them keeps equal inputs equal.
fn has_flat_normals(p: &Part) -> bool {
    if p.index.is_some() {
        return false;
    }
    match &p.normal {
        Some(n) if n.len() == p.position.len() => n.chunks_exact(9).all(|c| {
            let b = |k: usize| c[k].to_bits();
            (0..3).all(|k| b(k) == b(k + 3) && b(k) == b(k + 6))
        }),
        _ => true,
    }
}

/// Does any triangle of the part survive removeNonFinite and removeDegenerate?
fn has_kept_triangle(p: &Part, origin: [f64; 3]) -> bool {
    let pt = |v: usize| bake_point(&p.matrix, &p.position[3 * v..3 * v + 3], origin);
    let kept = |i0: usize, i1: usize, i2: usize| {
        let (a, b, c) = (pt(i0), pt(i1), pt(i2));
        finite3(&a) && finite3(&b) && finite3(&c) && i0 != i1 && i1 != i2 && i0 != i2 && !too_small(&a, &b, &c, MIN_AREA2)
    };
    match &p.index {
        Some(ix) => ix.chunks_exact(3).any(|t| kept(t[0] as usize, t[1] as usize, t[2] as usize)),
        None => (0..p.position.len() / 9).any(|t| kept(3 * t, 3 * t + 1, 3 * t + 2)),
    }
}

/// `append_part` for the first part of a layer: the part's own arrays become
/// the layer's, baked and compacted in place, so a layer of one big part (an
/// STL, a one-object OBJ) is never held twice (M2.8). Same numbers as `append_part`.
fn adopt_part(l: &mut Layer, p: &mut Part, origin: [f64; 3]) -> Result<(usize, usize), OutOfMemory> {
    let n = p.position.len() / 9;
    let mut pos = std::mem::take(&mut p.position);
    let flat = l.flat_normals;
    let given = p.normal.take().filter(|nn| nn.len() == pos.len());
    let computed = given.is_none();
    let mut nor = match given {
        Some(v) => v,
        None => mem::try_capacity(if flat { 3 * n } else { 9 * n })?,
    };
    let nm = p.matrix.as_ref().map(normal_matrix);
    let mut index: Vec<u32> = mem::try_capacity(3 * n)?;
    let (mut nf, mut dg, mut w) = (0, 0, 0usize);
    for t in 0..n {
        let o = 9 * t;
        let a = bake_point(&p.matrix, &pos[o..o + 3], origin);
        let b = bake_point(&p.matrix, &pos[o + 3..o + 6], origin);
        let c = bake_point(&p.matrix, &pos[o + 6..o + 9], origin);
        if !(finite3(&a) && finite3(&b) && finite3(&c)) {
            nf += 1;
            continue;
        }
        if too_small(&a, &b, &c, MIN_AREA2) {
            dg += 1;
            continue;
        }
        // Triangle t goes to slot w <= t: everything it reads is read above or below before it is overwritten.
        let d = 9 * w;
        pos[d..d + 3].copy_from_slice(&a);
        pos[d + 3..d + 6].copy_from_slice(&b);
        pos[d + 6..d + 9].copy_from_slice(&c);
        if computed {
            let f = face_normals(&a, &b, &c);
            nor.extend_from_slice(if flat { &f[..3] } else { &f[..] });
        } else if flat {
            // Normal t to slot w (3w + 3 <= 9t + 3): its three corners are equal, so one is placed.
            let v = match &nm {
                Some(nm) => bake_normal(nm, &nor[o..o + 3]),
                None => [nor[o], nor[o + 1], nor[o + 2]],
            };
            nor[3 * w..3 * w + 3].copy_from_slice(&v);
        } else {
            for k in 0..3 {
                let v = match &nm {
                    Some(nm) => bake_normal(nm, &nor[o + 3 * k..o + 3 * k + 3]),
                    None => [nor[o + 3 * k], nor[o + 3 * k + 1], nor[o + 3 * k + 2]],
                };
                nor[d + 3 * k..d + 3 * k + 3].copy_from_slice(&v);
            }
        }
        let v = 3 * w as u32;
        index.extend_from_slice(&[v, v + 1, v + 2]);
        w += 1;
    }
    pos.truncate(9 * w);
    nor.truncate(if flat { 3 * w } else { 9 * w });
    l.position = pos;
    l.normal = nor;
    l.index = index;
    Ok((nf, dg))
}

/// computeVertexNormals on one non-indexed triangle: the face normal cb x ab,
/// stored as f32, then normalizeNormals, for each of its three corners.
#[inline]
fn face_normals(a: &[f32; 3], b: &[f32; 3], c: &[f32; 3]) -> [f32; 9] {
    let f = |q: &[f32; 3]| [q[0] as f64, q[1] as f64, q[2] as f64];
    let (fa, fb, fc) = (f(a), f(b), f(c));
    let cb = [fc[0] - fb[0], fc[1] - fb[1], fc[2] - fb[2]];
    let ab = [fa[0] - fb[0], fa[1] - fb[1], fa[2] - fb[2]];
    let x = [(cb[1] * ab[2] - cb[2] * ab[1]) as f32, (cb[2] * ab[0] - cb[0] * ab[2]) as f32, (cb[0] * ab[1] - cb[1] * ab[0]) as f32];
    let (x0, x1, x2) = (x[0] as f64, x[1] as f64, x[2] as f64);
    let len = (x0 * x0 + x1 * x1 + x2 * x2).sqrt();
    let len = if len == 0.0 || len.is_nan() { 1.0 } else { len };
    let s = 1.0 / len;
    let nn = [(x0 * s) as f32, (x1 * s) as f32, (x2 * s) as f32];
    [nn[0], nn[1], nn[2], nn[0], nn[1], nn[2], nn[0], nn[1], nn[2]]
}

/// Bakes a part onto the end of a layer's arrays, without its non-finite and
/// degenerate triangles, computing face normals where it has none; returns
/// (non-finite, degenerate) removed. The same numbers as bake,
/// removeNonFinite, removeDegenerate, computeVertexNormals and the merge's
/// copy, done per triangle instead of on a baked copy of the whole part.
fn append_part(l: &mut Layer, p: &Part, origin: [f64; 3]) -> Result<(usize, usize), OutOfMemory> {
    if p.index.is_some() {
        // Indexed parts (no reader makes them yet): the whole-part path.
        let mut g = bake(p, origin)?;
        let nf = remove_non_finite(&mut g)?;
        let dg = remove_degenerate(&mut g, MIN_AREA2)?;
        if g.normal.is_none() {
            compute_vertex_normals(&mut g)?;
        }
        let base = (l.position.len() / 3) as u32;
        let ix = g.index.unwrap_or_default();
        mem::grow(&mut l.position, g.position.len())?;
        mem::grow(&mut l.normal, g.position.len())?;
        mem::grow(&mut l.index, ix.len())?;
        l.position.extend_from_slice(&g.position);
        l.normal.extend_from_slice(&g.normal.unwrap_or_default());
        l.index.extend(ix.iter().map(|&i| i + base));
        return Ok((nf, dg));
    }
    let n = p.position.len() / 9;
    let flat = l.flat_normals;
    mem::grow(&mut l.position, 9 * n)?;
    mem::grow(&mut l.normal, if flat { 3 * n } else { 9 * n })?;
    mem::grow(&mut l.index, 3 * n)?;
    let given = p.normal.as_ref().filter(|nn| nn.len() == p.position.len());
    let nm = p.matrix.as_ref().map(normal_matrix);
    let (mut nf, mut dg) = (0, 0);
    for t in 0..n {
        let o = 9 * t;
        let a = bake_point(&p.matrix, &p.position[o..o + 3], origin);
        let b = bake_point(&p.matrix, &p.position[o + 3..o + 6], origin);
        let c = bake_point(&p.matrix, &p.position[o + 6..o + 9], origin);
        if !(finite3(&a) && finite3(&b) && finite3(&c)) {
            nf += 1;
            continue;
        }
        if too_small(&a, &b, &c, MIN_AREA2) {
            dg += 1;
            continue;
        }
        let v = (l.position.len() / 3) as u32;
        l.position.extend_from_slice(&a);
        l.position.extend_from_slice(&b);
        l.position.extend_from_slice(&c);
        l.index.extend_from_slice(&[v, v + 1, v + 2]);
        // A flat layer keeps one normal per triangle: its three corners are equal.
        let corners = if flat { 1 } else { 3 };
        match (given, &nm) {
            (Some(src), Some(nm)) => {
                for k in 0..corners {
                    l.normal.extend_from_slice(&bake_normal(nm, &src[o + 3 * k..o + 3 * k + 3]));
                }
            }
            (Some(src), None) => l.normal.extend_from_slice(&src[o..o + 3 * corners]),
            (None, _) => l.normal.extend_from_slice(&face_normals(&a, &b, &c)[..3 * corners]),
        }
    }
    Ok((nf, dg))
}

/// A part's geometry while it is being finished.
struct Geo {
    position: Vec<f32>,
    normal: Option<Vec<f32>>,
    index: Option<Vec<u32>>,
}

/// parts.ts bake: placement matrix and origin applied in double precision.
fn bake(p: &Part, origin: [f64; 3]) -> Result<Geo, OutOfMemory> {
    let src = &p.position;
    let mut out = mem::try_vec(src.len(), 0f32)?;
    for (o, s) in out.chunks_exact_mut(3).zip(src.chunks_exact(3)) {
        o.copy_from_slice(&bake_point(&p.matrix, s, origin));
    }
    let normal = match &p.normal {
        Some(n) if n.len() == src.len() => {
            let mut nn = mem::try_copy(n)?;
            if let Some(m) = &p.matrix {
                let nm = normal_matrix(m);
                for v in nn.chunks_exact_mut(3) {
                    let b = bake_normal(&nm, v);
                    v.copy_from_slice(&b);
                }
            }
            Some(nn)
        }
        _ => None,
    };
    let index = match &p.index {
        Some(ix) => Some(mem::try_copy(ix)?),
        None => None,
    };
    Ok(Geo { position: out, normal, index })
}

/// three.js Matrix3.getNormalMatrix(m4): inverse transpose of the upper 3x3
/// (Matrix3.setFromMatrix4, invert, transpose), column-major.
fn normal_matrix(m: &[f64; 16]) -> [f64; 9] {
    // setFromMatrix4 (row-major set): te = [m0, m1, m2, m4, m5, m6, m8, m9, m10]
    let te = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
    let (n11, n21, n31) = (te[0], te[1], te[2]);
    let (n12, n22, n32) = (te[3], te[4], te[5]);
    let (n13, n23, n33) = (te[6], te[7], te[8]);
    let t11 = n33 * n22 - n32 * n23;
    let t12 = n32 * n13 - n33 * n12;
    let t13 = n23 * n12 - n22 * n13;
    let det = n11 * t11 + n21 * t12 + n31 * t13;
    if det == 0.0 {
        return [0.0; 9];
    }
    let di = 1.0 / det;
    let mut r = [0f64; 9];
    r[0] = t11 * di;
    r[1] = (n31 * n23 - n33 * n21) * di;
    r[2] = (n32 * n21 - n31 * n22) * di;
    r[3] = t12 * di;
    r[4] = (n33 * n11 - n31 * n13) * di;
    r[5] = (n31 * n12 - n32 * n11) * di;
    r[6] = t13 * di;
    r[7] = (n21 * n13 - n23 * n11) * di;
    r[8] = (n22 * n11 - n21 * n12) * di;
    // transpose
    r.swap(1, 3);
    r.swap(2, 6);
    r.swap(5, 7);
    r
}

/// Drops the triangles marked in `bad` from non-indexed geometry (positions and normals).
fn drop_triangles(g: &mut Geo, bad: &[bool], removed: usize) -> Result<(), OutOfMemory> {
    let n = bad.len();
    let filter = |src: &Vec<f32>| -> Result<Vec<f32>, OutOfMemory> {
        let mut out = mem::try_capacity((n - removed) * 9)?;
        for i in 0..n {
            if !bad[i] {
                out.extend_from_slice(&src[i * 9..i * 9 + 9]);
            }
        }
        Ok(out)
    };
    g.position = filter(&g.position)?;
    if let Some(nn) = &g.normal {
        g.normal = Some(filter(nn)?);
    }
    Ok(())
}

/// parts.ts removeNonFinite (review S3): drops triangles with a NaN or
/// infinite corner coordinate; on indexed geometry unused corners without a
/// number are set to 0 so they cannot reach the render bounds. Returns how
/// many triangles were removed.
fn remove_non_finite(g: &mut Geo) -> Result<usize, OutOfMemory> {
    let p = &g.position;
    let bad_v = |v: usize| !(p[3 * v].is_finite() && p[3 * v + 1].is_finite() && p[3 * v + 2].is_finite());
    if let Some(ix) = &g.index {
        if p.iter().all(|v| v.is_finite()) {
            return Ok(0);
        }
        let mut keep = mem::try_capacity(ix.len())?;
        let mut removed = 0;
        for t in ix.chunks_exact(3) {
            if bad_v(t[0] as usize) || bad_v(t[1] as usize) || bad_v(t[2] as usize) {
                removed += 1;
            } else {
                keep.extend_from_slice(t);
            }
        }
        if removed > 0 {
            g.index = Some(keep);
        }
        for v in g.position.iter_mut() {
            if !v.is_finite() {
                *v = 0.0;
            }
        }
        return Ok(removed);
    }
    let n = p.len() / 9;
    let mut bad: Vec<bool> = mem::try_capacity(n)?;
    bad.extend((0..n).map(|i| bad_v(3 * i) || bad_v(3 * i + 1) || bad_v(3 * i + 2)));
    let removed = bad.iter().filter(|&&b| b).count();
    if removed > 0 {
        drop_triangles(g, &bad, removed)?;
    }
    Ok(removed)
}

/// parts.ts removeDegenerate (zero-area triangles), on indexed or
/// non-indexed geometry. Returns how many were removed.
fn remove_degenerate(g: &mut Geo, min_area2: f64) -> Result<usize, OutOfMemory> {
    let p = &g.position;
    let is_bad = |i0: usize, i1: usize, i2: usize| -> bool {
        if i0 == i1 || i1 == i2 || i0 == i2 {
            return true;
        }
        let (ax, ay, az) = (p[i0 * 3] as f64, p[i0 * 3 + 1] as f64, p[i0 * 3 + 2] as f64);
        let (ux, uy, uz) = (p[i1 * 3] as f64 - ax, p[i1 * 3 + 1] as f64 - ay, p[i1 * 3 + 2] as f64 - az);
        let (vx, vy, vz) = (p[i2 * 3] as f64 - ax, p[i2 * 3 + 1] as f64 - ay, p[i2 * 3 + 2] as f64 - az);
        let cx = uy * vz - uz * vy;
        let cy = uz * vx - ux * vz;
        let cz = ux * vy - uy * vx;
        cx * cx + cy * cy + cz * cz < min_area2
    };
    if let Some(ix) = &g.index {
        let mut keep = mem::try_capacity(ix.len())?;
        let mut removed = 0;
        for t in ix.chunks_exact(3) {
            if is_bad(t[0] as usize, t[1] as usize, t[2] as usize) {
                removed += 1;
            } else {
                keep.extend_from_slice(t);
            }
        }
        if removed > 0 {
            g.index = Some(keep);
        }
        return Ok(removed);
    }
    let n = p.len() / 9;
    let mut bad: Vec<bool> = mem::try_capacity(n)?;
    bad.extend((0..n).map(|i| is_bad(3 * i, 3 * i + 1, 3 * i + 2)));
    let removed = bad.iter().filter(|&&b| b).count();
    if removed > 0 {
        drop_triangles(g, &bad, removed)?;
    }
    Ok(removed)
}

/// three.js BufferGeometry.computeVertexNormals (non-indexed: face normals;
/// indexed: summed per vertex), then normalizeNormals.
fn compute_vertex_normals(g: &mut Geo) -> Result<(), OutOfMemory> {
    let p = &g.position;
    let mut n = mem::try_vec(p.len(), 0f32)?;
    let v = |i: usize| [p[3 * i] as f64, p[3 * i + 1] as f64, p[3 * i + 2] as f64];
    let face = |a: [f64; 3], b: [f64; 3], c: [f64; 3]| {
        let cb = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
        let ab = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
        [cb[1] * ab[2] - cb[2] * ab[1], cb[2] * ab[0] - cb[0] * ab[2], cb[0] * ab[1] - cb[1] * ab[0]]
    };
    match &g.index {
        Some(ix) => {
            for t in ix.chunks_exact(3) {
                let (a, b, c) = (t[0] as usize, t[1] as usize, t[2] as usize);
                let cb = face(v(a), v(b), v(c));
                for &k in &[a, b, c] {
                    for d in 0..3 {
                        n[3 * k + d] = (n[3 * k + d] as f64 + cb[d]) as f32;
                    }
                }
            }
        }
        None => {
            for i in (0..p.len() / 3).step_by(3) {
                let cb = face(v(i), v(i + 1), v(i + 2));
                for k in i..i + 3 {
                    n[3 * k] = cb[0] as f32;
                    n[3 * k + 1] = cb[1] as f32;
                    n[3 * k + 2] = cb[2] as f32;
                }
            }
        }
    }
    // normalizeNormals: Vector3.normalize = divideScalar(length() || 1).
    for c in n.chunks_exact_mut(3) {
        let (x, y, z) = (c[0] as f64, c[1] as f64, c[2] as f64);
        let l = (x * x + y * y + z * z).sqrt();
        // length() || 1: zero and NaN both become 1.
        let l = if l == 0.0 || l.is_nan() { 1.0 } else { l };
        let s = 1.0 / l;
        c[0] = (x * s) as f32;
        c[1] = (y * s) as f32;
        c[2] = (z * s) as f32;
    }
    g.normal = Some(n);
    Ok(())
}

fn material_key(m: &SourceMaterial) -> String {
    let num = |v: f64| if v == 0.0 { "0".to_string() } else if v.is_nan() { "NaN".into() } else { format!("{:?}", v.to_bits()) };
    format!(
        "{}|{}|{}|{}|{}|{}",
        m.color,
        num(m.opacity),
        m.roughness.map(num).unwrap_or_default(),
        m.metalness.map(num).unwrap_or_default(),
        m.name.clone().unwrap_or_default(),
        if m.glass == Some(true) { 1 } else { 0 }
    )
}

/// Rounds to f32 the way a Float32Array store does (for readers).
#[inline]
pub fn f32_of(v: f64) -> f32 {
    v as f32
}

/// `Math.round` re-export for readers.
#[inline]
pub fn js_round(v: f64) -> f64 {
    jsnum::round(v)
}
