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
use std::time::{Duration, Instant};

use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_fs::FsExt;

/// One upload being written.
pub struct SaveUpload {
    data: Vec<u8>,
    touched: Instant,
}

/// Uploads being written for `save_file_atomic`, by upload id.
#[derive(Default)]
pub struct SaveUploads(Mutex<HashMap<String, SaveUpload>>);

/// Largest file written at once (the 1.5 GB import limit inside a project, plus headroom).
const MAX_UPLOAD: usize = 3_000_000_000;
/// Uploads being written together (a save, an autosave, recent.json), and their total size
/// (re-review S-5: the same limits as the core's uploads).
const MAX_UPLOADS: usize = 4;
const MAX_UPLOAD_BYTES: usize = 2 * MAX_UPLOAD;
/// An upload nobody wrote for this long is dropped (a page reload during a save).
const UPLOAD_TTL: Duration = Duration::from_secs(300);

fn evict(uploads: &mut HashMap<String, SaveUpload>) {
    let now = Instant::now();
    uploads.retain(|_, u| now.duration_since(u.touched) < UPLOAD_TTL);
}

fn upload_id_ok(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn header<'a>(request: &'a Request<'_>, name: &str) -> Option<&'a str> {
    request.headers().get(name).and_then(|v| v.to_str().ok())
}

/// Writes one piece of an upload (headers noor-save, noor-offset, noor-total; raw body).
/// Async (off the main thread) with a lazily zeroed, fallible buffer, as the core's uploads.
#[tauri::command(async)]
pub fn save_upload_piece(state: State<'_, SaveUploads>, request: Request<'_>) -> Result<(), String> {
    crate::guard::sync(|| {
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
        if !uploads.contains_key(id) {
            evict(&mut uploads);
            let (n, bytes) = uploads.values().fold((0, 0), |(n, b), u| (n + 1, b + u.data.len()));
            if n >= MAX_UPLOADS || bytes + total > MAX_UPLOAD_BYTES {
                return Err("too many saves at once".into());
            }
            let data = noor_core::mem::try_zeroed_bytes(total).map_err(|_| "out of memory for the save".to_string())?;
            uploads.insert(id.to_string(), SaveUpload { data, touched: Instant::now() });
        }
        let buf = uploads.get_mut(id).ok_or("upload vanished")?;
        if buf.data.len() != total {
            return Err("upload size changed".into());
        }
        buf.data[offset..end].copy_from_slice(piece);
        buf.touched = Instant::now();
        Ok(())
    })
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

/// A save cut off by closing the app or a crash leaves "<file>.<pid>-<n>.tmp"
/// beside the user's project (up to the model's size). The next save of the
/// same file removes such leftovers older than an hour (no save of one file
/// takes that long, so another window's write in progress is never touched).
fn sweep_stale_temps(target: &Path) {
    let (Ok(dir), Some(name)) = (parent_dir(target), target.file_name().and_then(|n| n.to_str())) else { return };
    let Ok(rd) = fs::read_dir(dir) else { return };
    let prefix = format!("{name}.");
    for e in rd.flatten() {
        let n = e.file_name();
        let Some(n) = n.to_str() else { continue };
        let Some(rest) = n.strip_prefix(&prefix).and_then(|r| r.strip_suffix(".tmp")) else { continue };
        let ours = rest.split_once('-').is_some_and(|(a, b)| !a.is_empty() && !b.is_empty() && a.bytes().chain(b.bytes()).all(|c| c.is_ascii_digit()));
        let old = e.metadata().ok().and_then(|m| m.modified().ok()).and_then(|t| t.elapsed().ok()).is_some_and(|age| age > std::time::Duration::from_secs(3600));
        if ours && old {
            let _ = fs::remove_file(e.path());
        }
    }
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
    write_atomic_commit(target, fill, || Ok(()))
}

/// As `write_atomic_with`; `commit` runs after the data is on disk, just
/// before the rename: an error from it (a cancel) leaves `target` untouched.
pub fn write_atomic_commit(target: &Path, fill: impl FnOnce(&mut File) -> io::Result<()>, commit: impl FnOnce() -> io::Result<()>) -> io::Result<()> {
    if target.is_dir() {
        return Err(invalid("the target is a folder"));
    }
    sweep_stale_temps(target);
    let tmp = temp_path(target)?;
    let result = (|| {
        let mut f = OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        fill(&mut f)?;
        f.flush()?;
        f.sync_all()?;
        drop(f);
        commit()?;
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
    if has_odd_name(&p) {
        return Err("not a usable file name".into());
    }
    let stem = PathBuf::from(&path[..cut]);
    if allowed(&p) || allowed(&stem) {
        Ok(p)
    } else {
        Err("this file was not chosen in the Save dialog".into())
    }
}

/// A file name Windows treats specially (re-review N-j): an alternate data
/// stream (`x:y.noor`, a colon after the drive) or a reserved device name
/// (`NUL.noor`, `COM1.noor`, ...). Refused on every system, so a project
/// path behaves the same everywhere.
pub(crate) fn has_odd_name(p: &Path) -> bool {
    let s = p.to_string_lossy();
    // A drive prefix `C:` is the only colon allowed.
    let rest = if s.len() >= 2 && s.as_bytes()[1] == b':' && s.as_bytes()[0].is_ascii_alphabetic() { &s[2..] } else { &s[..] };
    if rest.contains(':') {
        return true;
    }
    let stem = p.file_name().and_then(|n| n.to_str()).map(|n| n.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase()).unwrap_or_default();
    let reserved = ["CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"];
    if reserved.contains(&stem.as_str()) {
        return true;
    }
    let numbered = (stem.starts_with("COM") || stem.starts_with("LPT")) && stem.len() == 4 && stem.as_bytes()[3].is_ascii_digit();
    numbered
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

/// Where an app data file lives: autosaves (large: they embed the model) in
/// the local app data folder, which Windows never roams with a profile;
/// recent.json (small) in the roaming one, as before.
pub fn appdata_base(app: &AppHandle, rel: &str) -> Result<PathBuf, String> {
    let p = app.path();
    if rel.starts_with("autosave/") { p.app_local_data_dir() } else { p.app_data_dir() }.map_err(|e| e.to_string())
}

/// Move of autosaves from the roaming app data folder (Noor before 2.0 kept
/// them there) to the local one, at start-up on a background thread (the
/// roaming folder may be on a server: review NS4). The page finds a moved
/// file by its name (storage.ts readRecentFile), so recent.json is not
/// rewritten here, and nothing races the page's own writes of it.
pub fn migrate_autosaves(app: &AppHandle) {
    let (Ok(roaming), Ok(local)) = (app.path().app_data_dir(), app.path().app_local_data_dir()) else { return };
    let (from, to) = (roaming.join("autosave"), local.join("autosave"));
    if from == to {
        return;
    }
    std::thread::spawn(move || {
        for line in move_autosaves(&from, &to, |a, b| fs::rename(a, b)) {
            eprintln!("[Noor] autosave move: {line}");
        }
    });
}

/// Moves every `*.autosave.noor` (and `.shams`) file from `from` to `to`.
/// `rename` fails across volumes (a roaming folder redirected to a server):
/// the file is then copied (atomically: a temporary file, flushed, renamed
/// into place) and the original removed. A file already in `to` (an earlier
/// copy whose delete failed, or a newer autosave of the same project) only
/// has its roaming copy removed. Temporary files of interrupted writes older
/// than an hour go too, and the folder once it is empty. Returns what went
/// wrong (and what was moved), one line each, for the log: a file that could
/// not be moved stays, still listed, and is tried again at the next start.
pub fn move_autosaves(from: &Path, to: &Path, rename: impl Fn(&Path, &Path) -> io::Result<()>) -> Vec<String> {
    let mut log = Vec::new();
    let Ok(rd) = fs::read_dir(from) else { return log };
    if let Err(e) = fs::create_dir_all(to) {
        log.push(format!("cannot create {}: {e}", to.display()));
        return log;
    }
    for e in rd.flatten() {
        let (src, name) = (e.path(), e.file_name());
        let Some(n) = name.to_str() else { continue };
        let lower = n.to_ascii_lowercase();
        if !e.file_type().is_ok_and(|t| t.is_file()) {
            continue;
        }
        if lower.ends_with(".tmp") {
            let old = e.metadata().ok().and_then(|m| m.modified().ok()).and_then(|t| t.elapsed().ok()).is_some_and(|age| age > std::time::Duration::from_secs(3600));
            if old {
                let _ = fs::remove_file(&src);
            }
            continue;
        }
        if !(lower.ends_with(".autosave.noor") || lower.ends_with(".autosave.shams")) {
            continue;
        }
        let dst = to.join(&name);
        if dst.is_file() {
            if let Err(e) = fs::remove_file(&src) {
                log.push(format!("{n}: already moved, the old copy stays ({e})"));
            }
            continue;
        }
        if rename(&src, &dst).is_ok() {
            log.push(format!("{n}: moved"));
            continue;
        }
        let copied = write_atomic_with(&dst, |out| {
            let mut input = File::open(&src)?;
            io::copy(&mut input, out).map(|_| ())
        });
        match copied {
            Err(e) => log.push(format!("{n}: not moved, kept where it is ({e})")),
            Ok(()) => match fs::remove_file(&src) {
                Ok(()) => log.push(format!("{n}: copied")),
                Err(e) => log.push(format!("{n}: copied, the old copy stays until the next start ({e})")),
            },
        }
    }
    let _ = fs::remove_dir(from); // only if empty
    log
}

/// Inside one of the folders the capability lets the page write anyway (Documents, Desktop, Downloads).
pub(crate) fn in_user_folders(app: &AppHandle, p: &Path) -> bool {
    let paths = app.path();
    // Compared after resolving links and junctions (as the fs scope does), so a junction inside
    // Documents that points elsewhere does not count as Documents (review N5).
    let Some(real) = resolved(p) else { return false };
    [paths.document_dir(), paths.desktop_dir(), paths.download_dir()]
        .into_iter()
        .flatten()
        .filter_map(|d| fs::canonicalize(d).ok())
        .any(|d| real.starts_with(&d))
}

/// `p` with links resolved: the file itself if it exists, else its folder plus its name.
fn resolved(p: &Path) -> Option<PathBuf> {
    fs::canonicalize(p).ok().or_else(|| Some(fs::canonicalize(p.parent()?).ok()?.join(p.file_name()?)))
}

/// Writes an uploaded body (`save_upload_piece` pieces under `upload_id`) atomically.
/// `kind` "project": `path` is the project file. `kind` "appdata": `path` is relative to the app data folder.
#[tauri::command]
pub async fn save_file_atomic(app: AppHandle, state: State<'_, SaveUploads>, kind: String, path: String, upload_id: String) -> Result<(), String> {
    crate::guard::guarded(async move {
        // Take the upload first, so it is freed whatever happens below.
        let bytes = state.0.lock().map_err(|_| "upload table poisoned")?.remove(&upload_id).ok_or_else(|| format!("no upload {upload_id}"))?.data;
        let target = match kind.as_str() {
            "project" => {
                let scope = app.fs_scope();
                project_target(&path, |p| (scope.is_allowed(p) && !scope.is_forbidden(p)) || in_user_folders(&app, p))?
            }
            "appdata" => {
                let t = appdata_target(&appdata_base(&app, &path)?, &path)?;
                fs::create_dir_all(parent_dir(&t).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
                t
            }
            _ => return Err("unknown kind".into()),
        };
        tauri::async_runtime::spawn_blocking(move || write_atomic(&target, &bytes))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| e.to_string())
    })
    .await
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
    fn autosaves_move_out_of_roaming_even_where_rename_cannot() {
        // Review NS4: with AppData\Roaming redirected to a server, rename to the local folder fails
        // (another volume). The files are copied and the roaming ones removed; never silently left.
        let d = dir("migrate");
        let (from, to) = (d.join("roaming"), d.join("local"));
        fs::create_dir_all(&from).unwrap();
        fs::create_dir_all(to.join("Stuck.autosave.noor")).unwrap(); // a folder in the way: cannot be copied over
        for (n, b) in [("House.autosave.noor", "house"), ("Old.autosave.shams", "old"), ("Twice.autosave.noor", "roaming"), ("Stuck.autosave.noor", "stuck"), ("notes.txt", "keep")] {
            fs::write(from.join(n), b).unwrap();
        }
        fs::write(to.join("Twice.autosave.noor"), "local").unwrap(); // copied before, the delete failed
        let cross_volume = |_: &Path, _: &Path| -> io::Result<()> { Err(io::Error::new(io::ErrorKind::CrossesDevices, "not the same device")) };
        let log = move_autosaves(&from, &to, cross_volume);
        assert_eq!(fs::read_to_string(to.join("House.autosave.noor")).unwrap(), "house");
        assert_eq!(fs::read_to_string(to.join("Old.autosave.shams")).unwrap(), "old");
        assert_eq!(fs::read_to_string(to.join("Twice.autosave.noor")).unwrap(), "local");
        for gone in ["House.autosave.noor", "Old.autosave.shams", "Twice.autosave.noor"] {
            assert!(!from.join(gone).exists(), "{gone} left in roaming");
        }
        // The one that could not be copied stays (still listed, tried again at the next start) and is logged.
        assert_eq!(fs::read_to_string(from.join("Stuck.autosave.noor")).unwrap(), "stuck");
        assert!(log.iter().any(|l| l.starts_with("Stuck.autosave.noor: not moved")), "{log:?}");
        assert!(log.iter().any(|l| l == "House.autosave.noor: copied"), "{log:?}");
        assert!(from.join("notes.txt").exists(), "other files are not touched");
        assert!(leftovers(&to).is_empty(), "no temporary files left");
        // Where rename works it is used, and the emptied folder goes.
        fs::remove_file(from.join("notes.txt")).unwrap();
        fs::remove_dir(to.join("Stuck.autosave.noor")).unwrap();
        let log = move_autosaves(&from, &to, |a, b| fs::rename(a, b));
        assert_eq!(log, ["Stuck.autosave.noor: moved"]);
        assert!(!from.exists());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn odd_windows_names_refused() {
        let yes = |_: &Path| true;
        #[cfg(windows)]
        let (ads, nul, com, ok) = ("C:\\p\\x:y.noor", "C:\\p\\NUL.noor", "C:\\p\\com1.noor", "C:\\p\\console.noor");
        #[cfg(not(windows))]
        let (ads, nul, com, ok) = ("/p/x:y.noor", "/p/NUL.noor", "/p/com1.noor", "/p/console.noor");
        assert!(project_target(ads, yes).is_err());
        assert!(project_target(nul, yes).is_err());
        assert!(project_target(com, yes).is_err());
        assert!(project_target(ok, yes).is_ok());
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
        // "/jobs" has no drive letter, so it is not absolute on Windows (Windows check, 2026-12-11).
        let a = |p: &str| if cfg!(windows) { format!("C:{p}") } else { p.to_string() };
        let (tower, house) = (a("/jobs/tower.noor"), a("/jobs/house"));
        let picked = |p: &Path| p == Path::new(&tower) || p == Path::new(&house);
        assert!(project_target(&a("/jobs/tower.noor"), picked).is_ok());
        // a picked name without the extension gets .noor appended
        assert!(project_target(&a("/jobs/house.noor"), picked).is_ok());
        assert!(project_target(&a("/jobs/house.NOOR"), |p| p == Path::new(&house)).is_ok());
        assert!(project_target(&a("/jobs/other.noor"), picked).is_err());
        assert!(project_target(&a("/jobs/tower.exe"), |_| true).is_err());
        assert!(project_target(&a("/jobs/.noor"), |_| true).is_err());
        assert!(project_target("jobs/tower.noor", |_| true).is_err());
        assert!(project_target(&a("/jobs/../etc/tower.noor"), |_| true).is_err());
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

    #[test]
    fn a_cancel_at_the_commit_point_leaves_the_file_and_old_temps_are_swept() {
        let d = dir("commit");
        let target = d.join("House.noor");
        fs::write(&target, b"old").unwrap();
        // Cancelled just before the rename: the old file stays, no temp left.
        let r = write_atomic_commit(&target, |f| f.write_all(b"new"), || Err(io::Error::from(io::ErrorKind::Interrupted)));
        assert_eq!(r.unwrap_err().kind(), io::ErrorKind::Interrupted);
        assert_eq!(fs::read(&target).unwrap(), b"old");
        // Leftovers of a save cut off an hour ago go; a fresh one (another window writing) and other files stay.
        let stale = d.join("House.noor.4242-7.tmp");
        let fresh = d.join("House.noor.4243-0.tmp");
        let other = d.join("Other.noor.1-1.tmp");
        for f in [&stale, &fresh, &other] {
            fs::write(f, b"x").unwrap();
        }
        let hour_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(7200);
        for f in [&stale, &other] {
            fs::File::options().write(true).open(f).unwrap().set_modified(hour_ago).unwrap();
        }
        write_atomic(&target, b"new").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"new");
        assert!(!stale.exists());
        assert!(fresh.exists());
        assert!(other.exists(), "another project's temp is not this save's business");
        let _ = fs::remove_dir_all(&d);
    }
}
