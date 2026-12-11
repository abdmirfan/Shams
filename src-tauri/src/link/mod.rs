//! Live link with Rhino 8 and Revit 2027 (docs/live-link.md).
//!
//! The plugins send meshes per layer / category to a small HTTP server on
//! 127.0.0.1 (server.rs). Noor keeps the last state (model.rs) and tells
//! the page with a `link-status` event; the page reads the state as a
//! .noorlink snapshot in 8 MB pieces and opens it with the normal import
//! pipeline, so analysis, roles, glass, materials and saving work as for a
//! file. Nothing here takes a file path from the network or the page: the
//! only file written is `live-link.json` (port + token, for the plugins) in
//! Noor's own app data folder.
//!
//! Commands: link_start, link_stop, link_status, link_snapshot_open,
//! link_snapshot_read, link_snapshot_close. All are async (never on the
//! window's thread): a commit can hold the model lock for a while on a very
//! large model, and dropping a snapshot can free large buffers.

pub mod http;
pub mod model;
pub mod protocol;
pub mod server;

use model::Snapshot;
use serde::Serialize;
use server::{Server, Status};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, Manager, State};

/// Snapshot pieces (the same size as the native core's, docs/native-core.md section 2).
pub const PIECE: usize = 8 << 20;
/// Snapshots open at once, and how long an untouched one is kept.
const MAX_SNAPSHOTS: usize = 2;
const SNAPSHOT_TTL: Duration = Duration::from_secs(120);
/// The file the plugins read to find Noor (app data folder).
pub const DISCOVERY_FILE: &str = "live-link.json";

struct Running {
    server: Server,
    file: Option<PathBuf>,
}

impl Drop for Running {
    fn drop(&mut self) {
        // The token is useless once the server stops; the file goes with it.
        if let Some(f) = &self.file {
            let _ = std::fs::remove_file(f);
        }
    }
}

#[derive(Default)]
pub struct LinkState {
    running: Mutex<Option<Running>>,
    snapshots: Mutex<HashMap<String, (Arc<Snapshot>, Instant)>>,
    seq: AtomicU64,
}

impl LinkState {
    /// Stops the server (window closed, app exit).
    pub fn shutdown(&self) {
        if let Ok(mut r) = self.running.lock() {
            r.take();
        }
        if let Ok(mut s) = self.snapshots.lock() {
            s.clear();
        }
    }
}

fn stopped() -> Status {
    Status::default()
}

/// Writes live-link.json (port, token) for the plugins: a new file renamed over the old one.
/// The file is made readable by this user only before the token goes in (on Windows a
/// protected ACL: the app data folder may be a junction to a drive where other accounts can
/// read). When that cannot be done the file is not written: the plugins then need the link
/// code, and Noor says so (Status.discovery).
fn write_discovery(app: &AppHandle, port: u16, token: &str) -> Option<PathBuf> {
    let dir = app.path().app_data_dir().ok()?;
    match write_discovery_in(&dir, port, token) {
        Ok(p) => Some(p),
        Err(e) => {
            eprintln!("[Noor] live link: discovery file not written ({e}); plugins need the link code");
            None
        }
    }
}

fn write_discovery_in(dir: &std::path::Path, port: u16, token: &str) -> std::io::Result<PathBuf> {
    use std::io::Write;
    std::fs::create_dir_all(dir)?;
    let path = dir.join(DISCOVERY_FILE);
    let tmp = dir.join(format!("{DISCOVERY_FILE}.tmp"));
    let body = serde_json::json!({ "app": "Noor", "protocol": protocol::VERSION, "port": port, "token": token, "pid": std::process::id() });
    let write = || -> std::io::Result<()> {
        let _ = std::fs::remove_file(&tmp);
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        private::exclusive(&mut opts);
        let mut f = opts.open(&tmp)?;
        private::owner_only(&tmp, &f)?;
        f.write_all(&serde_json::to_vec_pretty(&body).map_err(std::io::Error::other)?)?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, &path)
    };
    write().inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })?;
    Ok(path)
}

/// Owner-only permissions for the discovery file (empty when this is called).
mod private {
    use std::fs::File;
    use std::io;
    use std::path::Path;

