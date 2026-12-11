//! Tauri commands for the bundled Radiance programs (LBNL, Radiance Software
//! License 2.0; see THIRD_PARTY_NOTICES.md), kept with their original shape
//! for src/analysis/radiance.ts. They run through the shared engine runner
//! (engines.rs, noor-engines): jobs live under the ASCII-only engine root
//! (see noor-engines/src/root.rs), not %TEMP% (which breaks on Arabic Windows user
//! names), share the CPU/RAM budget with the other engines, and are killed
//! with their whole process tree on cancel.
//!
//! Where the programs are: `NOOR_RADIANCE_DIR` if set (a Linux or source
//! build for testing), else the newest of the app's resources at `radiance/`
//! and trusted installed packs in `<root>/packs/` (bin/ and lib/, as
//! tools/radiance/fetch.mjs installs them; copied onto the engine root first
//! if the install folder's path is not ASCII).

use crate::engines::{run_job, EngineState};
use noor_engines::{InFile, JobRequest};
use serde::{Deserialize, Serialize};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    available: bool,
    dir: Option<String>,
    version: Option<String>,
    programs: Vec<String>,
}

/// Which Radiance programs are installed, and their version.
#[tauri::command]
pub async fn radiance_info(state: tauri::State<'_, EngineState>) -> Result<Info, String> {
    let none = Info { available: false, dir: None, version: None, programs: vec![] };
    let Ok(r) = state.runner() else { return Ok(none) };
    let info = tauri::async_runtime::spawn_blocking(move || r.info("radiance")).await.map_err(|e| e.to_string())?;
    Ok(match info.pack {
        Some(p) => Info { available: true, dir: Some(p.dir.display().to_string()), version: Some(p.version), programs: p.programs },
        None => none,
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextFile {
    name: String,
    text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRequest {
    job_id: String,
    program: String,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    files: Vec<TextFile>,
    #[serde(default)]
    stdin: Option<String>,
    #[serde(default)]
    stdout_file: Option<String>,
    #[serde(default)]
    read: Vec<String>,
    #[serde(default)]
    keep: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutFile {
    name: String,
    text: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunResult {
    code: Option<i32>,
    stdout: String,
    stderr: String,
    files: Vec<OutFile>,
    seconds: f64,
}

/// Runs one whitelisted Radiance program in its job folder. Stderr lines
/// arrive as `radiance-progress` (and `engine-progress`) events; a failed run
/// returns its stderr as the error, a cancelled one the error "cancelled".
#[tauri::command]
pub async fn radiance_run(app: tauri::AppHandle, state: tauri::State<'_, EngineState>, req: RunRequest) -> Result<RunResult, String> {
    let r = state.runner()?;
    let job = JobRequest {
        engine: "radiance".into(),
        job_id: req.job_id,
        program: req.program,
        args: req.args,
        files: req.files.into_iter().map(|f| InFile { name: f.name, text: Some(f.text), base64: None }).collect(),
        stdin: req.stdin,
        stdout_file: req.stdout_file,
        read: req.read,
        keep: req.keep,
        ..Default::default()
    };
    let res = crate::guard::guarded(run_job(app, r, job, true)).await?;
    Ok(RunResult {
        code: res.code,
        stdout: res.stdout,
        stderr: res.stderr,
        files: res.files.into_iter().map(|f| OutFile { name: f.name, text: f.text.unwrap_or_default() }).collect(),
        seconds: res.seconds,
    })
}

/// Stops a job (its process tree is killed; its run returns "cancelled").
/// A cancel that arrives before the run registers is kept.
#[tauri::command]
pub fn radiance_cancel(state: tauri::State<'_, EngineState>, job_id: String) -> Result<bool, String> {
    crate::guard::sync(|| state.runner()?.cancel(&job_id))
}

/// Removes a kept job folder.
#[tauri::command]
pub async fn radiance_cleanup(state: tauri::State<'_, EngineState>, job_id: String) -> Result<(), String> {
    crate::engines::cleanup_job(state, job_id).await
}
