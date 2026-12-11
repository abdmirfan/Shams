//! The link server: a TCP listener on 127.0.0.1 only, one short HTTP
//! exchange per connection, a random token per start (docs/live-link.md
//! section 3).
//!
//! Every request must
//!  - come to `Host: 127.0.0.1:<port>` or `localhost:<port>` (a web page
//!    that rebinds its own domain to 127.0.0.1 sends its own host name),
//!  - carry no `Origin` header (browsers add one to cross-site requests;
//!    the plugins never do),
//!  - carry the token in `X-Noor-Token` (a custom header, so a browser
//!    cannot send it cross-site without a CORS preflight, which is never
//!    answered), compared in constant time,
//!
//! and all of this is checked before its body is read. The whole request
//! head must arrive within HEAD_DEADLINE. Connections that have not passed
//! these checks have their own slots (MAX_PENDING, the oldest is closed when
//! a new one comes), separate from the slots of requests with a valid token
//! (MAX_ACTIVE, extra ones get 503), so connections without the token cannot
//! keep the plugins out. Bodies are capped (MAX_BODY) and every read and
//! write has a timeout. Nothing from the network is ever a file path.
//!
//! The work of a frame (parsing, checking every index and coordinate) runs
//! on the connection's thread; the shared model is locked only to stage or
//! commit, never while bytes are read from the socket.