    /// Opened so that nobody else can open the file before its permissions are set (re-review
    /// W1): created with mode 0600 on Unix; on Windows no sharing at all (other opens fail until
    /// the handle is closed), with the right to change the file's DACL through this handle.
    #[cfg(unix)]
    pub fn exclusive(o: &mut std::fs::OpenOptions) {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }

    #[cfg(windows)]
    pub fn exclusive(o: &mut std::fs::OpenOptions) {
        use std::os::windows::fs::OpenOptionsExt;
        const GENERIC_READ: u32 = 0x8000_0000;
        const GENERIC_WRITE: u32 = 0x4000_0000;
        const READ_CONTROL: u32 = 0x0002_0000;
        const WRITE_DAC: u32 = 0x0004_0000;
        o.share_mode(0).access_mode(GENERIC_READ | GENERIC_WRITE | READ_CONTROL | WRITE_DAC);
    }

    #[cfg(not(any(unix, windows)))]
    pub fn exclusive(_o: &mut std::fs::OpenOptions) {}

    #[cfg(unix)]
    pub fn owner_only(_path: &Path, f: &File) -> io::Result<()> {
        use std::os::unix::fs::PermissionsExt;
        f.set_permissions(std::fs::Permissions::from_mode(0o600))
    }

    /// A protected DACL (no inherited entries): full access for the file's owner (OW, the
    /// user Noor runs as) and SYSTEM, nobody else. Set through the open handle (the file is
    /// not shared, so it cannot be opened by name meanwhile).
    #[cfg(windows)]
    pub fn owner_only(_path: &Path, f: &File) -> io::Result<()> {
        use std::os::windows::ffi::OsStrExt;
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Foundation::{LocalFree, ERROR_SUCCESS};
        use windows_sys::Win32::Security::Authorization::{ConvertStringSecurityDescriptorToSecurityDescriptorW, SetSecurityInfo, SDDL_REVISION_1, SE_FILE_OBJECT};
        use windows_sys::Win32::Security::{GetSecurityDescriptorDacl, ACL, DACL_SECURITY_INFORMATION, PROTECTED_DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR};
        let wide = |s: &std::ffi::OsStr| s.encode_wide().chain(std::iter::once(0)).collect::<Vec<u16>>();
        let sddl = wide(std::ffi::OsStr::new("D:P(A;;FA;;;OW)(A;;FA;;;SY)"));
        // SAFETY: plain Win32 calls with NUL-terminated buffers that outlive them; the
        // descriptor the system allocates is freed with LocalFree below.
        unsafe {
            let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
            if ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl.as_ptr(), SDDL_REVISION_1, &mut sd, std::ptr::null_mut()) == 0 {
                return Err(io::Error::last_os_error());
            }
            let (mut present, mut defaulted) = (0, 0);
            let mut dacl: *mut ACL = std::ptr::null_mut();
            let got = GetSecurityDescriptorDacl(sd, &mut present, &mut dacl, &mut defaulted);
            let r = if got == 0 || present == 0 {
                Err(io::Error::last_os_error())
            } else {
                let e = SetSecurityInfo(f.as_raw_handle() as _, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION, std::ptr::null_mut(), std::ptr::null_mut(), dacl, std::ptr::null());
                if e == ERROR_SUCCESS { Ok(()) } else { Err(io::Error::from_raw_os_error(e as i32)) }
            };
            LocalFree(sd as _);
            r
        }
    }

    #[cfg(not(any(unix, windows)))]
    pub fn owner_only(_path: &Path, _f: &File) -> io::Result<()> {
        Err(io::Error::other("no owner-only permissions on this platform"))
    }
}

/// Starts the link (a no-op when it runs): a new token, a port from 47960, live-link.json.
#[tauri::command(async)]
pub fn link_start(app: AppHandle, state: State<'_, LinkState>) -> Result<Status, String> {
    crate::guard::sync(|| {
        let mut r = state.running.lock().map_err(|_| "link state poisoned")?;
        if let Some(run) = r.as_ref() {
            return Ok(run.server.shared.status());
        }
        let token = server::new_token()?;
        let emitter = app.clone();
        let notify = Box::new(move |s: Status| {
            let _ = emitter.emit("link-status", s);
        });
        let srv = Server::start(server::DEFAULT_PORT..server::DEFAULT_PORT + server::PORT_TRIES, token.clone(), notify)?;
        let file = write_discovery(&app, srv.port(), &token);
        srv.shared.discovery.store(file.is_some(), Ordering::SeqCst);
        srv.shared.changed();
        let status = srv.shared.status();
        *r = Some(Running { server: srv, file });
        Ok(status)
    })
}

