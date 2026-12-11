//! Runs one program to the end or until cancelled, with stdin fed from
//! memory, stdout to memory or a file, and each stderr line (and stdout
//! line, for engines that print progress there) handed out as it arrives. The program and everything it starts are killed
//! on cancel (sys::Tree).

use crate::sys::Tree;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// Largest stdout returned in memory (bigger results go to a file).
pub const MAX_STDOUT: usize = 256 * 1024 * 1024;
/// Stderr kept for the error message and the result: the last 64 KB (the
/// real error is at the end of a long run's output; the rest is only streamed).
pub const MAX_STDERR: usize = 64 * 1024;

pub struct RunSpec {
    pub exe: PathBuf,
    pub args: Vec<String>,
    pub cwd: PathBuf,
    pub env: Vec<(String, String)>,
    /// Fed to stdin, then closed.
    pub stdin: Option<Vec<u8>>,
    /// Write stdout to this file instead of returning it.
    pub stdout_file: Option<PathBuf>,
    /// Also hand out stdout lines as progress (stdout is still returned).
    pub stdout_lines: bool,
}

#[derive(Debug)]
pub struct RunOutput {
    pub code: Option<i32>,
    pub stdout: Vec<u8>,
    pub stderr: String,
    pub cancelled: bool,
}

type LineSink = Arc<std::sync::Mutex<dyn FnMut(&str) + Send>>;

/// Splits bytes into lines on '\n' or '\r' (progress reporters rewrite one
/// line with '\r') and hands each non-empty line out.
struct Lines { line: Vec<u8>, sink: LineSink, tail: Option<(std::collections::VecDeque<String>, usize, usize)> }

impl Lines {
    /// `keep`: bytes of the latest lines to keep (0 = none).
    fn new(sink: LineSink, keep: usize) -> Lines { Lines { line: Vec::new(), sink, tail: (keep > 0).then(|| (Default::default(), 0, keep)) } }
    fn feed(&mut self, bytes: &[u8]) {
        for &b in bytes {
            if b == b'\n' || b == b'\r' { self.emit(); } else if self.line.len() < 64 * 1024 { self.line.push(b); }
        }
    }
    fn emit(&mut self) {
        let s = String::from_utf8_lossy(&self.line).trim().to_string();
        self.line.clear();
        if s.is_empty() { return; }
        if let Ok(mut f) = self.sink.lock() { f(&s); }
        if let Some((q, size, keep)) = &mut self.tail {
            *size += s.len() + 1;
            q.push_back(s);
            while *size > *keep && q.len() > 1 { *size -= q.pop_front().map_or(0, |l| l.len() + 1); }
        }
    }
    fn finish(mut self) -> String {
        self.emit();
        self.tail.map(|(q, _, _)| q.into_iter().map(|l| l + "\n").collect()).unwrap_or_default()
    }
}

