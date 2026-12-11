//! Feature edges of a merged layer: three.js `EdgesGeometry(geometry, 30)`
//! (r187), ported step for step so the segments and their order are the
//! same: vertices hashed at 4 decimals, an edge drawn when the faces on its
//! two sides meet at more than 30 degrees, unmatched (boundary) edges added
//! at the end in first-seen order.
//!
//! Memory: vertex hashes are interned to u32 ids and an edge key is two ids
//! in a u64, instead of three.js's string keys.

use crate::jsnum;
use std::collections::HashMap;

/// `Math.cos(THREE.MathUtils.DEG2RAD * 30)` as V8 computes it.
const THRESHOLD_DOT_30: f64 = 0.8660254037844387;

/// An unmatched edge slot: `3 * triangle + corner` of the half-edge that
/// opened it (its two index entries and, recomputed with `tri_normal` on the
/// same corners, its face normal), or `MATCHED` once its sibling was found
/// (three.js sets `edgeData[hash] = null`). 4 bytes instead of the 40 of an
/// `Option<{index0, index1, normal}>`, with identical results.
const MATCHED: u32 = u32::MAX;

/// Hash of one coordinate: `${Math.round(v * 1e4)}` (-0 prints as 0; NaN and
/// infinities get their own keys).
#[inline]
fn coord_key(v: f64) -> i64 {
    let r = jsnum::round(v * 1e4);
    if r.is_nan() {
        i64::MIN
    } else if r == f64::INFINITY {
        i64::MAX
    } else if r == f64::NEG_INFINITY {
        i64::MIN + 1
    } else {
        jsnum::int_key(r)
    }
}

/// three.js Triangle.getNormal on f32 corners widened to f64.
#[inline]
fn tri_normal(a: [f64; 3], b: [f64; 3], c: [f64; 3]) -> [f64; 3] {
    // target = c - b; v0 = a - b; target.cross(v0)
    let t = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
    let v = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    let x = t[1] * v[2] - t[2] * v[1];
    let y = t[2] * v[0] - t[0] * v[2];
    let z = t[0] * v[1] - t[1] * v[0];
    let l2 = x * x + y * y + z * z;
    if l2 > 0.0 {
        let s = 1.0 / l2.sqrt();
        [x * s, y * s, z * s]
    } else {
        [0.0, 0.0, 0.0]
    }
}