use super::http::{self, HttpError};
use super::model::{Counts, DocInfo, LinkModel, Outcome};
use super::protocol::{self, LinkError};
use serde::Serialize;
use serde_json::json;
use std::collections::VecDeque;
use std::io::BufReader;
use std::net::{Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Largest request body: plugins send objects in batches of about 8 MB.
pub const MAX_BODY: usize = 256 << 20;
/// Requests with a valid token handled at once.
pub const MAX_ACTIVE: usize = 4;
/// Connections still sending their head (not yet checked).
pub const MAX_PENDING: usize = 8;
/// The whole request head (line and headers) must arrive within this.
pub const HEAD_DEADLINE: Duration = Duration::from_secs(5);
/// Every socket read or write of a body or answer gives up after this long without progress.
pub const IO_TIMEOUT: Duration = Duration::from_secs(30);
/// Default port and how many after it are tried when it is taken.
pub const DEFAULT_PORT: u16 = 47960;
pub const PORT_TRIES: u16 = 10;

/// What Noor shows about the link.
#[derive(Clone, Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub running: bool,
    /// Different for every start of the link (revisions start again at 0 with it).
    pub epoch: u64,
    pub port: u16,
    /// Shown in Noor so the user can paste it into a plugin; never sent over the network by Noor.
    pub token: String,
    /// "noor-<port>-<token>": the text to paste.
    pub code: String,
    /// live-link.json was written (plugins find Noor without the code).
    pub discovery: bool,
    /// A plugin session is open (begin seen, no bye since).
    pub connected: bool,
    /// A transaction is being received.
    pub receiving: bool,
    pub revision: u64,
    #[serde(flatten)]
    pub counts: Counts,
    #[serde(flatten)]
    pub info: DocInfo,
    /// Unix ms of the last commit that changed the model / of the last request with a valid token.
    pub last_update: u64,
    pub last_seen: u64,
    /// The last frame Noor refused because of what it contained (not a resync): its code
    /// (`badFrame`, `version`, `tooBig`) and the plugin-facing message (English, for the log).
    pub last_error: Option<String>,
    pub last_error_code: Option<String>,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// A fresh token: 128 random bits from the operating system, as 32 hex digits.
pub fn new_token() -> Result<String, String> {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).map_err(|e| format!("no random numbers: {e}"))?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

/// Constant-time comparison (the time does not depend on where the strings differ).
pub fn token_eq(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

#[derive(Default)]
struct Seen {
    last_update: u64,
    last_seen: u64,
    error: Option<(String, String)>,
}

/// State shared by the listener, the connections and the Tauri commands.
pub struct Shared {
    pub model: Mutex<LinkModel>,
    pub token: String,
    pub port: u16,
    pub epoch: u64,
    pub discovery: AtomicBool,
    /// Set as soon as the server starts stopping: from then on nothing is sent to the page, so
    /// a frame that was half-way through when the user pressed Stop cannot announce "running"
    /// after the stopped status (re-review N3).
    pub stopping: AtomicBool,
    seen: Mutex<Seen>,
    notify: Box<dyn Fn(Status) + Send + Sync>,
}

impl Shared {
    pub fn status(&self) -> Status {
        let (counts, info, revision, connected, receiving) = match self.model.lock() {
            Ok(m) => (m.counts(), m.info.clone(), m.revision, m.session().is_some(), m.in_transaction()),
            Err(_) => Default::default(),
        };
        let (last_update, last_seen, error) = self.seen.lock().map(|g| (g.last_update, g.last_seen, g.error.clone())).unwrap_or_default();
        Status {
            running: true,
            epoch: self.epoch,
            port: self.port,
            token: self.token.clone(),
            code: format!("noor-{}-{}", self.port, self.token),
            discovery: self.discovery.load(Ordering::SeqCst),
            connected,
            receiving,
            revision,
            counts,
            info,
            last_update,
            last_seen,
            last_error_code: error.as_ref().map(|e| e.0.clone()),
            last_error: error.map(|e| e.1),
        }
    }

    pub fn changed(&self) {
        if self.stopping.load(Ordering::SeqCst) {
            return;
        }
        (self.notify)(self.status());
    }
}

/// Connections still in their head, oldest first, so the oldest can be closed for a new one.
#[derive(Default)]
struct Pending {
    next: u64,
    list: VecDeque<(u64, TcpStream)>,
}

/// A running server; dropping it stops the listener (connections finish their exchange).
pub struct Server {
    pub shared: Arc<Shared>,
    stop: Arc<AtomicBool>,
    threads: Vec<JoinHandle<()>>,
}

impl Server {
    /// Binds 127.0.0.1 on the first free port of `ports` and starts listening.
    pub fn start(ports: std::ops::Range<u16>, token: String, notify: Box<dyn Fn(Status) + Send + Sync>) -> Result<Server, String> {
        let mut last = String::new();
        for port in ports {
            match TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, port))) {
                Ok(l) => return Self::run(l, token, notify),
                Err(e) => last = format!("port {port}: {e}"),
            }
        }
        Err(format!("noFreePort: no free port for the live link ({last})"))
    }

    fn run(listener: TcpListener, token: String, notify: Box<dyn Fn(Status) + Send + Sync>) -> Result<Server, String> {
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        static EPOCHS: AtomicU64 = AtomicU64::new(0);
        // Start time plus a counter: unique per start in this process, and never 0.
        let epoch = now_ms().max(1) * 1000 + EPOCHS.fetch_add(1, Ordering::SeqCst) % 1000;
        let shared = Arc::new(Shared {
            model: Mutex::new(LinkModel::default()),
            token,
            port,
            epoch,
            discovery: AtomicBool::new(false),
            stopping: AtomicBool::new(false),
            seen: Mutex::new(Seen::default()),
            notify,
        });
        let stop = Arc::new(AtomicBool::new(false));
        let active = Arc::new(AtomicUsize::new(0));
        let pending = Arc::new(Mutex::new(Pending::default()));
        // The listener blocks in accept (no polling delay per frame); stop wakes it by
        // connecting to it once.
        let accept = {
            let (shared, stop) = (shared.clone(), stop.clone());
            std::thread::Builder::new()
                .name("noor-link".into())
                .spawn(move || {
                    for conn in listener.incoming() {
                        if stop.load(Ordering::SeqCst) {
                            break;
                        }
                        let Ok(stream) = conn else {
                            std::thread::sleep(Duration::from_millis(50));
                            continue;
                        };
                        // Bound to 127.0.0.1: a peer is always local, but check anyway.
                        if !stream.peer_addr().is_ok_and(|a| a.ip().is_loopback()) {
                            continue;
                        }
                        let id = {
                            let Ok(mut p) = pending.lock() else { continue };
                            while p.list.len() >= MAX_PENDING {
                                if let Some((_, old)) = p.list.pop_front() {
                                    let _ = old.shutdown(Shutdown::Both);
                                }
                            }
                            let id = p.next;
                            p.next += 1;
                            if let Ok(c) = stream.try_clone() {
                                p.list.push_back((id, c));
                            }
                            id
                        };
                        let (sh, act, pend) = (shared.clone(), active.clone(), pending.clone());
                        let spawned = std::thread::Builder::new().name("noor-link-conn".into()).spawn(move || {
                            let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| handle(stream, &sh, &act, &pend, id)));
                            if let Ok(mut p) = pend.lock() {
                                p.list.retain(|(i, _)| *i != id);
                            }
                        });
                        if spawned.is_err() {
                            if let Ok(mut p) = pending.lock() {
                                p.list.retain(|(i, _)| *i != id);
                            }
                        }
                    }
                })
                .map_err(|e| e.to_string())?
        };
        // Open transactions that nobody adds to expire (the plugin went away mid-sync).
        let expire = {
            let (shared, stop) = (shared.clone(), stop.clone());
            std::thread::Builder::new()
                .name("noor-link-expire".into())
                .spawn(move || {
                    let mut ticks = 0u32;
                    while !stop.load(Ordering::SeqCst) {
                        std::thread::sleep(Duration::from_millis(250));
                        ticks += 1;
                        if !ticks.is_multiple_of(40) {
                            continue;
                        }
                        let ended = shared.model.lock().map(|mut m| {
                            let was = m.in_transaction();
                            m.expire(Instant::now());
                            was && !m.in_transaction()
                        });
                        if ended.unwrap_or(false) {
                            shared.changed();
                        }
                    }
                })
                .map_err(|e| e.to_string())?
        };
        let server = Server { shared, stop, threads: vec![accept, expire] };
        server.shared.changed();
        Ok(server)
    }

    pub fn port(&self) -> u16 {
        self.shared.port
    }

    pub fn stop(mut self) {
        self.halt();
    }

    fn halt(&mut self) {
        self.shared.stopping.store(true, Ordering::SeqCst);
        if self.stop.swap(true, Ordering::SeqCst) {
            return;
        }
        // Wake the blocking accept.
        let _ = TcpStream::connect_timeout(&SocketAddr::from((Ipv4Addr::LOCALHOST, self.shared.port)), Duration::from_secs(1));
        for t in self.threads.drain(..) {
            let _ = t.join();
        }
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.halt();
    }
}

