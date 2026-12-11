//! Tauri commands for the engine runner (noor-engines). The runner itself
//! has no Tauri dependency; this file only finds the folders, turns runner
//! events into `engine-progress` events and runs jobs on blocking threads.
//!
//! Commands: `engine_status`, `engine_set_root`, `engine_pick_root`, `engine_info`, `engine_run`,
//! `engine_cancel`, `engine_cleanup`, and for big files `engine_write`,
//! `engine_read`, `engine_file_size`, `engine_fork`. The older `radiance_*` commands (radiance.rs) are thin
//! wrappers over the same runner, so Radiance and every other engine share
//! one job root, one CPU/RAM budget and one cancel table.

use noor_engines::{root, Budget, EngineInfo, Event, JobRequest, JobResult, OnEvent, Runner, Scheduler, Usage};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

/// The runner, or why none could start (no usable ASCII folder). Replaced
/// when the user chooses another folder in Settings.
pub struct EngineState {
    runner: RwLock<Result<Arc<Runner>, String>>,
    /// The folder the user chose, if any (else a default was used).
    chosen: RwLock<Option<PathBuf>>,
    /// Set while engine_set_root switches folders: a second switch is refused (L-2).
    switching: std::sync::atomic::AtomicBool,
    app: tauri::AppHandle,
}

impl EngineState {
    pub fn runner(&self) -> Result<Arc<Runner>, String> { self.runner.read().map_err(|_| "engine state poisoned".to_string())?.clone() }
}

/// Engines whose bundled packs ship inside the app's resources.
const BUNDLED: &[&str] = &["radiance", "energyplus"];
/// Settings files in the app's own data folder (per user).
const ROOT_SETTING: &str = "engine-root.txt";
const SECRET_FILE: &str = "engine-cache-secret.bin";

fn data_dir(app: &tauri::AppHandle) -> Option<PathBuf> { app.path().app_local_data_dir().ok() }

/// The per-user cache secret (cache.rs), made on first use. Without a data
/// folder it lives for this session only (the cache then never hits across sessions).
fn secret(app: &tauri::AppHandle) -> [u8; 32] {
    let mut s = [0u8; 32];
    let file = data_dir(app).map(|d| d.join(SECRET_FILE));
    if let Some(b) = file.as_ref().and_then(|f| std::fs::read(f).ok()).filter(|b| b.len() == 32) {
        s.copy_from_slice(&b);
        return s;
    }
    if getrandom::fill(&mut s).is_err() {
        // No OS randomness: a session-only secret from the clock and the address space.
        let seed = format!("{:?}{:p}{}", std::time::SystemTime::now(), &s, std::process::id());
        s.copy_from_slice(&noor_engines::cache::KeyBuilder::default().part("seed", seed.as_bytes()).finish().as_bytes()[..32]);
        return s;
    }
    if let Some(f) = file {
        let _ = std::fs::create_dir_all(f.parent().unwrap_or(Path::new(".")));
        let _ = std::fs::write(&f, s);
    }
    s
}

fn start(app: &tauri::AppHandle, chosen: Option<PathBuf>) -> Result<Arc<Runner>, String> {
    let exe_dir = std::env::current_exe().ok().and_then(|p| p.parent().map(PathBuf::from));
    // A folder chosen in Settings must work: no silent fall-back to a default.
    let root = match chosen {
        Some(c) => root::probe(&c, false).map(|_| c)?,
        None => root::choose(&root::candidates(None, exe_dir.as_deref(), data_dir(app).as_deref()))?,
    };
    let res = app.path().resource_dir().ok();
    let mut bundled = HashMap::new();
    for id in BUNDLED {
        // Radiance ships at resources/radiance (tools/radiance/fetch.mjs); others at resources/engines/<id>.
        let dirs: Vec<PathBuf> = res.iter().flat_map(|r| [r.join(id), r.join("engines").join(id)]).collect();
        bundled.insert(id.to_string(), dirs);
    }
    let runner = Arc::new(Runner::new(root, bundled, Scheduler::new(Budget::for_machine()), secret(app)));
    // Job folders left by a crash or a power cut (older than a day) and temp folders of
    // interrupted pack copies, removed in the background.
    let r2 = runner.clone();
    std::thread::spawn(move || r2.housekeeping(Duration::from_secs(24 * 3600)));
    Ok(runner)
}

/// Chooses the engine root and starts the runner (app setup). Never fails the
/// app: without a root, engine commands report the reason.
pub fn init(app: &tauri::AppHandle) -> EngineState {
    let chosen = data_dir(app)
        .and_then(|d| std::fs::read_to_string(d.join(ROOT_SETTING)).ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from);
    EngineState { runner: RwLock::new(start(app, chosen.clone())), chosen: RwLock::new(chosen), switching: Default::default(), app: app.clone() }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    root: Option<String>,
    /// True when the folder was chosen in Settings (else a default).
    chosen: bool,
    error: Option<String>,
    usage: Option<Usage>,
}