/// Edge segments (pairs of points, xyz) of an indexed triangle mesh; None when
/// `progress` is cancelled (checked every 64k triangles, review S1).
pub fn edges_geometry(position: &[f32], index: &[u32], progress: &crate::progress::Progress) -> Option<Vec<f32>> {
    let threshold = THRESHOLD_DOT_30;
    // The hash tables grow as needed: sizing them for the worst case (one vertex
    // and one edge per index entry) would cost 2-4x on ordinary meshes, whose
    // triangles share vertices and edges.
    debug_assert!(index.len() < MATCHED as usize, "slot ids are u32 (edges stop at EDGE_TRIANGLE_LIMIT)");
    let mut vert_ids: HashMap<(i64, i64, i64), u32> = HashMap::new();
    let mut slot_of: HashMap<u64, u32> = HashMap::new();
    let mut slots: Vec<u32> = Vec::new();
    let mut out: Vec<f32> = Vec::new();
    let p = |i: u32| -> [f64; 3] {
        let o = 3 * i as usize;
        [position[o] as f64, position[o + 1] as f64, position[o + 2] as f64]
    };
    let corner = |slot: u32, k: usize| -> u32 {
        let (t, j) = (slot as usize / 3, slot as usize % 3);
        index[3 * t + (j + k) % 3]
    };
    let face_normal = |slot: u32| -> [f64; 3] {
        let t = 3 * (slot as usize / 3);
        tri_normal(p(index[t]), p(index[t + 1]), p(index[t + 2]))
    };
    for (t, tri) in index.chunks_exact(3).enumerate() {
        if t & 0xFFFF == 0xFFFF && progress.cancelled() {
            return None;
        }
        let idx = [tri[0], tri[1], tri[2]];
        let v = [p(idx[0]), p(idx[1]), p(idx[2])];
        let normal = tri_normal(v[0], v[1], v[2]);
        let mut h = [0u32; 3];
        for k in 0..3 {
            let key = (coord_key(v[k][0] * 1.0), coord_key(v[k][1]), coord_key(v[k][2]));
            let next = vert_ids.len() as u32;
            h[k] = *vert_ids.entry(key).or_insert(next);
        }
        if h[0] == h[1] || h[1] == h[2] || h[2] == h[0] {
            continue;
        }
        for j in 0..3 {
            let jn = (j + 1) % 3;
            let hash = ((h[j] as u64) << 32) | h[jn] as u64;
            let rev = ((h[jn] as u64) << 32) | h[j] as u64;
            match slot_of.get(&rev).copied() {
                Some(s) if slots[s as usize] != MATCHED => {
                    let sib = face_normal(slots[s as usize]);
                    let d = normal[0] * sib[0] + normal[1] * sib[1] + normal[2] * sib[2];
                    if d <= threshold {
                        let (a, b) = (v[j], v[jn]);
                        out.extend_from_slice(&[a[0] as f32, a[1] as f32, a[2] as f32, b[0] as f32, b[1] as f32, b[2] as f32]);
                    }
                    slots[s as usize] = MATCHED;
                }
                // Not found, or found but already matched (edgeData.get(reverseHash) is
                // null: JS sets it to null again and falls through to adding `hash`).
                _ => {
                    if let std::collections::hash_map::Entry::Vacant(e) = slot_of.entry(hash) {
                        e.insert(slots.len() as u32);
                        slots.push((3 * t + j) as u32);
                    }
                }
            }
        }
    }
    drop(slot_of);
    drop(vert_ids);
    let open = slots.iter().filter(|&&s| s != MATCHED).count();
    out.reserve_exact(6 * open);
    for &s in slots.iter().filter(|&&s| s != MATCHED) {
        let (a, b) = (p(corner(s, 0)), p(corner(s, 1)));
        out.extend_from_slice(&[a[0] as f32, a[1] as f32, a[2] as f32, b[0] as f32, b[1] as f32, b[2] as f32]);
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    #[derive(Clone, Copy)]
    struct EdgeData {
        index0: u32,
        index1: u32,
        normal: [f64; 3],
    }

    /// The implementation before the 4-byte slots (kept as the oracle).
    fn edges_geometry_legacy(position: &[f32], index: &[u32], progress: &crate::progress::Progress) -> Option<Vec<f32>> {
        let threshold = THRESHOLD_DOT_30;
        let mut vert_ids: HashMap<(i64, i64, i64), u32> = HashMap::new();
        let mut slot_of: HashMap<u64, u32> = HashMap::new();
        let mut slots: Vec<Option<EdgeData>> = Vec::new();
        let mut out: Vec<f32> = Vec::new();
        let p = |i: u32| -> [f64; 3] {
            let o = 3 * i as usize;
            [position[o] as f64, position[o + 1] as f64, position[o + 2] as f64]
        };
        for (t, tri) in index.chunks_exact(3).enumerate() {
            if t & 0xFFFF == 0xFFFF && progress.cancelled() {
                return None;
            }
            let idx = [tri[0], tri[1], tri[2]];
            let v = [p(idx[0]), p(idx[1]), p(idx[2])];
            let normal = tri_normal(v[0], v[1], v[2]);
            let mut h = [0u32; 3];
            for k in 0..3 {
                let key = (coord_key(v[k][0] * 1.0), coord_key(v[k][1]), coord_key(v[k][2]));
                let next = vert_ids.len() as u32;
                h[k] = *vert_ids.entry(key).or_insert(next);
            }
            if h[0] == h[1] || h[1] == h[2] || h[2] == h[0] {
                continue;
            }
            for j in 0..3 {
                let jn = (j + 1) % 3;
                let hash = ((h[j] as u64) << 32) | h[jn] as u64;
                let rev = ((h[jn] as u64) << 32) | h[j] as u64;
                match slot_of.get(&rev).copied() {
                    Some(s) if slots[s as usize].is_some() => {
                        let sib = slots[s as usize].unwrap();
                        let d = normal[0] * sib.normal[0] + normal[1] * sib.normal[1] + normal[2] * sib.normal[2];
                        if d <= threshold {
                            let (a, b) = (v[j], v[jn]);
                            out.extend_from_slice(&[a[0] as f32, a[1] as f32, a[2] as f32, b[0] as f32, b[1] as f32, b[2] as f32]);
                        }
                        slots[s as usize] = None;
                    }
                    Some(s) => {
                        // edgeData.get(reverseHash) is null (already matched): JS still sets it to null again.
                        let _ = s;
                        if let std::collections::hash_map::Entry::Vacant(v) = slot_of.entry(hash) {
                            v.insert(slots.len() as u32);
                            slots.push(Some(EdgeData { index0: idx[j], index1: idx[jn], normal }));
                        }
                    }
                    None => {
                        if let std::collections::hash_map::Entry::Vacant(v) = slot_of.entry(hash) {
                            v.insert(slots.len() as u32);
                            slots.push(Some(EdgeData { index0: idx[j], index1: idx[jn], normal }));
                        }
                    }
                }
            }
        }
        for e in slots.iter().flatten() {
            let (a, b) = (p(e.index0), p(e.index1));
            out.extend_from_slice(&[a[0] as f32, a[1] as f32, a[2] as f32, b[0] as f32, b[1] as f32, b[2] as f32]);
        }
        Some(out)
    }

    /// Random meshes on a small lattice, so vertices, edges and whole triangles
    /// repeat in both directions (non-manifold, flipped, degenerate, duplicate).
    #[test]
    fn slots_match_the_previous_implementation() {
        let mut seed = 99u64;
        let mut rnd = |m: u64| {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (seed >> 33) % m
        };
        let progress = crate::progress::Progress::new();
        for case in 0..3000 {
            let nv = 3 + rnd(40) as usize;
            let lattice = 1 + rnd(4);
            let position: Vec<f32> = (0..3 * nv).map(|_| rnd(lattice + 1) as f32 * 0.5 + if case % 2 == 0 { 0.0 } else { 0.00003 }).collect();
            let nt = rnd(60) as usize;
            let index: Vec<u32> = (0..3 * nt).map(|_| rnd(nv as u64) as u32).collect();
            let a = edges_geometry(&position, &index, &progress).unwrap();
            let b = edges_geometry_legacy(&position, &index, &progress).unwrap();
            assert_eq!(a.iter().map(|f| f.to_bits()).collect::<Vec<_>>(), b.iter().map(|f| f.to_bits()).collect::<Vec<_>>(), "case {case}");
        }
    }
}
