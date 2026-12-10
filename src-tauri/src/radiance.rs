//! Tauri commands for the bundled Radiance programs (LBNL, Radiance Software
//! License 2.0; see THIRD_PARTY_NOTICES.md). Radiation itself runs in the web
//! UI (our own sky and ray tracer); these commands are for daylight and for
//! cross-checks against gendaymtx.
//!
//! Where the programs are: `NOOR_RADIANCE_DIR` if set (a Linux or source
//! build for testing), else the app's resources at `radiance/`, laid out as
//! `bin/` (programs) and `lib/` (RAYPATH files), as tools/radiance/fetch.mjs
//! installs them.
//!
//! Each run gets its own folder under the system temp folder
//! (`%TEMP%\noor-radiance\<job>`; on the studio laptop TEMP is D:\Shams\.tmp),
//! receives its input files there, runs with that folder as its working
//! directory, and the folder is removed afterwards unless `keep` is set.

use crate::radiance_core::{self as core, RunSpec};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

#[derive(Default)]
pub struct Jobs(Mutex<HashMap<String, Arc<AtomicBool>>>);

fn radiance_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    if let Some(d) = std::env::var_os("NOOR_RADIANCE_DIR") {
        return Some(PathBuf::from(d));
    }
    app.path().resource_dir().ok().map(|r| r.join("radiance"))
}

fn job_root() -> PathBuf {
    std::env::temp_dir().join("noor-radiance")
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    available: bool,
    dir: Option<String>,
    version: Option<String>,
    programs: Vec<String>,
}

