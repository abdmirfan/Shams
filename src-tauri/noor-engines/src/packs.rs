//! Engine packs: one folder per engine and version, pinned by SHA-256
//! (technical-risks E5, E6).
//!
//! A pack folder holds the engine's files unmodified plus `noor-pack.json`:
//! ```json
//! { "engine": "energyplus", "version": "25.2.0", "source": "https://...",
//!   "licence": "...", "files": { "energyplus.exe": "<sha256>", "Energy+.idd": "<sha256>", ... } }
//! ```
//! The pack's identity (`sha256` in every result stamp) is the SHA-256 of that
//! manifest, which itself lists every file's hash: two runs with the same
//! stamp ran the same bytes. Before a pack's first run in a session its files
//! are hashed and compared; a pack that does not match is refused. Every
//! whitelisted program that exists in the pack must be listed, so an added or
//! swapped program cannot run unverified.
//!
//! A folder without a manifest (a developer build, the Radiance bundle before
//! its pin is recorded) runs with sha256 "unpinned": results say so, and they
//! are never cached.
//!
//! Where packs are looked for, first match wins:
//!   1. the engine's development variable (NOOR_RADIANCE_DIR, NOOR_ENERGYPLUS_DIR);
//!   2. `<root>/packs/<engine>-<version>/` (installed packs, newest first, or the requested version);
//!   3. bundled folders the app passes in (its resources), copied into
//!      `<root>/packs/` first when their own path is not ASCII-safe (root.rs).

use crate::policy::{self, EngineDef};
use crate::root::is_safe_path;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};

pub const MANIFEST: &str = "noor-pack.json";
pub const UNPINNED: &str = "unpinned";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Manifest {
    pub engine: String,
    pub version: String,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub licence: String,
    /// Relative path (forward slashes) -> SHA-256 hex.
    pub files: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pack {
    pub engine: String,
    pub dir: PathBuf,
    pub version: String,
    /// SHA-256 of the manifest, or "unpinned".
    pub sha256: String,
    pub programs: Vec<String>,
}

impl Pack {
    pub fn pinned(&self) -> bool { self.sha256 != UNPINNED }
}

pub fn sha256_file(p: &Path) -> Result<String, String> {
    let mut f = std::fs::File::open(p).map_err(|e| format!("{}: {e}", p.display()))?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = f.read(&mut buf).map_err(|e| format!("{}: {e}", p.display()))?;
        if n == 0 { break; }
        h.update(&buf[..n]);
    }
    Ok(hex(&h.finalize()))
}

pub fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }

/// Reads a pack folder (no hashing of its files; see `verify`).
pub fn open(def: &EngineDef, dir: &Path) -> Result<Pack, String> {
    let programs: Vec<String> = def.programs.iter().filter(|p| policy::program_path(def, dir, p).is_file()).map(|p| p.to_string()).collect();
    if programs.is_empty() { return Err(format!("No {} programs in {}", def.name, dir.display())); }
    let mpath = dir.join(MANIFEST);
    if mpath.is_file() {
        let text = std::fs::read(&mpath).map_err(|e| format!("{}: {e}", mpath.display()))?;
        let m: Manifest = serde_json::from_slice(&text).map_err(|e| format!("{}: {e}", mpath.display()))?;
        if m.engine != def.id { return Err(format!("{} is a {} pack, not {}", dir.display(), m.engine, def.id)); }
        Ok(Pack { engine: def.id.into(), dir: dir.into(), version: m.version, sha256: hex(&Sha256::digest(&text)), programs })
    } else {
        // Radiance bundles from tools/radiance/fetch.mjs write a VERSION line.
        let version = std::fs::read_to_string(dir.join("VERSION")).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).unwrap_or_else(|| "unknown".into());
        Ok(Pack { engine: def.id.into(), dir: dir.into(), version, sha256: UNPINNED.into(), programs })
    }
}