/// Runs one program. `on_line` gets each stderr line as it arrives.
pub fn run(spec: RunSpec, cancel: Arc<AtomicBool>, on_line: impl FnMut(&str) + Send + 'static) -> Result<RunOutput, String> {
    let sink: LineSink = Arc::new(std::sync::Mutex::new(on_line));
    // Cancelled before the program starts (the cancel can arrive while the job is still being set up).
    if cancel.load(Ordering::SeqCst) {
        return Ok(RunOutput { code: None, stdout: Vec::new(), stderr: String::new(), cancelled: true });
    }
    let mut cmd = Command::new(&spec.exe);
    cmd.args(&spec.args).current_dir(&spec.cwd).stdin(if spec.stdin.is_some() { Stdio::piped() } else { Stdio::null() }).stderr(Stdio::piped());
    match &spec.stdout_file {
        Some(p) => cmd.stdout(std::fs::File::create(p).map_err(|e| format!("Cannot create {}: {e}", p.display()))?),
        None => cmd.stdout(Stdio::piped()),
    };
    for (k, v) in &spec.env { cmd.env(k, v); }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd.spawn().map_err(|e| format!("Cannot start {}: {e}", spec.exe.display()))?;
    let tree = match Tree::adopt(&child) {
        Ok(t) => t,
        Err(e) => { let _ = child.kill(); let _ = child.wait(); return Err(e); }
    };

    let stdin_thread = match (spec.stdin, child.stdin.take()) {
        (Some(data), Some(mut pipe)) => Some(std::thread::spawn(move || { let _ = pipe.write_all(&data); })),
        _ => None,
    };
    let out_lines = spec.stdout_lines.then(|| Lines::new(sink.clone(), 0));
    let stdout_thread = child.stdout.take().map(|mut out| std::thread::spawn(move || {
        let mut lines = out_lines;
        let mut buf = Vec::new();
        let mut chunk = [0u8; 64 * 1024];
        loop {
            match out.read(&mut chunk) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if buf.len() + n > MAX_STDOUT { return Err(()); }
                    buf.extend_from_slice(&chunk[..n]);
                    if let Some(l) = &mut lines { l.feed(&chunk[..n]); }
                }
            }
        }
        if let Some(l) = lines { l.finish(); }
        Ok(buf)
    }));
    let err_sink = sink.clone();
    let stderr_thread = child.stderr.take().map(|mut err| std::thread::spawn(move || {
        let mut lines = Lines::new(err_sink, MAX_STDERR);
        let mut chunk = [0u8; 8192];
        loop {
            match err.read(&mut chunk) {
                Ok(0) | Err(_) => break,
                Ok(n) => lines.feed(&chunk[..n]),
            }
        }
        lines.finish()
    }));

    let mut cancelled = false;
    let status = loop {
        if cancel.load(Ordering::Relaxed) {
            tree.kill(&mut child);
            cancelled = true;
            break child.wait().ok();
        }
        match child.try_wait() {
            Ok(Some(s)) => break Some(s),
            Ok(None) => std::thread::sleep(Duration::from_millis(25)),
            Err(e) => { tree.kill(&mut child); return Err(format!("Waiting for {} failed: {e}", spec.exe.display())); }
        }
    };
    // Anything the program left running (a grandchild holding the pipes open) is ended too,
    // so the reader threads below finish.
    tree.finish();
    #[allow(clippy::drop_non_drop)]
    drop(tree); // Windows: closes the Job Object handle
    if let Some(t) = stdin_thread { let _ = t.join(); }
    let stdout = match stdout_thread.map(|t| t.join()) {
        Some(Ok(Ok(b))) => b,
        Some(Ok(Err(()))) => return Err("Output too large; write it to a file".into()),
        _ => Vec::new(),
    };
    let stderr = stderr_thread.and_then(|t| t.join().ok()).unwrap_or_default();
    // A cancel that arrived while the program was finishing still counts: the caller gets "cancelled", not a result.
    let cancelled = cancelled || cancel.load(Ordering::SeqCst);
    Ok(RunOutput { code: status.and_then(|s| s.code()), stdout, stderr, cancelled })
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::time::Instant;

    fn sh(script: &str) -> RunSpec {
        RunSpec { exe: "/bin/sh".into(), args: vec!["-c".into(), script.into()], cwd: std::env::temp_dir(), env: vec![], stdin: None, stdout_file: None, stdout_lines: false }
    }

    #[test]
    fn runs_with_stdin_and_reports_stderr() {
        let lines = Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let l2 = lines.clone();
        let mut spec = sh("cat; printf 'progress 10%%\\rprogress 50%%\\n' 1>&2; echo 'done' 1>&2");
        spec.stdin = Some(b"hello sky".to_vec());
        let out = run(spec, Arc::new(AtomicBool::new(false)), move |s| l2.lock().unwrap().push(s.to_string())).unwrap();
        assert_eq!(out.code, Some(0));
        assert_eq!(out.stdout, b"hello sky");
        assert_eq!(*lines.lock().unwrap(), vec!["progress 10%", "progress 50%", "done"]);
        assert!(!out.cancelled);
    }

    #[test]
    fn stderr_keeps_the_end_and_stdout_can_stream() {
        // 100 KB of progress, then the real error: the error must survive.
        let out = run(sh("i=0; while [ $i -lt 2000 ]; do echo \"progress line number $i of many\" 1>&2; i=$((i+1)); done; echo 'FATAL: the real error' 1>&2; exit 1"),
            Arc::new(AtomicBool::new(false)), |_| {}).unwrap();
        assert!(out.stderr.len() <= MAX_STDERR + 64, "{}", out.stderr.len());
        assert!(out.stderr.trim_end().ends_with("FATAL: the real error"));
        let lines = Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let l2 = lines.clone();
        let mut spec = sh("echo 'Initializing'; echo 'Continuing Simulation'");
        spec.stdout_lines = true;
        let out = run(spec, Arc::new(AtomicBool::new(false)), move |s| l2.lock().unwrap().push(s.to_string())).unwrap();
        assert_eq!(out.stdout, b"Initializing\nContinuing Simulation\n");
        assert_eq!(*lines.lock().unwrap(), vec!["Initializing", "Continuing Simulation"]);
    }

    #[test]
    fn exit_code_and_env() {
        let mut spec = sh("echo \"$NOOR_X\"; exit 3");
        spec.env = vec![("NOOR_X".into(), "value".into())];
        let out = run(spec, Arc::new(AtomicBool::new(false)), |_| {}).unwrap();
        assert_eq!(out.code, Some(3));
        assert_eq!(out.stdout, b"value\n");
    }

    #[test]
    fn cancel_before_start_never_spawns() {
        let mut spec = sh("true");
        spec.exe = "/definitely/not/a/program".into();
        let out = run(spec, Arc::new(AtomicBool::new(true)), |_| {}).unwrap();
        assert!(out.cancelled);
    }

    #[test]
    fn cancel_kills_the_whole_tree() {
        // The shell starts a grandchild that would outlive a plain kill of the shell and keep stdout open.
        let marker = std::env::temp_dir().join(format!("noor-tree-{}.txt", std::process::id()));
        let _ = std::fs::remove_file(&marker);
        let script = format!("(sleep 2; echo alive > {}) & sleep 30", marker.display());
        let flag = Arc::new(AtomicBool::new(false));
        let f2 = flag.clone();
        std::thread::spawn(move || { std::thread::sleep(Duration::from_millis(200)); f2.store(true, Ordering::Relaxed); });
        let t0 = Instant::now();
        let out = run(sh(&script), flag, |_| {}).unwrap();
        assert!(out.cancelled);
        assert!(t0.elapsed() < Duration::from_secs(2), "took {:?}", t0.elapsed());
        std::thread::sleep(Duration::from_millis(2500));
        assert!(!marker.exists(), "grandchild survived the cancel");
    }

    #[test]
    fn leftover_children_do_not_hang_the_run() {
        // The program exits but leaves a child holding stdout: the run must still return promptly.
        let t0 = Instant::now();
        let out = run(sh("sleep 30 & echo started"), Arc::new(AtomicBool::new(false)), |_| {}).unwrap();
        assert_eq!(out.code, Some(0));
        assert!(t0.elapsed() < Duration::from_secs(5), "took {:?}", t0.elapsed());
    }
}
