//! Saving and opening .noor project files in the core (noor-core
//! projectfile.rs), so a big embedded model goes between its model-cache copy
//! and the project file without passing through the page (2 GB work, step 5).
//! The page sends the small entries (project.json, thumbnail) and names the
//! model by its cache file; opening answers with the small entries and the
//! cache files the model and companions were unpacked into.
//!
//! Errors are the JSON text {code, message}: "notZip" (damaged or not a
//! project), "refused" (an entry breaks a limit), "diskFull", "aborted",
//! "notAllowed" (a path the user did not choose), "io".

use crate::core::{body, job_id, model_cache_dir, respond, run_job, CoreState};
use noor_core::modelfile::{is_cache_name, touch};
use noor_core::projectfile::{self, Entry, Got, ProjectError, Source};
use noor_core::wire::{Container, Reader, Writer};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tauri::ipc::{Request, Response};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_fs::FsExt;

fn fail(code: &str, message: impl std::fmt::Display) -> String {
    json!({ "code": code, "message": message.to_string() }).to_string()
}

/// {code: "diskFull", params: {gb, drive}}: `gb` is what was needed (0 when
/// unknown); `drive` is "project" (the folder the project is saved in) or
/// "data" (Noor's own data folder, which holds the model cache).
fn disk_full(needed: u64, drive: &str) -> String {
    let gb = (needed as f64 / (1u64 << 30) as f64 * 10.0).ceil() / 10.0;
    json!({ "code": "diskFull", "params": { "gb": format!("{gb:.1}"), "drive": drive }, "message": "not enough disk space" }).to_string()
}

/// `estimate`: bytes the operation may need, used when the error gives none
/// (a write that hit a full disk only knows that it did).
fn project_error(e: ProjectError, drive: &str, estimate: u64) -> String {
    match e {
        ProjectError::Cancelled => fail("aborted", "cancelled"),
        ProjectError::NotZip(m) => fail("notZip", m),
        ProjectError::Refused(m) => fail("refused", m),
        ProjectError::DiskFull { needed } => disk_full(if needed == 0 { estimate } else { needed }, drive),
        ProjectError::WorkingCopy { damaged } => json!({ "code": "workingCopy", "params": { "damaged": damaged as u8 }, "message": e.to_string() }).to_string(),
        ProjectError::Io(m) => fail("io", m),
    }
}

/// Where a project may be written (as save_file_atomic: savefile.rs).
fn write_target(app: &AppHandle, kind: &str, path: &str) -> Result<PathBuf, String> {
    match kind {
        "project" => {
            let scope = app.fs_scope();
            crate::savefile::project_target(path, |p| (scope.is_allowed(p) && !scope.is_forbidden(p)) || crate::savefile::in_user_folders(app, p))
        }
        // Autosaves only (recent.json is written by save_file_atomic).
        "appdata" if path.starts_with("autosave/") => {
            let t = crate::savefile::appdata_target(&crate::savefile::appdata_base(app, path)?, path)?;
            if let Some(d) = t.parent() {
                std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
            }
            Ok(t)
        }
        _ => Err("unknown kind".into()),
    }
}

/// A project file the page may open: absolute, a .noor or .shams file, and
/// chosen by the user (open dialog, double-click, a folder they picked before:
/// the fs scope, persisted), in Documents/Desktop/Downloads, or an autosave.
fn read_source(app: &AppHandle, path: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(path);
    let lower = path.to_lowercase();
    let plain = p.is_absolute() && p.components().all(|c| !matches!(c, std::path::Component::ParentDir | std::path::Component::CurDir));
    if !plain || !(lower.ends_with(".noor") || lower.ends_with(".shams")) || crate::savefile::has_odd_name(&p) {
        return Err(fail("notAllowed", "not a project file path"));
    }
    let scope = app.fs_scope();
    let autosave = app.path().app_local_data_dir().map(|d| p.starts_with(d.join("autosave"))).unwrap_or(false);
    if (scope.is_allowed(&p) && !scope.is_forbidden(&p)) || crate::savefile::in_user_folders(app, &p) || autosave {
        Ok(p)
    } else {
        Err(fail("notAllowed", "this file was not chosen in the Open dialog"))
    }
}

