//! The run-time heap check stops an import the estimate let in but that
//! outgrows its budget (M2.8). The estimate tells soups from meshes by
//! sampling an STL (mod.rs stl_sample), so the test model fools the sample: welded where it is
//! sampled, loose everywhere else. Its own test binary, so the calibration's
//! high-water mark is not disturbed.

use noor_core::import;
use noor_core::progress::Progress;
use serde_json::json;

struct Rng(u64);
impl Rng {
    fn f(&mut self) -> f64 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (self.0 >> 11) as f64 / (1u64 << 53) as f64
    }
}

/// Where mod.rs stl_sample samples a binary STL of `n` facets.
fn sampled(t: usize, n: usize) -> bool {
    let (per, k) = (import::SAMPLE_WINDOW, import::SAMPLE_WINDOWS);
    (0..k).any(|w| {
        let first = (n - per) * w / (k - 1);
        (first..first + per).contains(&t)
    })
}

fn binary_stl(n: usize, fool: bool) -> Vec<u8> {
    let mut r = Rng(3);
    let mut b = vec![0u8; 80];
    b.extend_from_slice(&(n as u32).to_le_bytes());
    for t in 0..n {
        b.extend_from_slice(&[0u8; 12]);
        let (x, y, z) = (r.f() as f32 * 1e3, r.f() as f32 * 1e3, r.f() as f32 * 1e3);
        // In the sample: strips of triangles sharing an edge with the previous one (a mesh).
        let p = if fool && sampled(t, n) {
            let (i, k) = ((t / 2) as f32, (t % 2) as f32);
            [[i, k, 0.0], [i + 1.0, 0.0, 0.0], [i + k, 1.0, 0.0]]
        } else {
            [[x, y, z], [x + 1.0, y, z], [x, y + 1.0, z]]
        };
        for p in p {
            for c in p {
                b.extend_from_slice(&c.to_le_bytes());
            }
        }
        b.extend_from_slice(&[0, 0]);
    }
    b
}

/// A soup the estimate takes for a mesh, and so lets in, but that needs more
/// than its budget is stopped with `tooBigMemory` by the run-time heap check,
/// never a crash.
#[test]
fn a_soup_over_its_budget_is_stopped_not_crashed() {
    // Over the feature-edge limit, so the estimate is the post-parse one alone.
    let n = 1_600_000;
    let bytes = binary_stl(n, true);
    let est = import::estimate_with("stl", &bytes, true, None).unwrap();
    let soup = import::estimate_with("stl", &binary_stl(n, false), true, None).unwrap();
    assert!(est.bytes < soup.bytes - soup.bytes / 8, "the sample was not fooled: {} against {} for a soup", est.bytes, soup.bytes);
    // Just above the estimate, below what a soup of loose triangles needs.
    let budget = est.bytes + est.bytes / 20;
    match import::import_within("soup.stl", &bytes, &[], json!({}), &Progress::new(), budget) {
        Err(e) => assert_eq!(e.code, "tooBigMemory", "{e:?}"),
        Ok(_) => panic!("a soup needing more than {budget} bytes was not stopped (estimate {})", est.bytes),
    }
}
