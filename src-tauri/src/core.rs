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
//!
//! Large transfers go in pieces (docs/native-core.md section 2): a request
//! body over PIECE bytes is first written with `core_blob_write` (headers
//! `noor-blob`, `noor-offset`, `noor-total`) and the command is then sent
//! with an empty body and the header `noor-blob`; a result over PIECE bytes
//! is kept here and answered with a small NCB1 `{blobId, length}` that the
//! caller reads with `core_blob_read` and frees with `core_blob_free`.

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
    /// Uploads being written and results waiting to be read.
    blobs: Mutex<HashMap<String, Vec<u8>>>,
    blob_seq: std::sync::atomic::AtomicU64,
}

/// Results above this size are read back in pieces.
const PIECE: usize = 16 << 20;
/// Largest upload or result held at once (the import limit plus headroom).
const MAX_BLOB: usize = 1_800_000_000;

fn header<'a>(request: &'a Request<'_>, name: &str) -> Option<&'a str> {
    request.headers().get(name).and_then(|v| v.to_str().ok())
}

fn blob_id_ok(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// A result as the IPC answer: small ones directly, large ones kept as a blob.
fn respond(state: &CoreState, out: Vec<u8>) -> Result<Response, String> {
    if out.len() <= PIECE {
        return Ok(Response::new(out));
    }
    let id = format!("r{}", state.blob_seq.fetch_add(1, Ordering::SeqCst));
    let len = out.len();
    state.blobs.lock().map_err(|_| "blob table poisoned")?.insert(id.clone(), out);
    let w = noor_core::wire::Writer::new(serde_json::json!({ "blobId": id, "length": len }));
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
fn body(state: &CoreState, request: &Request<'_>) -> Result<Vec<u8>, String> {
    if let Some(id) = header(request, "noor-blob") {
        return state.blobs.lock().map_err(|_| "blob table poisoned")?.remove(id).ok_or_else(|| format!("no upload {id}"));
    }
    match request.body() {
        InvokeBody::Raw(b) => Ok(b.clone()),
        InvokeBody::Json(_) => Err("expected a binary (NCB1) request body".into()),
    }
}

/// Writes one piece of an upload (headers noor-blob, noor-offset, noor-total).
#[tauri::command]
pub fn core_blob_write(state: State<'_, CoreState>, request: Request<'_>) -> Result<(), String> {
    let id = header(&request, "noor-blob").ok_or("noor-blob header missing")?;
    if !blob_id_ok(id) {
        return Err("bad blob id".into());
    }
    let offset: usize = header(&request, "noor-offset").and_then(|v| v.parse().ok()).ok_or("noor-offset header missing")?;
    let total: usize = header(&request, "noor-total").and_then(|v| v.parse().ok()).ok_or("noor-total header missing")?;
    if total > MAX_BLOB {
        return Err("upload too large".into());
    }
    let InvokeBody::Raw(piece) = request.body() else { return Err("expected a binary body".into()) };
    let end = offset.checked_add(piece.len()).filter(|&e| e <= total).ok_or("piece runs past the upload size")?;
    let mut blobs = state.blobs.lock().map_err(|_| "blob table poisoned")?;
    let buf = blobs.entry(id.to_string()).or_insert_with(|| vec![0u8; total]);
    if buf.len() != total {
        return Err("upload size changed".into());
    }
    buf[offset..end].copy_from_slice(piece);
    Ok(())
}

/// Reads a piece of a kept result.
#[tauri::command]
pub fn core_blob_read(state: State<'_, CoreState>, blob_id: String, offset: usize, length: usize) -> Result<Response, String> {
    let blobs = state.blobs.lock().map_err(|_| "blob table poisoned")?;
    let b = blobs.get(&blob_id).ok_or_else(|| format!("no result {blob_id}"))?;
    let s = offset.min(b.len());
    let e = s.saturating_add(length).min(b.len());
    Ok(Response::new(b[s..e].to_vec()))
}

/// Frees a kept result or an abandoned upload.
#[tauri::command]
pub fn core_blob_free(state: State<'_, CoreState>, blob_id: String) {
    if let Ok(mut b) = state.blobs.lock() {
        b.remove(&blob_id);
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
    let bytes = body(&state, &request)?;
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
    let bytes = body(&state, &request)?;
    let (id, version) = {
        let r = Reader::parse(&bytes)?;
        (job_id(&r)?, r.meta.get("version").and_then(|v| v.as_u64()))
    };
    let occ = current_context(&state, version)?;
    let out = run_job(&app, &state, &id, move |p| {
        let r = Reader::parse(&bytes)?;
        noor_core::pool().install(|| op(&occ, &r, p))
    })
    .await?;
    respond(&state, out)
}

/// Model import (OBJ + MTL, STL; noor-core import/mod.rs). Body: meta
/// {jobId, name, companions?, options?}, arrays `file`, `companion<i>`.
/// Errors are the JSON text {code, params, message}; code "fallback" means
/// the caller must use the TypeScript importer.
#[tauri::command]
pub async fn core_import(app: AppHandle, state: State<'_, CoreState>, request: Request<'_>) -> Result<Response, String> {
    let bytes = body(&state, &request)?;
    let id = job_id(&Reader::parse(&bytes)?)?;
    let out = run_job(&app, &state, &id, move |p| {
        let r = Reader::parse(&bytes)?;
        noor_core::import::run(&r, p)
    })
    .await?;
    respond(&state, out)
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

/// Only with NOOR_IPC_BENCH=1 or NOOR_CORE_SELFTEST=1: prints the result and quits.
#[tauri::command]
pub fn core_ipc_bench_report(app: AppHandle, text: String) {
    for (var, file) in [("NOOR_IPC_BENCH", "noor-ipc-bench.json"), ("NOOR_CORE_SELFTEST", "noor-core-selftest.json")] {
        if std::env::var(var).as_deref() == Ok("1") {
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
    const ctx = await inv('core_set_context', ncb({ jobId: 'ctx', version: 7 }, { positions: roof }));
    ok('set context', ctx.triangles === 2 && ctx.version === 7);
    const sh = await call('core_sun_hours', { version: 7, twoSided: false }, { points: new Float32Array([2, 2, 0, 10, 10, 0]), normals: new Float32Array([0, 0, 1, 0, 0, 1]), sun: new Float32Array([0, 0, 1, 0.3, 0, 0.954]), weights: new Float32Array([1, 0.5]) });
    ok('sun hours', sh.arrays.hours[0] === 0 && sh.arrays.hours[1] === 1.5, { hours: Array.from(sh.arrays.hours) });
    try { await call('core_sun_hours', { version: 8 }, { points: new Float32Array(3), normals: new Float32Array([0, 0, 1]), sun: new Float32Array([0, 0, 1]), weights: new Float32Array([1]) }); ok('stale context refused', false); }
    catch (e) { ok('stale context refused', String(e).includes('out of date')); }
    await inv('core_clear_context');
  } catch (e) { out.error = String(e && e.stack || e); }
  out.pass = !out.error && out.checks.every((c) => c.pass);
  await inv('core_ipc_bench_report', { text: JSON.stringify(out) });
})();
"#;