/// The checks every request passes before its body is read.
fn check_head(h: &http::Head, shared: &Shared) -> Result<(), (u16, &'static str, &'static str)> {
    let host = h.header("host").unwrap_or("");
    let port = shared.port;
    if host != format!("127.0.0.1:{port}") && host != format!("localhost:{port}") {
        return Err((403, "host", "Host must be 127.0.0.1 or localhost with the link's port"));
    }
    if h.header("origin").is_some() {
        return Err((403, "origin", "requests from web pages are refused"));
    }
    match h.header("x-noor-token") {
        Some(t) if token_eq(t.trim(), &shared.token) => Ok(()),
        _ => Err((401, "token", "missing or wrong token: copy the link code from Noor (Model panel, Live link)")),
    }
}

/// Counts a request in the active slots while it lives.
struct Slot<'a>(&'a AtomicUsize);
impl Drop for Slot<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

fn handle(stream: TcpStream, shared: &Shared, active: &AtomicUsize, pending: &Mutex<Pending>, id: u64) {
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_nodelay(true);
    let Ok(mut write) = stream.try_clone() else { return };
    let mut read = BufReader::with_capacity(64 * 1024, stream);
    let reply = |w: &mut TcpStream, status: u16, v: serde_json::Value| {
        let _ = http::write_json(w, status, &v);
    };
    let fail = |w: &mut TcpStream, status: u16, code: &str, message: &str| {
        let _ = http::write_json(w, status, &json!({"ok": false, "code": code, "message": message}));
    };
    // One deadline for the whole head, however slowly it trickles in.
    let deadline = Instant::now() + HEAD_DEADLINE;
    let timer = write.try_clone();
    let mut tick = || {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(HttpError { status: 408, message: "request head took too long" });
        }
        if let Ok(t) = &timer {
            let _ = t.set_read_timeout(Some(left));
        }
        Ok(())
    };
    let head = http::read_head_with(&mut read, &mut tick);
    if let Ok(mut p) = pending.lock() {
        p.list.retain(|(i, _)| *i != id);
    }
    let _ = write.set_read_timeout(Some(IO_TIMEOUT));
    let head = match head {
        Ok(h) => h,
        Err(HttpError { status, message }) => return fail(&mut write, status, "http", message),
    };
    if let Err((status, code, message)) = check_head(&head, shared) {
        return fail(&mut write, status, code, message);
    }
    if active.fetch_add(1, Ordering::SeqCst) >= MAX_ACTIVE {
        active.fetch_sub(1, Ordering::SeqCst);
        return fail(&mut write, 503, "busy", "Noor is busy with other requests; try again");
    }
    let _slot = Slot(active);
    if let Ok(mut g) = shared.seen.lock() {
        g.last_seen = now_ms();
    }
    match (head.method.as_str(), head.path.as_str()) {
        ("GET", "/v1/hello") => {
            let v = shared.model.lock().map(|m| {
                let linked = m.active_link(Instant::now()).map(|i| json!({"source": i.source, "app": i.app, "document": i.document, "client": m.client()}));
                json!({"ok": true, "app": "Noor", "version": env!("CARGO_PKG_VERSION"), "protocol": protocol::VERSION, "epoch": shared.epoch,
                    "session": m.session(), "seq": m.seq(), "revision": m.revision, "maxBody": MAX_BODY, "linkedTo": linked})
            });
            match v {
                Ok(v) => reply(&mut write, 200, v),
                Err(_) => fail(&mut write, 500, "internal", "link state poisoned"),
            }
        }
        ("POST", "/v1/push") => {
            let n = match http::content_length(&head, MAX_BODY) {
                Ok(n) => n,
                Err(HttpError { status, message }) => return fail(&mut write, status, "http", message),
            };
            if head.header("expect").is_some_and(|e| e.eq_ignore_ascii_case("100-continue")) && http::write_continue(&mut write).is_err() {
                return;
            }
            let body = match http::read_body(&mut read, n) {
                Ok(b) => Arc::new(b),
                Err(HttpError { status, message }) => return fail(&mut write, status, "http", message),
            };
            match push(shared, &body) {
                Ok(v) => reply(&mut write, 200, v),
                Err(e) => fail(&mut write, e.status, e.code, &e.message),
            }
        }
        (_, "/v1/hello" | "/v1/push") => fail(&mut write, 405, "method", "wrong method"),
        _ => fail(&mut write, 404, "path", "unknown path"),
    }
}

