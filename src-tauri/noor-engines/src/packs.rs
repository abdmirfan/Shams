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
//! Which pack runs:
//!   1. the engine's development variable (NOOR_RADIANCE_DIR, NOOR_ENERGYPLUS_DIR), if set;
//!   2. otherwise the newest version (or the requested one) among the bundled
//!      packs (the app's own resources) and the trusted installed packs in
//!      `<root>/packs/`; on a tie the bundled pack wins.
//!
//! Trust: the root can be a shared folder (a lab PC), so a pack found there is
//! used only when its manifest hash is one the app knows: a bundled pack's, or
//! one listed in `KNOWN_PACKS` (packs Noor offers for download). A planted
//! folder with its own manifest is ignored. Verification refuses files that
//! are not in the manifest (a DLL beside a program would be loaded by it),
//! apart from .md/.txt notes.
//!
//! A bundled pack whose own path is not ASCII-safe (a per-user install under
//! an Arabic user name) is copied into `<root>/packs/<engine>-<version>-<id8>`
//! first, under a lock (two runs often start together), into a fresh temp
//! folder that is flushed to disk and then renamed. A copy that no longer
//! matches its bundle is replaced; an app update brings a new copy, since the
//! name carries the bundle's identity.

use crate::policy::{self, EngineDef};
use crate::root::is_safe_path;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;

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

/// Pinned packs Noor offers outside the app bundle: (engine, manifest SHA-256).
/// A pack installed into `<root>/packs/` is used only if it is listed here or
/// matches a bundled pack (see the module notes).
/// Built by tools/engines/energyplus.mjs from the archives pinned in tools/engines/energyplus-pin.json.
pub const KNOWN_PACKS: &[(&str, &str)] = &[
    // EnergyPlus 25.2.0 (cf7368216c), Windows x86_64.
    ("energyplus", "645bece868a7f48b2ce5b88158571453d7ccb3419be4a6b993120e7d2a23429c"),
    // EnergyPlus 25.2.0 (cf7368216c), Linux x86_64 (cloud tests).
    ("energyplus", "1af30ea9bb7732b1b2ab1d4dc99e7caef9fb1c05d930440fea5218c464aa2d3f"),
];

/// Notes a pack may hold without listing them.
fn is_note(rel: &str) -> bool {
    let l = rel.to_ascii_lowercase();
    l.ends_with(".md") || l.ends_with(".txt")
}

/// Every file under `dir` (relative path with '/', size, modified time in ns).
pub fn snapshot(dir: &Path) -> Vec<(String, u64, u128)> {
    fn walk(base: &Path, dir: &Path, out: &mut Vec<(String, u64, u128)>) {
        for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let p = e.path();
            let Ok(m) = std::fs::symlink_metadata(&p) else { continue };
            if m.is_dir() { walk(base, &p, out); continue; }
            let rel = p.strip_prefix(base).map(|r| r.to_string_lossy().replace('\\', "/")).unwrap_or_default();
            let t = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_nanos()).unwrap_or(0);
            out.push((rel, m.len(), t));
        }
    }
    let mut out = Vec::new();
    walk(dir, dir, &mut out);
    out.sort();
    out
}

