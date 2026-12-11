//! The runner: one job = one program of one engine, run in its own folder
//! under the engine root, after waiting for its share of the machine.
//!
//! Steps of `run`:
//! 1. check the request against the engine's policy (policy.rs);
//! 2. find the pack (packs.rs) and verify its checksums (again whenever a
//!    file in it changed);
//! 3. if caching was asked for and the pack is pinned, return a cached result;
//! 4. wait for its share of CPU/RAM (scheduler.rs), then keep the computer
//!    awake while it runs (sys.rs);
//! 5. write the inputs into `<root>/jobs/<job id>/`, run, read the outputs;
//! 6. remove the job folder unless `keep` (several programs in one job, or
//!    debugging) and store the result in the cache.
//!
//! Cache keys cover everything the program can read: the pack, program,
//! arguments, stdin, the inputs, and every file an earlier kept step left in
//! the job folder. A kept step's cache entry also holds every file the step
//! wrote, so a hit leaves the folder exactly as a real run would.
//!
//! A cancel may arrive at any moment, also before the run is registered (the
//! page sends it right after invoking): it is kept and the run then starts as
//! cancelled. Cancelled runs end with the error "cancelled".

use crate::cache::{Cache, KeyBuilder};
use crate::packs::{self, Pack};
use crate::policy::{self, EngineDef};
use crate::process::{self, RunSpec};
use crate::scheduler::{Demand, Scheduler, Usage};
use crate::sys::KeepAwake;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use sha2::Digest;

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct InFile {
    pub name: String,
    #[serde(default)]
    pub text: Option<String>,
    /// Binary contents, base64.
    #[serde(default)]
    pub base64: Option<String>,
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct JobRequest {
    pub engine: String,
    pub job_id: String,
    pub program: String,
    pub args: Vec<String>,
    /// Files written into the job folder before the run.
    pub files: Vec<InFile>,
    pub stdin: Option<String>,
    /// Send stdout to this file in the job folder (read it back with `read`).
    pub stdout_file: Option<String>,
    /// Text files read back after the run.
    pub read: Vec<String>,
    /// Binary files read back after the run (returned base64).
    pub read_binary: Vec<String>,
    /// Keep the job folder for a following run in the same job.
    pub keep: bool,
    /// Reuse an identical earlier run's outputs (pinned packs only).
    pub cache: bool,
    /// Share of the machine; default one thread, 512 MB.
    pub demand: Option<Demand>,
    /// A specific engine version (re-running an old project, technical-risks E6).
    pub version: Option<String>,
    /// Post-processing after a successful run. "eso" (EnergyPlus): the hourly
    /// results in eplusout.eso/.mtr become `noor-series.bin` (eso.rs), which
    /// can then be read back with `read_binary`.
    pub post: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OutFile {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base64: Option<String>,
}

/// Which engine build produced a result: goes into every saved result and export.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Stamp {
    pub engine: String,
    pub version: String,
    pub sha256: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct JobResult {
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub files: Vec<OutFile>,
    pub seconds: f64,
    pub cached: bool,
    pub stamp: Stamp,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    /// Waiting for other runs; 1 = next in line.
    Queued(usize),
    Started,
    Line(String),
}

pub type OnEvent = Arc<dyn Fn(Event) + Send + Sync>;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct EngineInfo {
    pub engine: String,
    pub name: String,
    pub available: bool,
    pub error: Option<String>,
    pub pack: Option<Pack>,
}

pub struct Runner {
    pub root: PathBuf,
    /// Bundled pack folders per engine id (the app's resources).
    pub bundled: HashMap<String, Vec<PathBuf>>,
    pub scheduler: Arc<Scheduler>,
    pub cache: Cache,
    cancels: Mutex<HashMap<String, Arc<AtomicBool>>>,
    active: Mutex<HashSet<String>>,
    /// Jobs whose folder was kept for a next step, with their engine: a job's
    /// later steps must use the same engine (one engine's outputs are never
    /// another's unchecked inputs).
    kept: Mutex<HashMap<String, &'static str>>,
    /// Octrees oconv made per job: job id -> (SHA-256 -> scene files).
    octrees: Mutex<HashMap<String, HashMap<String, Vec<String>>>>,
    /// Set while the engine folder is being switched: no new runs start.
    closed: AtomicBool,
    /// Files written in parts before a run (write_part), per job: checked at every run of the job.
    staged: Mutex<HashMap<String, HashSet<String>>>,
}

/// Largest piece `read_part` returns at once.
pub const MAX_READ_PART: u64 = 256 << 20;

const DEFAULT_DEMAND: Demand = Demand { threads: 1, mem_mb: 512, exclusive: false };
pub const CACHE_BYTES: u64 = 4 << 30;
/// Largest single file read back into memory (and sent to the page).
pub const MAX_READ_FILE: u64 = 256 << 20;
/// Largest total read back by one run.
pub const MAX_READ_TOTAL: u64 = 512 << 20;
/// Job folders bigger than this are not hashed into a cache key or stored:
/// such a step runs every time.
pub const MAX_CACHED_FOLDER: u64 = 1 << 30;

impl Runner {
    /// `secret`: the per-user cache secret (see cache.rs), kept by the app.
    pub fn new(root: PathBuf, bundled: HashMap<String, Vec<PathBuf>>, scheduler: Arc<Scheduler>, secret: [u8; 32]) -> Runner {
        let cache = Cache { dir: root.join("cache"), max_bytes: CACHE_BYTES, secret };
        Runner { root, bundled, scheduler, cache, cancels: Mutex::default(), active: Mutex::default(), kept: Mutex::default(), octrees: Mutex::default(), closed: AtomicBool::new(false), staged: Mutex::default() }
    }

    pub fn jobs_dir(&self) -> PathBuf { self.root.join("jobs") }

    /// Start-up cleaning (call on a background thread): job folders older
    /// than `max_age` that no run uses, and temp folders crashed installs left.
    pub fn housekeeping(&self, max_age: std::time::Duration) {
        crate::root::prune_jobs(&self.root, max_age, &self.active_jobs());
        packs::clean_temp(&self.root, std::time::Duration::from_secs(3600));
        for def in policy::ENGINES {
            packs::clean_old_copies(def, &self.root, self.bundled.get(def.id).map(Vec::as_slice).unwrap_or(&[]));
        }
    }

    /// Stops new runs so the engine folder can be switched: refused while a
    /// run is going on. `reopen` undoes the stop; once the new folder is in
    /// use, `discard_kept` removes this runner's kept jobs.
    pub fn close(&self) -> Result<(), String> {
        let active = self.active.lock().map_err(|_| "poisoned")?;
        if !active.is_empty() { return Err("Engine runs are in progress; wait for them to finish or cancel them first.".into()); }
        self.closed.store(true, Ordering::SeqCst);
        drop(active);
        Ok(())
    }

    /// After a switch: jobs that kept files for a next step in the old folder
    /// are removed (a job in the middle of its steps then fails with a clear
    /// error at its next step; L-a).
    pub fn discard_kept(&self) {
        let Ok(active) = self.active.lock() else { return };
        let kept: Vec<String> = self.kept.lock().map(|k| k.keys().cloned().collect()).unwrap_or_default();
        for job in kept {
            if active.contains(&job) { continue; }
            let _ = std::fs::remove_dir_all(self.jobs_dir().join(&job));
            self.forget(&job);
        }
        drop(active);
    }

    pub fn reopen(&self) { self.closed.store(false, Ordering::SeqCst); }

    fn pack(&self, def: &EngineDef, version: Option<&str>, cancel: Option<&AtomicBool>) -> Result<Pack, String> {
        let bundled = self.bundled.get(def.id).cloned().unwrap_or_default();
        let pack = packs::locate(def, &self.root, &bundled, version, cancel)?;
        packs::verify_cached(def, &pack)?;
        Ok(pack)
    }

    pub fn info(&self, engine: &str) -> EngineInfo {
        let def = match policy::engine(engine) {
            Ok(d) => d,
            Err(e) => return EngineInfo { engine: engine.into(), name: engine.into(), available: false, error: Some(e), pack: None },
        };
        match self.pack(def, None, None) {
            Ok(p) => EngineInfo { engine: def.id.into(), name: def.name.into(), available: true, error: None, pack: Some(p) },
            Err(e) => EngineInfo { engine: def.id.into(), name: def.name.into(), available: false, error: Some(e), pack: None },
        }
    }

    pub fn usage(&self) -> Usage { self.scheduler.usage() }

    /// Stops a job. A cancel that arrives before its run registers is kept.
    pub fn cancel(&self, job_id: &str) -> Result<bool, String> {
        policy::check_job_id(job_id)?;
        let mut table = self.cancels.lock().map_err(|_| "job table poisoned")?;
        // The table holds running jobs and early cancels. A cancel that arrives after its run has
        // finished stays behind (job ids are never reused), so when the table grows, drop the flags
        // that are already set: a running job holds its own copy of its flag, so nothing is lost.
        if table.len() > 256 && !table.contains_key(job_id) {
            table.retain(|_, f| !f.load(Ordering::SeqCst));
            if table.len() > 256 { return Ok(false); }
        }
        table.entry(job_id.to_string()).or_insert_with(|| Arc::new(AtomicBool::new(false))).store(true, Ordering::SeqCst);
        Ok(true)
    }

    /// Starts job `new_id` as a copy of some files of kept job `job_id`, so
    /// several steps can run at once on what one job prepared (rcontrib on
    /// sensor chunks against one frozen octree). The copies keep what the
    /// parent knew about them: octrees oconv made there stay trusted (by
    /// checksum), and files written in parts are still checked at every run.
    /// Not while the parent runs; the new job must not exist yet.
    pub fn fork(&self, job_id: &str, new_id: &str, names: &[String]) -> Result<(), String> {
        policy::check_job_id(job_id)?;
        policy::check_job_id(new_id)?;
        if names.len() > 256 { return Err("Too many files".into()); }
        for n in names {
            policy::check_file_name(n)?;
            if policy::is_blocked_name(n) { return Err(format!("Not copied: {n}")); }
        }
        policy::check_unique_names(names.iter().map(String::as_str))?;
        let mut active = self.active.lock().map_err(|_| "poisoned")?;
        if self.closed.load(Ordering::SeqCst) { return Err("The engine folder is being changed; try again in a moment.".into()); }
        if active.contains(job_id) { return Err(format!("Job {job_id} is running")); }
        let engine = *self.kept.lock().map_err(|_| "poisoned")?.get(job_id).ok_or_else(|| format!("Job {job_id} has no kept files"))?;
        let dst = self.jobs_dir().join(new_id);
        if active.contains(new_id) || self.kept.lock().map_err(|_| "poisoned")?.contains_key(new_id) || dst.exists() { return Err(format!("Job {new_id} already exists")); }
        // Held as running while copying, so nothing else uses either job meanwhile.
        active.insert(new_id.to_string());
        active.insert(job_id.to_string());
        drop(active);
        let src = self.jobs_dir().join(job_id);
        let copy = (|| -> Result<(), String> {
            std::fs::create_dir_all(&dst).map_err(|e| format!("Cannot create {}: {e}", dst.display()))?;
            for n in names {
                let m = std::fs::symlink_metadata(src.join(n)).map_err(|e| format!("{n}: {e}"))?;
                if !m.is_file() { return Err(format!("{n}: not a file")); }
                std::fs::copy(src.join(n), dst.join(n)).map_err(|e| format!("Cannot copy {n}: {e}"))?;
            }
            Ok(())
        })();
        if copy.is_ok() {
            if let Ok(mut k) = self.kept.lock() { k.insert(new_id.to_string(), engine); }
            if let Ok(mut o) = self.octrees.lock() { if let Some(m) = o.get(job_id).cloned() { o.insert(new_id.to_string(), m); } }
            if let Ok(mut st) = self.staged.lock() {
                let parent: HashSet<String> = st.get(job_id).cloned().unwrap_or_default();
                let mine: HashSet<String> = parent.into_iter().filter(|p| names.iter().any(|n| n.eq_ignore_ascii_case(p))).collect();
                if !mine.is_empty() { st.insert(new_id.to_string(), mine); }
            }
        } else {
            let _ = std::fs::remove_dir_all(&dst);
        }
        if let Ok(mut a) = self.active.lock() { a.remove(new_id); a.remove(job_id); }
        copy
    }

    /// Removes a kept job folder. The active table stays locked while the
    /// folder is deleted, so a run of the same job cannot start meanwhile.
    pub fn cleanup(&self, job_id: &str) -> Result<(), String> {
        policy::check_job_id(job_id)?;
        let active = self.active.lock().map_err(|_| "poisoned")?;
        if active.contains(job_id) { return Err("job is running".into()); }
        let dir = self.jobs_dir().join(job_id);
        if dir.exists() { std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?; }
        self.forget(job_id);
        drop(active);
        Ok(())
    }

    fn forget(&self, job_id: &str) {
        if let Ok(mut k) = self.kept.lock() { k.remove(job_id); }
        if let Ok(mut o) = self.octrees.lock() { o.remove(job_id); }
        if let Ok(mut s) = self.staged.lock() { s.remove(job_id); }
    }

    /// Writes part of an input file into a job's folder before its run, for
    /// inputs too big for one request (a scene of a 2 GB model). `offset` 0
    /// starts the file; every later part must start where the file ends. The
    /// file is checked like any input, at every run of the job; until the job
    /// is cleaned up it counts as kept. Not while the job is running.
    pub fn write_part(&self, engine: &str, job_id: &str, name: &str, offset: u64, bytes: &[u8]) -> Result<u64, String> {
        use std::io::{Seek, Write};
        let def = policy::engine(engine)?;
        policy::check_job_id(job_id)?;
        policy::check_input_name(def, name)?;
        let active = self.active.lock().map_err(|_| "poisoned")?;
        if self.closed.load(Ordering::SeqCst) { return Err("The engine folder is being changed; try again in a moment.".into()); }
        if active.contains(job_id) { return Err(format!("Job {job_id} is running")); }
        {
            let mut k = self.kept.lock().map_err(|_| "poisoned")?;
            if k.get(job_id).is_some_and(|e| *e != def.id) { return Err(format!("Job {job_id} belongs to another engine")); }
            // Staged before writing: a failed write still leaves a file that is checked at every run (L-e).
            k.insert(job_id.to_string(), def.id);
            self.staged.lock().map_err(|_| "poisoned")?.entry(job_id.to_string()).or_default().insert(name.to_string());
        }
        let work = self.jobs_dir().join(job_id);
        std::fs::create_dir_all(&work).map_err(|e| format!("Cannot create {}: {e}", work.display()))?;
        let path = work.join(name);
        let mut f = if offset == 0 {
            std::fs::File::create(&path)
        } else {
            std::fs::OpenOptions::new().write(true).open(&path)
        }.map_err(|e| format!("Cannot write {name}: {e}"))?;
        let len = f.metadata().map_err(|e| e.to_string())?.len();
        if len != offset { return Err(format!("{name}: part starts at {offset} but the file has {len} bytes")); }
        f.seek(std::io::SeekFrom::Start(offset)).and_then(|_| f.write_all(bytes)).map_err(|e| format!("Cannot write {name}: {e}"))?;
        drop(active);
        Ok(offset + bytes.len() as u64)
    }

    /// Reads part of a file a kept job left in its folder (outputs too big to
    /// send back in one result). Not while the job is running.
    pub fn read_part(&self, job_id: &str, name: &str, offset: u64, len: u64) -> Result<Vec<u8>, String> {
        use std::io::{Read, Seek};
        policy::check_job_id(job_id)?;
        policy::check_file_name(name)?;
        if len > MAX_READ_PART { return Err(format!("Read at most {} MB at a time", MAX_READ_PART >> 20)); }
        let active = self.active.lock().map_err(|_| "poisoned")?;
        if active.contains(job_id) { return Err(format!("Job {job_id} is running")); }
        let path = self.jobs_dir().join(job_id).join(name);
        let m = std::fs::symlink_metadata(&path).map_err(|e| format!("Cannot read {name}: {e}"))?;
        if !m.is_file() { return Err(format!("Cannot read {name}: not a file")); }
        let mut f = std::fs::File::open(&path).map_err(|e| format!("Cannot read {name}: {e}"))?;
        let n = len.min(m.len().saturating_sub(offset));
        let mut buf = vec![0u8; n as usize];
        f.seek(std::io::SeekFrom::Start(offset)).and_then(|_| f.read_exact(&mut buf)).map_err(|e| format!("Cannot read {name}: {e}"))?;
        drop(active);
        Ok(buf)
    }

    /// Size of a file a kept job left in its folder.
    pub fn file_size(&self, job_id: &str, name: &str) -> Result<u64, String> {
        policy::check_job_id(job_id)?;
        policy::check_file_name(name)?;
        let m = std::fs::symlink_metadata(self.jobs_dir().join(job_id).join(name)).map_err(|e| format!("Cannot read {name}: {e}"))?;
        if m.is_file() { Ok(m.len()) } else { Err(format!("Cannot read {name}: not a file")) }
    }

    /// Job folders of jobs running now (kept out of pruning).
    pub fn active_jobs(&self) -> Vec<String> { self.active.lock().map(|a| a.iter().cloned().collect()).unwrap_or_default() }

    pub fn run(&self, req: JobRequest, on_event: OnEvent) -> Result<JobResult, String> {
        let def = policy::engine(&req.engine)?;
        policy::check_job_id(&req.job_id)?;
        policy::check_program(def, &req.program)?;
        policy::check_args(&req.program, &req.args)?;
        let mut inputs: Vec<(String, Vec<u8>)> = Vec::with_capacity(req.files.len());
        for f in &req.files {
            policy::check_input_name(def, &f.name)?;
            let bytes = match (&f.text, &f.base64) {
                (Some(t), None) => t.clone().into_bytes(),
                (None, Some(b)) => b64_decode(b).ok_or_else(|| format!("{}: bad base64", f.name))?,
                _ => return Err(format!("{}: give text or base64", f.name)),
            };
            (def.check_text)(&f.name, &bytes)?;
            inputs.push((f.name.clone(), bytes));
        }
        policy::check_unique_names(inputs.iter().map(|f| f.0.as_str()))?;
        for f in req.read.iter().chain(&req.read_binary) { policy::check_file_name(f)?; }
        policy::check_unique_names(req.read.iter().chain(&req.read_binary).map(String::as_str))?;
        match req.post.as_deref() {
            None => {}
            // The results step reads eplusout.eso: options that rename or move it are refused (L-c).
            Some("eso") if def.id == "energyplus" && req.program == "energyplus" => {
                if req.args.iter().any(|a| matches!(a.as_str(), "-p" | "--output-prefix" | "-d" | "--output-directory" | "-s" | "--output-suffix")) {
                    return Err("The EnergyPlus results step needs the default output names (no -p, -d or -s)".into());
                }
            }
            Some(p) => return Err(format!("Unknown post-processing for {} {}: {p}", def.name, req.program)),
        }
        if let Some(f) = &req.stdout_file {
            policy::check_stdout_name(def, f)?;
            if inputs.iter().any(|i| i.0.eq_ignore_ascii_case(f)) { return Err(format!("{f} is both an input and the stdout file")); }
        }

        // Register for cancel (reusing an early cancel) and as active.
        let cancel = self.cancels.lock().map_err(|_| "job table poisoned")?.entry(req.job_id.clone()).or_insert_with(|| Arc::new(AtomicBool::new(false))).clone();
        {
            let mut a = self.active.lock().map_err(|_| "poisoned")?;
            if self.closed.load(Ordering::SeqCst) { return Err("The engine folder is being changed; try again in a moment.".into()); }
            if self.kept.lock().map_err(|_| "poisoned")?.get(&req.job_id).is_some_and(|e| *e != def.id) { return Err(format!("Job {} belongs to another engine", req.job_id)); }
            if !a.insert(req.job_id.clone()) { return Err(format!("Job {} is already running", req.job_id)); }
        }
        let work = self.jobs_dir().join(&req.job_id);
        let out = self.run_registered(def, &req, inputs, &cancel, &work, on_event);
        // The folder goes before the job leaves the active table: a new run of the same
        // job id cannot start while its files are being deleted.
        // A kept folder only after a step that worked: a failed or cancelled step
        // removes its job folder (the job cannot go on anyway), whatever keep says.
        if req.keep && out.is_ok() && work.exists() {
            if let Ok(mut k) = self.kept.lock() { k.insert(req.job_id.clone(), def.id); }
        } else {
            let _ = std::fs::remove_dir_all(&work);
            self.forget(&req.job_id);
        }
        if let Ok(mut j) = self.cancels.lock() { j.remove(&req.job_id); }
        if let Ok(mut a) = self.active.lock() { a.remove(&req.job_id); }
        out
    }

    /// The cache key of a request, or None when it must run (no cache asked,
    /// unpinned pack, or a job folder too big to hash).
    fn cache_key(&self, def: &EngineDef, req: &JobRequest, pack: &Pack, inputs: &[(String, Vec<u8>)], work: &Path) -> Option<String> {
        if !(req.cache && pack.pinned()) { return None; }
        let mut k = KeyBuilder::default();
        k.part("engine", def.id.as_bytes()).part("pack", pack.sha256.as_bytes()).part("program", req.program.as_bytes());
        for a in &req.args { k.part("arg", a.as_bytes()); }
        k.part("stdin", req.stdin.as_deref().unwrap_or("").as_bytes()).part("stdin?", &[req.stdin.is_some() as u8]);
        // Names as Windows sees them (case-insensitive); inputs replace same-named folder files.
        let mut files: Vec<(String, Vec<u8>)> = inputs.iter().map(|(n, b)| (n.to_ascii_lowercase(), packs::hex(&sha2::Sha256::digest(b)).into_bytes())).collect();
        if work.exists() {
            // Files an earlier kept step of this job left behind: the program can read them too.
            let snap = packs::snapshot(work);
            if snap.iter().map(|f| f.1).sum::<u64>() > MAX_CACHED_FOLDER { return None; }
            for (rel, _, _) in snap {
                let low = rel.to_ascii_lowercase();
                if files.iter().any(|f| f.0 == low) { continue; }
                let sha = packs::sha256_file(&work.join(&rel)).ok()?;
                files.push((low, sha.into_bytes()));
            }
        }
        files.sort();
        for (n, sha) in &files { k.part("file", n.as_bytes()).part("sha", sha); }
        k.part("stdoutFile", req.stdout_file.as_deref().unwrap_or("").as_bytes());
        for r in &req.read { k.part("read", r.as_bytes()); }
        for r in &req.read_binary { k.part("readBinary", r.as_bytes()); }
        k.part("keep", &[req.keep as u8]).part("post", req.post.as_deref().unwrap_or("").as_bytes());
        Some(self.cache.seal(&k.finish()))
    }

    fn run_registered(&self, def: &EngineDef, req: &JobRequest, inputs: Vec<(String, Vec<u8>)>, cancel: &Arc<AtomicBool>, work: &Path, on_event: OnEvent) -> Result<JobResult, String> {
        let cancelled = || Err::<JobResult, String>("cancelled".into());
        if cancel.load(Ordering::SeqCst) { return cancelled(); }
        // Everything the program will read as code-like input, from this request or kept from earlier steps.
        let staged: Vec<String> = self.staged.lock().map_err(|_| "poisoned")?.get(&req.job_id).map(|s| s.iter().cloned().collect()).unwrap_or_default();
        for name in staged.iter().filter(|n| !inputs.iter().any(|i| i.0.eq_ignore_ascii_case(n))) {
            let p = work.join(name);
            if p.is_file() { (def.check_path)(name, &p)?; }
        }
        let octrees = self.octrees.lock().map_err(|_| "poisoned")?.get(&req.job_id).cloned().unwrap_or_default();
        let view = policy::JobView { inputs: &inputs, dir: work };
        let scenes = (def.check_call)(&policy::Call { program: &req.program, args: &req.args, stdin: req.stdin.as_deref().map(str::as_bytes), job: &view, octrees: &octrees })?;
        let pack = self.pack(def, req.version.as_deref(), Some(cancel))?;
        let stamp = Stamp { engine: def.id.into(), version: pack.version.clone(), sha256: pack.sha256.clone() };
        let t0 = Instant::now();
        // An octree this step makes can be loaded by later steps of the job.
        let record_octree = |work: &Path| {
            if req.program != "oconv" || !req.keep { return; }
            let Some(name) = &req.stdout_file else { return };
            if let (Ok(sha), Ok(mut o)) = (packs::sha256_file(&work.join(name)), self.octrees.lock()) {
                o.entry(req.job_id.clone()).or_default().insert(sha, scenes.clone());
            }
        };

        let key = self.cache_key(def, req, &pack, &inputs, work);
        if let Some(hit) = key.as_ref().and_then(|k| self.cache.get(k)) {
            if req.keep {
                // The next step of the job finds the folder as a real run would have left it.
                std::fs::create_dir_all(work).map_err(|e| format!("Cannot create {}: {e}", work.display()))?;
                for (n, b) in &inputs { std::fs::write(work.join(n), b).map_err(|e| e.to_string())?; }
                for (n, p) in &hit.kept { std::fs::copy(p, work.join(n)).map_err(|e| format!("Cannot restore {n}: {e}"))?; }
                record_octree(work);
            }
            return Ok(JobResult {
                code: Some(0),
                stdout: String::from_utf8_lossy(&hit.stdout).into_owned(),
                stderr: hit.stderr,
                files: out_files(req, hit.files),
                seconds: t0.elapsed().as_secs_f64(),
                cached: true,
                stamp,
            });
        }

        let ev = on_event.clone();
        let Some(_permit) = self.scheduler.acquire(req.demand.unwrap_or(DEFAULT_DEMAND), cancel, move |pos| ev(Event::Queued(pos))) else { return cancelled() };
        let _awake = KeepAwake::new();
        if cancel.load(Ordering::SeqCst) { return cancelled(); }
        std::fs::create_dir_all(work).map_err(|e| format!("Cannot create {}: {e}", work.display()))?;
        for (n, b) in &inputs { std::fs::write(work.join(n), b).map_err(|e| format!("Cannot write {n}: {e}"))?; }
        let before = if key.is_some() && req.keep { packs::snapshot(work) } else { Vec::new() };
        // The engine's programs and libraries, checked against the pack (and on
        // Windows held open, so nobody can replace them while Noor runs).
        packs::hold_program(def, &pack, &req.program)?;
        on_event(Event::Started);
        let ev = on_event.clone();
        let spec = RunSpec {
            exe: policy::program_path(def, &pack.dir, &req.program),
            args: req.args.clone(),
            cwd: work.to_path_buf(),
            env: (def.env)(&pack.dir, work),
            stdin: req.stdin.clone().map(String::into_bytes),
            stdout_file: req.stdout_file.as_ref().map(|f| work.join(f)),
            stdout_lines: def.stdout_progress,
        };
        let out = process::run(spec, cancel.clone(), move |l| ev(Event::Line(l.to_string())));
        // Also after a failed or cancelled run (its folder is then removed by `run`).
        sweep(work)?;
        let out = out?;
        if out.cancelled { return cancelled(); }
        if out.code != Some(0) {
            let tail: Vec<&str> = out.stderr.lines().rev().take(12).collect();
            let tail: Vec<&str> = tail.into_iter().rev().collect();
            return Err(format!("{} failed (exit {:?}): {}", req.program, out.code, tail.join("\n")));
        }
        if req.post.as_deref() == Some("eso") {
            crate::eso::write_series(work).map_err(|e| format!("Reading the EnergyPlus results failed: {e}"))?;
        }
        let mut files = Vec::new();
        let mut total = 0u64;
        for name in req.read.iter().chain(&req.read_binary) {
            let p = work.join(name);
            let m = std::fs::symlink_metadata(&p).map_err(|e| format!("Cannot read {name}: {e}"))?;
            if !m.is_file() { return Err(format!("Cannot read {name}: not a file")); }
            total += m.len();
            if m.len() > MAX_READ_FILE || total > MAX_READ_TOTAL {
                return Err(format!("{name} is too large to read back ({} MB); read it in parts", m.len() >> 20));
            }
            let b = std::fs::read(&p).map_err(|e| format!("Cannot read {name}: {e}"))?;
            files.push((name.clone(), b));
        }
        if let Some(k) = &key {
            // A kept step stores every file it wrote or changed (top level of the job folder).
            let kept: Option<Vec<(String, PathBuf)>> = if req.keep {
                let after = packs::snapshot(work);
                let size: u64 = after.iter().filter(|f| !before.contains(f)).map(|f| f.1).sum();
                let nested = after.iter().any(|f| f.0.contains('/'));
                (size <= MAX_CACHED_FOLDER && !nested).then(|| after.into_iter().filter(|f| !before.contains(f)).map(|f| (f.0.clone(), work.join(&f.0))).collect())
            } else { Some(Vec::new()) };
            if let Some(kept) = kept { let _ = self.cache.put(k, &out.stdout, &files, &kept, &out.stderr); }
        }
        record_octree(work);
        Ok(JobResult {
            code: out.code,
            stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
            stderr: out.stderr,
            files: out_files(req, files),
            seconds: t0.elapsed().as_secs_f64(),
            cached: false,
            stamp,
        })
    }
}

/// Removes anything a run left that Windows would load or run (a DLL, a
/// program, a `.local` redirection folder) and fails the run: no engine
/// writes such files, so one means the run was misused (review N7).
fn sweep(work: &Path) -> Result<(), String> {
    fn walk(dir: &Path, found: &mut Vec<PathBuf>) {
        for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let p = e.path();
            let name = e.file_name().to_string_lossy().to_string();
            let is_dir = e.file_type().is_ok_and(|t| t.is_dir());
            if policy::is_blocked_name(&name) { found.push(p); } else if is_dir { walk(&p, found); }
        }
    }
    let mut found = Vec::new();
    walk(work, &mut found);
    if found.is_empty() { return Ok(()); }
    for p in &found {
        let _ = if p.is_dir() { std::fs::remove_dir_all(p) } else { std::fs::remove_file(p) };
    }
    let names: Vec<String> = found.iter().filter_map(|p| p.file_name().map(|n| n.to_string_lossy().to_string())).collect();
    Err(format!("The run wrote files Noor does not allow in a job folder ({}); they were removed.", names.join(", ")))
}

fn out_files(req: &JobRequest, files: Vec<(String, Vec<u8>)>) -> Vec<OutFile> {
    files.into_iter().enumerate().map(|(i, (name, b))| {
        if i < req.read.len() { OutFile { name, text: Some(String::from_utf8_lossy(&b).into_owned()), base64: None } }
        else { OutFile { name, text: None, base64: Some(b64_encode(&b)) } }
    }).collect()
}

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub fn b64_encode(b: &[u8]) -> String {
    let mut s = String::with_capacity(b.len().div_ceil(3) * 4);
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            if i <= c.len() { s.push(B64[(n >> (18 - 6 * i) & 63) as usize] as char); } else { s.push('='); }
        }
    }
    s
}