/// Hashes every listed file and compares; checks that every program present is listed.
pub fn verify(def: &EngineDef, pack: &Pack) -> Result<(), String> {
    if !pack.pinned() { return Ok(()); }
    let m: Manifest = serde_json::from_slice(&std::fs::read(pack.dir.join(MANIFEST)).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    for (rel, want) in &m.files {
        if rel.contains("..") || rel.starts_with('/') || rel.contains(':') { return Err(format!("Bad path in pack manifest: {rel}")); }
        let got = sha256_file(&pack.dir.join(rel))?;
        if !got.eq_ignore_ascii_case(want) {
            return Err(format!("{} pack {} is damaged or changed: {rel} does not match its checksum. Reinstall the engine pack.", def.name, pack.version));
        }
    }
    for p in &pack.programs {
        let rel = if def.bin_dir.is_empty() { policy::exe_name(p) } else { format!("{}/{}", def.bin_dir, policy::exe_name(p)) };
        if !m.files.contains_key(&rel) { return Err(format!("{} pack {}: program {rel} is not in its manifest", def.name, pack.version)); }
    }
    Ok(())
}

/// Version strings compared number by number ("25.10.0" > "25.2.0").
pub fn version_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    let parts = |s: &str| s.split(|c: char| !c.is_ascii_alphanumeric()).map(|p| p.parse::<u64>().map_err(|_| p.to_string())).collect::<Vec<_>>();
    let (pa, pb) = (parts(a), parts(b));
    for i in 0..pa.len().max(pb.len()) {
        let o = match (pa.get(i), pb.get(i)) {
            (Some(Ok(x)), Some(Ok(y))) => x.cmp(y),
            (Some(Err(x)), Some(Err(y))) => x.cmp(y),
            (Some(Ok(_)), Some(Err(_))) => std::cmp::Ordering::Greater,
            (Some(Err(_)), Some(Ok(_))) => std::cmp::Ordering::Less,
            (Some(_), None) => std::cmp::Ordering::Greater,
            (None, Some(_)) => std::cmp::Ordering::Less,
            (None, None) => std::cmp::Ordering::Equal,
        };
        if o.is_ne() { return o; }
    }
    std::cmp::Ordering::Equal
}

/// Copies a folder tree (used to bring a bundled pack onto an ASCII path).
fn copy_tree(from: &Path, to: &Path) -> Result<(), String> {
    std::fs::create_dir_all(to).map_err(|e| format!("{}: {e}", to.display()))?;
    for e in std::fs::read_dir(from).map_err(|e| format!("{}: {e}", from.display()))? {
        let e = e.map_err(|e| e.to_string())?;
        let (src, dst) = (e.path(), to.join(e.file_name()));
        if e.file_type().map_err(|e| e.to_string())?.is_dir() { copy_tree(&src, &dst)?; } else {
            std::fs::copy(&src, &dst).map_err(|e| format!("{} -> {}: {e}", src.display(), dst.display()))?;
        }
    }
    Ok(())
}

