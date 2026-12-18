//! Unit guess and up-axis detection (src/import/units.ts), unchanged rules.

use crate::jsnum;

const COS10: f64 = 0.984807753012208; // Math.cos(10 * Math.PI / 180) in V8

/// units.ts addAxisAreas: area of triangles facing within ~10 degrees of each axis.
pub fn add_axis_areas(pos: &[f32], index: &[u32], acc: &mut [f64; 3]) {
    for t in index.chunks_exact(3) {
        let (a, b, c) = (3 * t[0] as usize, 3 * t[1] as usize, 3 * t[2] as usize);
        let (ux, uy, uz) = (pos[b] as f64 - pos[a] as f64, pos[b + 1] as f64 - pos[a + 1] as f64, pos[b + 2] as f64 - pos[a + 2] as f64);
        let (vx, vy, vz) = (pos[c] as f64 - pos[a] as f64, pos[c + 1] as f64 - pos[a + 1] as f64, pos[c + 2] as f64 - pos[a + 2] as f64);
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        let len = jsnum::hypot3(nx, ny, nz);
        if !(len > 0.0) {
            continue;
        }
        let area = len / 2.0;
        if nx.abs() >= COS10 * len {
            acc[0] += area;
        } else if ny.abs() >= COS10 * len {
            acc[1] += area;
        } else if nz.abs() >= COS10 * len {
            acc[2] += area;
        }
    }
}

/// units.ts featureSize: 10th percentile of non-zero edge lengths, sampled from ~60k triangles.
pub fn feature_size<'a>(list: impl Iterator<Item = (&'a [f32], &'a [u32])> + Clone) -> f64 {
    let total: usize = list.clone().map(|(_, ix)| ix.len() / 3).sum();
    let step = (total / 60_000).max(1);
    let mut lens: Vec<f64> = Vec::new();
    let mut k = 0usize;
    for (pos, index) in list {
        for t in index.chunks_exact(3) {
            if !k.is_multiple_of(step) {
                k += 1;
                continue;
            }
            k += 1;
            for e in 0..3 {
                let a = 3 * t[e] as usize;
                let b = 3 * t[(e + 1) % 3] as usize;
                let d = jsnum::hypot3(pos[a] as f64 - pos[b] as f64, pos[a + 1] as f64 - pos[b + 1] as f64, pos[a + 2] as f64 - pos[b + 2] as f64);
                if d > 0.0 {
                    lens.push(d);
                }
            }
        }
    }
    if lens.is_empty() {
        return 0.0;
    }
    lens.sort_by(|a, b| a.partial_cmp(b).unwrap());
    lens[(lens.len() as f64 * 0.1).floor() as usize]
}

/// units.ts AXIS_SIZE_RATIO.
pub const AXIS_SIZE_RATIO: f64 = 1.5;

/// units.ts detectUpAxis. Returns (up, ambiguous, by_size): too close to call by
/// area, a model clearly lower along one candidate axis (`size`, file axes)
/// stands on it (review IMP-5).
pub fn detect_up_axis(areas: [f64; 3], fallback: &'static str, size: [f64; 3]) -> (&'static str, bool, bool) {
    let [ax, ay, az] = areas;
    let total = ax + ay + az;
    if total > 0.0 {
        let eps = total * 1e-6;
        let score = |a: f64| ((a + eps) / (ax + eps)).ln().abs();
        let (sy, sz) = (score(ay), score(az));
        if (sy - sz).abs() >= 0.3 {
            return (if sy > sz { "y" } else { "z" }, false, false);
        }
    }
    let (hy, hz) = (size[1], size[2]);
    if hy > 0.0 && hz > 0.0 && hy.max(hz) >= AXIS_SIZE_RATIO * hy.min(hz) {
        return (if hy < hz { "y" } else { "z" }, true, true);
    }
    (fallback, true, false)
}

fn unit_scale(u: &str) -> f64 {
    match u {
        "mm" => 0.001,
        "cm" => 0.01,
        "in" => 0.0254,
        "ft" => 0.3048,
        _ => 1.0,
    }
}

/// units.ts guessUnitsFromStats.
pub fn guess_units(size: [f64; 3], up: &str, feature: f64) -> &'static str {
    const ORDER: [&str; 3] = ["m", "mm", "cm"];
    let height = if up == "y" { size[1] } else { size[2] };
    let plan = if up == "y" { js_max(size[0], size[2]) } else { js_max(size[0], size[1]) };
    if !(height > 0.0) && !(plan > 0.0) {
        return "m";
    }
    let plan_ok = |u: &str| {
        let p = plan * unit_scale(u);
        (1.0..=20_000.0).contains(&p)
    };
    let mut cands: Vec<&'static str> = ORDER
        .iter()
        .copied()
        .filter(|u| {
            let h = height * unit_scale(u);
            (2.0..=600.0).contains(&h) && plan_ok(u)
        })
        .collect();
    if cands.is_empty() {
        cands = ORDER.iter().copied().filter(|u| height * unit_scale(u) <= 600.0 && plan_ok(u)).collect();
        if cands.is_empty() {
            return if plan * unit_scale("mm") <= 20_000.0 { "mm" } else { "m" };
        }
        return cands[0];
    }
    if cands.len() == 1 || !(feature > 0.0) {
        return cands[0];
    }
    // Between mm and cm: mm unless the features read as 10-50 cm in cm (units.ts CM_BOX_FEATURE).
    if cands.contains(&"mm") && cands.contains(&"cm") {
        let f = feature * unit_scale("cm");
        return if (0.1..=0.5).contains(&f) { "cm" } else { "mm" };
    }
    let mut best = cands[0];
    let mut best_score = f64::INFINITY;
    for u in cands {
        let score = (feature * unit_scale(u) / 0.15).ln().abs();
        if score < best_score - 1e-9 {
            best = u;
            best_score = score;
        }
    }
    best
}

/// `Math.max(a, b)` (NaN wins).
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a > b {
        a
    } else {
        b
    }
}
