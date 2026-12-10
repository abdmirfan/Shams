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
}

const CHUNK: usize = 8 << 20;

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
pub fn copy_into_cache(src: &Path, dir: &Path, progress: &Progress) -> Result<Cached, String> {
    fs::create_dir_all(dir).map_err(|e| format!("cache folder: {e}"))?;
    let mut input = File::open(src).map_err(|e| format!("open: {e}"))?;
    let size = input.metadata().map_err(|e| format!("open: {e}"))?.len();
    progress.stage("read", size);
    let tmp = dir.join(format!(".part-{}-{}", std::process::id(), unique()));
    let result = (|| -> Result<Cached, String> {
        let mut out = File::create(&tmp).map_err(|e| format!("cache write: {e}"))?;
        let mut h = Sha256::new();
        let mut buf = vec![0u8; CHUNK];
        let mut done = 0u64;
        loop {
            if progress.cancelled() {
                return Err("cancelled".into());
            }
            let n = input.read(&mut buf).map_err(|e| format!("read: {e}"))?;
            if n == 0 {
                break;
            }
            h.update(&buf[..n]);
            out.write_all(&buf[..n]).map_err(|e| format!("cache write: {e}"))?;
            done += n as u64;
            progress.set_done(done);
        }
        out.sync_all().map_err(|e| format!("cache write: {e}"))?;
        drop(out);
        let sha = hex(&h.finalize());
        let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("");
        let path = dir.join(cache_name(&sha, ext));
        if path.exists() && fs::metadata(&path).map(|m| m.len()).ok() == Some(done) {
            // Same bytes already cached (named by their hash).
            let _ = fs::remove_file(&tmp);
        } else {
            fs::rename(&tmp, &path).map_err(|e| format!("cache write: {e}"))?;
        }
        Ok(Cached { path, sha256: sha, size: done })
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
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
        let b = copy_into_cache(&src, &cache, &Progress::new()).unwrap();
        assert_eq!(a.path, b.path);
        assert_eq!(fs::read_dir(&cache).unwrap().count(), 1, "no leftover part files");
        let m = Mapped::open(&a.path).unwrap();
        assert_eq!(m.bytes(), &body[..]);
        assert!(verify(&a, &Progress::new()).unwrap());
        // A cancelled copy leaves nothing behind.
        let p = Progress::new();
        p.cancel();
        assert!(copy_into_cache(&src, &dir.join("c2"), &p).is_err());
        assert_eq!(fs::read_dir(dir.join("c2")).unwrap().count(), 0);
        fs::remove_dir_all(&dir).unwrap();
    }
}
