//! The private model cache (task 2: 2 GB models).
//!
//! A model the user opens from disk is copied once into Noor's own cache
//! folder, hashing it on the way, and then read through a memory map of that
//! copy: the 2 GB of text never sit on the heap (a mapped file is backed by
//! the file, not by the commit charge), the original can be edited, moved or
//! deleted at any time, and saving the project later reads the cache copy,
//! whose SHA-256 is the one stamped on every result. Files are named by their
//! SHA-256, so opening the same model twice reuses the copy.

use crate::progress::Progress;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

/// A model or companion file in the cache.
#[derive(Clone, Debug)]
pub struct Cached {
    pub path: PathBuf,
    /// SHA-256 of the bytes, lowercase hex (also the file's name).
    pub sha256: String,
    pub size: u64,
    /// This copy created the cache file (false: the same bytes were already
    /// cached). A failed project open removes only the files it created.
    pub fresh: bool,
}

impl Cached {
    /// A file already in the cache, named by its hash (cache files are written
    /// once, hashed while written, and never changed): no copy, no re-hash.
    /// None if `path` is not a cache file name or is missing.
    pub fn existing(path: &Path) -> Option<Cached> {
        let name = path.file_name()?.to_str()?;
        if !is_cache_name(name) {
            return None;
        }
        let meta = fs::metadata(path).ok().filter(|m| m.is_file())?;
        touch(path);
        Some(Cached { path: path.to_path_buf(), sha256: name.split('.').next()?.to_string(), size: meta.len(), fresh: false })
    }
}

const CHUNK: usize = 8 << 20;

/// Why a copy into the cache failed: the UI says "cancelled", "not enough
/// disk space (needs {gb} GB)" or "could not read the file" from these.
#[derive(Debug, PartialEq)]
pub enum CopyError {
    Cancelled,
    /// Free space on the cache's drive is below `needed` bytes.
    DiskFull { needed: u64 },
    Io(String),
}

impl std::fmt::Display for CopyError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CopyError::Cancelled => write!(f, "cancelled"),
            CopyError::DiskFull { needed } => write!(f, "not enough disk space for the model cache ({needed} bytes needed)"),
            CopyError::Io(e) => write!(f, "{e}"),
        }
    }
}

/// Space kept free on the cache's drive after a copy (Windows needs room for
/// its page file and updates; a full system drive makes everything fail).
pub const DISK_RESERVE: u64 = 1 << 30;

fn io(what: &str, e: std::io::Error, needed: u64) -> CopyError {
    if e.kind() == std::io::ErrorKind::StorageFull {
        CopyError::DiskFull { needed }
    } else {
        CopyError::Io(format!("{what}: {e}"))
    }
}

/// Free bytes for this user on the drive that holds `dir`, if the system says.
pub fn free_disk_bytes(dir: &Path) -> Option<u64> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "kernel32")]
        extern "system" {
            fn GetDiskFreeSpaceExW(dir: *const u16, avail: *mut u64, total: *mut u64, free: *mut u64) -> i32;
        }
        let wide: Vec<u16> = dir.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
        let (mut avail, mut total, mut free) = (0u64, 0u64, 0u64);
        // SAFETY: `wide` is NUL-terminated and the three out-pointers are valid u64s.
        let ok = unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut avail, &mut total, &mut free) };
        if ok != 0 {
            return Some(avail);
        }
        None
    }
    #[cfg(not(windows))]
    {
        let _ = dir;
        None
    }
}

/// True for a name `copy_into_cache` gives: 64 lowercase hex digits, then
/// optionally a dot and up to 8 lowercase letters or digits. Anything else
/// (a path, `..`, another file in the folder) is refused by the callers that
/// take a cache name from the page.
pub fn is_cache_name(name: &str) -> bool {
    let (sha, ext) = match name.split_once('.') {
        Some((a, b)) => (a, Some(b)),
        None => (name, None),
    };
    sha.len() == 64
        && sha.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        && ext.is_none_or(|e| !e.is_empty() && e.len() <= 8 && e.bytes().all(|b| b.is_ascii_digit() || b.is_ascii_lowercase()))
}

/// `<sha>.<ext>` with only a short alphanumeric extension kept.
fn cache_name(sha: &str, ext: &str) -> String {
    let ext: String = ext.chars().filter(|c| c.is_ascii_alphanumeric()).take(8).collect::<String>().to_lowercase();
    if ext.is_empty() { sha.to_string() } else { format!("{sha}.{ext}") }
}

fn hex(d: &[u8]) -> String {
    d.iter().map(|b| format!("{b:02x}")).collect()
}

/// Copies `src` into `dir` while hashing it (stage "read", cancellable); the
/// copy is complete and flushed before it gets its final name, so a crash
/// never leaves a truncated file under a valid hash.
///
/// Before copying, the drive must keep `DISK_RESERVE` free after the copy;
/// otherwise `DiskFull` at once instead of after writing gigabytes.
pub fn copy_into_cache(src: &Path, dir: &Path, progress: &Progress) -> Result<Cached, CopyError> {
    let input = File::open(src).map_err(|e| CopyError::Io(format!("open: {e}")))?;
    let size = input.metadata().map_err(|e| CopyError::Io(format!("open: {e}")))?.len();
    let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("");
    cache_from_reader(input, size, u64::MAX, ext, dir, progress)
}

