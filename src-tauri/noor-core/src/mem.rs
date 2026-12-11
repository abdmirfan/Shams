//! Memory: the import budget and fallible allocation (review B1).
//!
//! Rust's allocation failure handler aborts the whole process, whatever the
//! panic strategy, and the core runs inside the app. So every buffer that
//! grows with the model is reserved with `try_reserve`, and an import whose
//! estimated peak does not fit the budget is refused before parsing, with a
//! message the UI translates (`tooBigMemory`).

/// A buffer could not be reserved.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct OutOfMemory;

/// `vec![v; n]` that reports failure instead of aborting.
pub fn try_vec<T: Clone>(n: usize, v: T) -> Result<Vec<T>, OutOfMemory> {
    let mut out = Vec::new();
    out.try_reserve_exact(n).map_err(|_| OutOfMemory)?;
    out.resize(n, v);
    Ok(out)
}

/// `Vec::with_capacity(n)` that reports failure instead of aborting.
pub fn try_capacity<T>(n: usize) -> Result<Vec<T>, OutOfMemory> {
    let mut out = Vec::new();
    out.try_reserve_exact(n).map_err(|_| OutOfMemory)?;
    Ok(out)
}

/// Room for `extra` more elements, fallibly. `try_reserve` already grows
/// amortised (at least doubling, as `push` does), so small vectors stay small:
/// no fixed minimum, which cost about 2.5 KB per OBJ group (re-review R-B1).
/// A big vector grows by an eighth instead: it grows in place without a copy
/// (bigalloc), so doubling would only leave up to half of it committed and
/// unused at the peak (M2.8).
#[inline]
pub fn grow<T>(v: &mut Vec<T>, extra: usize) -> Result<(), OutOfMemory> {
    if v.capacity() - v.len() < extra {
        if v.capacity() * std::mem::size_of::<T>() >= crate::bigalloc::BIG {
            v.try_reserve_exact(extra.max(v.capacity() / 8)).map_err(|_| OutOfMemory)?;
        } else {
            v.try_reserve(extra).map_err(|_| OutOfMemory)?;
        }
    }
    Ok(())
}

/// `vec![0u8; n]` that reports failure instead of aborting, without touching
/// the pages: the allocator hands out zeroed memory lazily (calloc /
/// VirtualAlloc), so a 1.4 GB upload buffer costs microseconds, not the
/// 0.8 s a memset took on the UI thread (re-review R-B2).
pub fn try_zeroed_bytes(n: usize) -> Result<Vec<u8>, OutOfMemory> {
    if n == 0 {
        return Ok(Vec::new());
    }
    let layout = std::alloc::Layout::array::<u8>(n).map_err(|_| OutOfMemory)?;
    // SAFETY: the layout has a non-zero size; a null result is checked; the
    // pointer came from the global allocator with exactly this layout (u8,
    // align 1), so Vec may own and free it with capacity n; alloc_zeroed
    // initialised all n bytes.
    unsafe {
        let p = std::alloc::alloc_zeroed(layout);
        if p.is_null() {
            return Err(OutOfMemory);
        }
        Ok(Vec::from_raw_parts(p, n, n))
    }
}

/// A copy of a slice, fallibly.
pub fn try_copy<T: Clone>(s: &[T]) -> Result<Vec<T>, OutOfMemory> {
    let mut out = try_capacity(s.len())?;
    out.extend_from_slice(s);
    Ok(out)
}

/// What the system says about memory, in bytes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SystemMemory {
    /// Installed physical memory.
    pub total: u64,
    /// Available now: on Windows the smaller of free physical memory (free +
    /// standby) and what can still be committed; on Linux MemAvailable.
    pub avail: u64,
    /// What can still be committed: on Windows `ullAvailPageFile` (available
    /// RAM plus free page file, the commit limit minus the commit charge); on
    /// Linux MemAvailable + SwapFree.
    pub commit: u64,
}

