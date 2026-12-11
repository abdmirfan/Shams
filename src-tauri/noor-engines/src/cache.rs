//! Result cache: a run whose engine pack, program, arguments and inputs are
//! byte-for-byte the same as an earlier run returns that run's outputs
//! without running again. Only pinned packs are cached (the key includes the
//! pack's SHA-256), so a different engine build never returns old numbers.
//!
//! Entries live in `<root>/cache/<k0k1>/<key>/` (stdout, the declared output
//! files, meta.json). They are written to a temp folder and renamed, so a
//! power cut never leaves a half entry. The oldest entries (by last use) are
//! dropped once the cache passes its size limit.

use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

pub struct Cache {
    pub dir: PathBuf,
    pub max_bytes: u64,
}

pub struct Entry {
    pub stdout: Vec<u8>,
    pub files: Vec<(String, Vec<u8>)>,
    pub stderr: String,
}

/// Builds a cache key from labelled parts (each part is length-prefixed, so
/// ("ab","c") and ("a","bc") differ).
#[derive(Default)]
pub struct KeyBuilder(Sha256);

impl KeyBuilder {
    pub fn part(&mut self, label: &str, bytes: &[u8]) -> &mut Self {
        for b in [label.as_bytes(), bytes] {
            self.0.update((b.len() as u64).to_le_bytes());
            self.0.update(b);
        }
        self
    }
    pub fn finish(&self) -> String { crate::packs::hex(&self.0.clone().finalize()) }
}

fn ok_key(key: &str) -> bool { key.len() == 64 && key.bytes().all(|b| b.is_ascii_hexdigit()) }

impl Cache {
    fn entry_dir(&self, key: &str) -> PathBuf { self.dir.join(&key[..2]).join(key) }

    pub fn get(&self, key: &str) -> Option<Entry> {
        if !ok_key(key) { return None; }
        let d = self.entry_dir(key);
        let meta: serde_json::Value = serde_json::from_slice(&std::fs::read(d.join("meta.json")).ok()?).ok()?;
        let names: Vec<String> = serde_json::from_value(meta.get("files")?.clone()).ok()?;
        let mut files = Vec::new();
        for (i, n) in names.into_iter().enumerate() { files.push((n, std::fs::read(d.join(format!("f{i}"))).ok()?)); }
        let stdout = std::fs::read(d.join("stdout")).ok()?;
        let stderr = meta.get("stderr").and_then(|s| s.as_str()).unwrap_or("").to_string();
        // Mark as used (for pruning by last use).
        let _ = std::fs::write(d.join("used"), b"");
        Some(Entry { stdout, files, stderr })
    }

    pub fn put(&self, key: &str, e: &Entry) -> Result<(), String> {
        if !ok_key(key) { return Err("bad cache key".into()); }
        let d = self.entry_dir(key);
        if d.join("meta.json").is_file() { return Ok(()); }
        let parent = d.parent().unwrap();
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        let tmp = parent.join(format!(".tmp-{}-{}", std::process::id(), &key[..16]));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
        let write = || -> std::io::Result<()> {
            std::fs::write(tmp.join("stdout"), &e.stdout)?;
            for (i, (_, bytes)) in e.files.iter().enumerate() { std::fs::write(tmp.join(format!("f{i}")), bytes)?; }
            let names: Vec<&String> = e.files.iter().map(|f| &f.0).collect();
            // meta.json last: an entry without it is incomplete and ignored.
            std::fs::write(tmp.join("meta.json"), serde_json::to_vec(&serde_json::json!({ "files": names, "stderr": e.stderr })).unwrap())?;
            std::fs::write(tmp.join("used"), b"")
        };
        if let Err(err) = write() { let _ = std::fs::remove_dir_all(&tmp); return Err(err.to_string()); }
        if std::fs::rename(&tmp, &d).is_err() {
            // Another run stored the same key first: keep theirs.
            let _ = std::fs::remove_dir_all(&tmp);
        }
        self.prune(Some(&d));
        Ok(())
    }

    /// Drops least-recently-used entries until the cache fits its limit
    /// (never `keep`, the entry just stored).
    pub fn prune(&self, keep: Option<&Path>) -> u64 {
        let mut entries: Vec<(SystemTime, u64, PathBuf)> = Vec::new();
        let mut total = 0u64;
        for shard in std::fs::read_dir(&self.dir).into_iter().flatten().flatten() {
            for e in std::fs::read_dir(shard.path()).into_iter().flatten().flatten() {
                let p = e.path();
                let size = dir_size(&p);
                let used = std::fs::metadata(p.join("used")).and_then(|m| m.modified()).unwrap_or(SystemTime::UNIX_EPOCH);
                total += size;
                entries.push((used, size, p));
            }
        }
        entries.sort_by_key(|e| e.0);
        let mut freed = 0;
        for (_, size, p) in entries {
            if total <= self.max_bytes { break; }
            if Some(p.as_path()) == keep { continue; }
            if std::fs::remove_dir_all(&p).is_ok() { total -= size; freed += size; }
        }
        freed
    }
}

fn dir_size(p: &Path) -> u64 {
    std::fs::read_dir(p).into_iter().flatten().flatten().map(|e| {
        let q = e.path();
        if q.is_dir() { dir_size(&q) } else { e.metadata().map(|m| m.len()).unwrap_or(0) }
    }).sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_are_unambiguous() {
        let a = KeyBuilder::default().part("x", b"ab").part("y", b"c").finish();
        let b = KeyBuilder::default().part("x", b"a").part("y", b"bc").finish();
        assert_ne!(a, b);
        assert_eq!(a.len(), 64);
    }

    #[test]
    fn put_get_and_prune() {
        let dir = std::env::temp_dir().join(format!("noor-cache-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let c = Cache { dir: dir.clone(), max_bytes: 10_000 };
        let k1 = KeyBuilder::default().part("a", b"1").finish();
        assert!(c.get(&k1).is_none());
        c.put(&k1, &Entry { stdout: b"out".to_vec(), files: vec![("r.txt".into(), b"res".to_vec())], stderr: "warn".into() }).unwrap();
        let e = c.get(&k1).unwrap();
        assert_eq!((e.stdout.as_slice(), e.files[0].0.as_str(), e.files[0].1.as_slice(), e.stderr.as_str()), (&b"out"[..], "r.txt", &b"res"[..], "warn"));
        std::thread::sleep(std::time::Duration::from_millis(20));
        // A big later entry pushes the cache over its limit: the least recently used goes.
        let k2 = KeyBuilder::default().part("a", b"2").finish();
        c.put(&k2, &Entry { stdout: vec![0u8; 9_980], files: vec![], stderr: String::new() }).unwrap();
        assert!(c.get(&k1).is_none());
        assert!(c.get(&k2).is_some());
        assert!(c.get("../../etc").is_none());
        // An entry bigger than the whole cache is still kept until the next one arrives.
        let k3 = KeyBuilder::default().part("a", b"3").finish();
        c.put(&k3, &Entry { stdout: vec![0u8; 20_000], files: vec![], stderr: String::new() }).unwrap();
        assert!(c.get(&k3).is_some() && c.get(&k2).is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
