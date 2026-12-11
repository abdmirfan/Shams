//! Tauri commands for the engine runner (noor-engines). The runner itself
//! has no Tauri dependency; this file only finds the folders, turns runner
//! events into `engine-progress` events and runs jobs on blocking threads.
//!
//! Commands: `engine_status`, `engine_info`, `engine_run`, `engine_cancel`,
//! `engine_cleanup`. The older `radiance_*` commands (radiance.rs) are thin
//! wrappers over the same runner, so Radiance and every other engine share
//! one job root, one CPU/RAM budget and one cancel table.

use noor_engines::{root, Budget, EngineInfo, Event, JobRequest, JobResult, OnEvent, Runner, Scheduler, Usage};
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

/// The runner, or why none could start (no usable ASCII folder).
pub struct EngineState(pub Result<Arc<Runner>, String>);

impl EngineState {
    pub fn runner(&self) -> Result<Arc<Runner>, String> { self.0.clone() }
}

/// Engines whose bundled packs ship inside the app's resources.
const BUNDLED: &[&str] = &["radiance", "energyplus"];

/// Chooses the engine root and starts the runner (app setup). Never fails the
/// app: without a root, engine commands report the reason.
pub fn init(app: &tauri::AppHandle) -> EngineState {
    let exe_dir = std::env::current_exe().ok().and_then(|p| p.parent().map(PathBuf::from));
    let data_dir = app.path().app_local_data_dir().ok();
    let cands = root::candidates(None, exe_dir.as_deref(), data_dir.as_deref());
    let state = root::choose(&cands).map(|root| {
        let res = app.path().resource_dir().ok();
        let mut bundled = HashMap::new();
        for id in BUNDLED {
            // Radiance ships at resources/radiance (tools/radiance/fetch.mjs); others at resources/engines/<id>.
            let dirs: Vec<PathBuf> = res.iter().flat_map(|r| [r.join(id), r.join("engines").join(id)]).collect();
            bundled.insert(id.to_string(), dirs);
        }
        // Job folders left by a crash or a power cut: older than a day, removed in the background.
        let r2 = root.clone();
        std::thread::spawn(move || root::prune_jobs(&r2, Duration::from_secs(24 * 3600), &[]));
        Arc::new(Runner::new(root, bundled, Scheduler::new(Budget::for_machine())))
    });
    EngineState(state)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    root: Option<String>,
    error: Option<String>,
    usage: Option<Usage>,
}

#[tauri::command]
pub fn engine_status(state: tauri::State<'_, EngineState>) -> Status {
    match state.runner() {
        Ok(r) => Status { root: Some(r.root.display().to_string()), error: None, usage: Some(r.usage()) },
        Err(e) => Status { root: None, error: Some(e), usage: None },
    }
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

#[tauri::command]
pub fn engine_cleanup(state: tauri::State<'_, EngineState>, job_id: String) -> Result<(), String> {
    crate::guard::sync(|| state.runner()?.cleanup(&job_id))
}
