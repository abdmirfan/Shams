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
//! Layout: `<root>/jobs/<job id>/`, `<root>/cache/`, `<root>/packs/<engine>-<version>-<id>/`.
//! The user can choose the folder in Settings (any ASCII-only, short path
//! without spaces). Otherwise the first usable default wins (each is created
//! and probed with a test file); no default is a bare drive root:
//!   1. `NOOR_ENGINE_ROOT` (tests, labs);
//!   2. `<Noor's program folder>\work`, when that folder is ASCII-safe and
//!      writable: a portable or per-user install (D:\Shams\app\work on a
//!      machine that keeps Noor on D:). Program Files is never writable for a
//!      normal user and has a space, so it is skipped;
//!   3. `<app data folder>\engines`, when the user name is ASCII;
//!   4. `%ProgramData%\Noor\u<user tag>` (ASCII on every Windows; one folder
//!      per user, and packs and cache entries there are trusted only by
//!      checksum and per-user secret, see packs.rs and cache.rs);
//!   5. the temp folder + `noor`, if its path is safe (Linux, macOS).

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

/// Longest root path accepted. Job ids are <= 64 characters and engine file
/// names are short; this keeps whole paths far below Windows' 260 limit (W4).
pub const MAX_ROOT_LEN: usize = 64;

/// A path every engine can open: printable ASCII letters, digits and
/// `\ / : _ - .`, no spaces (some engine tools split their own command lines
/// on spaces), not too long.
pub fn is_safe_path(p: &Path) -> bool {
    p.to_str().is_some_and(|s| s.len() <= MAX_ROOT_LEN) && has_safe_chars(p)
}

/// The character part of `is_safe_path`, for paths below the root (a pack
/// copy in `<root>\packs\...` may be longer than the root limit).
pub fn has_safe_chars(p: &Path) -> bool {
    let Some(s) = p.to_str() else { return false };
    !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '\\' | '/' | ':' | '_' | '-' | '.'))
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

/// Marks a folder as an engine root made by Noor.
pub const ROOT_MARK: &str = "noor-engine-root.txt";

/// A folder the user typed in Settings: an absolute path on a local drive
/// (`X:\...`, or `/...` on Linux and macOS), not a drive's root, not a
/// network share (Windows would send the user's password hash to it), and
/// ASCII-safe (`is_safe_path`).
pub fn check_chosen(p: &Path) -> Result<(), String> {
    let s = p.to_str().unwrap_or("");
    let b = s.as_bytes();
    let windows_abs = b.len() > 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && matches!(b[2], b'\\' | b'/');
    let unix_abs = cfg!(unix) && s.starts_with('/') && !s.starts_with("//") && s.trim_end_matches('/').len() > 1;
    let ok = is_safe_path(p) && (windows_abs || unix_abs) && !s.split(['\\', '/']).any(|c| c == ".." || c == "." || c.ends_with('.'))
        && s.trim_end_matches(['\\', '/']).len() > 2;
    if ok { Ok(()) } else {
        Err(format!("Choose a folder on this computer (for example D:\\NoorWork): a full path, not a drive's root or a network folder, with only English letters, digits, '-', '_' or '.', no spaces, and at most {MAX_ROOT_LEN} characters."))
    }
}

/// A short ASCII tag for the user account (8 hex digits of a hash of the
/// user name), for the per-user folder under ProgramData.
pub fn user_tag() -> String {
    use sha2::{Digest, Sha256};
    let name = std::env::var_os("USERNAME").or_else(|| std::env::var_os("USER")).unwrap_or_default();
    crate::packs::hex(&Sha256::digest(name.to_string_lossy().as_bytes()))[..8].to_string()
}

/// The candidate roots in order (see the module notes). `chosen`: the
/// folder the user picked in Settings, tried first.
pub fn candidates(chosen: Option<PathBuf>, exe_dir: Option<&Path>, data_dir: Option<&Path>) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Some(d) = chosen { out.push(d); }
    if let Some(d) = std::env::var_os("NOOR_ENGINE_ROOT") { out.push(PathBuf::from(d)); }
    if let Some(d) = exe_dir { out.push(d.join("work")); }
    if let Some(d) = data_dir { out.push(d.join("engines")); }
    if let Some(pd) = std::env::var_os("ProgramData") { out.push(PathBuf::from(pd).join("Noor").join(format!("u{}", user_tag()))); }
    out.push(std::env::temp_dir().join("noor"));
    let mut seen = Vec::<String>::new();
    out.retain(|p| {
        let k = p.to_string_lossy().to_lowercase();
        if seen.contains(&k) { false } else { seen.push(k); true }
    });
    out
}

/// Files the system itself puts in new folders (Finder, Explorer).
const SYSTEM_FILES: &[&str] = &[".DS_Store", "desktop.ini", "Thumbs.db"];

