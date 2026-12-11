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
//! send their cells. Its id is issued here and every run must name it, so
//! two tools can never cast against each other's context, and a build that
//! finishes after a newer one was asked for is never installed.
//!
//! Memory and safety: uploads are capped in number and total size, kept
//! blobs expire after two minutes untouched, and the IPC bench and self-test
//! commands refuse unless their env var was set at start-up.
//!
//! Large transfers go in pieces (docs/native-core.md section 2): a request
//! body over PIECE bytes is first written with `core_blob_write` (headers
//! `noor-blob`, `noor-offset`, `noor-total`) and the command is then sent
//! with an empty body and the header `noor-blob`; a result over PIECE bytes
//! is kept here and answered with a small NCB1 `{blobId, length}` that the
//! caller reads with `core_blob_read` and frees with `core_blob_free`.

use noor_core::progress::Progress;
use noor_core::ray::Occluder;
use noor_core::wire::{Container, Reader, Writer};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, State};

/// An upload being written (`data`) or a result waiting to be read (`result`).
struct Blob {
    data: Vec<u8>,
    /// A result keeps its arrays as the core made them: it is never copied into
    /// one buffer, and each array is freed once the page has read past it.
    result: Option<Container>,
    touched: Instant,
    upload: bool,
}

/// The shading context and the ids that decide which build may install it (review S2).
#[derive(Default)]
struct ContextSlot {
    /// Installed context and its id.
    installed: Option<(u64, Arc<Occluder>)>,
    /// Id of the newest build asked for: an older build that finishes later is dropped.
    latest: u64,
    /// Job id of the build in progress: a newer build cancels it (re-review N-b: it kept
    /// running to the end at 5M triangles for nothing).
    building: Option<String>,
}

#[derive(Default)]
pub struct CoreState {
    jobs: Mutex<HashMap<String, Arc<AtomicBool>>>,
    /// Cancels for jobs that have not started yet, with the time they came (kept for CANCEL_TTL).
    early_cancels: Mutex<HashMap<String, Instant>>,
    context: Mutex<ContextSlot>,
    /// Context ids are issued here, so two tools (or two pools) can never cast against each other's context.
    context_seq: AtomicU64,
    blobs: Mutex<HashMap<String, Blob>>,
    /// Blobs freed recently, with the time: a piece that lands after its free (a cancel during a
    /// write) must not re-create the upload (re-review N-d).
    freed: Mutex<HashMap<String, Instant>>,
    blob_seq: AtomicU64,
    /// NOOR_IPC_BENCH / NOOR_CORE_SELFTEST was set when the app started (review S6).
    pub diagnostics: bool,
}

impl CoreState {
    pub fn new(diagnostics: bool) -> Self {
        CoreState { diagnostics, ..Default::default() }
    }

    /// A new page asks once (TS nativeCore, `core_info {reset: true}`): what an earlier
    /// page left behind (uploads, kept results, the context, running jobs) is dropped,
    /// so a reload during a large import does not keep gigabytes alive.
    fn reset(&self) {
        if let Ok(mut b) = self.blobs.lock() {
            b.clear();
        }
        if let Ok(mut c) = self.context.lock() {
            c.installed = None;
            c.latest = self.context_seq.fetch_add(1, Ordering::SeqCst) + 1;
        }
        if let Ok(j) = self.jobs.lock() {
            for flag in j.values() {
                flag.store(true, Ordering::SeqCst);
            }
        }
    }
}

/// Results above this size are kept here and read back in pieces of this size (TS PIECE, review N8).
const PIECE: usize = 8 << 20;
/// Largest upload or result held at once (the import limit plus headroom).
const MAX_BLOB: usize = 1_800_000_000;
/// All uploads being written together stay under this, and their number under MAX_UPLOADS (review S6).
const MAX_UPLOAD_BYTES: usize = 2 * MAX_BLOB;
const MAX_UPLOADS: usize = 4;
/// A blob nobody wrote or read for this long is dropped (a page reload or a failed decode, review S5).
const BLOB_TTL: Duration = Duration::from_secs(120);
/// An early cancel waits this long for its job.
const CANCEL_TTL: Duration = Duration::from_secs(60);

/// True for the env var set to 1 (spaces ignored: cmd.exe `set X=1 && ...` stores "1 ", review S7).
pub fn env_flag(name: &str) -> bool {
    std::env::var(name).map(|v| v.trim() == "1").unwrap_or(false)
}

fn header<'a>(request: &'a Request<'_>, name: &str) -> Option<&'a str> {
    request.headers().get(name).and_then(|v| v.to_str().ok())
}