/// `copy_into_cache` from any reader (an entry of a project file): `size` is
/// the expected length (disk check and progress), `max` the most bytes taken:
/// a reader that gives more fails (a zip entry that lies about its size).
pub fn cache_from_reader(mut input: impl Read, size: u64, max: u64, ext: &str, dir: &Path, progress: &Progress) -> Result<Cached, CopyError> {
    let needed = size + DISK_RESERVE;
    fs::create_dir_all(dir).map_err(|e| io("cache folder", e, needed))?;
    if free_disk_bytes(dir).is_some_and(|free| free < needed) {
        return Err(CopyError::DiskFull { needed });
    }
    progress.stage("read", size);
    let tmp = dir.join(format!(".part-{}-{}", std::process::id(), unique()));
    let result = (|| -> Result<Cached, CopyError> {
        let mut out = File::create(&tmp).map_err(|e| io("cache write", e, needed))?;
        let mut h = Sha256::new();
        let mut buf = vec![0u8; CHUNK];
        let mut done = 0u64;
        loop {
            if progress.cancelled() {
                return Err(CopyError::Cancelled);
            }
            let n = input.read(&mut buf).map_err(|e| CopyError::Io(format!("read: {e}")))?;
            if n == 0 {
                break;
            }
            done += n as u64;
            if done > max {
                return Err(CopyError::Io(format!("more than {max} bytes")));
            }
            h.update(&buf[..n]);
            out.write_all(&buf[..n]).map_err(|e| io("cache write", e, needed))?;
            progress.set_done(done);
        }
        out.sync_all().map_err(|e| io("cache write", e, needed))?;
        drop(out);
        let sha = hex(&h.finalize());
        let path = dir.join(cache_name(&sha, ext));
        let fresh = !path.exists();
        // The fresh copy was hashed as written: it replaces an existing one (which
        // could have been damaged on disk since). If that file is in use (mapped by
        // an import on Windows), the existing one stays.
        if let Err(e) = fs::rename(&tmp, &path) {
            if fresh || fs::metadata(&path).map(|m| m.len()).ok() != Some(done) {
                return Err(io("cache write", e, needed));
            }
            let _ = fs::remove_file(&tmp);
            touch(&path);
        }
        Ok(Cached { path, sha256: sha, size: done, fresh })
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

/// Marks a cache file as just used (pruning goes by modification time).
pub fn touch(path: &Path) {
    if let Ok(f) = File::options().write(true).open(path) {
        let _ = f.set_modified(std::time::SystemTime::now());
    }
}

/// Removes cache files not used for `max_age`, then the oldest others while
/// the folder holds more than `max_bytes`, sparing any used in the last
/// `recent` (the size cap never takes a model a running window may still
/// save from); never the files in `keep`. Part files of interrupted copies go
/// after a day. Returns bytes freed. Each running Noor touches the cache
/// files its open model uses every hour (`model_cache_touch`), so a window
/// left open for weeks keeps its copy too.
pub fn prune(dir: &Path, max_age: std::time::Duration, max_bytes: u64, recent: std::time::Duration, keep: &[PathBuf]) -> u64 {
    let Ok(rd) = fs::read_dir(dir) else { return 0 };
    let now = std::time::SystemTime::now();
    let mut files: Vec<(PathBuf, u64, std::time::SystemTime)> = Vec::new();
    let mut freed = 0u64;
    let mut total = 0u64;
    for e in rd.flatten() {
        let (path, Ok(meta)) = (e.path(), e.metadata()) else { continue };
        if !meta.is_file() {
            continue;
        }
        let name = e.file_name().to_string_lossy().into_owned();
        let modified = meta.modified().unwrap_or(now);
        let age = now.duration_since(modified).unwrap_or_default();
        let part = name.starts_with(".part-");
        if !part && !is_cache_name(&name) {
            continue; // not ours
        }
        if keep.contains(&path) {
            total += meta.len();
            continue;
        }
        let limit = if part { std::time::Duration::from_secs(24 * 3600).min(max_age) } else { max_age };
        if age > limit {
            if fs::remove_file(&path).is_ok() {
                freed += meta.len();
            } else {
                total += meta.len();
            }
            continue;
        }
        total += meta.len();
        if !part && age > recent {
            files.push((path, meta.len(), modified));
        }
    }
    files.sort_by_key(|f| f.2);
    for (path, len, _) in files {
        if total <= max_bytes {
            break;
        }
        if fs::remove_file(&path).is_ok() {
            total -= len;
            freed += len;
        }
    }
    freed
}

fn unique() -> u64 {
    use std::sync::atomic::{AtomicU64, Ordering};
    static N: AtomicU64 = AtomicU64::new(0);
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos() as u64).unwrap_or(0);
    t ^ (N.fetch_add(1, Ordering::Relaxed) << 48)
}

/// A read-only map of a cache file. The cache is private to Noor, so nothing
/// changes the file while it is mapped (a user's original could be truncated
/// under a map of it, which would crash the process).
pub struct Mapped {
    map: Option<memmap2::Mmap>,
}

impl Mapped {
    pub fn open(path: &Path) -> Result<Mapped, String> {
        let f = File::open(path).map_err(|e| format!("open cache: {e}"))?;
        if f.metadata().map_err(|e| e.to_string())?.len() == 0 {
            return Ok(Mapped { map: None }); // mapping an empty file fails on Windows
        }
        // SAFETY: the file is Noor's own cache copy, never written after its rename (see above).
        let map = unsafe { memmap2::Mmap::map(&f) }.map_err(|e| format!("map cache: {e}"))?;
        Ok(Mapped { map: Some(map) })
    }

    pub fn bytes(&self) -> &[u8] {
        self.map.as_deref().unwrap_or(&[])
    }
}

/// Checks a cache file against its name (a project saved from the cache must
/// hold exactly the bytes that were analysed).
pub fn verify(c: &Cached, progress: &Progress) -> Result<bool, String> {
    let mut f = File::open(&c.path).map_err(|e| format!("open cache: {e}"))?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; CHUNK];
    loop {
        if progress.cancelled() {
            return Err("cancelled".into());
        }
        let n = f.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex(&h.finalize()) == c.sha256)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copies_hashes_dedupes_and_maps() {
        let dir = std::env::temp_dir().join(format!("noor-cache-test-{}", unique()));
        let src = dir.join("in").join("Model.OBJ");
        fs::create_dir_all(src.parent().unwrap()).unwrap();
        let body = b"v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n".repeat(1000);
        fs::write(&src, &body).unwrap();
        let cache = dir.join("cache");
        let a = copy_into_cache(&src, &cache, &Progress::new()).unwrap();
        assert_eq!(a.sha256, hex(&Sha256::digest(&body)));
        assert_eq!(a.size, body.len() as u64);
        assert_eq!(a.path.file_name().unwrap().to_str().unwrap(), format!("{}.obj", a.sha256));
        assert!(a.fresh);
        let b = copy_into_cache(&src, &cache, &Progress::new()).unwrap();
        assert_eq!(a.path, b.path);
        assert!(!b.fresh, "the same bytes were already cached");
        // A cache file is used where it is (no copy, no re-hash; review S4).
        let e = Cached::existing(&a.path).unwrap();
        assert_eq!((e.sha256.as_str(), e.size, e.fresh), (a.sha256.as_str(), a.size, false));
        assert!(Cached::existing(&src).is_none(), "not a cache name");
        assert!(Cached::existing(&cache.join(format!("{}.stl", a.sha256))).is_none(), "missing");
        assert_eq!(fs::read_dir(&cache).unwrap().count(), 1, "no leftover part files");
        let m = Mapped::open(&a.path).unwrap();
        assert_eq!(m.bytes(), &body[..]);
        assert!(verify(&a, &Progress::new()).unwrap());
        // A cancelled copy leaves nothing behind.
        let p = Progress::new();
        p.cancel();
        assert_eq!(copy_into_cache(&src, &dir.join("c2"), &p).unwrap_err(), CopyError::Cancelled);
        assert_eq!(fs::read_dir(dir.join("c2")).unwrap().count(), 0);
        // Names: only what copy_into_cache makes.
        let name = a.path.file_name().unwrap().to_str().unwrap();
        assert!(is_cache_name(name));
        assert!(is_cache_name(&a.sha256));
        for bad in ["../x.obj", "x.obj", &format!("{}.OBJ", a.sha256), &format!("{}.obj/..", a.sha256), &format!("{}.", a.sha256), &format!("{}.toolongext", a.sha256), &format!("{}\\..\\x", a.sha256)] {
            assert!(!is_cache_name(bad), "{bad}");
        }
        // Pruning: an old file goes, a kept one and a foreign one stay, then the size cap.
        let old = cache.join(format!("{}.stl", "a".repeat(64)));
        fs::write(&old, b"old").unwrap();
        File::options().write(true).open(&old).unwrap().set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(10 * 86400)).unwrap();
        let foreign = cache.join("readme.txt");
        fs::write(&foreign, b"x").unwrap();
        let day = std::time::Duration::from_secs(86400);
        let zero = std::time::Duration::ZERO;
        assert_eq!(prune(&cache, 7 * day, u64::MAX, zero, &[]), 3);
        assert!(!old.exists() && a.path.exists() && foreign.exists());
        assert_eq!(prune(&cache, 7 * day, 0, zero, std::slice::from_ref(&a.path)), 0);
        assert!(a.path.exists());
        // A file used in the last two days is never taken for the size cap (review S2).
        assert_eq!(prune(&cache, 7 * day, 0, 2 * day, &[]), 0);
        assert!(a.path.exists());
        // Three days unused: the cap takes it.
        File::options().write(true).open(&a.path).unwrap().set_modified(std::time::SystemTime::now() - 3 * day).unwrap();
        assert_eq!(prune(&cache, 7 * day, 0, 2 * day, &[]), body.len() as u64);
        assert!(!a.path.exists());
        fs::remove_dir_all(&dir).unwrap();
    }
}
