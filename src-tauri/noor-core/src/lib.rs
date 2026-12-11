//! Noor native geometry core (stage N1, docs/native-core.md).
//!
//! Heavy geometry work moved out of the WebView's JavaScript heap into
//! multi-threaded Rust: BVH building (bvh.rs), ray casting for sun hours and
//! radiation visibility (ray.rs), and model import (import/). The
//! TypeScript implementations in src/ stay the reference: every function
//! here names the TS function it mirrors, and tests compare the two.
//!
//! No Tauri types here: the app's commands (src-tauri/src/core.rs) and the
//! test CLI (src/bin/noor-core-cli.rs) are thin layers over this crate.

// Style lints left on purpose (review N9): the code mirrors the TS sources it
// must match bit for bit. Negated comparisons and hand-written clamps keep
// JavaScript's NaN behaviour (`!(a < b)` is not `a >= b` for NaN, and
// `x.clamp()` panics or differs on NaN where Math.max/min do not); index loops
// follow the TS loops line by line; long argument lists are the TS signatures.
#![allow(
    clippy::neg_cmp_op_on_partial_ord,
    clippy::manual_clamp,
    clippy::manual_range_contains,
    clippy::needless_range_loop,
    clippy::too_many_arguments,
    clippy::type_complexity
)]

pub mod bigalloc;
pub mod bvh;
pub mod import;
pub mod gen;
pub mod jsnum;
pub mod mem;
pub mod modelfile;
pub mod ops;
pub mod progress;
pub mod projectfile;
pub mod ray;
pub mod wire;

/// Thread pool for core jobs: every logical core but one (the WebView's UI
/// and GPU threads keep a core), at least one. `NOOR_CORE_THREADS` overrides,
/// clamped to twice the logical cores (review N7: a huge value must not stop
/// the app at the first core call).
pub fn pool() -> &'static rayon::ThreadPool {
    use std::sync::OnceLock;
    static POOL: OnceLock<rayon::ThreadPool> = OnceLock::new();
    POOL.get_or_init(|| {
        let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
        let n = std::env::var("NOOR_CORE_THREADS")
            .ok()
            .and_then(|v| v.trim().parse::<usize>().ok())
            .map(|n| n.clamp(1, cores * 2))
            .unwrap_or_else(|| cores.saturating_sub(1).max(1));
        let build = |n: usize| rayon::ThreadPoolBuilder::new().num_threads(n).thread_name(|i| format!("noor-core-{i}")).build();
        // If the system refuses that many threads, one is enough to keep working.
        build(n).or_else(|_| build(1)).expect("rayon pool")
    })
}