#[tauri::command]
pub fn engine_status(state: tauri::State<'_, EngineState>) -> Status {
    let chosen = state.chosen.read().map(|c| c.is_some()).unwrap_or(false);
    match state.runner() {
        Ok(r) => Status { root: Some(r.root.display().to_string()), chosen, error: None, usage: Some(r.usage()) },
        Err(e) => Status { root: None, chosen, error: Some(e), usage: None },
    }
}

/// Goes back to the default folder for engine runs (Settings, "Use default").
/// The page never names a folder: a chosen folder comes only from the
/// folder dialog of `engine_pick_root`, so a page script cannot point engine
/// runs (which create and delete job folders) at a folder the user did not pick.
/// Returns the folder now in use.
#[tauri::command]
pub async fn engine_set_root(state: tauri::State<'_, EngineState>, path: Option<String>) -> Result<String, String> {
    if path.is_some() { return Err("Choose the engine folder with the folder dialog (Settings).".into()); }
    apply_root(&state, None).await
}

/// Opens the system folder dialog and, if the user picks a folder, makes it
/// the folder for engine runs (see `apply_root`). `Ok(None)` when the dialog
/// was cancelled (nothing changes).
#[tauri::command]
pub async fn engine_pick_root(state: tauri::State<'_, EngineState>, title: String) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let title: String = title.chars().take(120).collect();
    let app = state.app.clone();
    // The blocking dialog must not run on the main thread (it would wait on itself).
    let picked = tauri::async_runtime::spawn_blocking(move || app.dialog().file().set_title(title).blocking_pick_folder())
        .await.map_err(|e| e.to_string())?;
    let Some(fp) = picked else { return Ok(None) };
    let path = fp.into_path().map_err(|e| e.to_string())?;
    apply_root(&state, Some(path)).await.map(Some)
}

/// Sets the folder for engine runs, or the default with `None`. The folder
/// must be a full local path (no network share, not a drive's root),
/// ASCII-only, short and without spaces; it is created and tested first.
/// Refused while engine runs are going on: the current runner stops taking
/// runs first, so nothing can start on the old folder during the switch. Jobs
/// that kept files in the old folder are removed once the new one is in use.
/// Returns the folder now in use.
async fn apply_root(state: &EngineState, picked: Option<PathBuf>) -> Result<String, String> {
    // Trailing separators go (L-7: "D:\\x\\link\\" might be opened through the link); "/" stays as it is, to be refused.
    let chosen = picked.map(|p| { let s = p.to_string_lossy().into_owned(); let t = s.trim(); let u = t.trim_end_matches(['\\', '/']); PathBuf::from(if u.is_empty() { t } else { u }) })
        .filter(|p| !p.as_os_str().is_empty());
    if let Some(c) = &chosen { root::check_chosen(c)?; }
    use std::sync::atomic::Ordering;
    if state.switching.swap(true, Ordering::SeqCst) { return Err("The engine folder is already being changed.".into()); }
    struct Done<'a>(&'a std::sync::atomic::AtomicBool);
    impl Drop for Done<'_> { fn drop(&mut self) { self.0.store(false, Ordering::SeqCst); } }
    let _done = Done(&state.switching);
    let old = state.runner().ok();
    // The same folder again (Settings saved unchanged): nothing to switch, and
    // jobs between their steps keep their files (L-a).
    let key = |p: &Option<PathBuf>| p.as_ref().map(|p| {
        let t = p.to_string_lossy().replace('/', "\\");
        let t = t.trim_end_matches('\\').to_string();
        if cfg!(windows) { t.to_lowercase() } else { t }
    });
    let same = key(&*state.chosen.read().map_err(|_| "engine state poisoned")?) == key(&chosen);
    if same { if let Some(r) = &old { return Ok(r.root.display().to_string()); } }
    if let Some(r) = &old { r.close()?; }
    let app = state.app.clone();
    let c2 = chosen.clone();
    let started = tauri::async_runtime::spawn_blocking(move || start(&app, c2)).await.map_err(|e| e.to_string()).and_then(|r| r);
    let runner = match started {
        Ok(r) => r,
        Err(e) => { if let Some(r) = &old { r.reopen(); } return Err(e); }
    };
    if let Some(d) = data_dir(&state.app) {
        let f = d.join(ROOT_SETTING);
        let saved = match &chosen {
            Some(c) => std::fs::create_dir_all(&d).and_then(|_| std::fs::write(&f, c.to_string_lossy().as_bytes())),
            None => std::fs::remove_file(&f).or_else(|e| if e.kind() == std::io::ErrorKind::NotFound { Ok(()) } else { Err(e) }),
        };
        if let Err(e) = saved {
            if let Some(r) = &old { r.reopen(); }
            return Err(format!("The folder works but the setting could not be saved: {e}"));
        }
    }
    if let Some(r) = &old {
        r.discard_kept();
        // The old folder's engine copies are no longer held open (L-b).
        if r.root != runner.root { noor_engines::packs::release_held(&r.root); }
    }
    let shown = runner.root.display().to_string();
    *state.runner.write().map_err(|_| "engine state poisoned")? = Ok(runner);
    *state.chosen.write().map_err(|_| "engine state poisoned")? = chosen;
    Ok(shown)
}

