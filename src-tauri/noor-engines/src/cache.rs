//! Result cache: a run whose engine pack, program, arguments and inputs are
//! byte-for-byte the same as an earlier run returns that run's outputs
//! without running again. Only pinned packs are cached (the key includes the
//! pack's SHA-256), so a different engine build never returns old numbers.
//!
//! Entries live in `<root>/cache/<k0k1>/<key>/` (stdout, the declared output
//! files, meta.json). They are written to a temp folder and renamed, so a
//! power cut never leaves a half entry. The oldest entries (by last use) are
//! dropped once the cache passes its size limit.

use crate::packs::{hex, sha256_file, unique_suffix};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

pub struct Cache {
    pub dir: PathBuf,
    pub max_bytes: u64,
    /// Per-user secret mixed into every key: the root may be a shared folder,
    /// and without it anyone could compute a key and plant an entry there.
    pub secret: [u8; 32],
}

/// A cached run: stdout, the files read back, and the files a kept step left
/// in its job folder (restored on a hit, so the next step finds them).
pub struct Hit {
    pub stdout: Vec<u8>,
    pub files: Vec<(String, Vec<u8>)>,
    pub stderr: String,
    /// (name in the job folder, file in the cache entry)
    pub kept: Vec<(String, PathBuf)>,
}

#[derive(Serialize, Deserialize)]
struct FileMeta { name: String, len: u64, sha: String }

#[derive(Serialize, Deserialize)]
struct Meta { stdout: FileMeta, files: Vec<FileMeta>, kept: Vec<FileMeta>, stderr: String }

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
    pub fn finish(&self) -> String { hex(&self.0.clone().finalize()) }
}

fn ok_key(key: &str) -> bool { key.len() == 64 && key.bytes().all(|b| b.is_ascii_hexdigit()) }

fn meta_of(name: &str, bytes: &[u8]) -> FileMeta { FileMeta { name: name.into(), len: bytes.len() as u64, sha: hex(&Sha256::digest(bytes)) } }

/// Reads a stored file and checks it against its recorded length and hash
/// (a power cut can leave a renamed entry with empty or zeroed files).
fn read_checked(p: &Path, m: &FileMeta) -> Option<Vec<u8>> {
    let b = std::fs::read(p).ok()?;
    (b.len() as u64 == m.len && hex(&Sha256::digest(&b)) == m.sha).then_some(b)
}

fn write_synced(p: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut f = std::fs::File::create(p)?;
    f.write_all(bytes)?;
    f.sync_all()
}

impl Cache {
    fn entry_dir(&self, key: &str) -> PathBuf { self.dir.join(&key[..2]).join(key) }

    /// The entry key for a request hash: keyed with the user's secret.
    pub fn seal(&self, request_hash: &str) -> String {
        let inner = Sha256::new().chain_update(self.secret).chain_update(request_hash.as_bytes()).finalize();
        hex(&Sha256::new().chain_update(self.secret).chain_update(inner).finalize())
    }

    /// Authenticates an entry's meta.json for its key: the root may be shared,
    /// and the hashes in meta.json are what every stored file is checked
    /// against, so a rewritten entry (files and meta together) must not pass.
    fn mac(&self, key: &str, meta: &[u8]) -> String {
        let inner = Sha256::new().chain_update(self.secret).chain_update(key.as_bytes()).chain_update(meta).finalize();
        hex(&Sha256::new().chain_update(self.secret).chain_update(inner).finalize())
    }

