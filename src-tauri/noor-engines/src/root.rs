//! The engine root: one short, ASCII-only folder that holds every engine's
//! job folders, the result cache and the engine packs.
//!
//! Why (technical-risks E1, critical): Radiance and EnergyPlus are C/C++/
//! Fortran programs that open files through the Windows ANSI code page. A path
//! such as `C:\Users\محمد\AppData\Local\Temp\...` cannot be named in that code
//! page, so the engines fail on Windows accounts with Arabic (or any non-Latin)
//! user names, which is most Iraqi student laptops. The same goes for the
//! programs' own support files (RAYPATH, Energy+.idd), so packs that sit in such
//! a folder are copied into the root before use (packs.rs).
//!
//! Layout: `<root>/jobs/<job id>/`, `<root>/cache/`, `<root>/packs/<engine>-<version>/`.
//! Candidates, first usable wins (each is created and probed with a test file):
//!   1. `NOOR_ENGINE_ROOT` (tests, labs, or a folder the user chose in settings);
//!   2. `<drive of Noor's program folder>\Noor` (D:\Noor when Noor is on D:);
//!   3. `<drive of the app data folder>\Noor`;
//!   4. `%ProgramData%\Noor` (C:\ProgramData is ASCII on every Windows);
//!   5. the temp folder + `noor`, if its path is safe (Linux, macOS, ASCII user names).

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

/// Longest root path accepted. Job ids are <= 64 characters and engine file
/// names are short; this keeps whole paths far below Windows' 260 limit (W4).
pub const MAX_ROOT_LEN: usize = 64;

/// A path every engine can open: printable ASCII letters, digits and
/// `\ / : _ - .`, no spaces (some engine tools split their own command lines
/// on spaces), not too long.
pub fn is_safe_path(p: &Path) -> bool {
    let Some(s) = p.to_str() else { return false };
    !s.is_empty()
        && s.len() <= MAX_ROOT_LEN
        && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '\\' | '/' | ':' | '_' | '-' | '.'))
}

/// `X:\` of a Windows path, or None (UNC paths, Unix paths).
pub fn drive_of(p: &Path) -> Option<PathBuf> {
    let s = p.to_str()?;
    let b = s.as_bytes();
    if b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':' {
        Some(PathBuf::from(format!("{}:\\", (b[0] as char).to_ascii_uppercase())))
    } else {
        None
    }
}

/// The candidate roots in order (see the module notes).
pub fn candidates(override_dir: Option<PathBuf>, exe_dir: Option<&Path>, data_dir: Option<&Path>) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Some(d) = override_dir { out.push(d); }
    if let Some(d) = std::env::var_os("NOOR_ENGINE_ROOT") { out.push(PathBuf::from(d)); }
    for dir in [exe_dir, data_dir].into_iter().flatten() {
        // Built as text: on a non-Windows build (tests) Path::join would add '/'.
        if let Some(drive) = drive_of(dir) { out.push(PathBuf::from(format!("{}Noor", drive.display()))); }
    }
    if let Some(pd) = std::env::var_os("ProgramData") { out.push(PathBuf::from(pd).join("Noor")); }
    out.push(std::env::temp_dir().join("noor"));
    let mut seen = Vec::<String>::new();
    out.retain(|p| {
        let k = p.to_string_lossy().to_lowercase();
        if seen.contains(&k) { false } else { seen.push(k); true }
    });
    out
}

/// Creates the folder (and jobs/, cache/, packs/) and proves it can be
/// written, read back and cleaned.
pub fn probe(root: &Path) -> Result<(), String> {
    if !is_safe_path(root) {
        return Err(format!("not an ASCII-only short path: {}", root.display()));
    }
    for sub in ["jobs", "cache", "packs"] {
        std::fs::create_dir_all(root.join(sub)).map_err(|e| format!("cannot create {}: {e}", root.join(sub).display()))?;
    }
    let test = root.join("jobs").join(format!("probe-{}.tmp", std::process::id()));
    let data = b"noor engine root probe";
    std::fs::write(&test, data).map_err(|e| format!("cannot write in {}: {e}", root.display()))?;
    let back = std::fs::read(&test).map_err(|e| format!("cannot read back in {}: {e}", root.display()));
    let _ = std::fs::remove_file(&test);
    if back? != data { return Err(format!("read-back mismatch in {}", root.display())); }
    Ok(())
}

