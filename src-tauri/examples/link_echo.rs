//! Test helper for plugins/tests (not shipped, not part of the app): runs Noor's live-link
//! server on a free 127.0.0.1 port with a fresh token, prints "<port> <token>", and writes
//! the .noorlink snapshot to the given path after every commit. It stops when stdin closes.
//!
//!   cargo run -p shams --example link_echo -- /tmp/out.noorlink
use shams_lib::link::server::{new_token, Server};
use std::io::{BufRead, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

fn main() {
    let out = std::env::args().nth(1).expect("usage: link_echo <snapshot path>");
    let token = new_token().expect("token");
    let server = Server::start(0..1, token.clone(), Box::new(|_| {})).expect("start the link server");
    println!("{} {}", server.shared.port, token);
    std::io::stdout().flush().unwrap();
    let done = Arc::new(AtomicBool::new(false));
    {
        let done = done.clone();
        std::thread::spawn(move || {
            for _ in std::io::stdin().lock().lines() {}
            done.store(true, Ordering::SeqCst);
        });
    }
    let mut last = 0;
    while !done.load(Ordering::SeqCst) {
        std::thread::sleep(Duration::from_millis(20));
        let snap = {
            let m = server.shared.model.lock().unwrap();
            if m.revision == last {
                continue;
            }
            last = m.revision;
            m.snapshot()
        };
        let bytes = snap.map(|s| s.read(0, usize::MAX)).unwrap_or_default();
        let tmp = format!("{out}.part");
        std::fs::write(&tmp, &bytes).unwrap();
        std::fs::rename(&tmp, &out).unwrap();
        println!("revision {last}");
        std::io::stdout().flush().unwrap();
    }
}