/// One frame: parsed and checked off the lock, then applied under it.
/// Shows a refused frame in Noor's panel (a resync or a refused take-over is part of the
/// protocol, not a plugin fault).
fn record_error(shared: &Shared, e: &LinkError) {
    if matches!(e.code, "resync" | "taken") {
        return;
    }
    if let Ok(mut g) = shared.seen.lock() {
        g.error = Some((e.code.to_string(), e.message.clone()));
    }
    shared.changed();
}

pub fn push(shared: &Shared, body: &Arc<Vec<u8>>) -> Result<serde_json::Value, LinkError> {
    // A frame that cannot be read at all names no session: shown, as the only clue there is.
    let frame = protocol::parse_frame(body).inspect_err(|e| record_error(shared, e))?;
    // Every index and coordinate is checked here, before the lock (a bad frame still ends
    // the plugin's transaction: it is passed on as an error).
    let records = match frame.kind {
        protocol::Kind::Objects => Some(protocol::parse_records(frame.payload, frame.payload_offset)),
        _ => None,
    };
    let (outcome, revision, seq) = {
        let mut m = shared.model.lock().map_err(|_| LinkError::new(500, "internal", "link state poisoned"))?;
        // A refusal is shown in Noor only when it concerns the program Noor follows (its session,
        // or a full sync that would become it), not a stranger's frame (re-review X5).
        let ours = m.session() == Some(frame.meta.session.as_str()) || (frame.kind == protocol::Kind::Begin && frame.meta.full);
        let o = match records {
            Some(Err(e)) => m.fail(&frame, e),
            Some(Ok(r)) => m.apply_parsed(&frame, body, Some(r)),
            None => m.apply_parsed(&frame, body, None),
        };
        match o {
            Ok(o) => (o, m.revision, m.seq()),
            Err(e) => {
                drop(m);
                if ours {
                    record_error(shared, &e);
                }
                return Err(e);
            }
        }
    };
    if let Ok(mut g) = shared.seen.lock() {
        if matches!(outcome, Outcome::Committed(_)) {
            g.last_update = now_ms();
        }
        // A refusal stays on show until the plugin's next transaction goes through.
        if matches!(outcome, Outcome::Committed(_) | Outcome::Unchanged(_)) {
            g.error = None;
        }
    }
    // Begin, commit and bye change what Noor shows; objects/delete frames do not.
    if !matches!(frame.kind, protocol::Kind::Objects | protocol::Kind::Delete) {
        shared.changed();
    }
    Ok(json!({"ok": true, "revision": revision, "seq": seq, "changed": matches!(outcome, Outcome::Committed(_))}))
}

