//! Big heap blocks that grow in place (2 GB work, step M2.8).
//!
//! A model-sized buffer (positions, normals, indices of a 40M-triangle
//! model are 0.5-1.5 GB each) grows by `realloc`. The system allocators move
//! a big block when it cannot grow where it is: Windows' heap allocates the
//! new size, copies and frees the old block, so the old and the new block are
//! both committed during the copy. That doubled the peak of every growing
//! model buffer and of every merge that appends parts one by one.
//!
//! Blocks of `BIG` bytes or more therefore get their own address-space
//! reservation, much larger than the block, and only the pages in use are
//! committed. Growing commits more pages of the same reservation: the block
//! never moves and nothing is copied, until it outgrows the reservation.
//! Shrinking returns the pages past the new end to the system. Reserved but
//! uncommitted address space costs no memory and no commit charge on
//! Windows or Linux, and a 64-bit process has 128 TB of it.
//!
//! Layout of a block: one header page (reserved and committed byte counts),
//! then the data. The data is page aligned, so any alignment up to a page is
//! met; larger alignments use the system allocator.
//!
//! Which allocator owns a block follows from its layout alone (size and
//! alignment), which `dealloc` and `realloc` receive, so no table is kept.

/// Blocks of this size or more use their own reservation.
pub const BIG: usize = 16 << 20;
/// Unit of the header and of commit rounding. Windows x64 and x86-64 Linux
/// use 4 KiB pages, but Apple silicon and some aarch64 Linux kernels use 16
/// or 64 KiB, where 4 KiB steps would be misaligned for `mprotect` (review
/// N1). 64 KiB is a multiple of every common page size and Windows'
/// reservation granularity; it costs at most 60 KiB per block of 16 MB+.
const PAGE: usize = 64 << 10;

/// Does a block of this layout live in its own reservation?
#[inline]
pub fn is_big(size: usize, align: usize) -> bool {
    cfg!(any(windows, unix)) && cfg!(target_pointer_width = "64") && size >= BIG && align <= PAGE
}

#[repr(C)]
struct Header {
    reserved: usize,
    committed: usize,
}

#[inline]
fn round_up(n: usize, to: usize) -> Option<usize> {
    n.checked_add(to - 1).map(|v| v / to * to)
}

/// Headroom past the block's size (smaller in tests, where a block is
/// moved on purpose and the new one is committed).
const EXTRA: usize = if cfg!(test) { 256 << 20 } else { 8 << 30 };

/// Address space reserved for a block of `size` bytes: room to grow to four
/// times its size, and at least 8 GiB more, so a buffer that starts small
/// and grows to a model's size (1.5 GB for 40M triangles' positions) stays put.
fn reservation(size: usize) -> Option<usize> {
    let want = size.checked_mul(4)?.max(size.checked_add(EXTRA)?);
    round_up(want.checked_add(PAGE)?, PAGE)
}

#[cfg(windows)]
mod os {
    const MEM_COMMIT: u32 = 0x1000;
    const MEM_RESERVE: u32 = 0x2000;
    const MEM_DECOMMIT: u32 = 0x4000;
    const MEM_RELEASE: u32 = 0x8000;
    const PAGE_NOACCESS: u32 = 0x01;
    const PAGE_READWRITE: u32 = 0x04;
    #[link(name = "kernel32")]
    extern "system" {
        fn VirtualAlloc(addr: *mut core::ffi::c_void, size: usize, kind: u32, protect: u32) -> *mut core::ffi::c_void;
        fn VirtualFree(addr: *mut core::ffi::c_void, size: usize, kind: u32) -> i32;
    }
    /// Reserves address space; null on failure.
    pub unsafe fn reserve(len: usize) -> *mut u8 {
        VirtualAlloc(core::ptr::null_mut(), len, MEM_RESERVE, PAGE_NOACCESS) as *mut u8
    }
    /// Commits pages inside a reservation (zero filled when new).
    pub unsafe fn commit(p: *mut u8, len: usize) -> bool {
        !VirtualAlloc(p as _, len, MEM_COMMIT, PAGE_READWRITE).is_null()
    }
    /// Returns committed pages to the system (they read as zero if committed again).
    pub unsafe fn decommit(p: *mut u8, len: usize) {
        VirtualFree(p as _, len, MEM_DECOMMIT);
    }
    pub unsafe fn release(p: *mut u8, _len: usize) {
        VirtualFree(p as _, 0, MEM_RELEASE);
    }
}

#[cfg(unix)]
mod os {
    /// Reserves address space without commit charge; null on failure.
    pub unsafe fn reserve(len: usize) -> *mut u8 {
        let p = libc::mmap(core::ptr::null_mut(), len, libc::PROT_NONE, libc::MAP_PRIVATE | libc::MAP_ANONYMOUS | libc::MAP_NORESERVE, -1, 0);
        if p == libc::MAP_FAILED {
            core::ptr::null_mut()
        } else {
            p as *mut u8
        }
    }
    /// Makes pages usable (private anonymous pages are zero until written).
    pub unsafe fn commit(p: *mut u8, len: usize) -> bool {
        libc::mprotect(p as _, len, libc::PROT_READ | libc::PROT_WRITE) == 0
    }
    /// Drops the pages' contents and makes them inaccessible again (no commit charge).
    pub unsafe fn decommit(p: *mut u8, len: usize) {
        libc::madvise(p as _, len, libc::MADV_DONTNEED);
        libc::mprotect(p as _, len, libc::PROT_NONE);
    }
    pub unsafe fn release(p: *mut u8, len: usize) {
        libc::munmap(p as _, len);
    }
}

