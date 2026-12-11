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
//! models the estimate must cover the measured peak, and must not exceed it
//! by more than `MAX_OVER` (so fitting models are not refused).
//!
//! `NOOR_CALIBRATION_SCALE=10` runs ten times larger models (slow, prints a
//! table; used when the constants are recalibrated).

use noor_core::import;
use noor_core::mem;
use noor_core::progress::Progress;
use serde_json::json;
use std::fmt::Write as _;

/// Largest accepted estimate / measured peak.
const MAX_OVER: f64 = 3.0;
/// Smallest accepted estimate / measured peak for soups of loose, unconnected
/// triangles: the estimate is set for connected models (real ones), and a
/// soup that outgrows its budget is stopped by the heap check in
/// `Progress::cancelled` (tests/memory_net.rs).
const MIN_LOOSE: f64 = 0.75;

/// Families whose triangles share no corners.
fn loose(label: &str) -> bool {
    label.starts_with("separate triangles") || label.ends_with("STL") || label.starts_with("one group per triangle") || label.starts_with("material change")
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
        let min = if loose(label) { MIN_LOOSE } else { 1.0 };
        if !(min..=MAX_OVER).contains(&ratio) {
            bad.push(format!("{label}: estimate {:.1} MB, measured {:.1} MB", est.bytes as f64 / 1e6, measured as f64 / 1e6));
        }
    }
    mem::track_peak(false);
    println!("{table}");
    assert!(bad.is_empty(), "estimate out of range:\n{}\n\n{table}", bad.join("\n"));
}