/// Finds the pack to run: `version` if given, else the first by the order in the module notes.
pub fn locate(def: &EngineDef, root: &Path, bundled: &[PathBuf], version: Option<&str>) -> Result<Pack, String> {
    let want = |p: &Pack| version.is_none_or(|v| p.version == v);
    if let Some(d) = std::env::var_os(def.dev_env) {
        if let Ok(p) = open(def, Path::new(&d)) { if want(&p) { return Ok(p); } }
    }
    let mut installed: Vec<Pack> = std::fs::read_dir(root.join("packs")).into_iter().flatten().flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with(&format!("{}-", def.id)))
        .filter_map(|e| open(def, &e.path()).ok())
        .collect();
    installed.sort_by(|a, b| version_cmp(&b.version, &a.version));
    if let Some(p) = installed.iter().find(|p| want(p)) { return Ok(p.clone()); }
    for b in bundled {
        let Ok(p) = open(def, b) else { continue };
        if !want(&p) { continue; }
        if is_safe_path(&p.dir) && !path_has_space(&p.dir) { return Ok(p); }
        // Bring it onto the ASCII root (once per version; a damaged earlier copy is replaced).
        let dst = root.join("packs").join(format!("{}-{}", def.id, sanitize(&p.version)));
        let tmp = root.join("packs").join(format!(".tmp-{}-{}", def.id, std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        copy_tree(&p.dir, &tmp)?;
        let _ = std::fs::remove_dir_all(&dst);
        std::fs::rename(&tmp, &dst).map_err(|e| format!("{}: {e}", dst.display()))?;
        return open(def, &dst);
    }
    Err(match version {
        Some(v) => format!("{} {v} is not installed", def.name),
        None => format!("{} is not installed", def.name),
    })
}

fn path_has_space(p: &Path) -> bool { p.to_string_lossy().contains(' ') }

fn sanitize(v: &str) -> String { v.chars().map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' { c } else { '_' }).collect() }

/// Writes a manifest for a folder (tools and tests): every file under it, hashed.
pub fn write_manifest(def: &EngineDef, dir: &Path, version: &str, source: &str, licence: &str) -> Result<Manifest, String> {
    fn walk(base: &Path, dir: &Path, out: &mut BTreeMap<String, String>) -> Result<(), String> {
        for e in std::fs::read_dir(dir).map_err(|e| e.to_string())? {
            let e = e.map_err(|e| e.to_string())?;
            let p = e.path();
            if p.is_dir() { walk(base, &p, out)?; } else {
                let rel = p.strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/");
                if rel != MANIFEST { out.insert(rel, sha256_file(&p)?); }
            }
        }
        Ok(())
    }
    let mut files = BTreeMap::new();
    walk(dir, dir, &mut files)?;
    let m = Manifest { engine: def.id.into(), version: version.into(), source: source.into(), licence: licence.into(), files };
    std::fs::write(dir.join(MANIFEST), serde_json::to_vec_pretty(&m).unwrap()).map_err(|e| e.to_string())?;
    Ok(m)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::policy::RADIANCE;
    use std::cmp::Ordering::*;

    pub fn fake_radiance(dir: &Path, version: &str) {
        std::fs::create_dir_all(dir.join("bin")).unwrap();
        std::fs::create_dir_all(dir.join("lib")).unwrap();
        std::fs::write(dir.join("bin").join(policy::exe_name("gendaymtx")), b"#!/bin/sh\necho sky\n").unwrap();
        std::fs::write(dir.join("lib").join("rayinit.cal"), b"{ }").unwrap();
        std::fs::write(dir.join("VERSION"), version).unwrap();
    }

    #[test]
    fn versions() {
        assert_eq!(version_cmp("25.10.0", "25.2.0"), Greater);
        assert_eq!(version_cmp("6.1", "6.0.3"), Greater);
        assert_eq!(version_cmp("25.2", "25.2.0"), Less);
        assert_eq!(version_cmp("3.11.0", "3.11.0"), Equal);
    }

    #[test]
    fn pin_verify_and_tamper() {
        let base = std::env::temp_dir().join(format!("noor-pack-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let dir = base.join("radiance-6.1");
        fake_radiance(&dir, "6.1");
        let p = open(&RADIANCE, &dir).unwrap();
        assert_eq!((p.version.as_str(), p.sha256.as_str()), ("6.1", UNPINNED));
        assert!(verify(&RADIANCE, &p).is_ok());

        write_manifest(&RADIANCE, &dir, "6.1", "test", "BSD").unwrap();
        let p = open(&RADIANCE, &dir).unwrap();
        assert!(p.pinned() && p.sha256.len() == 64);
        verify(&RADIANCE, &p).unwrap();

        // A changed file is refused.
        std::fs::write(dir.join("lib").join("rayinit.cal"), b"{ changed }").unwrap();
        assert!(verify(&RADIANCE, &p).unwrap_err().contains("damaged"));
        // A program added after pinning is refused too.
        write_manifest(&RADIANCE, &dir, "6.1", "test", "BSD").unwrap();
        std::fs::write(dir.join("bin").join(policy::exe_name("rtrace")), b"x").unwrap();
        let p = open(&RADIANCE, &dir).unwrap();
        assert!(verify(&RADIANCE, &p).unwrap_err().contains("not in its manifest"));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn locate_prefers_installed_and_copies_unsafe_bundles() {
        let base = std::env::temp_dir().join(format!("noor-locate-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let root = base.join("root");
        std::fs::create_dir_all(root.join("packs")).unwrap();
        // A bundle on a path with a non-ASCII user name.
        let bundle = base.join("Users").join("محمد").join("radiance");
        fake_radiance(&bundle, "6.0.3");
        let p = locate(&RADIANCE, &root, &[bundle.clone()], None).unwrap();
        assert_eq!(p.dir, root.join("packs").join("radiance-6.0.3"));
        assert!(is_safe_path(&p.dir));
        assert!(p.dir.join("lib").join("rayinit.cal").is_file());
        // An installed newer pack wins; a requested version is honoured.
        fake_radiance(&root.join("packs").join("radiance-6.1"), "6.1");
        assert_eq!(locate(&RADIANCE, &root, &[bundle.clone()], None).unwrap().version, "6.1");
        assert_eq!(locate(&RADIANCE, &root, &[bundle.clone()], Some("6.0.3")).unwrap().version, "6.0.3");
        assert!(locate(&RADIANCE, &root, &[bundle], Some("5.4")).unwrap_err().contains("5.4"));
        let _ = std::fs::remove_dir_all(&base);
    }
}
