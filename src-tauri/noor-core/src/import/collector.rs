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
        if p.material.glass.is_none() && is_glass_material(&p.material, if self.glass_by_layer_name { Some(&p.layer) } else { None }) {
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
    pub fn finish(mut self, progress: &Progress) -> Result<CollectResult, ImportFail> {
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
        let mut by_layer: Vec<(String, Vec<Baked>)> = self.layer_order.iter().map(|l| (l.clone(), Vec::new())).collect();
        let layer_pos: HashMap<String, usize> = self.layer_order.iter().enumerate().map(|(i, l)| (l.clone(), i)).collect();
        let mut axis_area = [0f64; 3];
        // (layer, slot) of each kept part in part order: the unit guess samples in
        // that order, as TS parts.ts `baked` does (not layer by layer).
        let mut baked_order: Vec<(usize, usize)> = Vec::new();
        let total = self.parts.len();
        progress.stage("mesh", total as u64);
        let parts = std::mem::take(&mut self.parts);
        for (i, p) in parts.into_iter().enumerate() {
            if progress.cancelled() {
                return Err(ImportFail::aborted());
            }
            let mut g = bake(&p, origin)?;
            non_finite += remove_non_finite(&mut g)?;
            degenerate += remove_degenerate(&mut g, 1e-20)? + p.skipped;
            let empty = match &g.index {
                Some(ix) => ix.is_empty(),
                None => g.position.is_empty(),
            };
            if empty {
                continue;
            }
            if g.normal.is_none() {
                compute_vertex_normals(&mut g)?;
            }
            let index = match g.index.take() {
                Some(ix) => ix,
                None => {
                    let mut ix = mem::try_capacity(g.position.len() / 3)?;
                    ix.extend(0..(g.position.len() / 3) as u32);
                    ix
                }
            };
            units::add_axis_areas(&g.position, &index, &mut axis_area);
            let li = layer_pos[&p.layer];
            mem::grow(&mut by_layer[li].1, 1)?;
            mem::grow(&mut baked_order, 1)?;
            baked_order.push((li, by_layer[li].1.len()));
            by_layer[li].1.push(Baked { position: g.position, normal: g.normal.unwrap_or_default(), index, part: PartMeta { object_id: p.object_id, name: p.name, material: p.material } });
            if i % 256 == 0 {
                progress.set_done(i as u64);
            }
        }
        let feature = units::feature_size(baked_order.iter().map(|&(li, k)| {
            let b = &by_layer[li].1[k];
            (&b.position[..], &b.index[..])
        }));
        drop(baked_order);
        let triangles: usize = by_layer.iter().map(|(_, l)| l.iter().map(|b| b.index.len() / 3).sum::<usize>()).sum();
        let edges_off = triangles > EDGE_TRIANGLE_LIMIT;
        progress.stage("edges", by_layer.len() as u64);
        let mut layers = Vec::new();
        for (li, (name, list)) in by_layer.into_iter().enumerate() {
            if progress.cancelled() {
                return Err(ImportFail::aborted());
            }
            if !list.is_empty() {
                layers.push(merge_layer(name, list, !edges_off, progress)?);
            }
            progress.set_done(li as u64 + 1);
        }
        Ok(CollectResult { layers, origin, size, feature, axis_area, triangles, degenerate, non_finite, edges_off })
    }
}

struct PartMeta {
    object_id: String,
    name: Option<String>,
    material: SourceMaterial,
}

struct Baked {
    position: Vec<f32>,
    normal: Vec<f32>,
    index: Vec<u32>,
    part: PartMeta,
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
    let [ox, oy, oz] = origin;
    match &p.matrix {
        Some(m) => {
            for (o, s) in out.chunks_exact_mut(3).zip(src.chunks_exact(3)) {
                let (x, y, z) = (s[0] as f64, s[1] as f64, s[2] as f64);
                o[0] = (m[0] * x + m[4] * y + m[8] * z + m[12] - ox) as f32;
                o[1] = (m[1] * x + m[5] * y + m[9] * z + m[13] - oy) as f32;
                o[2] = (m[2] * x + m[6] * y + m[10] * z + m[14] - oz) as f32;
            }
        }
        None => {
            for (o, s) in out.chunks_exact_mut(3).zip(src.chunks_exact(3)) {
                o[0] = (s[0] as f64 - ox) as f32;
                o[1] = (s[1] as f64 - oy) as f32;
                o[2] = (s[2] as f64 - oz) as f32;
            }
        }
    }
    let normal = match &p.normal {
        Some(n) if n.len() == src.len() => {
            let mut nn = mem::try_copy(n)?;
            if let Some(m) = &p.matrix {
                let nm = normal_matrix(m);
                for v in nn.chunks_exact_mut(3) {
                    // Vector3.applyMatrix3(nm).normalize(), stored as f32.
                    let (x, y, z) = (v[0] as f64, v[1] as f64, v[2] as f64);
                    let ax = nm[0] * x + nm[3] * y + nm[6] * z;
                    let ay = nm[1] * x + nm[4] * y + nm[7] * z;
                    let az = nm[2] * x + nm[5] * y + nm[8] * z;
                    let l = (ax * ax + ay * ay + az * az).sqrt();
                    // length() || 1: zero and NaN both become 1.
                    let l = if l == 0.0 || l.is_nan() { 1.0 } else { l };
                    let s = 1.0 / l;
                    v[0] = (ax * s) as f32;
                    v[1] = (ay * s) as f32;
                    v[2] = (az * s) as f32;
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

/// parts.ts mergeLayer: one geometry per layer, ordered by material.
fn merge_layer(name: String, list: Vec<Baked>, with_edges: bool, progress: &Progress) -> Result<Layer, ImportFail> {
    let mut materials: Vec<SourceMaterial> = Vec::new();
    let mut mat_index: HashMap<String, u32> = HashMap::new();
    let mut items: Vec<(u32, usize, Baked)> = list
        .into_iter()
        .enumerate()
        .map(|(order, b)| {
            let key = material_key(&b.part.material);
            let mi = *mat_index.entry(key).or_insert_with(|| {
                materials.push(b.part.material.clone());
                (materials.len() - 1) as u32
            });
            (mi, order, b)
        })
        .collect();
    items.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)));
    let nv: usize = items.iter().map(|i| i.2.position.len()).sum();
    let ni: usize = items.iter().map(|i| i.2.index.len()).sum();
    let mut position = mem::try_capacity(nv)?;
    let mut normal = mem::try_capacity(nv)?;
    let mut index = mem::try_capacity(ni)?;
    let mut objects = mem::try_capacity(items.len())?;
    let mut groups: Vec<Group> = Vec::new();
    let mut start = 0u32;
    for (mi, _, b) in items {
        let base = (position.len() / 3) as u32;
        position.extend_from_slice(&b.position);
        normal.extend_from_slice(&b.normal);
        index.extend(b.index.iter().map(|&i| i + base));
        let count = b.index.len() as u32;
        objects.push(ObjectRange { id: b.part.object_id, name: b.part.name.unwrap_or_default(), start, count });
        match groups.last_mut() {
            Some(g) if g.material_index == mi => g.count += count,
            _ => groups.push(Group { start, count, material_index: mi }),
        }
        start += count;
    }
    let edges = if with_edges { Some(edges_geometry(&position, &index, progress).ok_or_else(ImportFail::aborted)?) } else { None };
    Ok(Layer { name, position, normal, index, groups, materials, objects, edges, pieces: false, bvh: None })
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
