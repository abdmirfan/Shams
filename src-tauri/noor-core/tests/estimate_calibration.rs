//! The pre-import memory estimate against the heap an import really uses.
//!
//! The estimate decides, before parsing, whether a model fits the memory
//! budget (`tooBigMemory`). Too low and the import is stopped later by the
//! safety net in `Progress::cancelled`; too high and models that fit are
//! refused (Windows triage: an 11 MB OBJ with 140k groups was estimated at
//! 430 MB against a 470 MB budget, while it needs about 170 MB).
//!
//! This file is its own test binary with one test, so no other test
//! allocates while the high-water mark is measured. For each family of
//! models the estimate must cover the measured peak (never below it, soups
//! included), and must not exceed it by more than `MAX_OVER` once the model is
//! over the feature-edge limit (so fitting models are not refused). Below the
//! limit the edge tables are estimated with headroom (`MAX_OVER_EDGES`):
//! those models are small.
//!
//! `NOOR_CALIBRATION_SCALE=100` runs 2-4M triangle models (release build,
//! about a minute; over the edge limit, where `MAX_OVER` applies); the 5M to
//! 40M table in docs/native-core.md is measured with the CLI's memtrace.

use noor_core::import;
use noor_core::import::collector::EDGE_TRIANGLE_LIMIT;
use noor_core::mem;
use noor_core::progress::Progress;
use serde_json::json;
use std::fmt::Write as _;

/// Largest accepted estimate / measured peak over the feature-edge limit.
const MAX_OVER: f64 = 1.10;
/// The same for one group or material per triangle (per-object costs vary by
/// a few percent with the vector they sit in).
const MAX_OVER_GROUPS: f64 = 1.15;
/// The same under the feature-edge limit.
const MAX_OVER_EDGES: f64 = 3.0;

/// Families with an object or material per triangle.
fn group_heavy(label: &str) -> bool {
    label.starts_with("one group per triangle") || label == "empty groups" || label.starts_with("material change")
}

struct Rng(u64);
impl Rng {
    fn f(&mut self) -> f64 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (self.0 >> 11) as f64 / (1u64 << 53) as f64
    }
}

fn tri(s: &mut String, r: &mut Rng, v: usize) {
    let (x, y, z) = (r.f() * 1e3, r.f() * 1e3, r.f() * 1e3);
    let _ = write!(s, "v {x:.3} {y:.3} {z:.3}\nv {:.3} {y:.3} {z:.3}\nv {x:.3} {:.3} {z:.3}\nf {} {} {}\n", x + 1.0, y + 1.0, v + 1, v + 2, v + 3);
}

/// Unit boxes on a grid, a new object every `per_object` boxes (8 shared vertices, 12 triangles).
fn boxes(n: usize, per_object: usize, normals: bool) -> String {
    let mut s = String::new();
    let side = (n as f64).sqrt().ceil() as usize;
    if normals {
        s.push_str("vn 0 0 1\n");
    }
    for b in 0..n {
        if b % per_object == 0 {
            let _ = writeln!(s, "o box{b}");
        }
        let (x, y) = ((b % side) as f64 * 2.0, (b / side) as f64 * 2.0);
        for k in 0..8 {
            let _ = writeln!(s, "v {} {} {}", x + (k & 1) as f64, y + ((k >> 1) & 1) as f64, ((k >> 2) & 1) as f64);
        }
        let o = 8 * b + 1;
        for f in [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]] {
            if normals {
                let _ = writeln!(s, "f {}//1 {}//1 {}//1 {}//1", o + f[0], o + f[1], o + f[2], o + f[3]);
            } else {
                let _ = writeln!(s, "f {} {} {} {}", o + f[0], o + f[1], o + f[2], o + f[3]);
            }
        }
    }
    s
}

/// One welded height-field grid with a `vn` per vertex (smooth normals, review N4).
fn smooth_grid(n: usize) -> String {
    let side = ((n / 2) as f64).sqrt().ceil() as usize + 1;
    let mut s = String::from("o terrain\n");
    for j in 0..side {
        for i in 0..side {
            let (x, y) = (i as f64, j as f64);
            let z = (x * 0.3).sin() + (y * 0.2).cos();
            let (nx, ny) = (-0.3 * (x * 0.3).cos(), 0.2 * (y * 0.2).sin());
            let l = (nx * nx + ny * ny + 1.0).sqrt();
            let _ = writeln!(s, "v {x} {y} {z:.4}\nvn {:.4} {:.4} {:.4}", nx / l, ny / l, 1.0 / l);
        }
    }
    for j in 0..side - 1 {
        for i in 0..side - 1 {
            let a = j * side + i + 1;
            let (b, c, d) = (a + 1, a + side + 1, a + side);
            let _ = writeln!(s, "f {a}//{a} {b}//{b} {c}//{c} {d}//{d}");
        }
    }
    s
}