/// Creates the folder (and jobs/, cache/, packs/) and proves it can be
/// written, read back and cleaned.
///
/// `default`: one of Noor's own default folders (`candidates`). Only those
/// may be adopted when they hold just `jobs`, `cache` or `packs` (a root made
/// before the marker file existed). A folder chosen in Settings must already
/// be Noor's (it has the marker) or be empty, and only the folder itself is
/// made (its parent must exist). Errors never list what a folder holds (M-a).
pub fn probe(root: &Path, default: bool) -> Result<(), String> {
    if !is_safe_path(root) {
        return Err(format!("not an ASCII-only short path: {}", root.display()));
    }
    if crate::sys::is_remote(root) { return Err(format!("{} is on a network drive or behind a link", root.display())); }
    let made = if default { std::fs::create_dir_all(root) } else if root.is_dir() { Ok(()) } else { std::fs::create_dir(root) };
    made.map_err(|e| format!("cannot create {}: {e}", root.display()))?;
    // Checked again now that it exists: a link to a share shows only now (L-f).
    if crate::sys::is_remote(root) { return Err(format!("{} is on a network drive or behind a link", root.display())); }
    // Noor deletes old job folders and cache entries in the root, so a folder
    // that holds anything else is not taken over (a chosen D:\Shams, say).
    let mark = root.join(ROOT_MARK);
    if !mark.is_file() {
        let adoptable: &[&str] = if default { &["jobs", "cache", "packs"] } else { &[] };
        let others = std::fs::read_dir(root).map_err(|e| format!("cannot read {}: {e}", root.display()))?
            .flatten().map(|e| e.file_name().to_string_lossy().to_string())
            .any(|n| !adoptable.contains(&n.as_str()) && !SYSTEM_FILES.iter().any(|f| f.eq_ignore_ascii_case(&n)));
        if others { return Err(format!("{} is not empty; choose an empty folder (or one Noor made)", root.display())); }
        std::fs::write(&mark, "This folder holds Noor's engine runs, results cache and engine copies. Noor removes old files here by itself.\n").map_err(|e| format!("cannot write in {}: {e}", root.display()))?;
    }
    // Another account's folder (made in advance on a shared drive) is not used.
    crate::sys::private_dir(root, false)?;
    for sub in ["jobs", "cache", "packs"] {
        std::fs::create_dir_all(root.join(sub)).map_err(|e| format!("cannot create {}: {e}", root.join(sub).display()))?;
        crate::sys::private_dir(&root.join(sub), true)?;
    }
    let test = root.join("jobs").join(format!("probe-{}.tmp", std::process::id()));
    let data = b"noor engine root probe";
    std::fs::write(&test, data).map_err(|e| format!("cannot write in {}: {e}", root.display()))?;
    let back = std::fs::read(&test).map_err(|e| format!("cannot read back in {}: {e}", root.display()));
    let _ = std::fs::remove_file(&test);
    if back? != data { return Err(format!("read-back mismatch in {}", root.display())); }
    Ok(())
}

/// The first usable default candidate, or every candidate's reason for failing.
pub fn choose(cands: &[PathBuf]) -> Result<PathBuf, String> {
    let mut why = Vec::new();
    for c in cands {
        match probe(c, true) {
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
        assert!(check_chosen(Path::new("D:\\NoorWork")).is_ok());
        for bad in ["work", "C:", "C:\\", "C:x", "\\\\evil\\s", "//evil/s", "D:\\a\\..\\b", "D:\\Noor Work", "C:\\.", "D:\\x\\."] {
            assert!(check_chosen(Path::new(bad)).is_err(), "{bad}");
        }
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
    fn candidates_order_and_no_drive_roots() {
        let c = candidates(Some(PathBuf::from("E:/Labs/noor")), Some(Path::new("D:/Shams/app")), Some(Path::new("D:/Shams/app")));
        assert_eq!(c[0], PathBuf::from("E:/Labs/noor"));
        let i = if std::env::var_os("NOOR_ENGINE_ROOT").is_some() { 2 } else { 1 };
        assert_eq!(c[i], Path::new("D:/Shams/app").join("work"));
        assert_eq!(c[i + 1], Path::new("D:/Shams/app").join("engines"));
        assert!(c.last().unwrap().ends_with("noor"));
        // No bare drive root (D:\Noor) any more.
        assert!(c.iter().all(|p| p.components().count() > 2), "{c:?}");
        assert_eq!(user_tag().len(), 8);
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

    #[test]
    fn folders_with_other_files_are_not_taken_over() {
        let base = std::env::temp_dir().join(format!("noor-root-mark-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("mine")).unwrap();
        std::fs::write(base.join("mine").join("thesis.docx"), b"x").unwrap();
        let e = probe(&base.join("mine"), false).unwrap_err();
        assert!(e.contains("not empty") && !e.contains("thesis"), "names are not shown: {e}");
        // An older default root with only Noor's folders is adopted and marked...
        std::fs::create_dir_all(base.join("old").join("jobs")).unwrap();
        probe(&base.join("old"), true).unwrap();
        assert!(base.join("old").join(ROOT_MARK).is_file());
        probe(&base.join("old"), false).unwrap();
        // ...but a chosen folder holding only "jobs" (a renderer's, say) is not.
        std::fs::create_dir_all(base.join("render").join("jobs")).unwrap();
        assert!(probe(&base.join("render"), false).is_err());
        // Files the system adds to new folders do not count.
        std::fs::create_dir_all(base.join("new")).unwrap();
        std::fs::write(base.join("new").join("desktop.ini"), b"x").unwrap();
        probe(&base.join("new"), false).unwrap();
        // A chosen folder is made only if its parent exists.
        assert!(probe(&base.join("no").join("such"), false).is_err());
        let _ = std::fs::remove_dir_all(&base);
    }
}