/// Hashes every listed file and compares; checks that every program present
/// is listed and that no other file (but notes) is in the folder.
pub fn verify(def: &EngineDef, pack: &Pack) -> Result<(), String> {
    if !pack.pinned() { return Ok(()); }
    let m: Manifest = serde_json::from_slice(&std::fs::read(pack.dir.join(MANIFEST)).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    for (rel, want) in &m.files {
        if rel.contains("..") || rel.starts_with('/') || rel.contains(':') || rel.contains('\\') { return Err(format!("Bad path in pack manifest: {rel}")); }
        let got = sha256_file(&pack.dir.join(rel))?;
        if !got.eq_ignore_ascii_case(want) {
            return Err(format!("{} pack {} is damaged or changed: {rel} does not match its checksum. Reinstall the engine pack.", def.name, pack.version));
        }
    }
    for p in &pack.programs {
        let rel = if def.bin_dir.is_empty() { policy::exe_name(p) } else { format!("{}/{}", def.bin_dir, policy::exe_name(p)) };
        if !m.files.contains_key(&rel) { return Err(format!("{} pack {}: program {rel} is not in its manifest", def.name, pack.version)); }
    }
    for (rel, _, _) in snapshot(&pack.dir) {
        if rel != MANIFEST && !m.files.contains_key(&rel) && !is_note(&rel) {
            return Err(format!("{} pack {}: {rel} is not part of the pack. Remove it or reinstall the engine pack.", def.name, pack.version));
        }
    }
    Ok(())
}

/// `verify`, skipped while the folder's files (names, sizes, times) are
/// exactly as they were at the last successful check in this process. A file
/// swapped after the first check is noticed at the next run.
pub fn verify_cached(def: &EngineDef, pack: &Pack) -> Result<(), String> {
    type Seen = std::collections::HashMap<PathBuf, (String, Vec<(String, u64, u128)>)>;
    static SEEN: std::sync::Mutex<Option<Seen>> = std::sync::Mutex::new(None);
    if !pack.pinned() { return Ok(()); }
    let snap = snapshot(&pack.dir);
    {
        let g = SEEN.lock().unwrap_or_else(|e| e.into_inner());
        if g.as_ref().and_then(|m| m.get(&pack.dir)).is_some_and(|(sha, s)| *sha == pack.sha256 && *s == snap) { return Ok(()); }
    }
    verify(def, pack)?;
    SEEN.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_with(Default::default).insert(pack.dir.clone(), (pack.sha256.clone(), snap));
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

/// Copies a folder tree, flushing every file to disk (a power cut right after
/// the rename must not leave empty files in a pack that looks complete).
fn copy_tree(from: &Path, to: &Path) -> Result<(), String> {
    std::fs::create_dir_all(to).map_err(|e| format!("{}: {e}", to.display()))?;
    for e in std::fs::read_dir(from).map_err(|e| format!("{}: {e}", from.display()))? {
        let e = e.map_err(|e| e.to_string())?;
        let (src, dst) = (e.path(), to.join(e.file_name()));
        let ft = e.file_type().map_err(|e| e.to_string())?;
        if ft.is_symlink() { continue; }
        if ft.is_dir() { copy_tree(&src, &dst)?; } else {
            std::fs::copy(&src, &dst).map_err(|e| format!("{} -> {}: {e}", src.display(), dst.display()))?;
            std::fs::OpenOptions::new().write(true).open(&dst).and_then(|f| f.sync_all()).map_err(|e| format!("{}: {e}", dst.display()))?;
        }
    }
    Ok(())
}

/// A name no other thread or process uses at the same moment.
pub fn unique_suffix() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static N: AtomicU64 = AtomicU64::new(0);
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.subsec_nanos()).unwrap_or(0);
    format!("{}-{}-{t}", std::process::id(), N.fetch_add(1, Ordering::Relaxed))
}

/// An exclusive lock between processes and threads: the OS file lock on
/// `path` (released by the OS when the holder exits, also after a crash, so
/// there is no stale-lock logic). Waits while another holds it; gives up on
/// cancel or after `MAX_WAIT`.
struct FileLock(#[allow(dead_code)] std::fs::File);

impl FileLock {
    const MAX_WAIT: std::time::Duration = std::time::Duration::from_secs(30 * 60);
    fn take(path: &Path, cancel: Option<&AtomicBool>) -> Result<FileLock, String> {
        let f = std::fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).open(path).map_err(|e| format!("{}: {e}", path.display()))?;
        let t0 = std::time::Instant::now();
        loop {
            match f.try_lock() {
                Ok(()) => return Ok(FileLock(f)),
                Err(std::fs::TryLockError::WouldBlock) => {}
                Err(std::fs::TryLockError::Error(e)) => return Err(format!("{}: {e}", path.display())),
            }
            if cancel.is_some_and(|c| c.load(std::sync::atomic::Ordering::SeqCst)) { return Err("cancelled".into()); }
            if t0.elapsed() > Self::MAX_WAIT { return Err(format!("{} is locked by another Noor", path.display())); }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    }
}

/// Renames a finished copy into place. On Windows, antivirus scanners hold
/// freshly written programs open for a moment, and the rename then fails
/// with "access denied": retried for about 5 seconds.
fn rename_retry(from: &Path, to: &Path) -> std::io::Result<()> {
    let t0 = std::time::Instant::now();
    let mut wait = std::time::Duration::from_millis(50);
    loop {
        match std::fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(e) if t0.elapsed() < std::time::Duration::from_secs(5) && (e.kind() == std::io::ErrorKind::PermissionDenied || e.raw_os_error() == Some(32)) => {
                std::thread::sleep(wait);
                wait = (wait * 2).min(std::time::Duration::from_secs(1));
            }
            Err(e) => return Err(e),
        }
    }
}

