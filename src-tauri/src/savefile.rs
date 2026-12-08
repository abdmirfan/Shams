//! Atomic file writes for project files, autosaves and recent.json (review
//! re-review R1 and R6).
//!
//! The bytes go to a new temporary file in the same folder as the target,
//! are flushed to disk (`sync_all`), and the temporary file is then renamed
//! over the target in one step (Windows: `MoveFileExW` with
//! `MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH`). If anything fails
//! (disk full, a USB stick pulled, a locked file), the temporary file is
//! removed and the target is left exactly as it was. There is no fallback
//! that writes over the user's file directly.
//!
//! Which paths the page may write (no arbitrary paths from the WebView):
//!  - kind "project": an absolute `.noor` path that the user chose in a
//!    dialog or opened (the fs plugin's runtime scope, which the dialog and
//!    the launch file add to and the persisted-scope plugin remembers), or a
//!    path inside the folders the capability already allows (Documents,
//!    Desktop, Downloads). A `.noor` added to a picked name without the
//!    extension is allowed too.
//!  - kind "appdata": `recent.json` or `autosave/<name>.autosave.noor` in
//!    the app data folder, nothing else.
//!
//! The bytes arrive as an upload written with `save_upload_piece` (8 MB
//! pieces, as the native core's uploads, docs/native-core.md section 2), so
//! large projects never cross the IPC bridge in one body.

use std::collections::HashMap;
use std::ffi::OsString;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_fs::FsExt;

/// Uploads being written for `save_file_atomic`, by upload id.
#[derive(Default)]
pub struct SaveUploads(Mutex<HashMap<String, Vec<u8>>>);

/// Largest file written at once (the 1.5 GB import limit inside a project, plus headroom).
const MAX_UPLOAD: usize = 3_000_000_000;

fn upload_id_ok(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn header<'a>(request: &'a Request<'_>, name: &str) -> Option<&'a str> {
    request.headers().get(name).and_then(|v| v.to_str().ok())
}

/// Writes one piece of an upload (headers noor-save, noor-offset, noor-total; raw body).
#[tauri::command]
pub fn save_upload_piece(state: State<'_, SaveUploads>, request: Request<'_>) -> Result<(), String> {
    let id = header(&request, "noor-save").ok_or("noor-save header missing")?;
    if !upload_id_ok(id) {
        return Err("bad upload id".into());
    }
    let offset: usize = header(&request, "noor-offset").and_then(|v| v.parse().ok()).ok_or("noor-offset header missing")?;
    let total: usize = header(&request, "noor-total").and_then(|v| v.parse().ok()).ok_or("noor-total header missing")?;
    if total > MAX_UPLOAD {
        return Err("file too large".into());
    }
    let InvokeBody::Raw(piece) = request.body() else { return Err("expected a binary body".into()) };
    let end = offset.checked_add(piece.len()).filter(|&e| e <= total).ok_or("piece runs past the upload size")?;
    let mut uploads = state.0.lock().map_err(|_| "upload table poisoned")?;
    let buf = uploads.entry(id.to_string()).or_insert_with(|| vec![0u8; total]);
    if buf.len() != total {
        return Err("upload size changed".into());
    }
    buf[offset..end].copy_from_slice(piece);
    Ok(())
}

/// Frees an abandoned upload.
#[tauri::command]
pub fn save_upload_free(state: State<'_, SaveUploads>, upload_id: String) {
    if let Ok(mut u) = state.0.lock() {
        u.remove(&upload_id);
    }
}

static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

/// The temporary sibling of `target`: same folder (so the rename stays on one volume), a name
/// no other writer uses.
fn temp_path(target: &Path) -> io::Result<PathBuf> {
    let dir = parent_dir(target)?;
    let mut name: OsString = target.file_name().ok_or_else(|| invalid("no file name"))?.to_os_string();
    name.push(format!(".{}-{}.tmp", std::process::id(), TMP_SEQ.fetch_add(1, Ordering::SeqCst)));
    Ok(dir.join(name))
}

fn parent_dir(target: &Path) -> io::Result<&Path> {
    target.parent().filter(|p| !p.as_os_str().is_empty()).ok_or_else(|| invalid("no folder"))
}

fn invalid(msg: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, msg.to_string())
}