pub fn b64_decode(s: &str) -> Option<Vec<u8>> {
    let mut val = [255u8; 256];
    for (i, &c) in B64.iter().enumerate() { val[c as usize] = i as u8; }
    let bytes: Vec<u8> = s.bytes().filter(|c| !c.is_ascii_whitespace()).collect();
    if !bytes.len().is_multiple_of(4) { return None; }
    let mut out = Vec::with_capacity(bytes.len() / 4 * 3);
    for (ci, c) in bytes.chunks(4).enumerate() {
        let last = ci == bytes.len() / 4 - 1;
        let pad = c.iter().rev().take_while(|&&x| x == b'=').count();
        if pad > 2 || (pad > 0 && !last) { return None; }
        let mut n = 0u32;
        for (i, &x) in c.iter().enumerate() {
            let v = if i >= 4 - pad { 0 } else { val[x as usize] };
            if v == 255 { return None; }
            n = n << 6 | v as u32;
        }
        let got = [(n >> 16) as u8, (n >> 8) as u8, n as u8];
        out.extend_from_slice(&got[..3 - pad]);
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(unix)]
    use crate::scheduler::Budget;

    #[test]
    fn base64_round_trip() {
        for n in 0..40usize {
            let data: Vec<u8> = (0..n).map(|i| (i * 37 + 11) as u8).collect();
            assert_eq!(b64_decode(&b64_encode(&data)).unwrap(), data);
        }
        assert_eq!(b64_encode(b"Man"), "TWFu");
        assert_eq!(b64_encode(b"Ma"), "TWE=");
        assert!(b64_decode("TW=u").is_none());
        assert!(b64_decode("TWF").is_none());
    }

    /// A fake Radiance pack whose "gendaymtx" is a shell script that echoes
    /// its arguments, stdin and RAYPATH, and writes out.txt.
    #[cfg(unix)]
    fn setup(tag: &str) -> (PathBuf, Runner) {
        use std::os::unix::fs::PermissionsExt;
        let base = std::env::temp_dir().join(format!("noor-run-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let root = base.join("root");
        crate::root::probe(&root, true).unwrap();
        let pack = base.join("bundle");
        std::fs::create_dir_all(pack.join("bin")).unwrap();
        std::fs::create_dir_all(pack.join("lib")).unwrap();
        let script = "#!/bin/sh\necho \"args:$*\"\necho \"progress 1\" 1>&2\ncat\n[ -f in.txt ] && cat in.txt\necho \"$RAYPATH\" > raypath.txt\nprintf 'x' > out.txt\ncase \"$1\" in fail) echo boom 1>&2; exit 2;; sleep) sleep 30;; dll) printf 'MZ' > evil.dll;; esac\n";
        let exe = pack.join("bin").join("gendaymtx");
        std::fs::write(&exe, script).unwrap();
        std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::fs::write(pack.join("VERSION"), "6.1").unwrap();
        let bundled = HashMap::from([("radiance".to_string(), vec![pack])]);
        (base, Runner::new(root, bundled, Scheduler::new(Budget { threads: 2, mem_mb: 4096 }), [3; 32]))
    }

    #[cfg(unix)]
    fn req(id: &str, args: &[&str]) -> JobRequest {
        JobRequest { engine: "radiance".into(), job_id: id.into(), program: "gendaymtx".into(), args: args.iter().map(|s| s.to_string()).collect(), ..Default::default() }
    }

    #[cfg(unix)]
    fn quiet() -> OnEvent { Arc::new(|_| {}) }

    #[cfg(unix)]
    #[test]
    fn runs_reads_outputs_and_cleans_up() {
        let (base, r) = setup("basic");
        let events = Arc::new(Mutex::new(Vec::new()));
        let e2 = events.clone();
        let mut q = req("job-1", &["-m", "1"]);
        q.files = vec![InFile { name: "in.txt".into(), text: Some("file".into()), base64: None }, InFile { name: "b.dat".into(), text: None, base64: Some(b64_encode(&[0, 1, 2])) }];
        q.stdin = Some("sky\n".into());
        q.read = vec!["raypath.txt".into()];
        q.read_binary = vec!["out.txt".into()];
        let res = r.run(q, Arc::new(move |e| e2.lock().unwrap().push(e))).unwrap();
        assert_eq!(res.stdout, "args:-m 1\nsky\nfile");
        let raypath = res.files[0].text.as_deref().unwrap();
        assert!(raypath.starts_with(&r.jobs_dir().join("job-1").display().to_string()) && raypath.trim_end().ends_with("bundle/lib"), "{raypath}");
        assert_eq!(res.files[1].base64.as_deref(), Some("eA=="));
        assert_eq!(res.stamp, Stamp { engine: "radiance".into(), version: "6.1".into(), sha256: "unpinned".into() });
        assert!(!res.cached);
        let ev = events.lock().unwrap();
        assert!(ev.contains(&Event::Started) && ev.contains(&Event::Line("progress 1".into())), "{ev:?}");
        assert!(!r.jobs_dir().join("job-1").exists());
        assert!(r.active_jobs().is_empty());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn refuses_bad_requests() {
        let (base, r) = setup("bad");
        let mut q = req("j", &[]);
        q.program = "sh".into();
        assert!(r.run(q, quiet()).unwrap_err().contains("not allowed"));
        assert!(r.run(req("j", &["/etc/passwd"]), quiet()).is_err());
        assert!(r.run(req("../j", &[]), quiet()).is_err());
        let mut q = req("j", &[]);
        q.files = vec![InFile { name: "s.rad".into(), text: Some("!rm -rf /".into()), base64: None }];
        assert!(r.run(q, quiet()).unwrap_err().contains("shell"));
        let mut q = req("j", &[]);
        q.engine = "energyplus".into();
        q.program = "energyplus".into();
        assert!(r.run(q, quiet()).unwrap_err().contains("not installed"));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn failure_returns_stderr_tail() {
        let (base, r) = setup("fail");
        let e = r.run(req("j-fail", &["fail"]), quiet()).unwrap_err();
        assert!(e.contains("exit Some(2)") && e.contains("boom"), "{e}");
        assert!(!r.jobs_dir().join("j-fail").exists());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn cancel_early_and_while_running() {
        let (base, r) = setup("cancel");
        let r = Arc::new(r);
        // Early: the cancel arrives before the run.
        r.cancel("j-early").unwrap();
        assert_eq!(r.run(req("j-early", &[]), quiet()).unwrap_err(), "cancelled");
        // While running.
        let r2 = r.clone();
        std::thread::spawn(move || { std::thread::sleep(std::time::Duration::from_millis(300)); r2.cancel("j-run").unwrap(); });
        let t0 = Instant::now();
        assert_eq!(r.run(req("j-run", &["sleep"]), quiet()).unwrap_err(), "cancelled");
        assert!(t0.elapsed().as_secs() < 5);
        assert_eq!(r.usage().running, 0);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn cache_only_for_pinned_packs() {
        let (base, r) = setup("cache");
        let mut q = req("c1", &["-m", "2"]);
        q.cache = true;
        q.read_binary = vec!["out.txt".into()];
        // Unpinned: never cached.
        assert!(!r.run(q.clone(), quiet()).unwrap().cached);
        assert!(!r.run(JobRequest { job_id: "c2".into(), ..q.clone() }, quiet()).unwrap().cached);
        // Pin the bundle (it is used in place: the temp path is ASCII).
        let pack = r.bundled["radiance"][0].clone();
        packs::write_manifest(&policy::RADIANCE, &pack, "6.1", "test", "BSD").unwrap();
        let a = r.run(JobRequest { job_id: "c3".into(), ..q.clone() }, quiet()).unwrap();
        let b = r.run(JobRequest { job_id: "c4".into(), ..q.clone() }, quiet()).unwrap();
        assert!(!a.cached && b.cached);
        assert_eq!((a.stdout.as_str(), &a.files), (b.stdout.as_str(), &b.files));
        assert_eq!(a.stamp.sha256.len(), 64);
        assert!(!r.jobs_dir().join("c4").exists());
        // Different args: a new run.
        assert!(!r.run(JobRequest { job_id: "c5".into(), args: vec!["-m".into(), "1".into()], ..q }, quiet()).unwrap().cached);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn kept_steps_cache_everything_they_wrote() {
        let (base, r) = setup("kept");
        packs::write_manifest(&policy::RADIANCE, &r.bundled["radiance"][0].clone(), "6.1", "test", "BSD").unwrap();
        // An oconv-like step: stdout to a file, kept for the next step (review S5).
        let mut q = req("k1", &["-m", "2"]);
        q.cache = true;
        q.keep = true;
        q.stdout_file = Some("scene.oct".into());
        let a = r.run(q.clone(), quiet()).unwrap();
        let b = r.run(JobRequest { job_id: "k2".into(), ..q.clone() }, quiet()).unwrap();
        assert!(!a.cached && b.cached);
        for f in ["scene.oct", "out.txt"] {
            assert_eq!(std::fs::read(r.jobs_dir().join("k1").join(f)).unwrap(), std::fs::read(r.jobs_dir().join("k2").join(f)).unwrap(), "{f}");
        }
        r.cleanup("k1").unwrap();
        r.cleanup("k2").unwrap();
        let _ = std::fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn files_left_by_earlier_steps_are_part_of_the_key() {
        // Review B3: two jobs whose kept first steps left different files must not share the second step's result.
        let (base, r) = setup("b3");
        packs::write_manifest(&policy::RADIANCE, &r.bundled["radiance"][0].clone(), "6.1", "test", "BSD").unwrap();
        let mut outs = Vec::new();
        for (job, text) in [("j-a", "AAA"), ("j-b", "BBB")] {
            let mut step1 = req(job, &[]);
            step1.keep = true;
            step1.files = vec![InFile { name: "in.txt".into(), text: Some(text.into()), base64: None }];
            r.run(step1, quiet()).unwrap();
            let mut step2 = req(job, &["-x"]);
            step2.cache = true;
            let res = r.run(step2, quiet()).unwrap();
            outs.push((res.stdout, res.cached));
        }
        assert!(outs[0].0.contains("AAA") && outs[1].0.contains("BBB"), "{outs:?}");
        assert!(!outs[1].1);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn bad_inputs_are_refused() {
        let (base, r) = setup("bad");
        let f = |n: &str| InFile { name: n.into(), text: Some("x".into()), base64: None };
        let mut q = req("j", &[]);
        q.files = vec![f("A.txt"), f("a.txt")];
        assert!(r.run(q.clone(), quiet()).unwrap_err().contains("twice"));
        q.files = vec![f("zlib1.dll")];
        assert!(r.run(q.clone(), quiet()).unwrap_err().contains(".dll"));
        // Non-UTF-8 scene text is still checked (review B1b).
        q.files = vec![InFile { name: "s.rad".into(), text: None, base64: Some(b64_encode(b"# \xff\n!touch pwned\n")) }];
        assert!(r.run(q.clone(), quiet()).unwrap_err().contains("shell"));
        q.files = vec![];
        q.args = vec!["@opts".into()];
        assert!(r.run(q, quiet()).is_err());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn programs_and_libraries_left_in_a_job_are_removed() {
        let (base, r) = setup("sweep");
        let mut q = req("j-dll", &["dll"]);
        q.keep = true;
        let e = r.run(q, quiet()).unwrap_err();
        assert!(e.contains("evil.dll"), "{e}");
        assert!(!r.jobs_dir().join("j-dll").join("evil.dll").exists());
        // A failed kept step removes its whole job folder.
        let mut q = req("j-fail", &["fail"]);
        q.keep = true;
        assert!(r.run(q, quiet()).is_err());
        assert!(!r.jobs_dir().join("j-fail").exists());
        assert!(!r.kept.lock().unwrap().contains_key("j-fail"));
        let mut q = req("j-out", &[]);
        q.stdout_file = Some("vcruntime140.dll".into());
        assert!(r.run(q, quiet()).is_err());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn switching_the_folder_waits_for_kept_jobs() {
        let (base, r) = setup("close");
        let mut q = req("j-keep", &[]);
        q.keep = true;
        r.run(q, quiet()).unwrap();
        // An idle kept job does not block the switch, and survives a switch that fails (L-a).
        r.close().unwrap();
        assert!(r.run(req("j-new", &[]), quiet()).unwrap_err().contains("being changed"));
        r.reopen();
        assert!(r.jobs_dir().join("j-keep").exists());
        assert!(r.run(req("j-new", &[]), quiet()).is_ok());
        // Once the new folder is in use, the old one's kept jobs go.
        r.discard_kept();
        assert!(!r.jobs_dir().join("j-keep").exists());
        // A kept job can be forked: copies of chosen files, same engine, its octrees still trusted.
        let mut q = req("j-par", &[]);
        q.keep = true;
        r.run(q, quiet()).unwrap();
        r.fork("j-par", "j-kid", &["out.txt".into()]).unwrap();
        assert_eq!(std::fs::read(r.jobs_dir().join("j-kid").join("out.txt")).unwrap(), b"x");
        assert!(!r.jobs_dir().join("j-kid").join("raypath.txt").exists());
        assert!(r.fork("j-par", "j-kid", &["out.txt".into()]).unwrap_err().contains("exists"));
        assert!(r.fork("j-none", "j-kid2", &[]).unwrap_err().contains("no kept"));
        assert!(r.fork("j-par", "j-kid3", &["../x".into()]).is_err());
        assert!(r.fork("j-par", "j-kid4", &["missing.txt".into()]).is_err() && !r.jobs_dir().join("j-kid4").exists());
        assert!(r.write_part("energyplus", "j-kid", "in.idf", 0, b"Version,25.2;").unwrap_err().contains("another engine"));
        assert!(r.run(req("j-kid", &[]), quiet()).is_ok());
        // A kept job stays with its engine.
        let mut q = req("j-eng", &[]);
        q.keep = true;
        r.run(q, quiet()).unwrap();
        assert!(r.write_part("energyplus", "j-eng", "in.idf", 0, b"Version,25.2;").unwrap_err().contains("another engine"));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn big_inputs_in_parts_are_checked_and_outputs_read_in_parts() {
        let (base, r) = setup("parts");
        // A scene sent in two parts: the second hides a command; refused at the run.
        assert_eq!(r.write_part("radiance", "j-p", "s.rad", 0, b"void plastic m 0 0 5 .5 .5 .5 0 0\n").unwrap(), 34);
        assert!(r.write_part("radiance", "j-p", "s.rad", 10, b"x").unwrap_err().contains("starts at 10"));
        r.write_part("radiance", "j-p", "s.rad", 34, b"!touch pwned\n").unwrap();
        assert!(r.kept.lock().unwrap().contains_key("j-p"), "a staged job counts as kept");
        assert!(r.write_part("radiance", "j-p", "x.dll", 0, b"MZ").is_err());
        // The failing run had keep: false, so it removed the folder and its parts.
        assert!(r.run(req("j-p", &[]), quiet()).unwrap_err().contains("shell"));
        assert!(!r.jobs_dir().join("j-p").exists());
        // A good file in parts, the run keeps the folder, and the output is read back in parts.
        r.write_part("radiance", "j-p", "s.rad", 0, b"void plastic m 0 0 5 .5 .5 .5 0 0\n").unwrap();
        r.write_part("radiance", "j-p", "in.txt", 0, b"hello ").unwrap();
        r.write_part("radiance", "j-p", "in.txt", 6, b"world").unwrap();
        let mut q = req("j-p", &[]);
        q.keep = true;
        q.stdout_file = Some("o.txt".into());
        r.run(q, quiet()).unwrap();
        let size = r.file_size("j-p", "o.txt").unwrap();
        let all = r.read_part("j-p", "o.txt", 0, size).unwrap();
        assert!(String::from_utf8_lossy(&all).ends_with("hello world"), "{}", String::from_utf8_lossy(&all));
        assert_eq!(r.read_part("j-p", "o.txt", size - 5, 100).unwrap(), b"world");
        assert!(r.read_part("j-p", "../x", 0, 1).is_err());
        r.cleanup("j-p").unwrap();
        let _ = std::fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn post_processing_is_per_engine() {
        let (base, r) = setup("post");
        let mut q = req("j-post", &[]);
        q.post = Some("eso".into());
        assert!(r.run(q, quiet()).unwrap_err().contains("post-processing"));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn same_job_id_twice_at_once_is_refused() {
        let (base, r) = setup("dup");
        let r = Arc::new(r);
        let r2 = r.clone();
        let h = std::thread::spawn(move || r2.run(req("dup", &["sleep"]), quiet()));
        std::thread::sleep(std::time::Duration::from_millis(200));
        assert!(r.run(req("dup", &[]), quiet()).unwrap_err().contains("already running"));
        r.cancel("dup").unwrap();
        assert_eq!(h.join().unwrap().unwrap_err(), "cancelled");
        let _ = std::fs::remove_dir_all(&base);
    }
}