/// Marks a folder as a copy made by Noor (so old copies can be removed).
const COPY_MARK: &str = "noor-copy.txt";

/// Copies of an unpinned bundle (development builds) are compared file by
/// file, contents included: sizes alone would let a same-size swap through.
fn same_tree(a: &Path, b: &Path) -> bool {
    let list = |d: &Path| snapshot(d).into_iter().filter(|f| f.0 != COPY_MARK).map(|(r, n, _)| (r, n)).collect::<Vec<_>>();
    let (la, lb) = (list(a), list(b));
    la == lb && la.iter().all(|(r, _)| matches!((sha256_file(&a.join(r)), sha256_file(&b.join(r))), (Ok(x), Ok(y)) if x == y))
}

/// Is `copy` a sound copy of `bundle`?
fn copy_ok(def: &EngineDef, bundle: &Pack, copy: &Path) -> Option<Pack> {
    let p = open(def, copy).ok()?;
    let good = if bundle.pinned() { p.sha256 == bundle.sha256 && verify_cached(def, &p).is_ok() } else { same_tree(&bundle.dir, copy) };
    good.then_some(p)
}

fn copy_name(def: &EngineDef, bundle: &Pack) -> String {
    let id8 = if bundle.pinned() { bundle.sha256[..8].to_string() } else {
        let fp: String = snapshot(&bundle.dir).iter().map(|(r, n, t)| format!("{r}|{n}|{t}\n")).collect();
        hex(&Sha256::digest(fp.as_bytes()))[..8].to_string()
    };
    format!("{}-{}-{id8}", def.id, sanitize(&bundle.version))
}

/// Engine files held open on Windows (hold_program), by path.
static HELD: std::sync::Mutex<Option<std::collections::HashMap<PathBuf, std::fs::File>>> = std::sync::Mutex::new(None);

/// Lets go of held engine files under `dir` (a pack copy about to be
/// repaired, or a whole old engine root after a switch; L-b). A program
/// running from there still keeps its own file in use.
pub fn release_held(dir: &Path) {
    if let Some(h) = HELD.lock().unwrap_or_else(|e| e.into_inner()).as_mut() { h.retain(|p, _| !p.starts_with(dir)); }
}

/// The copy of an unsafe-path bundle in `<root>/packs/`, made if missing or damaged.
fn ensure_copy(def: &EngineDef, root: &Path, bundle: &Pack, cancel: Option<&AtomicBool>) -> Result<Pack, String> {
    let packs = root.join("packs");
    let dst = packs.join(copy_name(def, bundle));
    if let Some(p) = copy_ok(def, bundle, &dst) { return Ok(p); }
    std::fs::create_dir_all(&packs).map_err(|e| format!("{}: {e}", packs.display()))?;
    let _lock = FileLock::take(&packs.join(format!(".lock-{}", def.id)), cancel)?;
    // Another run may have finished the copy while this one waited.
    if let Some(p) = copy_ok(def, bundle, &dst) { return Ok(p); }
    // Noor's own hold on the damaged copy must not block its repair.
    release_held(&dst);
    if dst.exists() && std::fs::remove_dir_all(&dst).is_err() {
        // Partly deleted (a program in it may still be running on Windows): move it aside.
        std::fs::rename(&dst, packs.join(format!(".trash-{}", unique_suffix())))
            .map_err(|e| format!("{} is damaged and in use; close other engine runs and try again ({e})", dst.display()))?;
    }
    let tmp = packs.join(format!(".tmp-{}-{}", def.id, unique_suffix()));
    let res = copy_tree(&bundle.dir, &tmp)
        .and_then(|_| std::fs::write(tmp.join(COPY_MARK), format!("A copy of the {} engine made by Noor (its own folder's path has characters the engine cannot open). Noor removes it when it is no longer needed.\n", def.name)).map_err(|e| e.to_string()))
        .and_then(|_| rename_retry(&tmp, &dst).map_err(|e| format!("{}: {e}", dst.display())));
    if let Err(e) = res {
        let _ = std::fs::remove_dir_all(&tmp);
        // A copy made meanwhile by a Noor that did not see this lock (an older version) is fine too.
        if let Some(p) = copy_ok(def, bundle, &dst) { return Ok(p); }
        return Err(e);
    }
    copy_ok(def, bundle, &dst).ok_or_else(|| format!("The copy of {} in {} does not match the bundle", def.name, dst.display()))
}

