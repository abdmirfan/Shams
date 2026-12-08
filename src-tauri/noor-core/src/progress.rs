//! Progress and cancel for long jobs. The worker threads only bump atomic
//! counters and read the cancel flag; whoever reports progress (the Tauri
//! layer: a 10 Hz event, the CLI: nothing) polls `snapshot()`.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

#[derive(Default, Debug)]
pub struct Progress {
    cancel: Arc<AtomicBool>,
    total: AtomicU64,
    done: AtomicU64,
    stage: Mutex<String>,
}

impl Progress {
    pub fn new() -> Self {
        Self::default()
    }
    /// Shares an existing cancel flag (e.g. one set before the job started).
    pub fn with_cancel(cancel: Arc<AtomicBool>) -> Self {
        Progress { cancel, ..Default::default() }
    }
    pub fn cancel_flag(&self) -> Arc<AtomicBool> {
        self.cancel.clone()
    }
    pub fn cancel(&self) {
        self.cancel.store(true, Ordering::SeqCst);
    }
    #[inline]
    pub fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::Relaxed)
    }
    /// Starts a stage: label, amount of work (0 = unknown), nothing done yet.
    pub fn stage(&self, label: &str, total: u64) {
        if let Ok(mut s) = self.stage.lock() {
            label.clone_into(&mut s);
        }
        self.total.store(total, Ordering::Relaxed);
        self.done.store(0, Ordering::Relaxed);
    }
    pub fn set_total(&self, total: u64) {
        self.total.store(total, Ordering::Relaxed);
        self.done.store(0, Ordering::Relaxed);
    }
    #[inline]
    pub fn add(&self, n: u64) {
        self.done.fetch_add(n, Ordering::Relaxed);
    }
    pub fn set_done(&self, n: u64) {
        self.done.store(n, Ordering::Relaxed);
    }
    /// (stage label, fraction done or None when unknown).
    pub fn snapshot(&self) -> (String, Option<f64>) {
        let stage = self.stage.lock().map(|s| s.clone()).unwrap_or_default();
        let total = self.total.load(Ordering::Relaxed);
        let done = self.done.load(Ordering::Relaxed);
        let f = if total > 0 { Some((done as f64 / total as f64).min(1.0)) } else { None };
        (stage, f)
    }
}