#[cfg(test)]
mod tests {
    use super::super::protocol::tests::cube;
    use super::super::protocol::encode_frame;
    use super::*;
    use std::io::{Read, Write};

    const TOKEN: &str = "0123456789abcdef0123456789abcdef";

    fn server() -> (Server, Arc<Mutex<Vec<Status>>>) {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let s2 = seen.clone();
        // Port 0: the OS picks a free one (tests run in parallel).
        let srv = Server::start(0..1, TOKEN.into(), Box::new(move |s| s2.lock().unwrap().push(s))).unwrap();
        (srv, seen)
    }

    /// Sends raw request bytes and returns (status, JSON body).
    fn raw(port: u16, req: &[u8]) -> (u16, serde_json::Value) {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
        let _ = s.write_all(req);
        let mut out = Vec::new();
        let _ = s.read_to_end(&mut out);
        let text = String::from_utf8_lossy(&out).to_string();
        let status: u16 = text.split(' ').nth(1).and_then(|v| v.parse().ok()).unwrap_or(0);
        let body = text.split("\r\n\r\n").nth(1).unwrap_or("");
        (status, serde_json::from_str(body).unwrap_or(serde_json::Value::Null))
    }

    fn post(port: u16, token: &str, body: &[u8]) -> (u16, serde_json::Value) {
        let mut req = format!("POST /v1/push HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-Noor-Token: {token}\r\nContent-Length: {}\r\n\r\n", body.len()).into_bytes();
        req.extend_from_slice(body);
        raw(port, &req)
    }