fn id_ok(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Drops blobs nobody touched for BLOB_TTL.
fn evict(blobs: &mut HashMap<String, Blob>) {
    let now = Instant::now();
    blobs.retain(|_, b| now.duration_since(b.touched) < BLOB_TTL);
}

/// A result as the IPC answer: small ones directly, large ones kept as a blob.
pub(crate) fn respond(state: &CoreState, out: Container) -> Result<Response, String> {
    if out.len() <= PIECE {
        return Ok(Response::new(out.try_into_bytes().map_err(|_| "out of memory")?));
    }
    let id = format!("r{}", state.blob_seq.fetch_add(1, Ordering::SeqCst));
    let len = out.len();
    {
        let mut blobs = state.blobs.lock().map_err(|_| "blob table poisoned")?;
        evict(&mut blobs);
        blobs.insert(id.clone(), Blob { data: Vec::new(), result: Some(out), touched: Instant::now(), upload: false });
    }
    let w = Writer::new(serde_json::json!({ "blobId": id, "length": len }));
    Ok(Response::new(w.finish()))
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ProgressEvent {
    job_id: String,
    stage: String,
    fraction: Option<f64>,
}

/// The request's NCB1 bytes: the raw body, or the uploaded blob named by the `noor-blob` header.
pub(crate) fn body(state: &CoreState, request: &Request<'_>) -> Result<Vec<u8>, String> {
    if let Some(id) = header(request, "noor-blob") {
        let b = state.blobs.lock().map_err(|_| "blob table poisoned")?.remove(id).ok_or_else(|| format!("no upload {id}"))?;
        return Ok(b.data);
    }
    match request.body() {
        InvokeBody::Raw(b) => Ok(b.clone()),
        InvokeBody::Json(_) => Err("expected a binary (NCB1) request body".into()),
    }
}

/// Writes one piece of an upload (headers noor-blob, noor-offset, noor-total).
/// Pieces may come in any order and need not be PIECE-sized; bytes never
/// written stay zero (the padding between arrays).
///
/// Async, so Tauri runs it off the main thread (on Windows the WebView2 host
/// UI thread): the 8 MB copy and the first piece's allocation never stall
/// the window. The buffer is allocated zeroed and lazily (re-review R-B2:
/// a memset of 1.4 GB took 0.8 s on the UI thread).
#[tauri::command(async)]
pub fn core_blob_write(state: State<'_, CoreState>, request: Request<'_>) -> Result<(), String> {
    crate::guard::sync(|| {
        let id = header(&request, "noor-blob").ok_or("noor-blob header missing")?;
        if !id_ok(id) {
            return Err("bad blob id".into());
        }
        let offset: usize = header(&request, "noor-offset").and_then(|v| v.parse().ok()).ok_or("noor-offset header missing")?;
        let total: usize = header(&request, "noor-total").and_then(|v| v.parse().ok()).ok_or("noor-total header missing")?;
        if total > MAX_BLOB {
            return Err("upload too large".into());
        }
        let InvokeBody::Raw(piece) = request.body() else { return Err("expected a binary body".into()) };
        let end = offset.checked_add(piece.len()).filter(|&e| e <= total).ok_or("piece runs past the upload size")?;
        if let Ok(mut f) = state.freed.lock() {
            let now = Instant::now();
            f.retain(|_, t| now.duration_since(*t) < BLOB_TTL);
            if f.contains_key(id) {
                return Err("upload was freed".into());
            }
        }
        let mut blobs = state.blobs.lock().map_err(|_| "blob table poisoned")?;
        if !blobs.contains_key(id) {
            evict(&mut blobs);
            let (n, bytes) = blobs.values().filter(|b| b.upload).fold((0, 0), |(n, s), b| (n + 1, s + b.data.len()));
            if n >= MAX_UPLOADS || bytes + total > MAX_UPLOAD_BYTES {
                return Err("too many uploads at once".into());
            }
            let data = noor_core::mem::try_zeroed_bytes(total).map_err(|_| "out of memory for the upload".to_string())?;
            blobs.insert(id.to_string(), Blob { data, result: None, touched: Instant::now(), upload: true });
        }
        let buf = blobs.get_mut(id).ok_or("upload vanished")?;
        if !buf.upload || buf.data.len() != total {
            return Err("upload size changed".into());
        }
        buf.data[offset..end].copy_from_slice(piece);
        buf.touched = Instant::now();
        Ok(())
    })
}

/// Reads a piece of a kept result (async: off the main thread, as core_blob_write).
/// The page reads forward (header, then each array in order: TS readKept), so
/// every array that ends before this piece is freed here: the core's copy
/// shrinks as the page's grows, instead of both being whole at once.
#[tauri::command(async)]
pub fn core_blob_read(state: State<'_, CoreState>, blob_id: String, offset: usize, length: usize) -> Result<Response, String> {
    crate::guard::sync(|| {
        let mut blobs = state.blobs.lock().map_err(|_| "blob table poisoned")?;
        let b = blobs.get_mut(&blob_id).filter(|b| !b.upload).ok_or_else(|| format!("no result {blob_id}"))?;
        b.touched = Instant::now();
        let r = b.result.as_mut().ok_or_else(|| format!("no result {blob_id}"))?;
        r.release_before(offset);
        Ok(Response::new(r.read(offset, length.min(PIECE))?))
    })
}

/// Frees a kept result or an abandoned upload (idempotent). The id is
/// remembered for BLOB_TTL, so a late piece cannot bring the upload back.
#[tauri::command]
pub fn core_blob_free(state: State<'_, CoreState>, blob_id: String) {
    if let Ok(mut b) = state.blobs.lock() {
        b.remove(&blob_id);
    }
    if id_ok(&blob_id) {
        if let Ok(mut f) = state.freed.lock() {
            if f.len() < 4096 {
                f.insert(blob_id, Instant::now());
            }
        }
    }
}

pub(crate) fn job_id(r: &Reader) -> Result<String, String> {
    let id = r.meta.get("jobId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if !id_ok(&id) {
        return Err("bad jobId".into());
    }
    Ok(id)
}

/// Runs `f` on a blocking thread with progress events and a cancel flag.
pub(crate) async fn run_job<T: Send + 'static>(
    app: &AppHandle,
    state: &CoreState,
    id: &str,
    f: impl FnOnce(&Progress) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    // In the table first, then the early cancels: a cancel in between finds one or the other.
    let cancel = Arc::new(AtomicBool::new(false));
    state.jobs.lock().map_err(|_| "job table poisoned")?.insert(id.to_string(), cancel.clone());
    if state.early_cancels.lock().ok().and_then(|mut c| c.remove(id)).is_some() {
        if let Ok(mut j) = state.jobs.lock() {
            j.remove(id);
        }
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
    // A panic in the core (a bug; release builds unwind, Cargo.toml) becomes this job's
    // error, and the caller falls back to the TS path; the app and the other jobs go on.
    // Nothing shared is left half-changed: the job owns its data, and the state's
    // mutexes are not held while it runs.
    let out = tauri::async_runtime::spawn_blocking(move || {
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f(&p2))).unwrap_or_else(|e| {
            let what = e.downcast_ref::<&str>().map(|s| s.to_string()).or_else(|| e.downcast_ref::<String>().cloned()).unwrap_or_default();
            Err(format!("internal error in the native core: {what}"))
        })
    })
    .await
    .map_err(|e| e.to_string());
    finished.store(true, Ordering::SeqCst);
    if let Ok(mut j) = state.jobs.lock() {
        j.remove(id);
    }
    let out = out.and_then(|r| r);
    // A cancel after the job's point of no return (a save renamed over the file) changes nothing:
    // its own result is reported, so the page never says "nothing was written" when it was.
    if progress.cancelled() && !progress.is_committed() {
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
    /// Peak bytes one import may use in the core (noor_core::mem::import_budget).
    import_budget: u64,
}

/// What the core offers (the TS capability check calls this).
#[tauri::command]
pub fn core_info(state: State<'_, CoreState>, reset: Option<bool>) -> CoreInfo {
    if reset == Some(true) {
        state.reset();
    }
    CoreInfo { version: env!("CARGO_PKG_VERSION"), threads: noor_core::pool().current_num_threads(), wire: "NCB1", import_budget: noor_core::mem::import_budget() }
}

/// Cancels a job. A job that has not started yet is remembered for a
/// minute (the cancel may overtake its command); a finished one is ignored.
#[tauri::command]
pub fn core_cancel(state: State<'_, CoreState>, job_id: String) {
    if !id_ok(&job_id) {
        return;
    }
    if let Ok(j) = state.jobs.lock() {
        if let Some(flag) = j.get(&job_id) {
            flag.store(true, Ordering::SeqCst);
            return;
        }
    }
    if let Ok(mut c) = state.early_cancels.lock() {
        let now = Instant::now();
        c.retain(|_, t| now.duration_since(*t) < CANCEL_TTL);
        if c.len() < 1024 {
            c.insert(job_id, now);
        }
    }
}

/// Builds the shading context (TS buildContext: SAH up to 1M triangles,
/// CENTER above, leaves of 8) from `positions` (+ `index`), world space.
/// meta: {jobId, strategy?}. Answers NCB1 meta {contextId, triangles,
/// maxAbs, seconds}: runs name the context by this id, which the core
/// issues, so two pools or tools can never use each other's context. A
/// build that finishes after a newer one was asked for is not installed.
#[tauri::command]
pub async fn core_set_context(app: AppHandle, state: State<'_, CoreState>, request: Request<'_>) -> Result<Response, String> {
    crate::guard::guarded(async move {
        let bytes = body(&state, &request)?;
        let id = job_id(&Reader::parse(&bytes)?)?;
        let context_id = {
            // The id is taken under the lock, so ids and "latest" can never be set out of order (re-review N-b).
            // Drop the old context first (at 5M triangles it holds ~300 MB); this build is now the newest.
            let mut c = state.context.lock().map_err(|_| "context poisoned")?;
            let context_id = state.context_seq.fetch_add(1, Ordering::SeqCst) + 1;
            c.installed = None;
            c.latest = context_id;
            if let Some(old) = c.building.replace(id.clone()) {
                if let Ok(j) = state.jobs.lock() {
                    if let Some(flag) = j.get(&old) {
                        flag.store(true, Ordering::SeqCst);
                    }
                }
            }
            context_id
        };
        let built = run_job(&app, &state, &id, move |p| {
            let r = Reader::parse(&bytes)?;
            noor_core::pool().install(|| noor_core::ops::context_from(&r, p))
        })
        .await;
        if let Ok(mut c) = state.context.lock() {
            if c.building.as_deref() == Some(id.as_str()) {
                c.building = None;
            }
        }
        let (occ, secs) = built?;
        let (triangles, max_abs) = (occ.tris.len() / 9, occ.max_abs_coord);
        {
            let mut c = state.context.lock().map_err(|_| "context poisoned")?;
            if c.latest != context_id {
                return Err("superseded by a newer context".into());
            }
            c.installed = Some((context_id, Arc::new(occ)));
        }
        let w = Writer::new(serde_json::json!({ "contextId": context_id, "triangles": triangles, "maxAbs": max_abs, "seconds": secs }));
        Ok(Response::new(w.finish()))
    })
    .await
}

fn current_context(state: &CoreState, context_id: Option<u64>) -> Result<Arc<Occluder>, String> {
    let c = state.context.lock().map_err(|_| "context poisoned")?;
    match (&c.installed, context_id) {
        (Some((v, occ)), Some(want)) if *v == want => Ok(occ.clone()),
        // A job without a context id is refused (review S2).
        _ => Err("context out of date".into()),
    }
}

async fn cell_job(
    app: AppHandle,
    state: State<'_, CoreState>,
    request: Request<'_>,
    op: fn(&Occluder, &Reader, &Progress) -> Result<Vec<u8>, String>,
) -> Result<Response, String> {
    crate::guard::guarded(async move {
        let bytes = body(&state, &request)?;
        let (id, context_id) = {
            let r = Reader::parse(&bytes)?;
            (job_id(&r)?, r.meta.get("contextId").and_then(|v| v.as_u64()))
        };
        let occ = current_context(&state, context_id)?;
        let out = run_job(&app, &state, &id, move |p| {
            let r = Reader::parse(&bytes)?;
            noor_core::pool().install(|| op(&occ, &r, p))
        })
        .await?;
        respond(&state, Container::from_bytes(out))
    })
    .await
}

/// Model import (OBJ + MTL, STL; noor-core import/mod.rs). Body: meta
/// {jobId, name, companions?, options?, openAnyway?}, arrays `file`, `companion<i>`.
/// Errors are the JSON text {code, params, message}; code "fallback" means
/// the caller must use the TypeScript importer, "tooBigMemory" that the
/// model does not fit this machine's memory (refused before parsing), and
/// "needsMemoryOk" {gb, freeGb} that it needs more than the comfortable
/// budget but fits the hard cap: the page asks the user and sends the
/// request again with `openAnyway: true` (a boolean; the core computes the cap).
#[tauri::command]
pub async fn core_import(app: AppHandle, state: State<'_, CoreState>, request: Request<'_>) -> Result<Response, String> {
    crate::guard::guarded(async move {
        let bytes = body(&state, &request)?;
        let id = job_id(&Reader::parse(&bytes)?)?;
        let out = run_job(&app, &state, &id, move |p| {
            let r = Reader::parse(&bytes)?;
            noor_core::import::run(&r, p)
        })
        .await?;
        respond(&state, out)
    })
    .await
}

/// Imported models are copied here (noor-core modelfile.rs): the app's local
/// data folder, never the user's own folders.
pub fn model_cache_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    use tauri::Manager;
    app.path().app_local_data_dir().map(|d| d.join("model-cache")).map_err(|e| e.to_string())
}