/// Stops the link: the port closes, the token and live-link.json go. The last model stays in the page.
#[tauri::command(async)]
pub fn link_stop(app: AppHandle, state: State<'_, LinkState>) -> Status {
    state.shutdown();
    let _ = app.emit("link-status", stopped());
    stopped()
}

#[tauri::command(async)]
pub fn link_status(state: State<'_, LinkState>) -> Status {
    state.running.lock().ok().and_then(|r| r.as_ref().map(|run| run.server.shared.status())).unwrap_or_else(stopped)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotInfo {
    id: String,
    revision: u64,
    length: u64,
    name: String,
}

/// Takes a snapshot of the current model (shares the records; nothing is copied) for reading in pieces.
#[tauri::command(async)]
pub fn link_snapshot_open(state: State<'_, LinkState>) -> Result<SnapshotInfo, String> {
    crate::guard::sync(|| {
        let snap = {
            let r = state.running.lock().map_err(|_| "link state poisoned")?;
            let run = r.as_ref().ok_or("the live link is not running")?;
            let m = run.server.shared.model.lock().map_err(|_| "link model poisoned")?;
            m.snapshot().ok_or("nothing received yet")?
        };
        let id = format!("s{}", state.seq.fetch_add(1, Ordering::SeqCst));
        let info = SnapshotInfo { id: id.clone(), revision: snap.revision, length: snap.len, name: snap.name.clone() };
        let mut s = state.snapshots.lock().map_err(|_| "snapshot table poisoned")?;
        let now = Instant::now();
        s.retain(|_, (_, t)| now.duration_since(*t) < SNAPSHOT_TTL);
        while s.len() >= MAX_SNAPSHOTS {
            let oldest = s.iter().min_by_key(|(_, (_, t))| *t).map(|(k, _)| k.clone());
            match oldest {
                Some(k) => s.remove(&k),
                None => break,
            };
        }
        s.insert(id, (Arc::new(snap), now));
        Ok(info)
    })
}

/// Reads up to PIECE bytes of an open snapshot (raw bytes, off the window's thread).
#[tauri::command(async)]
pub fn link_snapshot_read(state: State<'_, LinkState>, id: String, offset: u64, length: usize) -> Result<Response, String> {
    crate::guard::sync(|| {
        let snap = {
            let mut s = state.snapshots.lock().map_err(|_| "snapshot table poisoned")?;
            let e = s.get_mut(&id).ok_or("snapshot expired or closed")?;
            e.1 = Instant::now();
            e.0.clone()
        };
        Ok(Response::new(snap.read(offset, length.min(PIECE))))
    })
}

#[tauri::command(async)]
pub fn link_snapshot_close(state: State<'_, LinkState>, id: String) {
    if let Ok(mut s) = state.snapshots.lock() {
        s.remove(&id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_discovery_file_is_for_this_user_only() {
        let dir = std::env::temp_dir().join(format!("noor-link-disc-{}", std::process::id()));
        let p = write_discovery_in(&dir, 47961, "0123456789abcdef0123456789abcdef").unwrap();
        let v: serde_json::Value = serde_json::from_slice(&std::fs::read(&p).unwrap()).unwrap();
        assert_eq!((v["app"].as_str(), v["port"].as_u64(), v["protocol"].as_u64()), (Some("Noor"), Some(47961), Some(1)));
        assert_eq!(v["pid"].as_u64(), Some(std::process::id() as u64));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&p).unwrap().permissions().mode() & 0o777, 0o600);
        }
        // Written again over the old one (a restart), still private.
        let p2 = write_discovery_in(&dir, 47962, "f".repeat(32).as_str()).unwrap();
        assert_eq!(p, p2);
        assert!(!dir.join(format!("{DISCOVERY_FILE}.tmp")).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