/// Boxes in one object with normals given per face as the review found them: `vn` per corner
/// from a shared table of 997 (`table`), per corner on one face in nine (`tenth`), or one
/// `vn` per face (`per_face`, flat).
fn boxes_vn(n: usize, style: &str) -> String {
    let mut s = String::from("o boxes\n");
    let side = (n as f64).sqrt().ceil() as usize;
    for k in 0..997 {
        let a = k as f64 * 0.0063;
        let _ = writeln!(s, "vn {:.4} {:.4} 0.5", a.cos(), a.sin());
    }
    let mut face = 0usize;
    for b in 0..n {
        let (x, y) = ((b % side) as f64 * 2.0, (b / side) as f64 * 2.0);
        for k in 0..8 {
            let _ = writeln!(s, "v {} {} {}", x + (k & 1) as f64, y + ((k >> 1) & 1) as f64, ((k >> 2) & 1) as f64);
        }
        let o = 8 * b + 1;
        for f in [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]] {
            face += 1;
            let c = |i: usize| o + f[i];
            match style {
                "table" => {
                    let _ = writeln!(s, "f {}//{} {}//{} {}//{} {}//{}", c(0), (face * 4) % 997 + 1, c(1), (face * 4 + 1) % 997 + 1, c(2), (face * 4 + 2) % 997 + 1, c(3), (face * 4 + 3) % 997 + 1);
                }
                "tenth" if face.is_multiple_of(9) => {
                    let _ = writeln!(s, "f {}//1 {}//2 {}//3 {}//4", c(0), c(1), c(2), c(3));
                }
                "per_face" => {
                    let k = face % 997 + 1;
                    let _ = writeln!(s, "f {}//{k} {}//{k} {}//{k} {}//{k}", c(0), c(1), c(2), c(3));
                }
                _ => {
                    let _ = writeln!(s, "f {} {} {} {}", c(0), c(1), c(2), c(3));
                }
            }
        }
    }
    s
}

/// One object whose faces start before its first `usemtl` (the loader gives them that material).
fn late_material(n: usize) -> String {
    let all = boxes(n, usize::MAX, false);
    let at = all.len() / 3;
    let cut = at + all[at..].find("\nv ").unwrap() + 1;
    format!("{}usemtl late\n{}", &all[..cut], &all[cut..])
}

fn binary_stl(n: usize) -> Vec<u8> {
    let mut r = Rng(3);
    let mut b = vec![0u8; 80];
    b.extend_from_slice(&(n as u32).to_le_bytes());
    for _ in 0..n {
        b.extend_from_slice(&[0u8; 12]);
        let (x, y, z) = (r.f() as f32 * 1e3, r.f() as f32 * 1e3, r.f() as f32 * 1e3);
        for p in [[x, y, z], [x + 1.0, y, z], [x, y + 1.0, z]] {
            for c in p {
                b.extend_from_slice(&c.to_le_bytes());
            }
        }
        b.extend_from_slice(&[0, 0]);
    }
    b
}

/// Boxes as facets (STL has no shared vertices, but the corners meet exactly).
fn welded_stl(boxes: usize) -> Vec<u8> {
    let mut b = vec![0u8; 80];
    b.extend_from_slice(&((boxes * 12) as u32).to_le_bytes());
    let side = (boxes as f64).sqrt().ceil() as usize;
    const F: [[usize; 3]; 12] = [[0, 2, 1], [1, 2, 3], [4, 5, 6], [5, 7, 6], [0, 1, 4], [1, 5, 4], [2, 6, 3], [3, 6, 7], [0, 4, 2], [2, 4, 6], [1, 3, 5], [3, 7, 5]];
    for k in 0..boxes {
        let (x, y) = ((k % side) as f32 * 2.0, (k / side) as f32 * 2.0);
        let p = |c: usize| [x + (c & 1) as f32, y + ((c >> 1) & 1) as f32, ((c >> 2) & 1) as f32];
        for f in F {
            b.extend_from_slice(&[0u8; 12]);
            for c in f {
                for v in p(c) {
                    b.extend_from_slice(&v.to_le_bytes());
                }
            }
            b.extend_from_slice(&[0, 0]);
        }
    }
    b
}