    #[test]
    fn tokens_are_random_hex_and_compared_exactly() {
        let a = new_token().unwrap();
        let b = new_token().unwrap();
        assert_eq!(a.len(), 32);
        assert!(a.bytes().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
        assert!(token_eq(&a, &a.clone()));
        assert!(!token_eq(&a, &b));
        assert!(!token_eq(&a, &a[..31]));
        assert!(!token_eq("", "x"));
    }

    #[test]
    fn binds_loopback_only() {
        let (srv, _) = server();
        let l = TcpStream::connect(("127.0.0.1", srv.port())).unwrap();
        assert!(l.peer_addr().unwrap().ip().is_loopback());
        // Not reachable on another local address of this machine (if it has one).
        if let Ok(addrs) = std::net::UdpSocket::bind("0.0.0.0:0").and_then(|u| u.connect("192.0.2.1:9").map(|_| u)).and_then(|u| u.local_addr()) {
            if !addrs.ip().is_loopback() && !addrs.ip().is_unspecified() {
                assert!(TcpStream::connect_timeout(&SocketAddr::new(addrs.ip(), srv.port()), Duration::from_millis(500)).is_err());
            }
        }
    }

    #[test]
    fn hello_needs_the_token_host_and_no_origin() {
        let (srv, _) = server();
        let p = srv.port();
        let get = |extra: &str| raw(p, format!("GET /v1/hello HTTP/1.1\r\n{extra}\r\n").as_bytes());
        let (st, v) = get(&format!("Host: 127.0.0.1:{p}\r\nX-Noor-Token: {TOKEN}\r\n"));
        assert_eq!(st, 200, "{v}");
        assert_eq!(v["app"], "Noor");
        assert_eq!(v["protocol"], 1);
        assert_eq!(get(&format!("Host: localhost:{p}\r\nX-Noor-Token: {TOKEN}\r\n")).0, 200);
        // Wrong or missing token.
        assert_eq!(get(&format!("Host: 127.0.0.1:{p}\r\nX-Noor-Token: {}\r\n", "f".repeat(32))).0, 401);
        assert_eq!(get(&format!("Host: 127.0.0.1:{p}\r\n")).0, 401);
        // A rebound host name or a browser origin.
        assert_eq!(get(&format!("Host: evil.example:{p}\r\nX-Noor-Token: {TOKEN}\r\n")).0, 403);
        assert_eq!(get(&format!("Host: 127.0.0.1:{}\r\nX-Noor-Token: {TOKEN}\r\n", p.wrapping_add(1))).0, 403);
        assert_eq!(get(&format!("Host: 127.0.0.1:{p}\r\nOrigin: http://evil.example\r\nX-Noor-Token: {TOKEN}\r\n")).0, 403);
        // Unknown path and method.
        assert_eq!(raw(p, format!("GET /etc/passwd HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nX-Noor-Token: {TOKEN}\r\n\r\n").as_bytes()).0, 404);
        assert_eq!(raw(p, format!("DELETE /v1/push HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nX-Noor-Token: {TOKEN}\r\n\r\n").as_bytes()).0, 405);
    }

    #[test]
    fn a_body_is_not_read_without_the_token_and_never_over_the_limit() {
        let (srv, _) = server();
        let p = srv.port();
        // Declares 200 MB without a token: refused at the head, nothing is allocated or read.
        let t0 = Instant::now();
        let (st, _) = raw(p, format!("POST /v1/push HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nContent-Length: 200000000\r\n\r\n").as_bytes());
        assert_eq!(st, 401);
        assert!(t0.elapsed() < Duration::from_secs(5));
        let (st, v) = raw(p, format!("POST /v1/push HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nX-Noor-Token: {TOKEN}\r\nContent-Length: {}\r\n\r\n", MAX_BODY + 1).as_bytes());
        assert_eq!(st, 413, "{v}");
        let (st, _) = raw(p, format!("POST /v1/push HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nX-Noor-Token: {TOKEN}\r\nTransfer-Encoding: chunked\r\n\r\n").as_bytes());
        assert_eq!(st, 411);
        // Garbage instead of a frame.
        let (st, v) = post(p, TOKEN, b"hello world!");
        assert_eq!((st, v["code"].as_str()), (400, Some("badFrame")));
    }

    #[test]
    fn a_full_sync_over_http_updates_the_status() {
        let (srv, seen) = server();
        let p = srv.port();
        let s = "plugin-session-1";
        let begin = encode_frame(1, &json!({"session": s, "seq": 0, "full": true, "source": "rhino", "app": "Rhino 8", "document": "House.3dm", "units": "mm", "trueNorth": [0.0, 1.0],
            "layers": [{"i": 0, "name": "Walls"}], "materials": [{"i": 0, "name": "Plaster", "color": [240, 240, 235], "opacity": 1.0}]}), &[]);
        assert_eq!(post(p, TOKEN, &begin).0, 200);
        let mut recs = cube("a", 0, 0, [0.0; 3]);
        recs.extend(cube("b", 0, 0, [3.0, 0.0, 0.0]));
        assert_eq!(post(p, TOKEN, &encode_frame(2, &json!({"session": s, "seq": 1}), &recs)).0, 200);
        let (st, v) = post(p, TOKEN, &encode_frame(4, &json!({"session": s, "seq": 2}), &[]));
        assert_eq!((st, v["revision"].as_u64()), (200, Some(1)), "{v}");
        let st = srv.shared.status();
        assert_eq!((st.counts.objects, st.counts.triangles, st.revision), (2, 24, 1));
        assert_eq!(st.info.document, "House.3dm");
        assert!(st.connected && !st.receiving);
        assert!(st.last_update > 0);
        assert_eq!(st.code, format!("noor-{p}-{TOKEN}"));
        // Noor was told: at start, at begin and at commit.
        let log = seen.lock().unwrap();
        assert!(log.len() >= 3);
        assert_eq!(log.last().unwrap().revision, 1);
        drop(log);
        // A gap asks for a resync, with 409.
        let (st, v) = post(p, TOKEN, &encode_frame(1, &json!({"session": s, "seq": 7}), &[]));
        assert_eq!((st, v["code"].as_str()), (409, Some("resync")));
        // A resync is part of the protocol, not a plugin fault: nothing to show.
        assert_eq!(srv.shared.status().last_error, None);
        // A bad frame is shown, with its code.
        let (st, _) = post(p, TOKEN, &encode_frame(2, &json!({"session": s, "seq": 3}), b"junk"));
        assert_eq!(st, 400);
        let shown = srv.shared.status();
        assert_eq!(shown.last_error_code.as_deref(), Some("badFrame"));
        assert!(shown.epoch > 0 && !shown.discovery);
        // hello reports the session so a plugin can decide between full and delta.
        let (_, v) = raw(p, format!("GET /v1/hello HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nX-Noor-Token: {TOKEN}\r\n\r\n").as_bytes());
        assert_eq!(v["session"], s);
        assert_eq!(v["revision"], 1);
    }

    #[test]
    fn connections_without_the_token_cannot_keep_a_plugin_out() {
        let (srv, _) = server();
        let p = srv.port();
        // More half-sent heads than there are slots for them, held open.
        let mut hogs = Vec::new();
        for _ in 0..MAX_PENDING + 4 {
            let mut s = TcpStream::connect(("127.0.0.1", p)).unwrap();
            let _ = s.write_all(b"GET /v1/hello HTTP/1.1\r\n");
            hogs.push(s);
        }
        std::thread::sleep(Duration::from_millis(200));
        // A plugin still gets in at once: the oldest unfinished head makes room for it.
        let t0 = Instant::now();
        let (st, v) = raw(p, format!("GET /v1/hello HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nX-Noor-Token: {TOKEN}\r\n\r\n").as_bytes());
        assert_eq!(st, 200, "{v}");
        assert!(t0.elapsed() < Duration::from_secs(2));
        drop(hogs);
    }

    #[test]
    fn a_head_that_trickles_in_is_cut_off_at_the_deadline() {
        let (srv, _) = server();
        let mut s = TcpStream::connect(("127.0.0.1", srv.port())).unwrap();
        s.set_read_timeout(Some(Duration::from_millis(300))).unwrap();
        let t0 = Instant::now();
        let _ = s.write_all(b"GET /v1/hello HTTP/1.1\r\n");
        let mut out = Vec::new();
        // One header line every 500 ms: each read is quick, the whole head never ends.
        while t0.elapsed() < HEAD_DEADLINE + Duration::from_secs(3) {
            if s.write_all(b"X-Slow: 1\r\n").is_err() {
                break;
            }
            let mut buf = [0u8; 512];
            match s.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => out.extend_from_slice(&buf[..n]),
                Err(_) => {}
            }
            if !out.is_empty() {
                break;
            }
            std::thread::sleep(Duration::from_millis(200));
        }
        // The reply may arrive in more than one segment: read it to the end.
        let mut buf = [0u8; 512];
        while let Ok(n) = s.read(&mut buf) {
            if n == 0 {
                break;
            }
            out.extend_from_slice(&buf[..n]);
        }
        let text = String::from_utf8_lossy(&out);
        assert!(text.starts_with("HTTP/1.1 408"), "{text}");
        assert!(t0.elapsed() < HEAD_DEADLINE + Duration::from_secs(2));
    }