/// Installed, available and committable memory, if the system says.
pub fn system_memory() -> Option<SystemMemory> {
    #[cfg(windows)]
    {
        #[repr(C)]
        struct MemoryStatusEx {
            length: u32,
            memory_load: u32,
            total_phys: u64,
            avail_phys: u64,
            total_page_file: u64,
            avail_page_file: u64,
            total_virtual: u64,
            avail_virtual: u64,
            avail_extended_virtual: u64,
        }
        #[link(name = "kernel32")]
        extern "system" {
            fn GlobalMemoryStatusEx(buffer: *mut MemoryStatusEx) -> i32;
        }
        let mut s = MemoryStatusEx {
            length: std::mem::size_of::<MemoryStatusEx>() as u32,
            memory_load: 0,
            total_phys: 0,
            avail_phys: 0,
            total_page_file: 0,
            avail_page_file: 0,
            total_virtual: 0,
            avail_virtual: 0,
            avail_extended_virtual: 0,
        };
        // SAFETY: `s` is a properly sized and initialised MEMORYSTATUSEX with dwLength set.
        let ok = unsafe { GlobalMemoryStatusEx(&mut s) };
        if ok != 0 && s.total_phys > 0 {
            // What can still be committed matters too: the smaller of free RAM and free commit charge.
            return Some(SystemMemory { total: s.total_phys, avail: s.avail_phys.min(s.avail_page_file), commit: s.avail_page_file });
        }
        None
    }
    #[cfg(not(windows))]
    {
        let text = std::fs::read_to_string("/proc/meminfo").ok()?;
        let field = |name: &str| -> Option<u64> {
            let line = text.lines().find(|l| l.starts_with(name))?;
            let kb: u64 = line.split_whitespace().nth(1)?.parse().ok()?;
            Some(kb * 1024)
        };
        let total = field("MemTotal:")?;
        let avail = field("MemAvailable:").unwrap_or(total);
        Some(SystemMemory { total, avail, commit: avail.saturating_add(field("SwapFree:").unwrap_or(0)) })
    }
}

/// (installed, available) physical memory in bytes, if the system says.
pub fn memory_status() -> Option<(u64, u64)> {
    system_memory().map(|s| (s.total, s.avail))
}

/// Installed physical memory in bytes, if the system says.
pub fn physical_memory() -> Option<u64> {
    memory_status().map(|(t, _)| t)
}

/// Budget for one import's peak in the core when the system does not say
/// how much memory it has: what a 16 GB machine allows (see `import_budget`).
pub const DEFAULT_BUDGET: u64 = 6 << 30;

/// Memory kept free for Windows, the WebView and the rest of the app.
pub const RESERVE: u64 = 2 << 30;

/// The smallest budget handed out: below it every import is refused anyway.
pub const MIN_BUDGET: u64 = 256 << 20;

/// What a job may add to the core's heap, from installed and available memory:
/// 40 % of RAM, but no more than what is free minus the 2 GB reserve, or half
/// of what is free when that is larger (a busy machine with 2.5 GB free still
/// imports a 170 MB model; Windows triage), and never below the floor.
pub fn budget_from(total: u64, avail: u64) -> u64 {
    (total / 10 * 4).min(avail.saturating_sub(RESERVE).max(avail / 2)).max(MIN_BUDGET)
}

/// Peak bytes one job may add to the core's heap: 40 % of physical memory
/// (6.4 GB on the 16 GB minimum machine), but never more than what is
/// available now minus a 2 GB reserve or half of it (re-review S-6: a model
/// already loaded, a running job or other apps lower it), or `DEFAULT_BUDGET` when
/// unknown. `NOOR_CORE_MEMORY_MB` overrides (tests).
pub fn import_budget() -> u64 {
    import_budgets().comfortable
}

/// The most an import may use when the user agreed to open a model that
/// needs more than the comfortable budget ("Open anyway"): half of physical
/// memory, but never more than what can still be committed (available RAM
/// plus free page file) minus the 2 GB reserve, and never below the
/// comfortable budget. Other programs may be paged out meanwhile; the
/// run-time heap check (Progress::cancelled) still holds the job to it.
pub fn hard_cap_from(total: u64, commit: u64, comfortable: u64) -> u64 {
    (total / 2).min(commit.saturating_sub(RESERVE)).max(comfortable)
}