fn ascii_stl(n: usize) -> Vec<u8> {
    let mut r = Rng(4);
    let mut s = String::from("solid t\n");
    for _ in 0..n {
        let (x, y, z) = (r.f() * 1e3, r.f() * 1e3, r.f() * 1e3);
        let _ = write!(s, "facet normal 0 0 1\nouter loop\nvertex {x:.3} {y:.3} {z:.3}\nvertex {:.3} {y:.3} {z:.3}\nvertex {x:.3} {:.3} {z:.3}\nendloop\nendfacet\n", x + 1.0, y + 1.0);
    }
    s.push_str("endsolid t\n");
    s.into_bytes()
}

fn families(scale: usize) -> Vec<(&'static str, &'static str, Vec<u8>)> {
    let n = 20_000 * scale;
    let mut out = Vec::new();
    let mut r = Rng(1);
    let mut s = String::new();
    for i in 0..n {
        tri(&mut s, &mut r, 3 * i);
    }
    out.push(("separate triangles, one object", "obj", s.into_bytes()));
    let mut s = String::new();
    for i in 0..n {
        let _ = writeln!(s, "g a{i}");
        tri(&mut s, &mut r, 3 * i);
    }
    out.push(("one group per triangle", "obj", s.into_bytes()));
    let mut s = String::new();
    for i in 0..n {
        let _ = writeln!(s, "g {}{i}", "n".repeat(200));
        tri(&mut s, &mut r, 3 * i);
    }
    out.push(("one group per triangle, 200-character names", "obj", s.into_bytes()));
    let mut s = String::from("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n");
    for i in 0..n {
        let _ = writeln!(s, "g e{i}");
    }
    out.push(("empty groups", "obj", s.into_bytes()));
    let mut s = String::new();
    for i in 0..n {
        let _ = writeln!(s, "usemtl m{}", i % 50);
        tri(&mut s, &mut r, 3 * i);
    }
    out.push(("material change per triangle", "obj", s.into_bytes()));
    out.push(("boxes, object per 50", "obj", boxes(n / 6, 50, false).into_bytes()));
    out.push(("boxes, one object, normals", "obj", boxes(n / 6, usize::MAX, true).into_bytes()));
    out.push(("boxes, object per box", "obj", boxes(n / 6, 1, false).into_bytes()));
    out.push(("one smooth grid, a normal per vertex", "obj", smooth_grid(n).into_bytes()));
    out.push(("boxes, one object, shared vn table", "obj", boxes_vn(n / 6, "table").into_bytes()));
    out.push(("boxes, one object, a ninth of faces smooth", "obj", boxes_vn(n / 6, "tenth").into_bytes()));
    out.push(("boxes, one object, one vn per face", "obj", boxes_vn(n / 6, "per_face").into_bytes()));
    out.push(("boxes, one object, faces before the first material", "obj", late_material(n / 6).into_bytes()));
    out.push(("binary STL of welded boxes", "stl", welded_stl(n / 12)));
    out.push(("binary STL", "stl", binary_stl(n)));
    out.push(("ASCII STL", "stl", ascii_stl(n)));
    out
}

#[test]
fn estimate_covers_the_measured_peak_without_refusing_models_that_fit() {
    let scale = std::env::var("NOOR_CALIBRATION_SCALE").ok().and_then(|v| v.parse().ok()).unwrap_or(1usize);
    let mut table = String::from("family | file MB | estimate MB | measured MB | ratio\n");
    let mut bad = Vec::new();
    mem::track_peak(true);
    for (label, fmt, bytes) in families(scale) {
        let est = import::estimate_with(fmt, &bytes, true, None).unwrap();
        // The file is already on the heap (as an upload would be); the estimate counts it.
        let base = mem::live_bytes();
        mem::reset_peak();
        let name = format!("m.{fmt}");
        let imp = import::import_within(&name, &bytes, &[], json!({}), &Progress::new(), u64::MAX).unwrap_or_else(|e| panic!("{label}: {e:?}"));
        let measured = mem::peak_bytes() - base + bytes.len() as u64;
        drop(imp);
        let ratio = est.bytes as f64 / measured as f64;
        let _ = writeln!(table, "{label} | {:.1} | {:.1} | {:.1} | {ratio:.2}", bytes.len() as f64 / 1e6, est.bytes as f64 / 1e6, measured as f64 / 1e6);
        let max = if est.triangles <= EDGE_TRIANGLE_LIMIT as u64 { MAX_OVER_EDGES } else if group_heavy(label) { MAX_OVER_GROUPS } else { MAX_OVER };
        if !(1.0..=max).contains(&ratio) {
            bad.push(format!("{label}: estimate {:.1} MB, measured {:.1} MB", est.bytes as f64 / 1e6, measured as f64 / 1e6));
        }
    }
    mem::track_peak(false);
    println!("{table}");
    assert!(bad.is_empty(), "estimate out of range:\n{}\n\n{table}", bad.join("\n"));
}

