//! Tauri commands of the native geometry core (noor-core, stage N1; see
//! docs/native-core.md). Inputs and outputs are NCB1 buffers (noor-core
//! wire.rs) sent as raw IPC bodies and returned as `ipc::Response`, so no
//! JSON number arrays cross the bridge.
//!
//! Jobs run on a blocking thread (the core's own rayon pool does the
//! work); while one runs, a monitor thread emits `core-progress`
//! {jobId, stage, fraction} about ten times a second. `core_cancel(jobId)`
//! sets the job's cancel flag (also before the job has started).
//!
//! The shading context (blocker BVH) is built once per model state with
//! `core_set_context` and kept here, so sun hours and radiation runs only
//! send their cells.

use noor_core::progress::Progress;
use noor_core::ray::Occluder;
use noor_core::wire::Reader;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, State};

#[derive(Default)]
pub struct CoreState {
    jobs: Mutex<HashMap<String, Arc<AtomicBool>>>,
    /// (version, occluder) of the current shading context.
    context: Mutex<Option<(u64, Arc<Occluder>)>>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ProgressEvent {
    job_id: String,
    stage: String,
    fraction: Option<f64>,
}

fn body(request: &Request<'_>) -> Result<Vec<u8>, String> {
    match request.body() {
        InvokeBody::Raw(b) => Ok(b.clone()),
        InvokeBody::Json(_) => Err("expected a binary (NCB1) request body".into()),
    }
}

fn job_id(r: &Reader) -> Result<String, String> {
    let id = r.meta.get("jobId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if id.is_empty() || id.len() > 64 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("bad jobId".into());
    }
    Ok(id)
}

/// Runs `f` on a blocking thread with progress events and a cancel flag.
async fn run_job<T: Send + 'static>(
    app: &AppHandle,
    state: &CoreState,
    id: &str,
    f: impl FnOnce(&Progress) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let cancel = state.jobs.lock().map_err(|_| "job table poisoned")?.entry(id.to_string()).or_insert_with(|| Arc::new(AtomicBool::new(false))).clone();
    if cancel.load(Ordering::SeqCst) {
        state.jobs.lock().ok().map(|mut j| j.remove(id));
        return Err("cancelled".into());
    }
    let progress = Arc::new(Progress::with_cancel(cancel));
    let finished = Arc::new(AtomicBool::new(false));
    {
        let (app, id, progress, finished) = (app.clone(), id.to_string(), progress.clone(), finished.clone());
        std::thread::spawn(move || {
            let mut last = (String::new(), None::<f64>);
            while !finished.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(100));
                if finished.load(Ordering::SeqCst) {
                    break;
                }
                let snap = progress.snapshot();
                if snap.0 != last.0 || snap.1.map(|f| (f * 1000.0) as i64) != last.1.map(|f| (f * 1000.0) as i64) {
                    let _ = app.emit("core-progress", ProgressEvent { job_id: id.clone(), stage: snap.0.clone(), fraction: snap.1 });
                    last = snap;
                }
            }
        });
    }
    let p2 = progress.clone();
    let out = tauri::async_runtime::spawn_blocking(move || f(&p2)).await.map_err(|e| e.to_string());
    finished.store(true, Ordering::SeqCst);
    state.jobs.lock().ok().map(|mut j| j.remove(id));
    let out = out.and_then(|r| r);
    if progress.cancelled() {
        return Err("cancelled".into());
    }
    out
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoreInfo {
    version: &'static str,
    threads: usize,
    /// NCB1 container version the commands speak.
    wire: &'static str,
}

/// What the core offers (the TS capability check calls this).
#[tauri::command]
pub fn core_info() -> CoreInfo {
    CoreInfo { version: env!("CARGO_PKG_VERSION"), threads: noor_core::pool().current_num_threads(), wire: "NCB1" }
}