/// Removes copies of bundles this app no longer has (an update brings new
/// ones), unless they are packs Noor knows by hash (KNOWN_PACKS: kept for
/// re-running old projects with their engine version). A copy in use is left
/// for the next start.
pub fn clean_old_copies(def: &EngineDef, root: &Path, bundled: &[PathBuf]) -> usize {
    let current: Vec<String> = bundled.iter().filter_map(|b| open(def, b).ok()).map(|b| copy_name(def, &b)).collect();
    // Under the copy lock; if another Noor is copying right now, try at the next start.
    let lock = root.join("packs").join(format!(".lock-{}", def.id));
    let Ok(f) = std::fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).open(&lock) else { return 0 };
    if f.try_lock().is_err() { return 0; }
    let mut n = 0;
    for e in std::fs::read_dir(root.join("packs")).into_iter().flatten().flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if !name.starts_with(&format!("{}-", def.id)) || current.contains(&name) || !e.path().join(COPY_MARK).is_file() { continue; }
        let known = open(def, &e.path()).is_ok_and(|p| KNOWN_PACKS.iter().any(|(id, s)| *id == def.id && s.eq_ignore_ascii_case(&p.sha256)));
        if known { continue; }
        // Moved aside first, so a copy that cannot be deleted whole (a file in use)
        // is not left half-deleted under its own name; clean_temp finishes it later.
        let trash = root.join("packs").join(format!(".trash-{}", unique_suffix()));
        if std::fs::rename(e.path(), &trash).is_ok() {
            let _ = std::fs::remove_dir_all(&trash);
            n += 1;
        }
    }
    n
}

/// The engine's programs and the libraries beside them, hashed against the
/// pack manifest and held open (review N6: a shared engine folder, or a time
/// stamp set back to hide a swap). All the engine's programs, since one can
/// start another (`energyplus -x` runs ExpandObjects).
///
/// On Windows they are opened without write or delete sharing and stay open
/// for the rest of the session, so nobody can change them while Noor runs:
/// each file is hashed once per session. Elsewhere (development) they are
/// hashed at every run. Unpinned packs: nothing.
pub fn hold_program(def: &EngineDef, pack: &Pack, _program: &str) -> Result<(), String> {
    if !pack.pinned() { return Ok(()); }
    let raw = std::fs::read(pack.dir.join(MANIFEST)).map_err(|e| e.to_string())?;
    if hex(&Sha256::digest(&raw)) != pack.sha256 { return Err(format!("{} pack {} changed while in use. Reinstall the engine pack.", def.name, pack.version)); }
    let m: Manifest = serde_json::from_slice(&raw).map_err(|e| e.to_string())?;
    let dir = if def.bin_dir.is_empty() { pack.dir.clone() } else { pack.dir.join(def.bin_dir) };
    let prefix = if def.bin_dir.is_empty() { String::new() } else { format!("{}/", def.bin_dir) };
    let is_lib = |n: &str| { let l = n.to_ascii_lowercase(); l.ends_with(".dll") || l.ends_with(".so") || l.contains(".so.") || l.ends_with(".dylib") };
    let mut names: Vec<String> = pack.programs.iter().map(|p| policy::exe_name(p)).collect();
    for e in std::fs::read_dir(&dir).map_err(|e| format!("{}: {e}", dir.display()))?.flatten() {
        let n = e.file_name().to_string_lossy().to_string();
        if is_lib(&n) { names.push(n); }
    }
    let mut held = HELD.lock().unwrap_or_else(|e| e.into_inner());
    let held = held.get_or_insert_with(Default::default);
    for n in names {
        let path = dir.join(&n);
        if cfg!(windows) && held.contains_key(&path) { continue; }
        let rel = format!("{prefix}{n}");
        let want = m.files.get(&rel).ok_or_else(|| format!("{} pack {}: {rel} is not part of the pack. Reinstall the engine pack.", def.name, pack.version))?;
        let mut f = open_locked(&path).map_err(|e| format!("{rel}: {e}"))?;
        let mut h = Sha256::new();
        std::io::copy(&mut f, &mut h).map_err(|e| format!("{rel}: {e}"))?;
        if !hex(&h.finalize()).eq_ignore_ascii_case(want) {
            return Err(format!("{} pack {} is damaged or changed: {rel} does not match its checksum. Reinstall the engine pack.", def.name, pack.version));
        }
        if cfg!(windows) { held.insert(path, f); }
    }
    Ok(())
}

