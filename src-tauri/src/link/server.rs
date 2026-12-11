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
//! and all of this is checked before its body is read. Bodies are capped (MAX_BODY), connections are
//! capped (MAX_CONNECTIONS, extra ones get 503 at once) and every read and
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
use std::io::{BufReader, ErrorKind};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Largest request body: plugins send objects in batches of about 16-32 MB.
pub const MAX_BODY: usize = 256 << 20;
pub const MAX_CONNECTIONS: usize = 4;
/// Every socket read or write gives up after this long without progress.
pub const IO_TIMEOUT: Duration = Duration::from_secs(30);
/// Default port and how many after it are tried when it is taken.
pub const DEFAULT_PORT: u16 = 47960;
pub const PORT_TRIES: u16 = 10;

/// What Noor shows about the link.
#[derive(Clone, Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub running: bool,
    pub port: u16,
    /// Shown in Noor so the user can paste it into a plugin; never sent over the network by Noor.
    pub token: String,
    /// "noor-<port>-<token>": the text to paste.
    pub code: String,
    /// A plugin session is open (begin seen, no bye since).
    pub connected: bool,
    /// A transaction is being received.
    pub receiving: bool,
    pub revision: u64,
    #[serde(flatten)]
    pub counts: Counts,
    #[serde(flatten)]
    pub info: DocInfo,
    /// Unix ms of the last commit / of the last request with a valid token.
    pub last_update: u64,
    pub last_seen: u64,
    pub last_error: Option<String>,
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

/// State shared by the listener, the connections and the Tauri commands.
pub struct Shared {
    pub model: Mutex<LinkModel>,
    pub token: String,
    pub port: u16,
    last_seen: Mutex<(u64, u64, Option<String>)>,
    notify: Box<dyn Fn(Status) + Send + Sync>,
}

impl Shared {
    pub fn status(&self) -> Status {
        let (counts, info, revision, connected, receiving) = match self.model.lock() {
            Ok(m) => (m.counts(), m.info.clone(), m.revision, m.session().is_some(), m.in_transaction()),
            Err(_) => Default::default(),
        };
        let (last_update, last_seen, last_error) = self.last_seen.lock().map(|g| g.clone()).unwrap_or_default();
        Status {
            running: true,
            port: self.port,
            token: self.token.clone(),
            code: format!("noor-{}-{}", self.port, self.token),
            connected,
            receiving,
            revision,
            counts,
            info,
            last_update,
            last_seen,
            last_error,
        }
    }

    fn changed(&self) {
        (self.notify)(self.status());
    }
}

