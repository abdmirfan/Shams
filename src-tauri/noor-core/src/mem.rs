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

/// Room for `extra` more elements, growing by doubling (amortised like `push`), fallibly.
#[inline]
pub fn grow<T>(v: &mut Vec<T>, extra: usize) -> Result<(), OutOfMemory> {
    if v.capacity() - v.len() < extra {
        let want = extra.max(v.len()).max(64);
        v.try_reserve(want).map_err(|_| OutOfMemory)?;
    }
    Ok(())
}

/// A copy of a slice, fallibly.
pub fn try_copy<T: Clone>(s: &[T]) -> Result<Vec<T>, OutOfMemory> {
    let mut out = try_capacity(s.len())?;
    out.extend_from_slice(s);
    Ok(out)
}

/// Installed physical memory in bytes, if the system says.
pub fn physical_memory() -> Option<u64> {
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
            return Some(s.total_phys);
        }
        None
    }
    #[cfg(not(windows))]
    {
        let text = std::fs::read_to_string("/proc/meminfo").ok()?;
        let line = text.lines().find(|l| l.starts_with("MemTotal:"))?;
        let kb: u64 = line.split_whitespace().nth(1)?.parse().ok()?;
        Some(kb * 1024)
    }
}

/// Budget for one import's peak in the core when the system does not say
/// how much memory it has: what a 16 GB machine allows (see `import_budget`).
pub const DEFAULT_BUDGET: u64 = 6 << 30;

/// Peak bytes one import may use in the core: 40 % of physical memory
/// (6.4 GB on the 16 GB minimum machine, which leaves room for Windows, the
/// WebView with the model's render buffers and the browser heap), or
/// `DEFAULT_BUDGET` when unknown. `NOOR_CORE_MEMORY_MB` overrides (tests).
pub fn import_budget() -> u64 {
    if let Some(mb) = std::env::var("NOOR_CORE_MEMORY_MB").ok().and_then(|v| v.trim().parse::<u64>().ok()) {
        return mb << 20;
    }
    match physical_memory() {
        Some(b) => b / 10 * 4,
        None => DEFAULT_BUDGET,
    }
}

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
    }
}
