//! One shared budget of CPU threads and RAM for every engine run in Noor
//! (technical-risks E7): daylight's Radiance runs, EnergyPlus runs per
//! building and a CFD run cannot together exhaust the machine.
//!
//! A run asks for threads and MB; it waits (in order of arrival) until both
//! fit. A request bigger than the whole budget is cut to the whole budget, so
//! it runs alone rather than never. An exclusive run (CFD) waits for an empty
//! machine and keeps everyone else waiting while it runs. Strict first come,
//! first served: a small run never overtakes a big one that arrived earlier,
//! so big runs cannot starve. Waiting can be cancelled.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Budget {
    pub threads: u32,
    pub mem_mb: u64,
}

#[derive(Clone, Copy, Debug, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Demand {
    pub threads: u32,
    pub mem_mb: u64,
    pub exclusive: bool,
}

impl Budget {
    /// All cores but one (the UI keeps one), half the RAM (the geometry core
    /// has its own 40 % budget, docs/native-core.md).
    pub fn for_machine() -> Budget {
        Budget { threads: crate::sys::cpu_count().saturating_sub(1).max(1), mem_mb: (crate::sys::total_ram_mb() / 2).max(1024) }
    }
}

#[derive(Default)]
struct State {
    threads: u32,
    mem_mb: u64,
    running: u32,
    exclusive: bool,
    queue: VecDeque<u64>,
    next: u64,
}

pub struct Scheduler {
    pub total: Budget,
    state: Mutex<State>,
    cv: Condvar,
}

#[derive(Clone, Copy, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub total: Budget,
    pub used: Budget,
    pub running: u32,
    pub queued: u32,
}

/// Held while a run uses its share; dropping it gives the share back.
pub struct Permit {
    sched: Arc<Scheduler>,
    d: Demand,
}

impl Drop for Permit {
    fn drop(&mut self) {
        let mut s = self.sched.state.lock().unwrap_or_else(|e| e.into_inner());
        s.threads -= self.d.threads;
        s.mem_mb -= self.d.mem_mb;
        s.running -= 1;
        if self.d.exclusive { s.exclusive = false; }
        drop(s);
        self.sched.cv.notify_all();
    }
}

impl Scheduler {
    pub fn new(total: Budget) -> Arc<Scheduler> {
        Arc::new(Scheduler { total: Budget { threads: total.threads.max(1), mem_mb: total.mem_mb.max(1) }, state: Mutex::new(State::default()), cv: Condvar::new() })
    }

    fn clamp(&self, d: Demand) -> Demand {
        Demand { threads: d.threads.clamp(1, self.total.threads), mem_mb: d.mem_mb.min(self.total.mem_mb), exclusive: d.exclusive }
    }

    fn fits(&self, s: &State, d: &Demand) -> bool {
        if d.exclusive { return s.running == 0; }
        !s.exclusive && s.threads + d.threads <= self.total.threads && s.mem_mb + d.mem_mb <= self.total.mem_mb
    }

    /// Waits for room. `on_wait(position)` is called whenever the place in the
    /// queue changes (1 = next). Returns None when cancelled while waiting.
    pub fn acquire(self: &Arc<Self>, d: Demand, cancel: &AtomicBool, mut on_wait: impl FnMut(usize)) -> Option<Permit> {
        let d = self.clamp(d);
        let mut s = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let ticket = s.next;
        s.next += 1;
        s.queue.push_back(ticket);
        let mut last_pos = 0;
        loop {
            if cancel.load(Ordering::SeqCst) {
                s.queue.retain(|t| *t != ticket);
                drop(s);
                self.cv.notify_all(); // the next in line may fit now
                return None;
            }
            let pos = s.queue.iter().position(|t| *t == ticket).unwrap_or(0);
            if pos == 0 && self.fits(&s, &d) {
                s.queue.pop_front();
                s.threads += d.threads;
                s.mem_mb += d.mem_mb;
                s.running += 1;
                if d.exclusive { s.exclusive = true; }
                drop(s);
                self.cv.notify_all(); // the next in line may fit too
                return Some(Permit { sched: self.clone(), d });
            }
            if pos + 1 != last_pos {
                last_pos = pos + 1;
                // Reported without the lock held: the callback sends an event to the page.
                drop(s);
                on_wait(last_pos);
                s = self.state.lock().unwrap_or_else(|e| e.into_inner());
                continue;
            }
            s = self.cv.wait_timeout(s, Duration::from_millis(100)).unwrap_or_else(|e| e.into_inner()).0;
        }
    }