/// Writes a project file. Body: meta {jobId, kind: "project" | "appdata",
/// path, entries: [{path, level, array} | {path, level, cached}]}, arrays
/// named by the entries. `cached` is a model-cache file name.
#[tauri::command]
pub async fn project_write(app: AppHandle, state: State<'_, CoreState>, request: Request<'_>) -> Result<Response, String> {
    crate::guard::guarded(async move {
        let bytes = body(&state, &request)?;
        let r = Reader::parse(&bytes)?;
        let id = job_id(&r)?;
        let kind = r.meta.get("kind").and_then(Value::as_str).unwrap_or("").to_string();
        let path = r.meta.get("path").and_then(Value::as_str).unwrap_or("").to_string();
        let target = write_target(&app, &kind, &path).map_err(|e| fail("notAllowed", e))?;
        let cache = model_cache_dir(&app)?;
        // Checked here, before the job: names, arrays and cache files.
        let mut plan: Vec<(String, u32, Result<String, PathBuf>)> = Vec::new();
        // Upper bound of the file's size (entries stored), for a disk-full message.
        let mut estimate = 0u64;
        for e in r.meta.get("entries").and_then(Value::as_array).map(|a| a.as_slice()).unwrap_or(&[]) {
            let name = e.get("path").and_then(Value::as_str).unwrap_or("").to_string();
            let level = e.get("level").and_then(Value::as_u64).unwrap_or(6).min(9) as u32;
            if let Some(a) = e.get("array").and_then(Value::as_str) {
                if !r.has(a) {
                    return Err(format!("array {a} missing"));
                }
                estimate += r.u8_slice(a)?.map_or(0, |b| b.len() as u64);
                plan.push((name, level, Ok(a.to_string())));
            } else if let Some(c) = e.get("cached").and_then(Value::as_str) {
                if !is_cache_name(c) {
                    return Err("bad cache file name".into());
                }
                // A missing working copy is reported by the write only if the file being
                // replaced does not hold the same model (projectfile::write).
                let f = cache.join(c);
                touch(&f);
                estimate += std::fs::metadata(&f).map_or(0, |m| m.len());
                plan.push((name, level, Err(f)));
            } else {
                return Err("entry without data".into());
            }
        }
        let out = run_job(&app, &state, &id, move |p| {
            let r = Reader::parse(&bytes)?;
            let mut entries = Vec::with_capacity(plan.len());
            for (name, level, src) in &plan {
                let source = match src {
                    Ok(a) => Source::Bytes(r.u8_slice(a)?.unwrap_or(&[])),
                    Err(f) => Source::File(f.clone()),
                };
                entries.push(Entry { path: name.clone(), level: *level, source });
            }
            let mut err = None;
            // The file being replaced supplies an unchanged model compressed (projectfile.rs);
            // a user's Save checks it first, an autosave does not (the working copy is the truth).
            let reuse = std::fs::File::open(&target).ok().and_then(|f| projectfile::Reuse::open(std::io::BufReader::with_capacity(1 << 20, f), kind == "project"));
            let res = crate::savefile::write_atomic_commit(
                &target,
                |f| {
                    let w = std::io::BufWriter::with_capacity(1 << 20, f);
                    projectfile::write(w, &entries, reuse, p).map_err(|e| {
                        err = Some(e);
                        std::io::Error::other("project write failed")
                    })
                },
                // Point of no return: a cancel before it leaves the file as it was; after it, the save stands.
                || if p.commit() { Ok(()) } else { Err(std::io::Error::from(std::io::ErrorKind::Interrupted)) },
            );
            match (res, err) {
                (Ok(()), _) => Ok(Writer::new(json!({ "ok": true })).finish()),
                (Err(_), Some(e)) => Err(project_error(e, "project", estimate)),
                (Err(e), None) if e.kind() == std::io::ErrorKind::Interrupted => Err(fail("aborted", "cancelled")),
                (Err(e), None) if e.kind() == std::io::ErrorKind::StorageFull => Err(disk_full(estimate, "project")),
                (Err(e), None) => Err(fail("io", e)),
            }
        })
        .await?;
        respond(&state, Container::from_bytes(out))
    })
    .await
}

/// Opens a project file. Body: meta {jobId, path}. Answer: meta {entries:
/// [{path, array} | {path, cached: {file, sha256, size}}]} with the small
/// entries as arrays e0, e1, ...
#[tauri::command]
pub async fn project_read(app: AppHandle, state: State<'_, CoreState>, request: Request<'_>) -> Result<Response, String> {
    crate::guard::guarded(async move {
        let bytes = body(&state, &request)?;
        let r = Reader::parse(&bytes)?;
        let id = job_id(&r)?;
        let source = read_source(&app, r.meta.get("path").and_then(Value::as_str).unwrap_or(""))?;
        let cache = model_cache_dir(&app)?;
        let out = run_job(&app, &state, &id, move |p| read_job(&source, &cache, p)).await?;
        respond(&state, out)
    })
    .await
}

fn read_job(source: &Path, cache: &Path, p: &noor_core::progress::Progress) -> Result<Container, String> {
    // The small entries are capped (projectfile::MAX_SMALL_TOTAL); this is the safety net on top.
    p.set_memory_budget(256 << 20);
    let f = std::fs::File::open(source).map_err(|e| fail("io", format!("open: {e}")))?;
    let got = projectfile::read(std::io::BufReader::with_capacity(1 << 20, f), cache, p).map_err(|e| project_error(e, "data", 0))?;
    let mut w = Writer::new(Value::Null);
    let mut list = Vec::with_capacity(got.len());
    for (i, (name, g)) in got.into_iter().enumerate() {
        match g {
            Got::Bytes(b) => {
                let a = format!("e{i}");
                w.u8s_owned(&a, b);
                list.push(json!({ "path": name, "array": a }));
            }
            Got::Cached(c) => {
                let file = c.path.file_name().and_then(|f| f.to_str()).unwrap_or("").to_string();
                list.push(json!({ "path": name, "cached": { "file": file, "sha256": c.sha256, "size": c.size } }));
            }
        }
    }
    w.set_meta(json!({ "entries": list }));
    Ok(w.into_container())
}