/// A file name as the user sees it ("house.obj"): no folders, not empty. Only
/// a label for the importer (format, companion names), never joined to a
/// path, so a colon (possible in names from macOS) is fine (review N6).
fn plain_name(n: &str) -> bool {
    !n.is_empty() && n.len() <= 255 && !n.contains(['/', '\\', '\0']) && n != "." && n != ".."
}

/// A file named by the page: `{path}` the user picked in the open dialog or
/// dropped on the window (both put it in the fs scope; nothing else does), or
/// `{cached, name}` for a file already in the model cache. Returns the name
/// the importer goes by and the file to read.
fn granted_file(app: &AppHandle, cache: &std::path::Path, v: &serde_json::Value) -> Result<(String, std::path::PathBuf), String> {
    use tauri_plugin_fs::FsExt;
    if let Some(path) = v.get("path").and_then(|p| p.as_str()) {
        let p = std::path::PathBuf::from(path);
        if !p.is_absolute() || !app.fs_scope().is_allowed(&p) || app.fs_scope().is_forbidden(&p) {
            return Err(format!("not allowed: {path}"));
        }
        if !p.is_file() {
            return Err(noor_core::import::types::ImportFail::new("badFile").with("detail", format!("not a file: {path}")).to_json());
        }
        let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
        return Ok((name, p));
    }
    let cached = v.get("cached").and_then(|c| c.as_str()).unwrap_or("");
    let name = v.get("name").and_then(|n| n.as_str()).unwrap_or("");
    if !noor_core::modelfile::is_cache_name(cached) || !plain_name(name) {
        return Err(noor_core::import::types::ImportFail::new("badFile").with("detail", "bad file reference").to_json());
    }
    let p = cache.join(cached);
    if !p.is_file() {
        return Err(noor_core::import::types::ImportFail::new("badFile").with("detail", "the model's working copy is gone").to_json());
    }
    Ok((name.to_string(), p))
}