/// Writes `target` atomically; `fill` writes the content into the temporary file.
/// On any error the temporary file is removed and `target` is untouched.
pub fn write_atomic_with(target: &Path, fill: impl FnOnce(&mut File) -> io::Result<()>) -> io::Result<()> {
    if target.is_dir() {
        return Err(invalid("the target is a folder"));
    }
    let tmp = temp_path(target)?;
    let result = (|| {
        let mut f = OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        fill(&mut f)?;
        f.flush()?;
        f.sync_all()?;
        drop(f);
        replace(&tmp, target)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

/// Writes `bytes` to `target` atomically (see the module notes).
pub fn write_atomic(target: &Path, bytes: &[u8]) -> io::Result<()> {
    write_atomic_with(target, |f| f.write_all(bytes))
}

/// Renames `from` over `to`. A file briefly held by another program (antivirus, a sync client)
/// is tried again a few times before giving up.
fn replace(from: &Path, to: &Path) -> io::Result<()> {
    let mut last = None;
    for attempt in 0..5 {
        if attempt > 0 {
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        match rename_replace(from, to) {
            Ok(()) => return Ok(()),
            Err(e) if e.kind() == io::ErrorKind::PermissionDenied || is_sharing_violation(&e) => last = Some(e),
            Err(e) => return Err(e),
        }
    }
    Err(last.unwrap_or_else(|| io::Error::other("rename failed")))
}

#[cfg(windows)]
fn is_sharing_violation(e: &io::Error) -> bool {
    // ERROR_SHARING_VIOLATION, ERROR_LOCK_VIOLATION
    matches!(e.raw_os_error(), Some(32) | Some(33))
}
#[cfg(not(windows))]
fn is_sharing_violation(_: &io::Error) -> bool {
    false
}

#[cfg(windows)]
fn rename_replace(from: &Path, to: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn MoveFileExW(existing: *const u16, new: *const u16, flags: u32) -> i32;
    }
    const MOVEFILE_REPLACE_EXISTING: u32 = 0x1;
    const MOVEFILE_WRITE_THROUGH: u32 = 0x8;
    let wide = |p: &Path| p.as_os_str().encode_wide().chain(std::iter::once(0)).collect::<Vec<u16>>();
    let (a, b) = (wide(from), wide(to));
    // SAFETY: both arguments are NUL-terminated UTF-16 strings that outlive the call.
    let ok = unsafe { MoveFileExW(a.as_ptr(), b.as_ptr(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH) };
    if ok != 0 {
        return Ok(());
    }
    let err = io::Error::last_os_error();
    // ERROR_FILENAME_EXCED_RANGE / ERROR_PATH_NOT_FOUND on very long paths: std's rename uses the
    // long-path form and also replaces an existing file on Windows.
    if matches!(err.raw_os_error(), Some(206) | Some(3)) {
        return fs::rename(from, to);
    }
    Err(err)
}

#[cfg(not(windows))]
fn rename_replace(from: &Path, to: &Path) -> io::Result<()> {
    fs::rename(from, to)?;
    // Make the rename itself durable.
    if let Ok(d) = File::open(parent_dir(to)?) {
        let _ = d.sync_all();
    }
    Ok(())
}

// ------------------------------------------------------------------ which paths

fn plain_absolute(p: &Path) -> bool {
    p.is_absolute() && p.components().all(|c| !matches!(c, Component::ParentDir | Component::CurDir))
}

fn ends_with_noor(p: &Path) -> bool {
    p.file_name()
        .and_then(|n| n.to_str())
        .map(|n| n.len() > ".noor".len() && n.to_lowercase().ends_with(".noor"))
        .unwrap_or(false)
}

/// A project file the page may write: absolute, no `..`, ends in `.noor`, and `allowed` (the
/// user picked or opened it, or it is in an allowed folder), or `allowed` for the same path
/// without the `.noor` the app appended to a picked name.
pub fn project_target(path: &str, allowed: impl Fn(&Path) -> bool) -> Result<PathBuf, String> {
    let p = PathBuf::from(path);
    if !plain_absolute(&p) {
        return Err("not an absolute path".into());
    }
    if !ends_with_noor(&p) {
        return Err("only .noor project files can be saved here".into());
    }
    let cut = path.len() - ".noor".len();
    if !path.is_char_boundary(cut) {
        return Err("only .noor project files can be saved here".into());
    }
    let stem = PathBuf::from(&path[..cut]);
    if allowed(&p) || allowed(&stem) {
        Ok(p)
    } else {
        Err("this file was not chosen in the Save dialog".into())
    }
}

/// A file in the app data folder: `recent.json` or `autosave/<name>.autosave.noor`.
pub fn appdata_target(base: &Path, rel: &str) -> Result<PathBuf, String> {
    if rel == "recent.json" {
        return Ok(base.join(rel));
    }
    let name = rel.strip_prefix("autosave/").ok_or("not an app data file")?;
    let stem = name.strip_suffix(".autosave.noor").ok_or("not an autosave file")?;
    let bad = stem.is_empty()
        || stem.len() > 200
        || stem.chars().all(|c| c == '.')
        || stem.chars().any(|c| matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control());
    if bad {
        return Err("bad autosave name".into());
    }
    Ok(base.join("autosave").join(name))
}

/// Inside one of the folders the capability lets the page write anyway (Documents, Desktop, Downloads).
fn in_user_folders(app: &AppHandle, p: &Path) -> bool {
    let paths = app.path();
    [paths.document_dir(), paths.desktop_dir(), paths.download_dir()]
        .into_iter()
        .flatten()
        .any(|d| p.starts_with(&d))
}

/// Writes an uploaded body (`save_upload_piece` pieces under `upload_id`) atomically.
/// `kind` "project": `path` is the project file. `kind` "appdata": `path` is relative to the app data folder.
#[tauri::command]
pub async fn save_file_atomic(app: AppHandle, state: State<'_, SaveUploads>, kind: String, path: String, upload_id: String) -> Result<(), String> {
    // Take the upload first, so it is freed whatever happens below.
    let bytes = state.0.lock().map_err(|_| "upload table poisoned")?.remove(&upload_id).ok_or_else(|| format!("no upload {upload_id}"))?;
    let target = match kind.as_str() {
        "project" => {
            let scope = app.fs_scope();
            project_target(&path, |p| (scope.is_allowed(p) && !scope.is_forbidden(p)) || in_user_folders(&app, p))?
        }
        "appdata" => {
            let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
            let t = appdata_target(&base, &path)?;
            fs::create_dir_all(parent_dir(&t).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
            t
        }
        _ => return Err("unknown kind".into()),
    };
    tauri::async_runtime::spawn_blocking(move || write_atomic(&target, &bytes))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("noor-atomic-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn leftovers(d: &Path) -> Vec<String> {
        fs::read_dir(d).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).filter(|n| n.ends_with(".tmp")).collect()
    }

    #[test]
    fn writes_a_new_file_and_replaces_an_existing_one() {
        let d = dir("replace");
        let f = d.join("tower.noor");
        write_atomic(&f, b"first").unwrap();
        assert_eq!(fs::read(&f).unwrap(), b"first");
        write_atomic(&f, b"second, longer").unwrap();
        assert_eq!(fs::read(&f).unwrap(), b"second, longer");
        write_atomic(&f, b"").unwrap();
        assert_eq!(fs::read(&f).unwrap(), b"");
        assert!(leftovers(&d).is_empty());
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn disk_full_part_way_leaves_the_original_untouched_and_no_temp_file() {
        let d = dir("enospc");
        let f = d.join("tower.noor");
        fs::write(&f, b"the only good copy").unwrap();
        let err = write_atomic_with(&f, |file| {
            file.write_all(b"half of the new pro")?;
            Err(io::Error::new(io::ErrorKind::StorageFull, "No space left on device"))
        })
        .unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::StorageFull);
        assert_eq!(fs::read(&f).unwrap(), b"the only good copy");
        assert!(leftovers(&d).is_empty(), "temp file left: {:?}", leftovers(&d));
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_missing_folder_fails_without_writing_anything() {
        let d = dir("missing");
        let f = d.join("no-such-folder").join("tower.noor");
        assert!(write_atomic(&f, b"x").is_err());
        assert!(!f.exists());
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_folder_as_target_fails_and_stays_a_folder() {
        let d = dir("isdir");
        let f = d.join("tower.noor");
        fs::create_dir(&f).unwrap();
        assert!(write_atomic(&f, b"x").is_err());
        assert!(f.is_dir());
        assert!(leftovers(&d).is_empty());
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn temp_files_are_siblings_with_unique_names() {
        let f = Path::new("/x/y/tower.noor");
        let (a, b) = (temp_path(f).unwrap(), temp_path(f).unwrap());
        assert_ne!(a, b);
        assert_eq!(a.parent(), f.parent());
        assert!(a.file_name().unwrap().to_string_lossy().starts_with("tower.noor."));
    }

    #[test]
    fn project_paths_must_be_chosen_absolute_noor_files() {
        let picked = |p: &Path| p == Path::new("/jobs/tower.noor") || p == Path::new("/jobs/house");
        assert!(project_target("/jobs/tower.noor", picked).is_ok());
        // a picked name without the extension gets .noor appended
        assert!(project_target("/jobs/house.noor", picked).is_ok());
        assert!(project_target("/jobs/house.NOOR", |p| p == Path::new("/jobs/house")).is_ok());
        assert!(project_target("/jobs/other.noor", picked).is_err());
        assert!(project_target("/jobs/tower.exe", |_| true).is_err());
        assert!(project_target("/jobs/.noor", |_| true).is_err());
        assert!(project_target("jobs/tower.noor", |_| true).is_err());
        assert!(project_target("/jobs/../etc/tower.noor", |_| true).is_err());
    }

    #[test]
    fn app_data_paths_are_only_recent_and_autosaves() {
        let base = Path::new("/appdata");
        assert_eq!(appdata_target(base, "recent.json").unwrap(), base.join("recent.json"));
        assert_eq!(appdata_target(base, "autosave/House.autosave.noor").unwrap(), base.join("autosave").join("House.autosave.noor"));
        assert!(appdata_target(base, "autosave/بيت.autosave.noor").is_ok());
        for bad in ["settings.json", "autosave/../x.autosave.noor", "autosave/a/b.autosave.noor", "autosave/.autosave.noor", "autosave/x.noor", "../recent.json", "autosave/a\\b.autosave.noor", "autosave/C:x.autosave.noor"] {
            assert!(appdata_target(base, bad).is_err(), "{bad}");
        }
    }
}