/// Cancels a job (also one that has not started yet: its flag waits in the table).
#[tauri::command]
pub fn core_cancel(state: State<'_, CoreState>, job_id: String) {
    if let Ok(mut j) = state.jobs.lock() {
        j.entry(job_id).or_insert_with(|| Arc::new(AtomicBool::new(false))).store(true, Ordering::SeqCst);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextInfo {
    version: u64,
    triangles: usize,
    max_abs: f64,
    seconds: f64,
}

/// Builds the shading context (TS buildContext: SAH up to 1M triangles,
/// CENTER above, leaves of 8) from `positions` (+ `index`), world space.
/// meta: {jobId, version, strategy?}.
#[tauri::command]
pub async fn core_set_context(app: AppHandle, state: State<'_, CoreState>, request: Request<'_>) -> Result<ContextInfo, String> {
    let bytes = body(&request)?;
    let (id, version) = {
        let r = Reader::parse(&bytes)?;
        (job_id(&r)?, r.meta.get("version").and_then(|v| v.as_u64()).unwrap_or(0))
    };
    // Drop the old context first: at 5M triangles it holds ~300 MB.
    if let Ok(mut c) = state.context.lock() {
        *c = None;
    }
    let (occ, secs) = run_job(&app, &state, &id, move |p| {
        let r = Reader::parse(&bytes)?;
        noor_core::pool().install(|| noor_core::ops::context_from(&r, p))
    })
    .await?;
    let info = ContextInfo { version, triangles: occ.tris.len() / 9, max_abs: occ.max_abs_coord, seconds: secs };
    if let Ok(mut c) = state.context.lock() {
        *c = Some((version, Arc::new(occ)));
    }
    Ok(info)
}

fn current_context(state: &CoreState, version: Option<u64>) -> Result<Arc<Occluder>, String> {
    let c = state.context.lock().map_err(|_| "context poisoned")?;
    match (&*c, version) {
        (Some((v, occ)), Some(want)) if *v == want => Ok(occ.clone()),
        (Some((_, occ)), None) => Ok(occ.clone()),
        _ => Err("context out of date".into()),
    }
}

async fn cell_job(
    app: AppHandle,
    state: State<'_, CoreState>,
    request: Request<'_>,
    op: fn(&Occluder, &Reader, &Progress) -> Result<Vec<u8>, String>,
) -> Result<Response, String> {
    let bytes = body(&request)?;
    let (id, version) = {
        let r = Reader::parse(&bytes)?;
        (job_id(&r)?, r.meta.get("version").and_then(|v| v.as_u64()))
    };
    let occ = current_context(&state, version)?;
    let out = run_job(&app, &state, &id, move |p| {
        let r = Reader::parse(&bytes)?;
        op(&occ, &r, p)
    })
    .await?;
    Ok(Response::new(out))
}

/// Sun hours per cell on the current context. Body: points, normals, sun,
/// weights; meta {jobId, version, offset, twoSided}. Returns `hours` (f32).
#[tauri::command]
pub async fn core_sun_hours(app: AppHandle, state: State<'_, CoreState>, request: Request<'_>) -> Result<Response, String> {
    cell_job(app, state, request, noor_core::ops::sun_hours).await
}

/// Radiation visibility bits on the current context. Body: points,
/// normals, dirs; meta {jobId, version, offset, twoSided}. Returns `bits` (u32).
#[tauri::command]
pub async fn core_visibility(app: AppHandle, state: State<'_, CoreState>, request: Request<'_>) -> Result<Response, String> {
    cell_job(app, state, request, noor_core::ops::visibility).await
}

/// Ground cells inside footprints on the current context. Body: centroids;
/// meta {jobId, version, lift}. Returns `inside` (u8).
#[tauri::command]
pub async fn core_footprint(app: AppHandle, state: State<'_, CoreState>, request: Request<'_>) -> Result<Response, String> {
    cell_job(app, state, request, |occ, r, _p| noor_core::ops::footprint(occ, r)).await
}

/// Frees the shading context (e.g. when the model is closed).
#[tauri::command]
pub fn core_clear_context(state: State<'_, CoreState>) {
    if let Ok(mut c) = state.context.lock() {
        *c = None;
    }
}

/// IPC throughput check (docs/native-core.md): returns `bytes` bytes.
#[tauri::command]
pub fn core_ipc_bench(bytes: usize) -> Response {
    let n = bytes.min(1 << 30);
    let mut v = vec![0u8; n];
    for (i, b) in v.iter_mut().enumerate().step_by(4096) {
        *b = i as u8;
    }
    Response::new(v)
}

/// IPC throughput check: receives a raw body and returns its length.
#[tauri::command]
pub fn core_ipc_bench_upload(request: Request<'_>) -> usize {
    match request.body() {
        InvokeBody::Raw(b) => b.len(),
        InvokeBody::Json(_) => 0,
    }
}

/// Only with NOOR_IPC_BENCH=1: prints the measurement and quits.
#[tauri::command]
pub fn core_ipc_bench_report(app: AppHandle, text: String) {
    if std::env::var("NOOR_IPC_BENCH").as_deref() == Ok("1") {
        // Windows release builds have no console: the result also goes to %TEMP%\noor-ipc-bench.json.
        let _ = std::fs::write(std::env::temp_dir().join("noor-ipc-bench.json"), &text);
        println!("NOOR_IPC_BENCH {text}");
        app.exit(0);
    }
}

/// The measurement script, evaluated in the window when NOOR_IPC_BENCH=1.
pub const IPC_BENCH_JS: &str = r#"
(async () => {
  const inv = window.__TAURI_INTERNALS__.invoke;
  const out = { userAgent: navigator.userAgent, runs: [] };
  try {
    for (const mb of [1, 16, 64, 256]) {
      const n = mb * 1048576;
      for (let rep = 0; rep < 3; rep++) {
        let t0 = performance.now();
        const buf = await inv('core_ipc_bench', { bytes: n });
        const t1 = performance.now();
        const up = new Uint8Array(n);
        const t2 = performance.now();
        const got = await inv('core_ipc_bench_upload', up);
        const t3 = performance.now();
        out.runs.push({ mb, rep, downMs: +(t1 - t0).toFixed(1), upMs: +(t3 - t2).toFixed(1), downBytes: buf.byteLength, upBytes: got });
      }
    }
    // The same 256 MB in 4, 8 and 16 MB pieces.
    for (const piece of [4, 8, 16]) {
      const n = piece * 1048576, count = 256 / piece;
      const t0 = performance.now();
      let total = 0;
      for (let i = 0; i < count; i++) total += (await inv('core_ipc_bench', { bytes: n })).byteLength;
      const t1 = performance.now();
      for (let i = 0; i < count; i++) await inv('core_ipc_bench_upload', new Uint8Array(n));
      out.runs.push({ mb: 256, pieceMB: piece, downMs: +(t1 - t0).toFixed(1), upMs: +(performance.now() - t1).toFixed(1), downBytes: total });
    }
    const arr = Array.from(new Float32Array(262144));
    let t0 = performance.now();
    await inv('core_ipc_bench_upload', { values: arr }).catch(() => 0);
    out.jsonArray1MB = +(performance.now() - t0).toFixed(1);
  } catch (e) { out.error = String(e); }
  await inv('core_ipc_bench_report', { text: JSON.stringify(out) });
})();
"#;
