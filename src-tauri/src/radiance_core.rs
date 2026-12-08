//! Running the bundled Radiance programs: which programs may run, which
//! arguments they may take, and the process loop with cancellation and
//! stderr progress. Plain std only, so it is unit-tested without Tauri
//! (`rustc --edition 2021 --test src/radiance_core.rs`).

use std::io::{BufReader, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// The Radiance programs Noor may start. Nothing else in the bundle (or on
/// the machine) can be run through the Radiance commands. Left out on
/// purpose: rfluxmtx and genskyvec, which paste their arguments into shell
/// command lines (an argument like `x;cmd` would run `cmd`).
pub const PROGRAMS: &[&str] = &[
    "gendaymtx", "gendaylit", "gensky", "oconv", "rtrace", "rcontrib", "rmtxop", "dctimestep",
    "xform", "obj2rad", "getinfo", "total", "rcalc", "vwrays", "rpict", "pcomb", "pfilt", "ra_tiff",
];

/// Largest stdout returned to the UI in memory (bigger results go to a file).
pub const MAX_STDOUT: usize = 256 * 1024 * 1024;

pub fn exe_name(program: &str) -> String {
    if cfg!(windows) { format!("{program}.exe") } else { program.to_string() }
}

pub fn check_program(program: &str) -> Result<(), String> {
    if PROGRAMS.contains(&program) { Ok(()) } else { Err(format!("Radiance program not allowed: {program}")) }
}

/// A file name inside the job folder: no folders, no "..", no drive letters.
pub fn check_file_name(name: &str) -> Result<(), String> {
    let p = Path::new(name);
    let ok = !name.is_empty()
        && name.len() <= 128
        && !name.contains(['/', '\\', ':'])
        && p.components().count() == 1
        && matches!(p.components().next(), Some(Component::Normal(_)));
    if ok { Ok(()) } else { Err(format!("Not a plain file name: {name}")) }
}

/// Arguments are options, numbers and names of files in the job folder.
/// Paths that leave the job folder (absolute, drive-relative or with "..")
/// are refused, so a call can only read and write its own temp files.
pub fn check_args(args: &[String]) -> Result<(), String> {
    if args.len() > 4096 { return Err("Too many arguments".into()); }
    for a in args {
        if a.len() > 4096 || a.contains('\0') { return Err("Argument too long".into()); }
        let looks_like_path = a.contains(['/', '\\']) || a.contains(':');
        if looks_like_path || a == ".." || a.starts_with("..") {
            return Err(format!("Arguments may not name paths outside the job folder: {a}"));
        }
        // A leading '!' runs a shell command in several Radiance programs.
        if a.starts_with('!') { return Err(format!("Shell commands are not allowed: {a}")); }
    }
    Ok(())
}

/// Input text (files written into the job folder, stdin): no line may start
/// with '!', which oconv, xform, rtrace and rcontrib run as a shell command
/// when they read a scene. Noor writes its scenes out in full.
pub fn check_text(name: &str, text: &str) -> Result<(), String> {
    if text.lines().any(|l| l.trim_start().starts_with('!')) {
        return Err(format!("Shell commands are not allowed in {name}"));
    }
    Ok(())
}

/// A job id becomes a folder name: letters, digits, '-' and '_' only.
pub fn check_job_id(id: &str) -> Result<(), String> {
    let ok = !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if ok { Ok(()) } else { Err(format!("Bad job id: {id}")) }
}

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

/// Runs one program to the end, or until `cancel` is set (the process is then
/// killed). Each stderr line goes to `on_line` as it arrives (rcontrib -t and
/// the other reporters print progress there).
pub fn run(spec: RunSpec, cancel: Arc<AtomicBool>, mut on_line: impl FnMut(&str) + Send + 'static) -> Result<RunOutput, String> {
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
    let mut child = cmd.spawn().map_err(|e| format!("Cannot start {}: {e}", spec.exe.display()))?;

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
    let stderr_thread = child.stderr.take().map(|err| std::thread::spawn(move || {
        let mut all = String::new();
        // Radiance reporters end progress lines with '\n' or '\r'.
        let mut reader = BufReader::new(err);
        let mut line = Vec::new();
        loop {
            line.clear();
            let mut byte = [0u8; 1];
            let mut got = false;
            while let Ok(1) = reader.read(&mut byte) {
                got = true;
                if byte[0] == b'\n' || byte[0] == b'\r' { break; }
                line.push(byte[0]);
            }
            if !got { break; }
            let s = String::from_utf8_lossy(&line).trim().to_string();
            if !s.is_empty() {
                on_line(&s);
                if all.len() < 64 * 1024 { all.push_str(&s); all.push('\n'); }
            }
        }
        all
    }));

    let mut cancelled = false;
    let status = loop {
        if cancel.load(Ordering::Relaxed) {
            let _ = child.kill();
            cancelled = true;
            break child.wait().ok();
        }
        match child.try_wait() {
            Ok(Some(s)) => break Some(s),
            Ok(None) => std::thread::sleep(Duration::from_millis(25)),
            Err(e) => return Err(format!("Waiting for {} failed: {e}", spec.exe.display())),
        }
    };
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn whitelist_and_names() {
        assert!(check_program("gendaymtx").is_ok());
        assert!(check_program("cmd").is_err());
        assert!(check_program("../gendaymtx").is_err());
        assert!(check_file_name("sky.mtx").is_ok());
        for bad in ["", "..", "a/b", "a\\b", "C:x", "/etc/passwd"] { assert!(check_file_name(bad).is_err(), "{bad}"); }
        assert!(check_args(&["-m".into(), "2".into(), "-0.5".into(), "-A".into(), "weather.epw".into()]).is_ok());
        for bad in ["/etc/passwd", "..\\x", "../x", "C:\\Windows", "!rm -rf", "a/b"] {
            assert!(check_args(&[bad.to_string()]).is_err(), "{bad}");
        }
        assert!(check_program("rfluxmtx").is_err());
        assert!(check_text("scene.rad", "void plastic m\n0\n0\n5 .5 .5 .5 0 0\n").is_ok());
        assert!(check_text("scene.rad", "void plastic m\n  !xform -t 1 0 0 x.rad\n").is_err());
        assert!(check_job_id("rad-12_a").is_ok());
        assert!(check_job_id("../x").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn runs_with_stdin_and_reports_stderr() {
        let lines = Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let l2 = lines.clone();
        let out = run(
            RunSpec {
                exe: "/bin/sh".into(),
                args: vec!["-c".into(), "cat; echo 'progress 50%' 1>&2; echo 'done' 1>&2".into()],
                cwd: std::env::temp_dir(),
                env: vec![],
                stdin: Some(b"hello sky".to_vec()),
                stdout_file: None,
            },
            Arc::new(AtomicBool::new(false)),
            move |s| l2.lock().unwrap().push(s.to_string()),
        )
        .unwrap();
        assert_eq!(out.code, Some(0));
        assert_eq!(out.stdout, b"hello sky");
        assert_eq!(*lines.lock().unwrap(), vec!["progress 50%".to_string(), "done".to_string()]);
        assert!(!out.cancelled);
    }

    #[cfg(unix)]
    #[test]
    fn cancel_before_start_never_spawns() {
        let out = run(
            RunSpec { exe: "/definitely/not/a/program".into(), args: vec![], cwd: std::env::temp_dir(), env: vec![], stdin: None, stdout_file: None },
            Arc::new(AtomicBool::new(true)),
            |_| {},
        )
        .unwrap();
        assert!(out.cancelled);
    }

    #[cfg(unix)]
    #[test]
    fn cancel_kills_the_process() {
        let flag = Arc::new(AtomicBool::new(false));
        let f2 = flag.clone();
        std::thread::spawn(move || { std::thread::sleep(Duration::from_millis(150)); f2.store(true, Ordering::Relaxed); });
        let t0 = std::time::Instant::now();
        let out = run(
            RunSpec { exe: "/bin/sleep".into(), args: vec!["20".into()], cwd: std::env::temp_dir(), env: vec![], stdin: None, stdout_file: None },
            flag,
            |_| {},
        )
        .unwrap();
        assert!(out.cancelled);
        assert!(t0.elapsed() < Duration::from_secs(5));
    }
}
