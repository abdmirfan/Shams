//! The runner: one job = one program of one engine, run in its own folder
//! under the engine root, after waiting for its share of the machine.
//!
//! Steps of `run`:
//! 1. check the request against the engine's policy (policy.rs);
//! 2. find the pack (packs.rs) and, once per session, verify its checksums;
//! 3. if caching was asked for and the pack is pinned, return a cached result;
//! 4. wait for its share of CPU/RAM (scheduler.rs), then keep the computer
//!    awake while it runs (sys.rs);
//! 5. write the inputs into `<root>/jobs/<job id>/`, run, read the outputs;
//! 6. remove the job folder unless `keep` (several programs in one job, or
//!    debugging) and store the result in the cache.
//!
//! A cancel may arrive at any moment, also before the run is registered (the
//! page sends it right after invoking): it is kept and the run then starts as
//! cancelled. Cancelled runs end with the error "cancelled".

use crate::cache::{Cache, Entry, KeyBuilder};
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
    verified: Mutex<HashSet<(PathBuf, String)>>,
}

const DEFAULT_DEMAND: Demand = Demand { threads: 1, mem_mb: 512, exclusive: false };
pub const CACHE_BYTES: u64 = 4 << 30;

impl Runner {
    pub fn new(root: PathBuf, bundled: HashMap<String, Vec<PathBuf>>, scheduler: Arc<Scheduler>) -> Runner {
        let cache = Cache { dir: root.join("cache"), max_bytes: CACHE_BYTES };
        Runner { root, bundled, scheduler, cache, cancels: Mutex::default(), active: Mutex::default(), verified: Mutex::default() }
    }

    pub fn jobs_dir(&self) -> PathBuf { self.root.join("jobs") }

    fn pack(&self, def: &EngineDef, version: Option<&str>) -> Result<Pack, String> {
        let bundled = self.bundled.get(def.id).cloned().unwrap_or_default();
        let pack = packs::locate(def, &self.root, &bundled, version)?;
        let key = (pack.dir.clone(), pack.sha256.clone());
        if !self.verified.lock().map_err(|_| "poisoned")?.contains(&key) {
            packs::verify(def, &pack)?;
            self.verified.lock().map_err(|_| "poisoned")?.insert(key);
        }
        Ok(pack)
    }