    pub fn usage(&self) -> Usage {
        let s = self.state.lock().unwrap_or_else(|e| e.into_inner());
        Usage { total: self.total, used: Budget { threads: s.threads, mem_mb: s.mem_mb }, running: s.running, queued: s.queue.len() as u32 }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicU32;
    use std::time::Instant;

    fn d(threads: u32, mem_mb: u64) -> Demand { Demand { threads, mem_mb, exclusive: false } }

    #[test]
    fn never_over_budget_and_all_finish() {
        let s = Scheduler::new(Budget { threads: 4, mem_mb: 1000 });
        let peak_t = Arc::new(AtomicU32::new(0));
        let mut hs = Vec::new();
        for i in 0..24u32 {
            let (s, peak_t) = (s.clone(), peak_t.clone());
            hs.push(std::thread::spawn(move || {
                let no = AtomicBool::new(false);
                let _p = s.acquire(d(1 + i % 3, 100 + (i as u64 % 4) * 150), &no, |_| {}).unwrap();
                let u = s.usage();
                assert!(u.used.threads <= 4 && u.used.mem_mb <= 1000, "{u:?}");
                peak_t.fetch_max(u.used.threads, Ordering::SeqCst);
                std::thread::sleep(Duration::from_millis(15));
            }));
        }
        for h in hs { h.join().unwrap(); }
        let u = s.usage();
        assert_eq!((u.used.threads, u.used.mem_mb, u.running, u.queued), (0, 0, 0, 0));
        assert!(peak_t.load(Ordering::SeqCst) >= 2, "runs never overlapped");
    }

    #[test]
    fn oversized_request_runs_alone() {
        let s = Scheduler::new(Budget { threads: 2, mem_mb: 100 });
        let no = AtomicBool::new(false);
        let p = s.acquire(d(64, 1_000_000), &no, |_| {}).unwrap();
        assert_eq!(s.usage().used, Budget { threads: 2, mem_mb: 100 });
        drop(p);
    }

    #[test]
    fn exclusive_waits_for_empty_and_blocks_others() {
        let s = Scheduler::new(Budget { threads: 8, mem_mb: 8000 });
        let no = AtomicBool::new(false);
        let small = s.acquire(d(1, 10), &no, |_| {}).unwrap();
        let s2 = s.clone();
        let t0 = Instant::now();
        let h = std::thread::spawn(move || {
            let no = AtomicBool::new(false);
            let p = s2.acquire(Demand { threads: 1, mem_mb: 1, exclusive: true }, &no, |_| {}).unwrap();
            let waited = t0.elapsed();
            std::thread::sleep(Duration::from_millis(100));
            drop(p);
            waited
        });
        std::thread::sleep(Duration::from_millis(150));
        drop(small);
        // Arrives while the exclusive run holds the machine: must wait for it.
        std::thread::sleep(Duration::from_millis(30));
        let t1 = Instant::now();
        let after = s.acquire(d(1, 10), &no, |_| {}).unwrap();
        assert!(t1.elapsed() >= Duration::from_millis(40), "overtook the exclusive run");
        assert!(h.join().unwrap() >= Duration::from_millis(140));
        drop(after);
    }

    #[test]
    fn fifo_no_overtaking_and_cancel_while_waiting() {
        let s = Scheduler::new(Budget { threads: 2, mem_mb: 100 });
        let no = AtomicBool::new(false);
        let hold = s.acquire(d(2, 10), &no, |_| {}).unwrap();
        // A big run waits first ...
        let s2 = s.clone();
        let big = std::thread::spawn(move || { let no = AtomicBool::new(false); let p = s2.acquire(d(2, 10), &no, |_| {}); std::thread::sleep(Duration::from_millis(50)); drop(p); Instant::now() });
        std::thread::sleep(Duration::from_millis(30));
        // ... a cancelled waiter leaves the queue ...
        let s3 = s.clone();
        let flag = Arc::new(AtomicBool::new(false));
        let f2 = flag.clone();
        let positions = Arc::new(Mutex::new(Vec::new()));
        let p2 = positions.clone();
        let cancelled = std::thread::spawn(move || s3.acquire(d(1, 1), &f2, |p| p2.lock().unwrap().push(p)).is_none());
        std::thread::sleep(Duration::from_millis(30));
        flag.store(true, Ordering::SeqCst);
        assert!(cancelled.join().unwrap());
        assert_eq!(positions.lock().unwrap()[0], 2);
        // ... and a small one that arrives later does not overtake the big one.
        let s4 = s.clone();
        let small = std::thread::spawn(move || { let no = AtomicBool::new(false); let _p = s4.acquire(d(1, 1), &no, |_| {}); Instant::now() });
        std::thread::sleep(Duration::from_millis(30));
        drop(hold);
        let big_done = big.join().unwrap();
        let small_got = small.join().unwrap();
        assert!(small_got >= big_done - Duration::from_millis(5), "small run overtook the big one");
        assert_eq!(s.usage().queued, 0);
    }
}
