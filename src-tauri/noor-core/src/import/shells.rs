//! Closed-solid count for the import report: the port of src/import/shells.ts
//! (review IMP-13). An object is closed when every edge between two of its
//! corners is used by an even number of its triangles; corners are the same
//! point when their 32-bit coordinates are equal (-0 read as +0).

use super::types::Layer;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

/// shells.ts SHELL_CHECK_LIMIT.
pub const SHELL_CHECK_LIMIT: usize = 2_000_000;

/// shells.ts rangesClosed.
pub fn ranges_closed(position: &[f32], index: &[u32], ranges: &[(u32, u32)]) -> bool {
    let corners: usize = ranges.iter().map(|r| r.1 as usize).sum();
    if corners < 3 {
        return false;
    }
    let mut points: HashMap<[u32; 3], usize> = HashMap::with_capacity(corners);
    let mut point_of = |v: u32| -> usize {
        let v = v as usize * 3;
        let key = [(position[v] + 0.0).to_bits(), (position[v + 1] + 0.0).to_bits(), (position[v + 2] + 0.0).to_bits()];
        let n = points.len();
        *points.entry(key).or_insert(n)
    };
    let mut odd: HashSet<u64> = HashSet::new();
    let mut edge = |p: usize, q: usize| {
        if p == q {
            return;
        }
        let k = if p < q { p as u64 * corners as u64 + q as u64 } else { q as u64 * corners as u64 + p as u64 };
        if !odd.remove(&k) {
            odd.insert(k);
        }
    };
    for &(start, count) in ranges {
        let (start, end) = (start as usize, start as usize + count as usize);
        let mut c = start;
        while c + 2 < end {
            let (p0, p1, p2) = (point_of(index[c]), point_of(index[c + 1]), point_of(index[c + 2]));
            edge(p0, p1);
            edge(p1, p2);
            edge(p2, p0);
            c += 3;
        }
    }
    odd.is_empty()
}

/// shells.ts shellCounts, as the report's `shells` JSON; None over SHELL_CHECK_LIMIT.
pub fn shell_counts(layers: &[Layer]) -> Option<Value> {
    let tris: usize = layers.iter().map(|l| l.index.len() / 3).sum();
    if tris > SHELL_CHECK_LIMIT {
        return None;
    }
    let (mut closed, mut open) = (0u64, 0u64);
    let mut by_layer = Map::new();
    for l in layers {
        let objects: Vec<Vec<(u32, u32)>> = match &l.parts {
            Some((starts, counts)) => starts.iter().zip(counts).map(|(&s, &c)| vec![(s, c)]).collect(),
            None => {
                let mut order: Vec<&str> = Vec::new();
                let mut by_id: HashMap<&str, Vec<(u32, u32)>> = HashMap::new();
                for o in &l.objects {
                    by_id.entry(o.id.as_str()).or_insert_with(|| {
                        order.push(o.id.as_str());
                        Vec::new()
                    }).push((o.start, o.count));
                }
                order.iter().map(|id| by_id.remove(id).unwrap_or_default()).collect()
            }
        };
        for ranges in &objects {
            if ranges_closed(&l.position, &l.index, ranges) {
                closed += 1;
            } else {
                open += 1;
                let n = by_layer.get(&l.name).and_then(|v| v.as_u64()).unwrap_or(0);
                by_layer.insert(l.name.clone(), json!(n + 1));
            }
        }
    }
    Some(json!({ "closed": closed, "open": open, "openByLayer": by_layer }))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A unit cube (12 triangles, unindexed corners) minus the triangles listed in `drop`.
    fn cube(drop: &[usize]) -> (Vec<f32>, Vec<u32>) {
        let v = [[0., 0., 0.], [1., 0., 0.], [1., 1., 0.], [0., 1., 0.], [0., 0., 1.], [1., 0., 1.], [1., 1., 1.], [0., 1., 1.]];
        let f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
        let mut pos = Vec::new();
        for (t, tri) in f.iter().enumerate() {
            if drop.contains(&t) {
                continue;
            }
            for &k in tri {
                let p: [f32; 3] = v[k];
                pos.extend_from_slice(&p);
            }
        }
        let index = (0..(pos.len() / 3) as u32).collect();
        (pos, index)
    }

    #[test]
    fn closed_and_open_cubes() {
        let (p, i) = cube(&[]);
        assert!(ranges_closed(&p, &i, &[(0, 36)]));
        let (p, i) = cube(&[3]);
        assert!(!ranges_closed(&p, &i, &[(0, 33)]));
        // The closed cube in two ranges (two materials of one object) is still closed.
        let (p, i) = cube(&[]);
        assert!(ranges_closed(&p, &i, &[(0, 18), (18, 18)]));
        assert!(!ranges_closed(&p, &i, &[(0, 18)]));
    }
}