    pub fn get(&self, key: &str) -> Option<Hit> {
        if !ok_key(key) { return None; }
        let d = self.entry_dir(key);
        let raw = std::fs::read(d.join("meta.json")).ok()?;
        let bad = || { let _ = std::fs::remove_dir_all(&d); None };
        if std::fs::read(d.join("meta.mac")).ok().as_deref() != Some(self.mac(key, &raw).as_bytes()) { return bad(); }
        let Ok(meta) = serde_json::from_slice::<Meta>(&raw) else { return bad() };
        let Some(stdout) = read_checked(&d.join("stdout"), &meta.stdout) else { return bad() };
        let mut files = Vec::new();
        for (i, m) in meta.files.iter().enumerate() {
            let Some(b) = read_checked(&d.join(format!("f{i}")), m) else { return bad() };
            files.push((m.name.clone(), b));
        }
        let mut kept = Vec::new();
        for (i, m) in meta.kept.iter().enumerate() {
            let p = d.join(format!("k{i}"));
            let ok = std::fs::metadata(&p).is_ok_and(|x| x.len() == m.len) && sha256_file(&p).is_ok_and(|s| s == m.sha);
            if !ok { return bad(); }
            kept.push((m.name.clone(), p));
        }
        // Mark as used (for pruning by last use).
        let _ = std::fs::write(d.join("used"), b"");
        Some(Hit { stdout, files, stderr: meta.stderr, kept })
    }

    pub fn put(&self, key: &str, stdout: &[u8], files: &[(String, Vec<u8>)], kept: &[(String, PathBuf)], stderr: &str) -> Result<(), String> {
        if !ok_key(key) { return Err("bad cache key".into()); }
        let d = self.entry_dir(key);
        if d.join("meta.json").is_file() { return Ok(()); }
        let parent = d.parent().unwrap();
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        let tmp = parent.join(format!(".tmp-{}", unique_suffix()));
        std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
        let write = || -> Result<(), String> {
            let io = |e: std::io::Error| e.to_string();
            write_synced(&tmp.join("stdout"), stdout).map_err(io)?;
            let mut fm = Vec::new();
            for (i, (n, b)) in files.iter().enumerate() { write_synced(&tmp.join(format!("f{i}")), b).map_err(io)?; fm.push(meta_of(n, b)); }
            let mut km = Vec::new();
            for (i, (n, src)) in kept.iter().enumerate() {
                let dst = tmp.join(format!("k{i}"));
                std::fs::copy(src, &dst).map_err(io)?;
                std::fs::OpenOptions::new().write(true).open(&dst).and_then(|f| f.sync_all()).map_err(io)?;
                km.push(FileMeta { name: n.clone(), len: std::fs::metadata(&dst).map_err(io)?.len(), sha: sha256_file(&dst)? });
            }
            let meta = Meta { stdout: meta_of("stdout", stdout), files: fm, kept: km, stderr: stderr.into() };
            // meta.json last: an entry without it is incomplete and ignored.
            let raw = serde_json::to_vec(&meta).unwrap();
            write_synced(&tmp.join("meta.mac"), self.mac(key, &raw).as_bytes()).map_err(io)?;
            write_synced(&tmp.join("meta.json"), &raw).map_err(io)?;
            std::fs::write(tmp.join("used"), b"").map_err(io)
        };
        if let Err(err) = write() { let _ = std::fs::remove_dir_all(&tmp); return Err(err); }
        if std::fs::rename(&tmp, &d).is_err() {
            // Another run stored the same key first: keep theirs.
            let _ = std::fs::remove_dir_all(&tmp);
        }
        self.prune(Some(&d));
        Ok(())
    }