#[cfg(not(any(windows, unix)))]
mod os {
    pub unsafe fn reserve(_: usize) -> *mut u8 {
        core::ptr::null_mut()
    }
    pub unsafe fn commit(_: *mut u8, _: usize) -> bool {
        false
    }
    pub unsafe fn decommit(_: *mut u8, _: usize) {}
    pub unsafe fn release(_: *mut u8, _: usize) {}
}

#[inline]
unsafe fn header(p: *mut u8) -> *mut Header {
    p.sub(PAGE) as *mut Header
}

/// A new block of `size` bytes, zero filled (fresh pages are). Null on failure.
///
/// # Safety
/// `size` must satisfy `is_big`.
pub unsafe fn alloc(size: usize) -> *mut u8 {
    let (Some(reserved), Some(committed)) = (reservation(size), size.checked_add(PAGE).and_then(|n| round_up(n, PAGE))) else {
        return core::ptr::null_mut();
    };
    let (mut reserved, mut base) = (reserved, os::reserve(reserved));
    if base.is_null() {
        // Under an address-space limit (RLIMIT_AS on some Linux CI, review
        // N2) the headroom itself can fail: reserve just the block, which then
        // moves when it grows, as with the system allocator.
        reserved = committed;
        base = os::reserve(reserved);
        if base.is_null() {
            return base;
        }
    }
    if !os::commit(base, committed) {
        os::release(base, reserved);
        return core::ptr::null_mut();
    }
    let h = base as *mut Header;
    (*h).reserved = reserved;
    (*h).committed = committed;
    base.add(PAGE)
}

/// Frees a block from `alloc`.
///
/// # Safety
/// `p` must come from `alloc` or `grow` and not be freed yet.
pub unsafe fn dealloc(p: *mut u8) {
    let h = header(p);
    let reserved = (*h).reserved;
    os::release(h as *mut u8, reserved);
}

/// Resizes a block in place when its reservation allows (committing or
/// returning pages); otherwise moves it to a new reservation. Null on failure,
/// with the old block left as it was.
///
/// # Safety
/// `p` must be a live block from `alloc`/`resize` holding `old` bytes, and `new` must satisfy `is_big`.
pub unsafe fn resize(p: *mut u8, old: usize, new: usize) -> *mut u8 {
    let h = header(p);
    let base = h as *mut u8;
    let Some(need) = new.checked_add(PAGE).and_then(|n| round_up(n, PAGE)) else {
        return core::ptr::null_mut();
    };
    let (reserved, committed) = ((*h).reserved, (*h).committed);
    if need <= reserved {
        if need > committed {
            if !os::commit(base.add(committed), need - committed) {
                return core::ptr::null_mut();
            }
        } else if need < committed {
            os::decommit(base.add(need), committed - need);
        }
        (*h).committed = need;
        return p;
    }
    let q = alloc(new);
    if q.is_null() {
        return q;
    }
    core::ptr::copy_nonoverlapping(p, q, old.min(new));
    dealloc(p);
    q
}

/// Bytes committed for a block (header page included), for tests.
///
/// # Safety
/// `p` must be a live block from `alloc`/`resize`.
pub unsafe fn committed(p: *mut u8) -> usize {
    (*header(p)).committed
}

#[cfg(all(test, any(windows, unix), target_pointer_width = "64"))]
mod tests {
    use super::*;

    #[test]
    fn big_vectors_grow_in_place_and_keep_their_data() {
        // Through the global allocator, as Vec uses it.
        let mut v: Vec<u32> = Vec::with_capacity(BIG / 4);
        v.extend(0..(BIG / 4) as u32);
        let p = v.as_ptr();
        for step in 0..8u32 {
            v.reserve_exact(BIG / 4);
            v.extend((0..(BIG / 4) as u32).map(|i| i ^ step));
            assert_eq!(v.as_ptr(), p, "grew in place");
        }
        assert_eq!(v[123], 123);
        assert_eq!(v[BIG / 4 + 5], 5);
        assert_eq!(*v.last().unwrap(), ((BIG / 4) as u32 - 1) ^ 7);
        // Shrinking stays in place and returns pages.
        let before = unsafe { committed(v.as_mut_ptr() as *mut u8) };
        v.truncate(BIG / 2);
        v.shrink_to_fit();
        assert_eq!(v.as_ptr(), p);
        let after = unsafe { committed(v.as_mut_ptr() as *mut u8) };
        assert!(after < before && after >= BIG * 2, "{before} -> {after}");
        assert_eq!(v[BIG / 4 + 5], 5);
        // Below the threshold it moves to the system heap and keeps its data.
        v.truncate(1000);
        v.shrink_to_fit();
        assert_eq!(v[999], 999);
    }

    #[test]
    fn outgrowing_the_reservation_moves_the_data() {
        unsafe {
            let p = alloc(BIG);
            assert!(!p.is_null());
            assert_eq!(*p, 0, "fresh pages are zero");
            *p.add(BIG - 1) = 7;
            *p = 3;
            let r = (*header(p)).reserved;
            let q = resize(p, BIG, r + PAGE);
            assert!(!q.is_null());
            assert_ne!(q, p);
            assert_eq!((*q, *q.add(BIG - 1)), (3, 7));
            dealloc(q);
        }
    }
}