/// Which Radiance programs are installed, and their version (from the
/// VERSION file fetch.mjs writes next to bin/).
#[tauri::command]
pub fn radiance_info(app: tauri::AppHandle) -> Info {
    let Some(dir) = radiance_dir(&app) else {
        return Info { available: false, dir: None, version: None, programs: vec![] };
    };
    let bin = dir.join("bin");
    let programs: Vec<String> = core::PROGRAMS.iter().filter(|p| bin.join(core::exe_name(p)).is_file()).map(|p| p.to_string()).collect();
    let version = std::fs::read_to_string(dir.join("VERSION")).ok().map(|v| v.trim().to_string());
    Info { available: !programs.is_empty(), dir: Some(dir.display().to_string()), version, programs }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InFile {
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
    /// Text files written into the job folder before the run.
    #[serde(default)]
    files: Vec<InFile>,
    #[serde(default)]
    stdin: Option<String>,
    /// Send stdout to this file in the job folder (read it back with `read`).
    #[serde(default)]
    stdout_file: Option<String>,
    /// Text files read back from the job folder after the run.
    #[serde(default)]
    read: Vec<String>,
    /// Keep the job folder (for a following run in the same job, or debugging).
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

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Progress {
    job_id: String,
    line: String,
}

/// Runs one whitelisted Radiance program in the job's temp folder. Stderr
/// lines arrive as `radiance-progress` events while it runs; a failed run
/// returns its stderr as the error, a cancelled one the error "cancelled".
#[tauri::command]
pub async fn radiance_run(app: tauri::AppHandle, jobs: tauri::State<'_, Jobs>, req: RunRequest) -> Result<RunResult, String> {
    crate::guard::guarded(async move {
        core::check_job_id(&req.job_id)?;
        core::check_program(&req.program)?;
        core::check_args(&req.args)?;
        for f in &req.files { core::check_file_name(&f.name)?; core::check_text(&f.name, &f.text)?; }
        if let Some(s) = &req.stdin { core::check_text("stdin", s)?; }
        for f in &req.read { core::check_file_name(f)?; }
        if let Some(f) = &req.stdout_file { core::check_file_name(f)?; }

        let dir = radiance_dir(&app).ok_or("Radiance is not installed")?;
        let exe = dir.join("bin").join(core::exe_name(&req.program));
        if !exe.is_file() {
            return Err(format!("Radiance program missing: {}", exe.display()));
        }
        let work = job_root().join(&req.job_id);
        std::fs::create_dir_all(&work).map_err(|e| format!("Cannot create {}: {e}", work.display()))?;
        for f in &req.files {
            std::fs::write(work.join(&f.name), &f.text).map_err(|e| format!("Cannot write {}: {e}", f.name))?;
        }

        // A cancel for this job may already have arrived (radiance_cancel leaves its flag in the table): reuse it.
        let cancel = jobs.0.lock().map_err(|_| "job table poisoned")?.entry(req.job_id.clone()).or_insert_with(|| Arc::new(AtomicBool::new(false))).clone();
        if cancel.load(Ordering::SeqCst) {
            if let Ok(mut j) = jobs.0.lock() { j.remove(&req.job_id); }
            let _ = std::fs::remove_dir_all(&work);
            return Err("cancelled".into());
        }

        let sep = if cfg!(windows) { ";" } else { ":" };
        let raypath = format!("{}{sep}{}", work.display(), dir.join("lib").display());
        let spec = RunSpec {
            exe,
            args: req.args.clone(),
            cwd: work.clone(),
            env: vec![("RAYPATH".into(), raypath)],
            stdin: req.stdin.map(String::into_bytes),
            stdout_file: req.stdout_file.as_ref().map(|f| work.join(f)),
        };
        let (app2, id2) = (app.clone(), req.job_id.clone());
        let mut last = Instant::now() - Duration::from_secs(1);
        let on_line = move |line: &str| {
            // At most ~10 events a second; the last line is in the result anyway.
            if last.elapsed() >= Duration::from_millis(100) {
                last = Instant::now();
                let _ = app2.emit("radiance-progress", Progress { job_id: id2.clone(), line: line.to_string() });
            }
        };
        let t0 = Instant::now();
        let out = tauri::async_runtime::spawn_blocking(move || core::run(spec, cancel, on_line)).await.map_err(|e| e.to_string());
        if let Ok(mut j) = jobs.0.lock() { j.remove(&req.job_id); }

        let finish = |r: Result<RunResult, String>| {
            if !req.keep { let _ = std::fs::remove_dir_all(&work); }
            r
        };
        let out = match out.and_then(|r| r) {
            Ok(o) => o,
            Err(e) => return finish(Err(e)),
        };
        if out.cancelled {
            return finish(Err("cancelled".into()));
        }
        if out.code != Some(0) {
            let tail: String = out.stderr.lines().rev().take(12).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n");
            return finish(Err(format!("{} failed (exit {:?}): {tail}", req.program, out.code)));
        }
        let mut files = Vec::new();
        for name in &req.read {
            match std::fs::read_to_string(work.join(name)) {
                Ok(text) => files.push(OutFile { name: name.clone(), text }),
                Err(e) => return finish(Err(format!("Cannot read {name}: {e}"))),
            }
        }
        finish(Ok(RunResult {
            code: out.code,
            stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
            stderr: out.stderr,
            files,
            seconds: t0.elapsed().as_secs_f64(),
        }))
    })
    .await
}

/// Stops a job (a running process is killed; its run returns "cancelled").
/// A cancel that arrives before the run registers is kept, so that run
/// starts as cancelled instead of the cancel being lost.
#[tauri::command]
pub fn radiance_cancel(jobs: tauri::State<'_, Jobs>, job_id: String) -> Result<bool, String> {
    core::check_job_id(&job_id)?;
    let mut table = jobs.0.lock().map_err(|_| "job table poisoned")?;
    // The table holds running jobs and early cancels. A cancel that arrives after its run has
    // finished stays behind (job ids are never reused), so when the table grows, drop the flags
    // that are already set: a running job holds its own copy of its flag, so nothing is lost.
    if table.len() > 256 && !table.contains_key(&job_id) {
        table.retain(|_, f| !f.load(Ordering::SeqCst));
        if table.len() > 256 { return Ok(false); }
    }
    let flag = table.entry(job_id).or_insert_with(|| Arc::new(AtomicBool::new(false)));
    flag.store(true, Ordering::SeqCst);
    Ok(true)
}

/// Removes a kept job folder.
#[tauri::command]
pub fn radiance_cleanup(job_id: String) -> Result<(), String> {
    core::check_job_id(&job_id)?;
    let dir = job_root().join(&job_id);
    if dir.exists() { std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?; }
    Ok(())
}