    /// Drops least-recently-used entries until the cache fits its limit
    /// (never `keep`, the entry just stored). Temp folders of stores in
    /// progress are left alone unless a crash left them (older than an hour).
    pub fn prune(&self, keep: Option<&Path>) -> u64 {
        let mut entries: Vec<(SystemTime, u64, PathBuf)> = Vec::new();
        let mut total = 0u64;
        for shard in std::fs::read_dir(&self.dir).into_iter().flatten().flatten() {
            for e in std::fs::read_dir(shard.path()).into_iter().flatten().flatten() {
                let p = e.path();
                if e.file_name().to_string_lossy().starts_with(".tmp-") {
                    let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|a| a > Duration::from_secs(3600));
                    if old { let _ = std::fs::remove_dir_all(&p); }
                    continue;
                }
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

    fn cache(name: &str, max: u64) -> Cache {
        let dir = std::env::temp_dir().join(format!("noor-cache-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        Cache { dir, max_bytes: max, secret: [7; 32] }
    }

    #[test]
    fn keys_are_unambiguous_and_secret() {
        let a = KeyBuilder::default().part("x", b"ab").part("y", b"c").finish();
        let b = KeyBuilder::default().part("x", b"a").part("y", b"bc").finish();
        assert_ne!(a, b);
        assert_eq!(a.len(), 64);
        let (c1, c2) = (cache("k1", 1), Cache { secret: [8; 32], ..cache("k2", 1) });
        assert_ne!(c1.seal(&a), c2.seal(&a));
        assert_ne!(c1.seal(&a), a);
        assert_eq!(c1.seal(&a).len(), 64);
    }

    #[test]
    fn put_get_and_prune() {
        let c = cache("prune", 10_000);
        let k1 = c.seal(&KeyBuilder::default().part("a", b"1").finish());
        assert!(c.get(&k1).is_none());
        c.put(&k1, b"out", &[("r.txt".into(), b"res".to_vec())], &[], "warn").unwrap();
        let e = c.get(&k1).unwrap();
        assert_eq!((e.stdout.as_slice(), e.files[0].0.as_str(), e.files[0].1.as_slice(), e.stderr.as_str()), (&b"out"[..], "r.txt", &b"res"[..], "warn"));
        std::thread::sleep(std::time::Duration::from_millis(20));
        // A big later entry pushes the cache over its limit: the least recently used goes.
        let k2 = c.seal(&KeyBuilder::default().part("a", b"2").finish());
        c.put(&k2, &vec![0u8; 9_700], &[], &[], "").unwrap();
        assert!(c.get(&k1).is_none());
        assert!(c.get(&k2).is_some());
        assert!(c.get("../../etc").is_none());
        // An entry bigger than the whole cache is still kept until the next one arrives.
        let k3 = c.seal(&KeyBuilder::default().part("a", b"3").finish());
        c.put(&k3, &vec![0u8; 20_000], &[], &[], "").unwrap();
        assert!(c.get(&k3).is_some() && c.get(&k2).is_none());
        let _ = std::fs::remove_dir_all(&c.dir);
    }

    #[test]
    fn kept_files_and_damage() {
        let c = cache("kept", 1 << 20);
        let src = c.dir.join("src.oct");
        std::fs::create_dir_all(&c.dir).unwrap();
        std::fs::write(&src, b"octree bytes").unwrap();
        let k = c.seal("x");
        c.put(&k, b"", &[("a.txt".into(), b"aaa".to_vec())], &[("scene.oct".into(), src.clone())], "").unwrap();
        let hit = c.get(&k).unwrap();
        assert_eq!(hit.kept[0].0, "scene.oct");
        assert_eq!(std::fs::read(&hit.kept[0].1).unwrap(), b"octree bytes");
        // A file zeroed by a power cut: the entry is dropped, not returned.
        std::fs::write(c.entry_dir(&k).join("f0"), [0u8; 3]).unwrap();
        assert!(c.get(&k).is_none());
        assert!(!c.entry_dir(&k).exists());
        // Rewritten together (file and meta.json, as someone with access to a shared root could): refused (review N6).
        c.put(&k, b"", &[("a.txt".into(), b"aaa".to_vec())], &[], "").unwrap();
        let d = c.entry_dir(&k);
        std::fs::write(d.join("f0"), b"bad").unwrap();
        let meta = String::from_utf8(std::fs::read(d.join("meta.json")).unwrap()).unwrap();
        let forged = meta.replace(&hex(&Sha256::digest(b"aaa")), &hex(&Sha256::digest(b"bad")));
        assert_ne!(meta, forged);
        std::fs::write(d.join("meta.json"), forged).unwrap();
        assert!(c.get(&k).is_none());
        let _ = std::fs::remove_dir_all(&c.dir);
    }
}
