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
    /// Heap size (mem::live_bytes) at which the job stops; 0 = no cap.
    mem_cap: AtomicU64,
    /// The job was stopped because the heap passed `mem_cap`.
    over_memory: AtomicBool,
    /// The job reached a point of no return (e.g. a save renamed over the
    /// file): a cancel after it changes nothing, and the job's result stands.
    committed: AtomicBool,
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
    /// True when the job must stop: cancelled by the user, or the process
    /// heap grew past this job's memory cap (then `over_memory()` is true).
    /// Every long loop already polls this, so the memory safety net needs no
    /// extra checks (re-review R-B1 step 4).
    #[inline]
    pub fn cancelled(&self) -> bool {
        if self.cancel.load(Ordering::Relaxed) {
            return true;
        }
        let cap = self.mem_cap.load(Ordering::Relaxed);
        if cap > 0 && crate::mem::live_bytes() > cap {
            self.over_memory.store(true, Ordering::Relaxed);
            return true;
        }
        false
    }
    /// Lets the job add at most `budget` bytes to the heap from now on.
    pub fn set_memory_budget(&self, budget: u64) {
        self.mem_cap.store(crate::mem::live_bytes().saturating_add(budget).max(1), Ordering::Relaxed);
    }
    /// Marks the point of no return; false (and nothing marked) if a cancel came first.
    pub fn commit(&self) -> bool {
        if self.cancelled() {
            return false;
        }
        self.committed.store(true, Ordering::SeqCst);
        true
    }
    pub fn is_committed(&self) -> bool {
        self.committed.load(Ordering::SeqCst)
    }
    /// The job stopped because it passed its memory budget (not a user cancel).
    pub fn over_memory(&self) -> bool {
        self.over_memory.load(Ordering::Relaxed)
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