/// Model import from a file on disk (2 GB work, step 2): the core copies the
/// model and its companions into the model cache while hashing them and
/// reads the copy through a memory map, so the file never crosses the IPC
/// bridge or sits on a heap. Body: meta {jobId, model: {path} | {cached,
/// name}, companions: [same], options, openAnyway?}. Result as `core_import`, plus meta
/// `cache` {model: {sha256, size, file}, companions: [{name, sha256, size,
/// file}]} for saving and re-importing from the cache.
#[tauri::command]
pub async fn core_import_path(app: AppHandle, state: State<'_, CoreState>, request: Request<'_>) -> Result<Response, String> {
    crate::guard::guarded(async move {
        let bytes = body(&state, &request)?;
        let r = Reader::parse(&bytes)?;
        let id = job_id(&r)?;
        let cache = model_cache_dir(&app)?;
        let (name, model) = granted_file(&app, &cache, r.meta.get("model").unwrap_or(&serde_json::Value::Null))?;
        let mut companions = Vec::new();
        for c in r.meta.get("companions").and_then(|c| c.as_array()).map(|a| a.as_slice()).unwrap_or(&[]) {
            companions.push(granted_file(&app, &cache, c)?);
        }
        let options = r.meta.get("options").cloned().unwrap_or(serde_json::json!({}));
        // "Open anyway" after a needsMemoryOk answer: only a yes or no from the page; the core
        // works out the hard cap itself (noor-core import::Budget).
        let open_anyway = r.meta.get("openAnyway").and_then(|v| v.as_bool()) == Some(true);
        let out = run_job(&app, &state, &id, move |p| noor_core::import::run_path_with(&model, &name, &companions, options, &cache, p, open_anyway)).await?;
        respond(&state, out)
    })
    .await
}