#[cfg(windows)]
fn open_locked(p: &Path) -> std::io::Result<std::fs::File> {
    use std::os::windows::fs::OpenOptionsExt;
    const FILE_SHARE_READ: u32 = 1;
    std::fs::OpenOptions::new().read(true).share_mode(FILE_SHARE_READ).open(p)
}

#[cfg(not(windows))]
fn open_locked(p: &Path) -> std::io::Result<std::fs::File> { std::fs::File::open(p) }

/// Removes temp and trash folders that crashed installs left in `<root>/packs/`.
pub fn clean_temp(root: &Path, older_than: std::time::Duration) -> usize {
    let mut n = 0;
    for e in std::fs::read_dir(root.join("packs")).into_iter().flatten().flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if !(name.starts_with(".tmp-") || name.starts_with(".trash-")) { continue; }
        let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|a| a >= older_than);
        if old && std::fs::remove_dir_all(e.path()).is_ok() { n += 1; }
    }
    n
}

/// Finds the pack to run: `version` if given, else the newest (see the module notes).
pub fn locate(def: &EngineDef, root: &Path, bundled: &[PathBuf], version: Option<&str>, cancel: Option<&AtomicBool>) -> Result<Pack, String> {
    let want = |p: &Pack| version.is_none_or(|v| p.version == v);
    if let Some(d) = std::env::var_os(def.dev_env) {
        if let Ok(p) = open(def, Path::new(&d)) { if want(&p) { return Ok(p); } }
    }
    let bundles: Vec<Pack> = bundled.iter().filter_map(|b| open(def, b).ok()).collect();
    let trusted = |p: &Pack| p.pinned() && (bundles.iter().any(|b| b.sha256 == p.sha256) || KNOWN_PACKS.iter().any(|(e, s)| *e == def.id && s.eq_ignore_ascii_case(&p.sha256)));
    // (pack, is a bundle)
    let mut cands: Vec<(Pack, bool)> = bundles.iter().filter(|p| want(p)).map(|p| (p.clone(), true)).collect();
    let mut untrusted = Vec::new();
    for e in std::fs::read_dir(root.join("packs")).into_iter().flatten().flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if !name.starts_with(&format!("{}-", def.id)) { continue; }
        if let Ok(p) = open(def, &e.path()) {
            if !want(&p) { continue; }
            if trusted(&p) { cands.push((p, false)); } else { untrusted.push(name); }
        }
    }
    // Newest first; on equal versions a bundle first.
    cands.sort_by(|a, b| version_cmp(&b.0.version, &a.0.version).then(b.1.cmp(&a.1)));
    let Some((best, is_bundle)) = cands.into_iter().next() else {
        let what = match version { Some(v) => format!("{} {v}", def.name), None => def.name.to_string() };
        return Err(if untrusted.is_empty() { format!("{what} is not installed") } else {
            format!("{what} is not installed. Found {}, but it is not an engine pack this version of Noor knows, so it was not used.", untrusted.join(", "))
        });
    };
    if !is_bundle || (is_safe_path(&best.dir) && !path_has_space(&best.dir)) { return Ok(best); }
    ensure_copy(def, root, &best, cancel)
}

fn path_has_space(p: &Path) -> bool { p.to_string_lossy().contains(' ') }

