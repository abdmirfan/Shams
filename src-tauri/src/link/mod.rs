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
//! link_snapshot_read, link_snapshot_close. None of them blocks the window's
//! thread: they are async or only touch small state.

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
fn write_discovery(app: &AppHandle, port: u16, token: &str) -> Option<PathBuf> {
    let dir = app.path().app_data_dir().ok()?;
    std::fs::create_dir_all(&dir).ok()?;
    let path = dir.join(DISCOVERY_FILE);
    let tmp = dir.join(format!("{DISCOVERY_FILE}.tmp"));
    let body = serde_json::json!({ "app": "Noor", "protocol": protocol::VERSION, "port": port, "token": token, "pid": std::process::id() });
    std::fs::write(&tmp, serde_json::to_vec_pretty(&body).ok()?).ok()?;
    std::fs::rename(&tmp, &path).ok()?;
    Some(path)
}

/// Starts the link (a no-op when it runs): a new token, a port from 47960, live-link.json.
#[tauri::command]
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

#[tauri::command]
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

#[tauri::command]
pub fn link_snapshot_close(state: State<'_, LinkState>, id: String) {
    if let Ok(mut s) = state.snapshots.lock() {
        s.remove(&id);
    }
}