/// Memory figures for one import (see `import_budgets`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Budgets {
    /// Used without asking (`budget_from`).
    pub comfortable: u64,
    /// Used only after "Open anyway" (`hard_cap_from`); never below `comfortable`.
    pub hard: u64,
    /// Available now, as the user is told (`SystemMemory::avail`).
    pub available: u64,
}

/// The comfortable budget, the hard cap and the memory available now.
/// `NOOR_CORE_MEMORY_MB` sets the comfortable budget and
/// `NOOR_CORE_MEMORY_HARD_MB` the hard cap (tests; the hard cap is never
/// below the comfortable budget).
pub fn import_budgets() -> Budgets {
    let env = |k: &str| std::env::var(k).ok().and_then(|v| v.trim().parse::<u64>().ok()).map(|mb| mb << 20);
    let sys = system_memory();
    let comfortable = env("NOOR_CORE_MEMORY_MB").unwrap_or_else(|| sys.map_or(DEFAULT_BUDGET, |s| budget_from(s.total, s.avail)));
    let hard = env("NOOR_CORE_MEMORY_HARD_MB").unwrap_or_else(|| sys.map_or(comfortable, |s| hard_cap_from(s.total, s.commit, comfortable)));
    Budgets { comfortable, hard: hard.max(comfortable), available: sys.map_or(comfortable, |s| s.avail) }
}

/// Heap accounting: every allocation of the process goes through this
/// allocator, which keeps a running count of live bytes. A job compares the
/// count with its cap at each progress check (Progress::cancelled), so a
/// file the pre-parse estimate misjudges is still stopped near its budget
/// with `tooBigMemory` instead of growing until Windows aborts the app
/// (re-review R-B1, step 4).
pub struct Counting;

static LIVE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
static PEAK: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
static TRACK_PEAK: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[inline]
fn grew(n: u64) {
    use std::sync::atomic::Ordering::Relaxed;
    let now = LIVE.fetch_add(n, Relaxed) + n;
    // High-water mark only while measuring (perf tests, NOOR_CORE_MEMTRACE): one extra atomic.
    if TRACK_PEAK.load(Relaxed) {
        PEAK.fetch_max(now, Relaxed);
    }
}

/// Starts (or stops) recording the heap's high-water mark, from the current size.
pub fn track_peak(on: bool) {
    PEAK.store(live_bytes(), std::sync::atomic::Ordering::Relaxed);
    TRACK_PEAK.store(on, std::sync::atomic::Ordering::Relaxed);
}

/// Highest heap size since `track_peak(true)` or the last `reset_peak`.
pub fn peak_bytes() -> u64 {
    PEAK.load(std::sync::atomic::Ordering::Relaxed)
}

/// Restarts the high-water mark from the current size.
pub fn reset_peak() {
    PEAK.store(live_bytes(), std::sync::atomic::Ordering::Relaxed);
}

/// Bytes the process holds on the heap now.
#[inline]
pub fn live_bytes() -> u64 {
    LIVE.load(std::sync::atomic::Ordering::Relaxed)
}