/// The first usable candidate, or every candidate's reason for failing.
pub fn choose(cands: &[PathBuf]) -> Result<PathBuf, String> {
    let mut why = Vec::new();
    for c in cands {
        match probe(c) {
            Ok(()) => return Ok(c.clone()),
            Err(e) => why.push(e),
        }
    }
    Err(format!("No folder for engine runs could be used:\n{}", why.join("\n")))
}

/// Removes job folders older than `max_age` (left behind by a crash or a
/// power cut). Job folders that are still in use are skipped by the caller
/// passing their ids in `keep`.
pub fn prune_jobs(root: &Path, max_age: Duration, keep: &[String]) -> usize {
    let Ok(rd) = std::fs::read_dir(root.join("jobs")) else { return 0 };
    let now = SystemTime::now();
    let mut removed = 0;
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if keep.contains(&name) { continue; }
        let old = e.metadata().and_then(|m| m.modified()).map(|t| now.duration_since(t).unwrap_or_default() > max_age).unwrap_or(false);
        if old {
            let p = e.path();
            let ok = if p.is_dir() { std::fs::remove_dir_all(&p).is_ok() } else { std::fs::remove_file(&p).is_ok() };
            if ok { removed += 1; }
        }
    }
    removed
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_paths() {
        assert!(is_safe_path(Path::new("D:\\Noor")));
        assert!(is_safe_path(Path::new("C:\\ProgramData\\Noor")));
        assert!(is_safe_path(Path::new("/tmp/noor")));
        assert!(!is_safe_path(Path::new("C:\\Users\\محمد\\AppData\\Local\\Temp\\noor")));
        assert!(!is_safe_path(Path::new("C:\\Users\\Ali Hassan\\Temp")));
        assert!(!is_safe_path(Path::new("C:\\Users\\Zoë\\Temp")));
        assert!(!is_safe_path(Path::new(&"a".repeat(MAX_ROOT_LEN + 1))));
        assert!(!is_safe_path(Path::new("")));
    }

    #[test]
    fn drives() {
        assert_eq!(drive_of(Path::new("d:\\Shams\\app")), Some(PathBuf::from("D:\\")));
        assert_eq!(drive_of(Path::new("/usr/bin")), None);
        assert_eq!(drive_of(Path::new("\\\\server\\share")), None);
    }

    #[test]
    fn candidates_order_and_dedup() {
        let c = candidates(Some(PathBuf::from("E:\\Labs\\noor")), Some(Path::new("D:\\Shams\\app")), Some(Path::new("d:\\Users\\x")));
        assert_eq!(c[0], PathBuf::from("E:\\Labs\\noor"));
        let d: Vec<_> = c.iter().filter(|p| p.to_string_lossy().to_lowercase() == "d:\\noor").collect();
        assert_eq!(d.len(), 1, "{c:?}");
        assert!(c.last().unwrap().ends_with("noor"));
    }

    #[test]
    fn choose_skips_unsafe_and_unwritable() {
        let base = std::env::temp_dir().join(format!("noor-root-test-{}", std::process::id()));
        let good = base.join("ok");
        let bad_name = base.join("مستخدم");
        let file_in_way = base.join("file");
        std::fs::create_dir_all(&base).unwrap();
        std::fs::write(&file_in_way, b"x").unwrap(); // a file where the folder should be
        let got = choose(&[bad_name.clone(), file_in_way.join("sub"), good.clone()]);
        if is_safe_path(&good) {
            assert_eq!(got.unwrap(), good);
            assert!(good.join("jobs").is_dir() && good.join("cache").is_dir() && good.join("packs").is_dir());
            // Nothing left behind by the probe.
            assert_eq!(std::fs::read_dir(good.join("jobs")).unwrap().count(), 0);
        }
        assert!(!bad_name.exists());
        let err = choose(&[bad_name]).unwrap_err();
        assert!(err.contains("ASCII"), "{err}");
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn prune_old_jobs_only() {
        let base = std::env::temp_dir().join(format!("noor-prune-test-{}", std::process::id()));
        std::fs::create_dir_all(base.join("jobs").join("a")).unwrap();
        std::fs::create_dir_all(base.join("jobs").join("b")).unwrap();
        // Age 0 removes everything not kept.
        assert_eq!(prune_jobs(&base, Duration::ZERO, &["b".into()]), 1);
        assert!(!base.join("jobs").join("a").exists() && base.join("jobs").join("b").exists());
        assert_eq!(prune_jobs(&base, Duration::from_secs(3600), &[]), 0);
        let _ = std::fs::remove_dir_all(&base);
    }
}