#[tauri::command]
pub async fn engine_info(state: tauri::State<'_, EngineState>, engine: String) -> Result<EngineInfo, String> {
    let r = state.runner()?;
    // The first call verifies the pack's checksums: off the async threads.
    tauri::async_runtime::spawn_blocking(move || r.info(&engine)).await.map_err(|e| e.to_string())
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Progress {
    job_id: String,
    /// "queued" | "started" | "line"
    kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    position: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    line: Option<String>,
}

/// Turns runner events into `engine-progress` events (lines at most ~10 a
/// second; the last lines are in the result anyway), plus the old
/// `radiance-progress` line events when `legacy` is set.
pub fn emitter(app: tauri::AppHandle, job_id: String, legacy: bool) -> OnEvent {
    let last = Mutex::new(Instant::now() - Duration::from_secs(1));
    Arc::new(move |e: Event| {
        let p = match e {
            Event::Queued(pos) => Progress { job_id: job_id.clone(), kind: "queued", position: Some(pos), line: None },
            Event::Started => Progress { job_id: job_id.clone(), kind: "started", position: None, line: None },
            Event::Line(l) => {
                let Ok(mut t) = last.lock() else { return };
                if t.elapsed() < Duration::from_millis(100) { return; }
                *t = Instant::now();
                if legacy {
                    let _ = app.emit("radiance-progress", serde_json::json!({ "jobId": job_id, "line": l }));
                }
                Progress { job_id: job_id.clone(), kind: "line", position: None, line: Some(l) }
            }
        };
        let _ = app.emit("engine-progress", p);
    })
}

pub async fn run_job(app: tauri::AppHandle, runner: Arc<Runner>, req: JobRequest, legacy: bool) -> Result<JobResult, String> {
    let on = emitter(app, req.job_id.clone(), legacy);
    tauri::async_runtime::spawn_blocking(move || crate::guard::sync(|| runner.run(req, on))).await.map_err(|e| e.to_string())?
}

/// Runs one whitelisted program of one engine. Errors: "cancelled", the
/// program's stderr tail when it fails, or the policy's reason.
#[tauri::command]
pub async fn engine_run(app: tauri::AppHandle, state: tauri::State<'_, EngineState>, req: JobRequest) -> Result<JobResult, String> {
    let r = state.runner()?;
    crate::guard::guarded(run_job(app, r, req, false)).await
}

#[tauri::command]
pub fn engine_cancel(state: tauri::State<'_, EngineState>, job_id: String) -> Result<bool, String> {
    crate::guard::sync(|| state.runner()?.cancel(&job_id))
}

/// Removes a kept job folder (on a blocking thread: a big folder takes a while).
pub async fn cleanup_job(state: tauri::State<'_, EngineState>, job_id: String) -> Result<(), String> {
    let r = state.runner()?;
    tauri::async_runtime::spawn_blocking(move || crate::guard::sync(|| r.cleanup(&job_id))).await.map_err(|e| e.to_string())?
}

fn header<'a>(request: &'a tauri::ipc::Request<'_>, name: &str) -> Result<&'a str, String> {
    request.headers().get(name).and_then(|v| v.to_str().ok()).ok_or_else(|| format!("{name} header missing"))
}

/// Writes one part of a big input file into a job folder before its run
/// (raw binary body; headers noor-engine, noor-job, noor-name, noor-offset).
/// The file is checked like any input when the job runs. Returns the file's
/// length after the part.
#[tauri::command(async)]
pub fn engine_write(state: tauri::State<'_, EngineState>, request: tauri::ipc::Request<'_>) -> Result<u64, String> {
    crate::guard::sync(|| {
        let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("expected a binary body".into()) };
        let offset: u64 = header(&request, "noor-offset")?.parse().map_err(|_| "bad noor-offset")?;
        state.runner()?.write_part(header(&request, "noor-engine")?, header(&request, "noor-job")?, header(&request, "noor-name")?, offset, bytes)
    })
}

/// Reads part of a file a kept job left (raw binary response, no base64).
#[tauri::command(async)]
pub fn engine_read(state: tauri::State<'_, EngineState>, job_id: String, name: String, offset: u64, length: u64) -> Result<tauri::ipc::Response, String> {
    crate::guard::sync(|| Ok(tauri::ipc::Response::new(state.runner()?.read_part(&job_id, &name, offset, length)?)))
}

/// Size of a file a kept job left.
#[tauri::command]
pub fn engine_file_size(state: tauri::State<'_, EngineState>, job_id: String, name: String) -> Result<u64, String> {
    crate::guard::sync(|| state.runner()?.file_size(&job_id, &name))
}

/// Starts a new kept job from copies of some files of a kept job (parallel
/// steps on what one job prepared). Copying runs on a blocking thread.
#[tauri::command]
pub async fn engine_fork(state: tauri::State<'_, EngineState>, job_id: String, new_job_id: String, names: Vec<String>) -> Result<(), String> {
    let r = state.runner()?;
    tauri::async_runtime::spawn_blocking(move || r.fork(&job_id, &new_job_id, &names)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn engine_cleanup(state: tauri::State<'_, EngineState>, job_id: String) -> Result<(), String> {
    cleanup_job(state, job_id).await
}