    pub fn info(&self, engine: &str) -> EngineInfo {
        let def = match policy::engine(engine) {
            Ok(d) => d,
            Err(e) => return EngineInfo { engine: engine.into(), name: engine.into(), available: false, error: Some(e), pack: None },
        };
        match self.pack(def, None) {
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

    /// Removes a kept job folder.
    pub fn cleanup(&self, job_id: &str) -> Result<(), String> {
        policy::check_job_id(job_id)?;
        if self.active.lock().map_err(|_| "poisoned")?.contains(job_id) { return Err("job is running".into()); }
        let dir = self.jobs_dir().join(job_id);
        if dir.exists() { std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?; }
        Ok(())
    }

    /// Job folders of jobs running now (kept out of pruning).
    pub fn active_jobs(&self) -> Vec<String> { self.active.lock().map(|a| a.iter().cloned().collect()).unwrap_or_default() }

    pub fn run(&self, req: JobRequest, on_event: OnEvent) -> Result<JobResult, String> {
        let def = policy::engine(&req.engine)?;
        policy::check_job_id(&req.job_id)?;
        policy::check_program(def, &req.program)?;
        policy::check_args(&req.args)?;
        let mut inputs: Vec<(String, Vec<u8>)> = Vec::with_capacity(req.files.len());
        for f in &req.files {
            policy::check_file_name(&f.name)?;
            let bytes = match (&f.text, &f.base64) {
                (Some(t), None) => t.clone().into_bytes(),
                (None, Some(b)) => b64_decode(b).ok_or_else(|| format!("{}: bad base64", f.name))?,
                _ => return Err(format!("{}: give text or base64", f.name)),
            };
            if let Ok(t) = std::str::from_utf8(&bytes) { (def.check_text)(&f.name, t)?; }
            inputs.push((f.name.clone(), bytes));
        }
        if let Some(s) = &req.stdin { (def.check_text)("stdin", s)?; }
        for f in req.read.iter().chain(&req.read_binary) { policy::check_file_name(f)?; }
        if let Some(f) = &req.stdout_file { policy::check_file_name(f)?; }

        // Register for cancel (reusing an early cancel) and as active.
        let cancel = self.cancels.lock().map_err(|_| "job table poisoned")?.entry(req.job_id.clone()).or_insert_with(|| Arc::new(AtomicBool::new(false))).clone();
        {
            let mut a = self.active.lock().map_err(|_| "poisoned")?;
            if !a.insert(req.job_id.clone()) { return Err(format!("Job {} is already running", req.job_id)); }
        }
        let work = self.jobs_dir().join(&req.job_id);
        let out = self.run_registered(def, &req, inputs, &cancel, &work, on_event);
        if let Ok(mut j) = self.cancels.lock() { j.remove(&req.job_id); }
        if let Ok(mut a) = self.active.lock() { a.remove(&req.job_id); }
        if !req.keep { let _ = std::fs::remove_dir_all(&work); }
        out
    }

    fn run_registered(&self, def: &EngineDef, req: &JobRequest, inputs: Vec<(String, Vec<u8>)>, cancel: &Arc<AtomicBool>, work: &Path, on_event: OnEvent) -> Result<JobResult, String> {
        let cancelled = || Err::<JobResult, String>("cancelled".into());
        if cancel.load(Ordering::SeqCst) { return cancelled(); }
        let pack = self.pack(def, req.version.as_deref())?;
        let stamp = Stamp { engine: def.id.into(), version: pack.version.clone(), sha256: pack.sha256.clone() };
        let t0 = Instant::now();

        let key = (req.cache && pack.pinned()).then(|| {
            let mut k = KeyBuilder::default();
            k.part("engine", def.id.as_bytes()).part("pack", pack.sha256.as_bytes()).part("program", req.program.as_bytes());
            for a in &req.args { k.part("arg", a.as_bytes()); }
            k.part("stdin", req.stdin.as_deref().unwrap_or("").as_bytes()).part("stdin?", &[req.stdin.is_some() as u8]);
            let mut sorted: Vec<&(String, Vec<u8>)> = inputs.iter().collect();
            sorted.sort_by(|a, b| a.0.cmp(&b.0));
            for (n, b) in sorted { k.part("file", n.as_bytes()).part("data", b); }
            k.part("stdoutFile", req.stdout_file.as_deref().unwrap_or("").as_bytes());
            for r in &req.read { k.part("read", r.as_bytes()); }
            for r in &req.read_binary { k.part("readBinary", r.as_bytes()); }
            k.finish()
        });
        if let Some(entry) = key.as_ref().and_then(|k| self.cache.get(k)) {
            if req.keep {
                // A following run in the same job may need the outputs on disk.
                std::fs::create_dir_all(work).map_err(|e| format!("Cannot create {}: {e}", work.display()))?;
                for (n, b) in &entry.files { std::fs::write(work.join(n), b).map_err(|e| e.to_string())?; }
                for (n, b) in &inputs { std::fs::write(work.join(n), b).map_err(|e| e.to_string())?; }
            }
            return Ok(JobResult {
                code: Some(0),
                stdout: String::from_utf8_lossy(&entry.stdout).into_owned(),
                stderr: entry.stderr,
                files: out_files(req, entry.files),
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
        on_event(Event::Started);
        let ev = on_event.clone();
        let spec = RunSpec {
            exe: policy::program_path(def, &pack.dir, &req.program),
            args: req.args.clone(),
            cwd: work.to_path_buf(),
            env: (def.env)(&pack.dir, work),
            stdin: req.stdin.clone().map(String::into_bytes),
            stdout_file: req.stdout_file.as_ref().map(|f| work.join(f)),
        };
        let out = process::run(spec, cancel.clone(), move |l| ev(Event::Line(l.to_string())))?;
        if out.cancelled { return cancelled(); }
        if out.code != Some(0) {
            let tail: Vec<&str> = out.stderr.lines().rev().take(12).collect();
            let tail: Vec<&str> = tail.into_iter().rev().collect();
            return Err(format!("{} failed (exit {:?}): {}", req.program, out.code, tail.join("\n")));
        }
        let mut files = Vec::new();
        for name in req.read.iter().chain(&req.read_binary) {
            let b = std::fs::read(work.join(name)).map_err(|e| format!("Cannot read {name}: {e}"))?;
            files.push((name.clone(), b));
        }
        if let Some(k) = &key {
            let _ = self.cache.put(k, &Entry { stdout: out.stdout.clone(), files: files.clone(), stderr: out.stderr.clone() });
        }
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
        crate::root::probe(&root).unwrap();
        let pack = base.join("bundle");
        std::fs::create_dir_all(pack.join("bin")).unwrap();
        std::fs::create_dir_all(pack.join("lib")).unwrap();
        let script = "#!/bin/sh\necho \"args:$*\"\necho \"progress 1\" 1>&2\ncat\n[ -f in.txt ] && cat in.txt\necho \"$RAYPATH\" > raypath.txt\nprintf 'x' > out.txt\ncase \"$1\" in fail) echo boom 1>&2; exit 2;; sleep) sleep 30;; esac\n";
        let exe = pack.join("bin").join("gendaymtx");
        std::fs::write(&exe, script).unwrap();
        std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::fs::write(pack.join("VERSION"), "6.1").unwrap();
        let bundled = HashMap::from([("radiance".to_string(), vec![pack])]);
        (base, Runner::new(root, bundled, Scheduler::new(Budget { threads: 2, mem_mb: 4096 })))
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
        q.files = vec![InFile { name: "in.txt".into(), text: Some("file".into()), base64: None }, InFile { name: "b.bin".into(), text: None, base64: Some(b64_encode(&[0, 1, 2])) }];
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
        assert!(r.run(q, quiet()).unwrap_err().contains("Shell"));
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
        let b = r.run(JobRequest { job_id: "c4".into(), keep: true, ..q.clone() }, quiet()).unwrap();
        assert!(!a.cached && b.cached);
        assert_eq!((a.stdout.as_str(), &a.files), (b.stdout.as_str(), &b.files));
        assert_eq!(a.stamp.sha256.len(), 64);
        // keep + cached: outputs are on disk for the next step.
        assert!(r.jobs_dir().join("c4").join("out.txt").is_file());
        r.cleanup("c4").unwrap();
        // Different args: a new run.
        assert!(!r.run(JobRequest { job_id: "c5".into(), args: vec!["-m".into(), "1".into()], ..q }, quiet()).unwrap().cached);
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