    #[test]
    fn every_start_has_its_own_epoch_and_hello_names_the_linked_program() {
        let (a, _) = server();
        let (b, _) = server();
        assert_ne!(a.shared.epoch, b.shared.epoch);
        let p = a.port();
        let hello = || raw(p, format!("GET /v1/hello HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nX-Noor-Token: {TOKEN}\r\n\r\n").as_bytes()).1;
        assert_eq!(hello()["linkedTo"], serde_json::Value::Null);
        assert_eq!(hello()["epoch"].as_u64(), Some(a.shared.epoch));
        let begin = encode_frame(1, &json!({"session": "revit-session", "seq": 0, "full": true, "source": "revit", "app": "Revit 2027", "document": "Tower.rvt"}), &[]);
        assert_eq!(post(p, TOKEN, &begin).0, 200);
        assert_eq!(hello()["linkedTo"]["document"], "Tower.rvt");
        assert_eq!(hello()["linkedTo"]["client"], serde_json::Value::Null); // that begin named no client
        // The same model twice: the second commit says it changed nothing.
        let s = "rhino-session";
        let full = |take: bool| {
            let begin = encode_frame(1, &json!({"session": s, "seq": 0, "full": true, "source": "rhino", "takeOver": take, "layers": [{"i": 0, "name": "W"}], "materials": [{"i": 0, "name": "M", "color": [1, 2, 3], "opacity": 1.0}]}), &[]);
            let st = post(p, TOKEN, &begin);
            if st.0 != 200 {
                return st;
            }
            post(p, TOKEN, &encode_frame(2, &json!({"session": s, "seq": 1}), &cube("a", 0, 0, [0.0; 3])));
            post(p, TOKEN, &encode_frame(4, &json!({"session": s, "seq": 2}), &[]))
        };
        assert_eq!(full(false).1["code"], "taken");
        let (_, v) = full(true);
        assert_eq!((v["revision"].as_u64(), v["changed"].as_bool()), (Some(1), Some(true)));
        let (_, v) = full(false);
        assert_eq!((v["revision"].as_u64(), v["changed"].as_bool()), (Some(1), Some(false)));
    }

