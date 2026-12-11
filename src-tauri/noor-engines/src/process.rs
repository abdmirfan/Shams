//! Runs one program to the end or until cancelled, with stdin fed from
//! memory, stdout to memory or a file, and each stderr/stdout progress line
//! handed out as it arrives. The program and everything it starts are killed
//! on cancel (sys::Tree).

use crate::sys::Tree;
use std::io::{BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// Largest stdout returned in memory (bigger results go to a file).
pub const MAX_STDOUT: usize = 256 * 1024 * 1024;
/// Stderr kept for the error message and the result (the rest is only streamed).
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
}

#[derive(Debug)]
pub struct RunOutput {
    pub code: Option<i32>,
    pub stdout: Vec<u8>,
    pub stderr: String,
    pub cancelled: bool,
}

/// Splits a byte stream into lines on '\n' or '\r' (progress reporters
/// rewrite one line with '\r') and hands each non-empty line out.
fn pump_lines(src: impl Read, mut on_line: impl FnMut(&str), keep: usize) -> String {
    let mut all = String::new();
    let mut reader = BufReader::new(src);
    let mut buf = [0u8; 8192];
    let mut line = Vec::new();
    let mut emit = |line: &mut Vec<u8>, all: &mut String| {
        let s = String::from_utf8_lossy(line).trim().to_string();
        line.clear();
        if !s.is_empty() {
            on_line(&s);
            if all.len() < keep { all.push_str(&s); all.push('\n'); }
        }
    };
    loop {
        match reader.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                for &b in &buf[..n] {
                    if b == b'\n' || b == b'\r' { emit(&mut line, &mut all); } else if line.len() < 64 * 1024 { line.push(b); }
                }
            }
        }
    }
    emit(&mut line, &mut all);
    all
}

/// Runs one program. `on_line` gets each stderr line as it arrives.
pub fn run(spec: RunSpec, cancel: Arc<AtomicBool>, on_line: impl FnMut(&str) + Send + 'static) -> Result<RunOutput, String> {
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
    let stdout_thread = child.stdout.take().map(|mut out| std::thread::spawn(move || {
        let mut buf = Vec::new();
        let mut chunk = [0u8; 64 * 1024];
        loop {
            match out.read(&mut chunk) {
                Ok(0) | Err(_) => break,
                Ok(n) => { if buf.len() + n > MAX_STDOUT { return Err(()); } buf.extend_from_slice(&chunk[..n]); }
            }
        }
        Ok(buf)
    }));
    let stderr_thread = child.stderr.take().map(|err| std::thread::spawn(move || pump_lines(err, on_line, MAX_STDERR)));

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
    drop(tree);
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
        RunSpec { exe: "/bin/sh".into(), args: vec!["-c".into(), script.into()], cwd: std::env::temp_dir(), env: vec![], stdin: None, stdout_file: None }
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