/// Copies model files into the model cache without importing them (formats
/// the page parses: IFC, 3DM, glTF, ...), so saving takes them from the cache
/// (review S7). Body: meta {jobId, files: [{path} | {cached, name}]}. Answer
/// meta {files: [{sha256, size, file}]}.
#[tauri::command]
pub async fn core_cache_files(app: AppHandle, state: State<'_, CoreState>, request: Request<'_>) -> Result<Response, String> {
    crate::guard::guarded(async move {
        let bytes = body(&state, &request)?;
        let r = Reader::parse(&bytes)?;
        let id = job_id(&r)?;
        let cache = model_cache_dir(&app)?;
        let list = r.meta.get("files").and_then(|c| c.as_array()).map(|a| a.as_slice()).unwrap_or(&[]);
        if list.is_empty() || list.len() > 64 {
            return Err("bad request".into());
        }
        let mut files = Vec::with_capacity(list.len());
        for f in list {
            files.push(granted_file(&app, &cache, f)?.1);
        }
        let out = run_job(&app, &state, &id, move |p| noor_core::import::cache_files(&files, &cache, p)).await?;
        respond(&state, out)
    })
    .await
}

/// Reads up to PIECE bytes of a model-cache file (saving a project embeds the
/// model from its cache copy: the bytes that were imported and hashed).
#[tauri::command]
pub async fn model_cache_read(app: AppHandle, file: String, offset: u64, length: u32) -> Result<Response, String> {
    use std::io::{Read, Seek, SeekFrom};
    if !noor_core::modelfile::is_cache_name(&file) || length as usize > PIECE {
        return Err("bad request".into());
    }
    let path = model_cache_dir(&app)?.join(&file);
    tauri::async_runtime::spawn_blocking(move || -> Result<Response, String> {
        let mut f = std::fs::File::open(&path).map_err(|e| e.to_string())?;
        f.seek(SeekFrom::Start(offset)).map_err(|e| e.to_string())?;
        let mut buf = Vec::with_capacity(length as usize);
        f.take(length as u64).read_to_end(&mut buf).map_err(|e| e.to_string())?;
        Ok(Response::new(buf))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Drops model-cache files unused for a week, then the oldest while the cache
/// holds more than 20 GB, but never one used in the last two days (another
/// Noor window may still save from it; review S2). At start-up, off the UI
/// thread.
pub fn prune_model_cache(app: &AppHandle) {
    if let Ok(dir) = model_cache_dir(app) {
        std::thread::spawn(move || {
            let day = Duration::from_secs(24 * 3600);
            noor_core::modelfile::prune(&dir, 7 * day, 20 << 30, 2 * day, &[]);
        });
    }
}

/// Marks the model-cache files the open project uses as used now, so pruning
/// in another Noor window never takes them (the page calls this every hour).
/// Returns the names that are gone.
#[tauri::command]
pub async fn model_cache_touch(app: AppHandle, files: Vec<String>) -> Result<Vec<String>, String> {
    if files.len() > 64 || !files.iter().all(|f| noor_core::modelfile::is_cache_name(f)) {
        return Err("bad request".into());
    }
    let dir = model_cache_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        files
            .into_iter()
            .filter(|f| {
                let p = dir.join(f);
                noor_core::modelfile::touch(&p);
                !p.is_file()
            })
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}

/// Sun hours per cell on the current context. Body: points, normals, sun,
/// weights; meta {jobId, contextId, offset, twoSided}. Returns `hours` (f32)
/// and meta {rays, seconds, offset} (offset = the ray offset used).
#[tauri::command]
pub async fn core_sun_hours(app: AppHandle, state: State<'_, CoreState>, request: Request<'_>) -> Result<Response, String> {
    cell_job(app, state, request, noor_core::ops::sun_hours).await
}

/// Radiation visibility bits on the current context. Body: points,
/// normals, dirs; meta {jobId, contextId, offset, twoSided}. Returns `bits` (u32).
#[tauri::command]
pub async fn core_visibility(app: AppHandle, state: State<'_, CoreState>, request: Request<'_>) -> Result<Response, String> {
    cell_job(app, state, request, noor_core::ops::visibility).await
}

/// Ground cells inside footprints on the current context. Body: centroids;
/// meta {jobId, contextId, lift}. Returns `inside` (u8).
#[tauri::command]
pub async fn core_footprint(app: AppHandle, state: State<'_, CoreState>, request: Request<'_>) -> Result<Response, String> {
    cell_job(app, state, request, |occ, r, _p| noor_core::ops::footprint(occ, r)).await
}

/// First-hit distance per ray on the current context (MRT, view rays). Body:
/// origins, dirs (f32 xyz); meta {jobId, contextId, pairs?}. Without `pairs`
/// every origin is cast along every direction (origin-major). Returns `dist`
/// (f32, infinity = no hit) and meta {rays, seconds}.
#[tauri::command]
pub async fn core_closest(app: AppHandle, state: State<'_, CoreState>, request: Request<'_>) -> Result<Response, String> {
    cell_job(app, state, request, noor_core::ops::closest).await
}

/// Frees the shading context (model closed or changed, review S5). With
/// `contextId`, only that context; without, any, and a build still running
/// is not installed when it finishes.
#[tauri::command]
pub fn core_clear_context(state: State<'_, CoreState>, context_id: Option<u64>) {
    if let Ok(mut c) = state.context.lock() {
        match context_id {
            Some(id) => {
                if c.installed.as_ref().is_some_and(|(v, _)| *v == id) {
                    c.installed = None;
                }
                if c.latest == id {
                    c.latest = state.context_seq.fetch_add(1, Ordering::SeqCst) + 1;
                }
            }
            None => {
                c.installed = None;
                c.latest = state.context_seq.fetch_add(1, Ordering::SeqCst) + 1;
            }
        }
    }
}

/// IPC throughput check (docs/native-core.md): returns `bytes` bytes. Only
/// when NOOR_IPC_BENCH or NOOR_CORE_SELFTEST was 1 at start-up (review S6:
/// a page script must not be able to allocate 1 GB through it).
#[tauri::command]
pub async fn core_ipc_bench(state: State<'_, CoreState>, bytes: usize) -> Result<Response, String> {
    if !state.diagnostics {
        return Err("diagnostics are off".into());
    }
    let n = bytes.min(1 << 30);
    let mut v = noor_core::mem::try_vec(n, 0u8).map_err(|_| "out of memory".to_string())?;
    for (i, b) in v.iter_mut().enumerate().step_by(4096) {
        *b = i as u8;
    }
    Ok(Response::new(v))
}

/// IPC throughput check: receives a raw body and returns its length (diagnostics only).
#[tauri::command]
pub fn core_ipc_bench_upload(state: State<'_, CoreState>, request: Request<'_>) -> Result<usize, String> {
    if !state.diagnostics {
        return Err("diagnostics are off".into());
    }
    Ok(match request.body() {
        InvokeBody::Raw(b) => b.len(),
        InvokeBody::Json(_) => 0,
    })
}

/// Only with NOOR_IPC_BENCH=1 or NOOR_CORE_SELFTEST=1: prints the result and quits.
#[tauri::command]
pub fn core_ipc_bench_report(app: AppHandle, state: State<'_, CoreState>, text: String) {
    if !state.diagnostics {
        return;
    }
    for (var, file) in [("NOOR_IPC_BENCH", "noor-ipc-bench.json"), ("NOOR_CORE_SELFTEST", "noor-core-selftest.json")] {
        if env_flag(var) {
            // Windows release builds have no console: the result also goes to %TEMP%.
            let _ = std::fs::write(std::env::temp_dir().join(file), &text);
            println!("{var} {text}");
            app.exit(0);
            return;
        }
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

/// End-to-end check of the core commands through the real WebView IPC,
/// evaluated in the window when NOOR_CORE_SELFTEST=1 (docs/native-core.md,
/// laptop check): pieces up and down, import, errors, cancel, sun hours.
pub const CORE_SELFTEST_JS: &str = r#"
(async () => {
  const inv = window.__TAURI_INTERNALS__.invoke;
  const out = { userAgent: navigator.userAgent, checks: [] };
  const ok = (name, pass, extra) => out.checks.push({ name, pass: !!pass, ...(extra || {}) });
  const PIECE = 8 << 20;
  const types = { f32: Float32Array, u32: Uint32Array, u8: Uint8Array, u16: Uint16Array, i32: Int32Array, f64: Float64Array };
  const tag = (a) => a instanceof Float32Array ? 'f32' : a instanceof Uint32Array ? 'u32' : a instanceof Float64Array ? 'f64' : 'u8';
  function ncb(meta, arrays) {
    const list = Object.entries(arrays); let off = 0; const infos = [];
    for (const [name, a] of list) { infos.push({ name, type: tag(a), offset: off, length: a.length }); off += Math.ceil(a.byteLength / 8) * 8; }
    // Offsets are absolute: grow the header until its own length is stable.
    let head, start = 0;
    for (let i = 0; i < 8; i++) {
      head = new TextEncoder().encode(JSON.stringify({ meta, arrays: infos.map((x) => ({ ...x, offset: x.offset + start })) }));
      const s2 = Math.ceil((8 + head.length) / 8) * 8;
      if (s2 === start) break;
      start = s2;
    }
    const buf = new Uint8Array(start + off); buf.set([78, 67, 66, 49]); new DataView(buf.buffer).setUint32(4, start - 8, true);
    buf.fill(32, 8, start); buf.set(head, 8);
    list.forEach(([, a], i) => buf.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), start + infos[i].offset));
    return buf;
  }
  function dec(buf) {
    const b = new Uint8Array(buf); const h = new DataView(b.buffer, b.byteOffset).getUint32(4, true);
    const head = JSON.parse(new TextDecoder().decode(b.subarray(8, 8 + h)).trim());
    const base = b.slice(); const arrays = {};
    for (const a of head.arrays) arrays[a.name] = new types[a.type](base.buffer, a.offset, a.length);
    return { meta: head.meta, arrays };
  }
  let seq = 0;
  async function call(cmd, meta, arrays, opts) {
    const jobId = 'st' + (seq++);
    const body = ncb({ ...meta, jobId }, arrays);
    let headers;
    if (body.length > PIECE) {
      const blob = 'up' + jobId;
      for (let o = 0; o < body.length; o += PIECE)
        await inv('core_blob_write', body.subarray(o, Math.min(body.length, o + PIECE)), { headers: { 'noor-blob': blob, 'noor-offset': String(o), 'noor-total': String(body.length) } });
      headers = { 'noor-blob': blob };
    }
    const p = inv(cmd, headers ? new Uint8Array(0) : body, headers ? { headers } : undefined);
    if (opts && opts.cancelAfterMs != null) setTimeout(() => inv('core_cancel', { jobId }), opts.cancelAfterMs);
    let d = dec(await p);
    if (d.meta.blobId) {
      const all = new Uint8Array(d.meta.length);
      for (let o = 0; o < all.length; o += PIECE) all.set(new Uint8Array(await inv('core_blob_read', { blobId: d.meta.blobId, offset: o, length: Math.min(PIECE, all.length - o) })), o);
      await inv('core_blob_free', { blobId: d.meta.blobId });
      d = dec(all); d.viaBlob = true;
    }
    return d;
  }
  // Binary STL of n unit boxes on a grid (12 facets each).
  function boxesStl(n) {
    const per = 12, b = new Uint8Array(84 + 50 * per * n), dv = new DataView(b.buffer); dv.setUint32(80, per * n, true);
    const q = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
    let f = 0; const side = Math.ceil(Math.sqrt(n));
    for (let k = 0; k < n; k++) {
      const x0 = (k % side) * 3, y0 = Math.floor(k / side) * 3;
      const p = (i) => [x0 + (i & 1), y0 + ((i >> 1) & 1), (i >> 2) & 1];
      for (const [a, c, d, e] of q) for (const t of [[a, c, d], [a, d, e]]) {
        const o = 84 + 50 * f++; t.forEach((v, j) => p(v).forEach((x, m) => dv.setFloat32(o + 12 + 12 * j + 4 * m, x, true)));
      }
    }
    return b;
  }
  try {
    const info = await inv('core_info'); out.info = info; ok('core_info', info.wire === 'NCB1');
    const obj = new TextEncoder().encode('o Roof\nv 0 0 3\nv 4 0 3\nv 4 4 3\nv 0 4 3\nf 1 2 3\nf 1 3 4\no Walls\nv 0 0 0\nv 4 0 0\nv 4 0 3\nf 5 6 7\n');
    let t0 = performance.now();
    const small = await call('core_import', { name: 'selftest.obj' }, { file: obj });
    ok('import small OBJ', small.meta.report.triangles === 3 && small.meta.layers.length === 2, { ms: Math.round(performance.now() - t0), layers: small.meta.layers.map((l) => l.name) });
    const stl = boxesStl(70000); // 840k triangles, 42 MB
    t0 = performance.now();
    const big = await call('core_import', { name: 'boxes.stl' }, { file: stl });
    const ms = Math.round(performance.now() - t0);
    ok('import 42 MB STL in pieces', big.meta.report.triangles === 840000 && big.viaBlob && big.meta.layers[0].parts === 70000, { ms, coreMs: Math.round(big.meta.seconds * 1000), resultMB: +(big.arrays['l0.position'].byteLength * 2 / 1048576).toFixed(1) });
    for (const [name, file, code] of [['empty.obj', new TextEncoder().encode('  '), 'empty'], ['x.ply', new Uint8Array([1, 2, 3]), 'fallback']]) {
      try { await call('core_import', { name }, { file }); ok('error ' + code, false); }
      catch (e) { ok('error ' + code, JSON.parse(String(e)).code === code); }
    }
    try { await call('core_import', { name: 'boxes.stl' }, { file: stl }, { cancelAfterMs: 50 }); ok('cancel import', false, { note: 'finished before the cancel' }); }
    catch (e) { ok('cancel import', String(e) === 'cancelled'); }
    // Sun hours: a 4 x 4 m roof at 3 m over two ground cells, one under it and one outside; sun straight down.
    const roof = new Float32Array([0, 0, 3, 4, 0, 3, 4, 4, 3, 0, 0, 3, 4, 4, 3, 0, 4, 3]);
    const ctx = dec(await inv('core_set_context', ncb({ jobId: 'ctx' }, { positions: roof }))).meta;
    ok('set context', ctx.triangles === 2 && ctx.contextId > 0);
    const sh = await call('core_sun_hours', { contextId: ctx.contextId, twoSided: false }, { points: new Float32Array([2, 2, 0, 10, 10, 0]), normals: new Float32Array([0, 0, 1, 0, 0, 1]), sun: new Float32Array([0, 0, 1, 0.3, 0, 0.954]), weights: new Float32Array([1, 0.5]) });
    ok('sun hours', sh.arrays.hours[0] === 0 && sh.arrays.hours[1] === 1.5, { hours: Array.from(sh.arrays.hours) });
    for (const [name, meta] of [['stale context refused', { contextId: ctx.contextId + 1000 }], ['job without context refused', {}]]) {
      try { await call('core_sun_hours', meta, { points: new Float32Array(3), normals: new Float32Array([0, 0, 1]), sun: new Float32Array([0, 0, 1]), weights: new Float32Array([1]) }); ok(name, false); }
      catch (e) { ok(name, String(e).includes('out of date')); }
    }
    await inv('core_clear_context', {});
    try { await call('core_sun_hours', { contextId: ctx.contextId }, { points: new Float32Array(3), normals: new Float32Array([0, 0, 1]), sun: new Float32Array([0, 0, 1]), weights: new Float32Array([1]) }); ok('context cleared', false); }
    catch (e) { ok('context cleared', String(e).includes('out of date')); }
  } catch (e) { out.error = String(e && e.stack || e); }
  out.pass = !out.error && out.checks.every((c) => c.pass);
  await inv('core_ipc_bench_report', { text: JSON.stringify(out) });
})();
"#;