    #[test]
    fn nothing_is_announced_after_stop() {
        // Re-review N3: a begin frame half-way through when the user presses Stop.
        let (srv, seen) = server();
        let p = srv.port();
        let begin = encode_frame(1, &json!({"session": "late-session-1", "seq": 0, "full": true, "source": "rhino"}), &[]);
        let mut c = TcpStream::connect(("127.0.0.1", p)).unwrap();
        let head = format!("POST /v1/push HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nX-Noor-Token: {TOKEN}\r\nContent-Length: {}\r\n\r\n", begin.len());
        c.write_all(head.as_bytes()).unwrap();
        c.write_all(&begin[..4]).unwrap();
        std::thread::sleep(Duration::from_millis(200));
        srv.stop(); // what link_stop does before it sends the stopped status
        let at_stop = seen.lock().unwrap().len();
        c.write_all(&begin[4..]).unwrap();
        let mut out = Vec::new();
        let _ = c.read_to_end(&mut out);
        std::thread::sleep(Duration::from_millis(100));
        let late: Vec<_> = seen.lock().unwrap()[at_stop..].iter().map(|s| (s.running, s.epoch)).collect();
        assert!(late.is_empty(), "statuses after stop: {late:?}");
    }

    #[test]
    fn a_strangers_refused_frame_is_not_shown_as_the_linked_programs_error() {
        // Re-review X5: Rhino holds the link; a frame from a session that is not Rhino's is refused quietly.
        let (srv, _) = server();
        let p = srv.port();
        let s = "rhino-session-x5";
        let begin = encode_frame(1, &json!({"session": s, "seq": 0, "full": true, "source": "rhino", "client": "rhino-client"}), &[]);
        assert_eq!(post(p, TOKEN, &begin).0, 200);
        let junk = encode_frame(2, &json!({"session": "stranger-x5", "seq": 1}), &[1, 2, 3, 4]);
        assert_eq!(post(p, TOKEN, &junk).0, 400);
        assert_eq!(srv.shared.status().last_error_code, None);
        // The same junk in Rhino's own session is shown.
        let junk = encode_frame(2, &json!({"session": s, "seq": 1}), &[1, 2, 3, 4]);
        assert_eq!(post(p, TOKEN, &junk).0, 400);
        assert_eq!(srv.shared.status().last_error_code.as_deref(), Some("badFrame"));
    }

    #[test]
    fn stop_closes_the_port() {
        let (srv, _) = server();
        let p = srv.port();
        srv.stop();
        std::thread::sleep(Duration::from_millis(100));
        assert!(TcpStream::connect(("127.0.0.1", p)).is_err());
    }

    #[test]
    fn a_taken_port_moves_to_the_next() {
        let hold = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let taken = hold.local_addr().unwrap().port();
        if taken == u16::MAX {
            return;
        }
        // Try the taken port first; the next one is usually free (retry the test if not).
        if let Ok(srv) = Server::start(taken..taken.saturating_add(2), TOKEN.into(), Box::new(|_| {})) {
            assert_eq!(srv.port(), taken + 1);
        }
    }
}