fn sanitize(v: &str) -> String { v.chars().map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' { c } else { '_' }).collect() }

/// Writes a manifest for a folder (tools and tests): every file under it, hashed.
pub fn write_manifest(def: &EngineDef, dir: &Path, version: &str, source: &str, licence: &str) -> Result<Manifest, String> {
    let mut files = BTreeMap::new();
    for (rel, _, _) in snapshot(dir) {
        if rel != MANIFEST { files.insert(rel.clone(), sha256_file(&dir.join(&rel))?); }
    }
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

    fn base(tag: &str) -> PathBuf {
        let b = std::env::temp_dir().join(format!("noor-locate-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&b);
        std::fs::create_dir_all(b.join("root").join("packs")).unwrap();
        b
    }

    fn pinned_bundle(dir: &Path, version: &str) {
        fake_radiance(dir, version);
        write_manifest(&RADIANCE, dir, version, "test", "BSD").unwrap();
    }

    #[test]
    fn unsafe_bundles_are_copied_and_updates_win() {
        let b = base("copy");
        let root = b.join("root");
        // A bundle on a path with a non-ASCII user name.
        let bundle = b.join("Users").join("محمد").join("radiance");
        pinned_bundle(&bundle, "6.0.3");
        let p = locate(&RADIANCE, &root, std::slice::from_ref(&bundle), None, None).unwrap();
        // Characters only: the copy sits below the root, so it may be longer than
        // the root limit (the laptop's temp folder made it 71 characters).
        assert!(p.dir.starts_with(root.join("packs")) && crate::root::has_safe_chars(&p.dir) && p.pinned(), "{:?}", p.dir);
        assert!(p.dir.join("lib").join("rayinit.cal").is_file());
        assert_eq!(locate(&RADIANCE, &root, std::slice::from_ref(&bundle), None, None).unwrap().dir, p.dir);
        // A damaged copy is replaced (review B4).
        std::fs::write(p.dir.join("lib").join("rayinit.cal"), b"zeroed").unwrap();
        let q = locate(&RADIANCE, &root, std::slice::from_ref(&bundle), None, None).unwrap();
        assert_eq!(std::fs::read(q.dir.join("lib").join("rayinit.cal")).unwrap(), b"{ }");
        // An app update ships 6.1: it wins over the old copy.
        std::fs::remove_dir_all(&bundle).unwrap();
        pinned_bundle(&bundle, "6.1");
        assert_eq!(locate(&RADIANCE, &root, std::slice::from_ref(&bundle), None, None).unwrap().version, "6.1");
        // A requested version that is not there.
        assert!(locate(&RADIANCE, &root, &[bundle], Some("5.4"), None).unwrap_err().contains("5.4"));
        let _ = std::fs::remove_dir_all(&b);
    }

    #[test]
    fn planted_packs_and_extra_files_are_refused() {
        let b = base("trust");
        let root = b.join("root");
        let bundle = b.join("bundle");
        pinned_bundle(&bundle, "6.0.3");
        // Someone else puts a newer pack with its own manifest into the shared root (review S1).
        pinned_bundle(&root.join("packs").join("radiance-99"), "99");
        assert_eq!(locate(&RADIANCE, &root, std::slice::from_ref(&bundle), None, None).unwrap().version, "6.0.3");
        // A DLL dropped beside the programs fails verification; notes do not.
        std::fs::write(bundle.join("README.md"), b"notes").unwrap();
        let p = open(&RADIANCE, &bundle).unwrap();
        verify(&RADIANCE, &p).unwrap();
        std::fs::write(bundle.join("bin").join("zlib1.dll"), b"MZ").unwrap();
        assert!(verify(&RADIANCE, &p).unwrap_err().contains("zlib1.dll"));
        // verify_cached notices a file changed after an earlier good check.
        std::fs::remove_file(bundle.join("bin").join("zlib1.dll")).unwrap();
        verify_cached(&RADIANCE, &p).unwrap();
        std::fs::write(bundle.join("lib").join("rayinit.cal"), b"{ x }").unwrap();
        assert!(verify_cached(&RADIANCE, &p).is_err());
        let _ = std::fs::remove_dir_all(&b);
    }

    #[test]
    fn concurrent_first_runs_share_one_copy() {
        // Review B2: two runs (gendaymtx direct + diffuse) start together on a per-user install.
        let b = base("race");
        let root = b.join("root");
        let bundle = b.join("Users").join("محمد").join("radiance");
        pinned_bundle(&bundle, "6.0.3");
        for i in 0..300 { std::fs::write(bundle.join("lib").join(format!("f{i}.cal")), b"{ }").unwrap(); }
        write_manifest(&RADIANCE, &bundle, "6.0.3", "test", "BSD").unwrap();
        let hs: Vec<_> = (0..4).map(|_| {
            let (root, bundle) = (root.clone(), bundle.clone());
            std::thread::spawn(move || locate(&RADIANCE, &root, &[bundle], None, None))
        }).collect();
        let dirs: Vec<PathBuf> = hs.into_iter().map(|h| h.join().unwrap().unwrap().dir).collect();
        assert!(dirs.iter().all(|d| *d == dirs[0]));
        verify(&RADIANCE, &open(&RADIANCE, &dirs[0]).unwrap()).unwrap();
        let left: Vec<_> = std::fs::read_dir(root.join("packs")).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).filter(|n| !n.starts_with(".lock-")).collect();
        assert_eq!(left.len(), 1, "{left:?}");
        let _ = std::fs::remove_dir_all(&b);
    }

    #[test]
    fn lock_left_by_a_dead_process_does_not_block() {
        // Review N4: the lock file stays behind after a crash, but the OS lock does not.
        let b = base("lock");
        std::fs::create_dir_all(&b).unwrap();
        let path = b.join(".lock-x");
        drop(FileLock::take(&path, None).unwrap());
        assert!(path.exists());
        let t0 = std::time::Instant::now();
        let held = FileLock::take(&path, None).unwrap();
        assert!(t0.elapsed().as_secs() < 2);
        // A second taker waits, and gives up on cancel.
        let cancel = AtomicBool::new(true);
        assert_eq!(FileLock::take(&path, Some(&cancel)).err().unwrap(), "cancelled");
        drop(held);
        let _ = std::fs::remove_dir_all(&b);
    }

    #[test]
    fn old_copies_are_removed_and_untrusted_packs_named() {
        let b = base("old");
        let root = b.join("root");
        let old = b.join("Users").join("محمد").join("old").join("radiance");
        let new = b.join("Users").join("محمد").join("new").join("radiance");
        pinned_bundle(&old, "6.0.3");
        pinned_bundle(&new, "6.1");
        let c_old = locate(&RADIANCE, &root, std::slice::from_ref(&old), None, None).unwrap().dir;
        let c_new = locate(&RADIANCE, &root, std::slice::from_ref(&new), None, None).unwrap().dir;
        assert!(c_old.join(COPY_MARK).is_file());
        // After the update only the new bundle ships: the old copy goes, the new one stays.
        assert_eq!(clean_old_copies(&RADIANCE, &root, std::slice::from_ref(&new)), 1);
        assert!(!c_old.exists() && c_new.exists());
        // A pack placed by hand that Noor does not know is named in the error.
        let planted = root.join("packs").join("radiance-9.9");
        pinned_bundle(&planted, "9.9");
        let e = locate(&RADIANCE, &root, &[], Some("9.9"), None).unwrap_err();
        assert!(e.contains("radiance-9.9") && e.contains("not an engine pack"), "{e}");
        let _ = std::fs::remove_dir_all(&b);
    }

    #[test]
    fn swapped_program_is_caught_at_run_time() {
        // Review N6: a same-size swap with the time stamp set back passes the cached
        // snapshot check, but not the per-run hash of the program.
        let b = base("swap");
        let pack_dir = b.join("pack");
        pinned_bundle(&pack_dir, "6.1");
        let p = open(&RADIANCE, &pack_dir).unwrap();
        verify_cached(&RADIANCE, &p).unwrap();
        assert!(hold_program(&RADIANCE, &p, "gendaymtx").is_ok());
        let exe = policy::program_path(&RADIANCE, &pack_dir, "gendaymtx");
        let mtime = std::fs::metadata(&exe).unwrap().modified().unwrap();
        let mut bytes = std::fs::read(&exe).unwrap();
        bytes[0] ^= 1;
        // On Windows the held program cannot be replaced at all; once let go, it can.
        if cfg!(windows) {
            assert!(std::fs::write(&exe, &bytes).is_err(), "held programs cannot be changed");
            release_held(&pack_dir);
        }
        std::fs::write(&exe, &bytes).unwrap();
        std::fs::File::options().write(true).open(&exe).unwrap().set_modified(mtime).unwrap();
        assert!(verify_cached(&RADIANCE, &p).is_ok());
        assert!(hold_program(&RADIANCE, &p, "gendaymtx").unwrap_err().contains("does not match"));
        let _ = std::fs::remove_dir_all(&b);
    }
}
