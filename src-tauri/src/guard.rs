//! Panics outside the core's jobs (re-review N-g).
//!
//! Release builds unwind (Cargo.toml), and core.rs `run_job` turns a panic in
//! a core job into that job's error. A panic anywhere else in an async
//! command (reading the request body, answering, saving, Radiance) would end
//! the command's task and leave the page's promise waiting forever. So:
//!
//! - every async command body runs inside `guarded` / `sync`, which turn a
//!   panic into the command's error ("internal error: ..."); the page then
//!   shows its normal error or falls back to the TypeScript path;
//! - a panic hook appends each panic (message, place, thread) to
//!   `%TEMP%\Noor\noor-panic.log`, so a bug report can say what happened.
//!   The log is capped at 1 MB (the older half is kept as `.old`).

use std::any::Any;
use std::future::Future;
use std::io::Write;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::pin::Pin;
use std::task::{Context, Poll};

const LOG_CAP: u64 = 1 << 20;

/// Installs the logging panic hook (keeps the default hook's stderr output).
pub fn install_hook() {
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        log_panic(&info.to_string());
        default(info);
    }));
}

/// Appends one panic report to the log; never panics itself.
fn log_panic(text: &str) {
    let dir = std::env::temp_dir().join("Noor");
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let path = dir.join("noor-panic.log");
    if std::fs::metadata(&path).map(|m| m.len() > LOG_CAP).unwrap_or(false) {
        let _ = std::fs::rename(&path, dir.join("noor-panic.log.old"));
    }
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let thread = std::thread::current().name().unwrap_or("unnamed").to_string();
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(f, "[{secs} unix s] Noor {} thread '{thread}': {text}", env!("CARGO_PKG_VERSION"));
    }
}

/// The message a panic carried.
pub fn panic_text(e: Box<dyn Any + Send>) -> String {
    e.downcast_ref::<&str>().map(|s| s.to_string()).or_else(|| e.downcast_ref::<String>().cloned()).unwrap_or_else(|| "unknown panic".into())
}

/// Runs a synchronous command body; a panic becomes its error.
pub fn sync<T>(f: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    catch_unwind(AssertUnwindSafe(f)).unwrap_or_else(|e| Err(format!("internal error: {}", panic_text(e))))
}

/// Runs an async command body; a panic in any poll becomes its error.
pub async fn guarded<T, F: Future<Output = Result<T, String>>>(f: F) -> Result<T, String> {
    CatchUnwind(f).await
}

struct CatchUnwind<F>(F);

impl<T, F: Future<Output = Result<T, String>>> Future for CatchUnwind<F> {
    type Output = Result<T, String>;
    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        // SAFETY: structural pinning of the only field; it is never moved out.
        let inner = unsafe { self.map_unchecked_mut(|s| &mut s.0) };
        match catch_unwind(AssertUnwindSafe(|| inner.poll(cx))) {
            Ok(p) => p,
            Err(e) => Poll::Ready(Err(format!("internal error: {}", panic_text(e)))),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sync_turns_a_panic_into_an_error() {
        let r: Result<(), String> = sync(|| panic!("boom"));
        assert_eq!(r, Err("internal error: boom".into()));
        assert_eq!(sync(|| Ok::<_, String>(3)), Ok(3));
    }

    #[test]
    fn guarded_turns_a_panic_into_an_error() {
        let r: Result<u8, String> = tauri::async_runtime::block_on(guarded(async {
            let v: Vec<u8> = std::hint::black_box(Vec::new());
            Ok(v[1])
        }));
        assert!(r.unwrap_err().starts_with("internal error: index out of bounds"));
        assert_eq!(tauri::async_runtime::block_on(guarded(async { Ok::<_, String>(7) })), Ok(7));
    }
}