/// A running server; dropping it stops the listener (connections finish their exchange).
pub struct Server {
    pub shared: Arc<Shared>,
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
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
        Err(format!("no free port for the live link ({last})"))
    }

    fn run(listener: TcpListener, token: String, notify: Box<dyn Fn(Status) + Send + Sync>) -> Result<Server, String> {
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let shared = Arc::new(Shared { model: Mutex::new(LinkModel::default()), token, port, last_seen: Mutex::new((0, 0, None)), notify });
        let stop = Arc::new(AtomicBool::new(false));
        let active = Arc::new(AtomicUsize::new(0));
        let thread = {
            let (shared, stop) = (shared.clone(), stop.clone());
            std::thread::Builder::new()
                .name("noor-link".into())
                .spawn(move || {
                    let mut last_expire = Instant::now();
                    while !stop.load(Ordering::SeqCst) {
                        match listener.accept() {
                            Ok((stream, peer)) => {
                                // Bound to 127.0.0.1: a peer is always local, but check anyway.
                                if !peer.ip().is_loopback() {
                                    continue;
                                }
                                if active.load(Ordering::SeqCst) >= MAX_CONNECTIONS {
                                    let mut s = stream;
                                    let _ = s.set_nonblocking(false);
                                    let _ = s.set_write_timeout(Some(Duration::from_secs(2)));
                                    let _ = http::write_json(&mut s, 503, &json!({"ok": false, "code": "busy", "message": "too many connections"}));
                                    continue;
                                }
                                active.fetch_add(1, Ordering::SeqCst);
                                let (sh, act) = (shared.clone(), active.clone());
                                let spawned = std::thread::Builder::new().name("noor-link-conn".into()).spawn(move || {
                                    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| handle(stream, &sh)));
                                    act.fetch_sub(1, Ordering::SeqCst);
                                });
                                if spawned.is_err() {
                                    active.fetch_sub(1, Ordering::SeqCst);
                                }
                            }
                            Err(e) if e.kind() == ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(40)),
                            Err(_) => std::thread::sleep(Duration::from_millis(200)),
                        }
                        if last_expire.elapsed() > Duration::from_secs(10) {
                            last_expire = Instant::now();
                            if let Ok(mut m) = shared.model.lock() {
                                let was = m.in_transaction();
                                m.expire(Instant::now());
                                if was && !m.in_transaction() {
                                    drop(m);
                                    shared.changed();
                                }
                            }
                        }
                    }
                })
                .map_err(|e| e.to_string())?
        };
        let server = Server { shared, stop, thread: Some(thread) };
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
        self.stop.store(true, Ordering::SeqCst);
        if let Some(t) = self.thread.take() {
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

fn handle(stream: TcpStream, shared: &Shared) {
    let _ = stream.set_nonblocking(false); // accepted sockets inherit non-blocking on Windows
    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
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
    let head = match http::read_head(&mut read) {
        Ok(h) => h,
        Err(HttpError { status, message }) => return fail(&mut write, status, "http", message),
    };
    if let Err((status, code, message)) = check_head(&head, shared) {
        return fail(&mut write, status, code, message);
    }
    if let Ok(mut g) = shared.last_seen.lock() {
        g.1 = now_ms();
    }
    match (head.method.as_str(), head.path.as_str()) {
        ("GET", "/v1/hello") => {
            let (session, seq, revision) = shared.model.lock().map(|m| (m.session().map(str::to_string), m.seq(), m.revision)).unwrap_or((None, 0, 0));
            reply(&mut write, 200, json!({"ok": true, "app": "Noor", "version": env!("CARGO_PKG_VERSION"), "protocol": protocol::VERSION, "session": session, "seq": seq, "revision": revision, "maxBody": MAX_BODY}));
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
                Err(e) => {
                    if let Ok(mut g) = shared.last_seen.lock() {
                        g.2 = Some(e.to_string());
                    }
                    shared.changed();
                    fail(&mut write, e.status, e.code, &e.message);
                }
            }
        }
        (_, "/v1/hello" | "/v1/push") => fail(&mut write, 405, "method", "wrong method"),
        _ => fail(&mut write, 404, "path", "unknown path"),
    }
}

/// One frame: parsed and checked off the lock, then applied under it.
pub fn push(shared: &Shared, body: &Arc<Vec<u8>>) -> Result<serde_json::Value, LinkError> {
    let frame = protocol::parse_frame(body)?;
    // Every index and coordinate is checked here, before the lock (a bad frame still ends
    // the plugin's transaction: it is passed on as an error).
    let records = match frame.kind {
        protocol::Kind::Objects => Some(protocol::parse_records(frame.payload, frame.payload_offset)),
        _ => None,
    };
    let (outcome, revision, seq) = {
        let mut m = shared.model.lock().map_err(|_| LinkError::new(500, "internal", "link state poisoned"))?;
        let o = match records {
            Some(Err(e)) => m.fail(e),
            Some(Ok(r)) => m.apply_parsed(&frame, body, Some(r)),
            None => m.apply_parsed(&frame, body, None),
        }?;
        (o, m.revision, m.seq())
    };
    if let Ok(mut g) = shared.last_seen.lock() {
        if matches!(outcome, Outcome::Committed(_)) {
            g.0 = now_ms();
        }
        g.2 = None;
    }
    // Begin, commit and bye change what Noor shows; objects/delete frames do not.
    if !matches!(frame.kind, protocol::Kind::Objects | protocol::Kind::Delete) {
        shared.changed();
    }
    Ok(json!({"ok": true, "revision": revision, "seq": seq}))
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
        assert!(srv.shared.status().last_error.unwrap().contains("resync"));
        // hello reports the session so a plugin can decide between full and delta.
        let (_, v) = raw(p, format!("GET /v1/hello HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nX-Noor-Token: {TOKEN}\r\n\r\n").as_bytes());
        assert_eq!(v["session"], s);
        assert_eq!(v["revision"], 1);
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