// SAFETY: blocks of `bigalloc::is_big` layouts go to bigalloc, all others
// to the system allocator; the choice depends only on the layout, which
// dealloc and realloc receive unchanged, so each block is freed by the
// allocator that made it. realloc between the two copies min(old, new)
// bytes and frees the old block only after the new one exists. The counter
// is only bookkeeping.
unsafe impl std::alloc::GlobalAlloc for Counting {
    unsafe fn alloc(&self, l: std::alloc::Layout) -> *mut u8 {
        let p = if crate::bigalloc::is_big(l.size(), l.align()) { crate::bigalloc::alloc(l.size()) } else { std::alloc::System.alloc(l) };
        if !p.is_null() {
            grew(l.size() as u64);
        }
        p
    }
    unsafe fn alloc_zeroed(&self, l: std::alloc::Layout) -> *mut u8 {
        // Fresh big blocks are zero pages already, committed but untouched.
        let p = if crate::bigalloc::is_big(l.size(), l.align()) { crate::bigalloc::alloc(l.size()) } else { std::alloc::System.alloc_zeroed(l) };
        if !p.is_null() {
            grew(l.size() as u64);
        }
        p
    }
    unsafe fn dealloc(&self, p: *mut u8, l: std::alloc::Layout) {
        if crate::bigalloc::is_big(l.size(), l.align()) {
            crate::bigalloc::dealloc(p);
        } else {
            std::alloc::System.dealloc(p, l);
        }
        LIVE.fetch_sub(l.size() as u64, std::sync::atomic::Ordering::Relaxed);
    }
    unsafe fn realloc(&self, p: *mut u8, l: std::alloc::Layout, new: usize) -> *mut u8 {
        use crate::bigalloc as big;
        let (was, will) = (big::is_big(l.size(), l.align()), big::is_big(new, l.align()));
        let q = match (was, will) {
            (true, true) => big::resize(p, l.size(), new),
            (false, false) => std::alloc::System.realloc(p, l, new),
            _ => {
                let nl = std::alloc::Layout::from_size_align_unchecked(new, l.align());
                let q = if will { big::alloc(new) } else { std::alloc::System.alloc(nl) };
                if !q.is_null() {
                    std::ptr::copy_nonoverlapping(p, q, l.size().min(new));
                    if was {
                        big::dealloc(p);
                    } else {
                        std::alloc::System.dealloc(p, l);
                    }
                }
                q
            }
        };
        if !q.is_null() {
            if new >= l.size() {
                grew((new - l.size()) as u64);
            } else {
                LIVE.fetch_sub((l.size() - new) as u64, std::sync::atomic::Ordering::Relaxed);
            }
        }
        q
    }
}

#[global_allocator]
static GLOBAL: Counting = Counting;

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fallible() {
        assert!(try_vec(usize::MAX / 2, 0u64).is_err());
        assert_eq!(try_vec(3, 7u8).unwrap(), vec![7, 7, 7]);
        let mut v: Vec<u32> = Vec::new();
        grow(&mut v, 10).unwrap();
        assert!(v.capacity() >= 10);
        assert!(import_budget() > 0);
        // Lazy zeroed buffers: zero, right length, and cheap (no memset over 1 GiB).
        let t = std::time::Instant::now();
        let z = try_zeroed_bytes(1 << 30).unwrap();
        assert!(t.elapsed().as_millis() < 50, "alloc_zeroed took {:?}", t.elapsed());
        assert_eq!(z.len(), 1 << 30);
        assert!(z[0] == 0 && z[(1 << 30) - 1] == 0);
        drop(z);
        // Budget: 40 % of RAM, capped by what is free minus the reserve (or half of it), never below the floor.
        let g = 1u64 << 30;
        assert_eq!(budget_from(16 * g, 15 * g), 16 * g / 10 * 4);
        assert_eq!(budget_from(16 * g, 5 * g), 3 * g);
        assert_eq!(budget_from(16 * g, 3 * g), 3 * g / 2);
        assert_eq!(budget_from(16 * g, g), g / 2);
        assert_eq!(budget_from(16 * g, 256 << 20), MIN_BUDGET);
        // Hard cap: half of RAM, within what can be committed minus the reserve, never below the comfortable budget.
        assert_eq!(hard_cap_from(16 * g, 28 * g, 3 * g), 8 * g);
        assert_eq!(hard_cap_from(16 * g, 7 * g, 3 * g), 5 * g);
        assert_eq!(hard_cap_from(16 * g, g, 3 * g), 3 * g);
        let b = import_budgets();
        assert!(b.hard >= b.comfortable && b.comfortable == import_budget());
        // The heap counter follows allocations (absolute: other tests run in parallel and free memory).
        let v: Vec<u8> = try_vec(64 << 20, 1u8).unwrap();
        assert!(live_bytes() >= 64 << 20);
        drop(v);
    }
}
