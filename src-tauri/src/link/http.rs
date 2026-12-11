//! The smallest HTTP/1.1 the link needs: one request per connection,
//! `Content-Length` bodies only (no chunked encoding, no keep-alive), hard
//! limits on the request line, the headers and the body. Written here
//! (about 150 lines) rather than adding an HTTP server crate: the plugins
//! only ever send `GET /v1/hello` and `POST /v1/push`.

use std::io::{self, BufRead, Read, Write};

/// Request line plus headers.
pub const MAX_HEAD: usize = 16 * 1024;
pub const MAX_HEADERS: usize = 48;

#[derive(Debug)]
pub struct Head {
    pub method: String,
    pub path: String,
    /// Lower-case names.
    pub headers: Vec<(String, String)>,
}

impl Head {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
    }
}

/// Why a request was refused before it reached the link.
#[derive(Debug, PartialEq, Eq)]
pub struct HttpError {
    pub status: u16,
    pub message: &'static str,
}

fn err(status: u16, message: &'static str) -> HttpError {
    HttpError { status, message }
}

/// Called before every read of the head: fails once the head's deadline has passed (and sets
/// the socket's read timeout to the time left), so a client that trickles bytes cannot hold a
/// connection for longer than the deadline, however slowly it sends.
pub type Tick<'a> = &'a mut dyn FnMut() -> Result<(), HttpError>;

/// Reads one line (up to LF) into `buf`, counting against `budget`.
fn read_line<R: BufRead>(r: &mut R, budget: &mut usize, tick: Tick<'_>) -> Result<String, HttpError> {
    let mut line = Vec::new();
    loop {
        tick()?;
        let avail = r.fill_buf().map_err(|_| err(408, "read failed or timed out"))?;
        if avail.is_empty() {
            return Err(err(400, "connection closed in the request head"));
        }
        let take = avail.iter().position(|&b| b == b'\n').map(|i| i + 1).unwrap_or(avail.len());
        if take > *budget {
            return Err(err(431, "request head too large"));
        }
        *budget -= take;
        line.extend_from_slice(&avail[..take]);
        r.consume(take);
        if line.ends_with(b"\n") {
            break;
        }
    }
    while matches!(line.last(), Some(b'\n' | b'\r')) {
        line.pop();
    }
    String::from_utf8(line).map_err(|_| err(400, "request head is not UTF-8"))
}

/// Reads the request line and headers.
pub fn read_head<R: BufRead>(r: &mut R) -> Result<Head, HttpError> {
    read_head_with(r, &mut || Ok(()))
}

/// As `read_head`, calling `tick` before every read (the server's head deadline).
pub fn read_head_with<R: BufRead>(r: &mut R, tick: Tick<'_>) -> Result<Head, HttpError> {
    let mut budget = MAX_HEAD;
    let line = read_line(r, &mut budget, tick)?;
    let mut parts = line.split(' ');
    let (method, path, version) = match (parts.next(), parts.next(), parts.next(), parts.next()) {
        (Some(m), Some(p), Some(v), None) => (m, p, v),
        _ => return Err(err(400, "bad request line")),
    };
    if version != "HTTP/1.1" && version != "HTTP/1.0" {
        return Err(err(505, "HTTP/1.1 only"));
    }
    let mut headers = Vec::new();
    loop {
        let l = read_line(r, &mut budget, tick)?;
        if l.is_empty() {
            break;
        }
        if headers.len() >= MAX_HEADERS {
            return Err(err(431, "too many headers"));
        }
        let (k, v) = l.split_once(':').ok_or_else(|| err(400, "bad header line"))?;
        let k = k.trim().to_ascii_lowercase();
        if k.is_empty() || k.contains(' ') {
            return Err(err(400, "bad header name"));
        }
        if headers.iter().any(|(n, _): &(String, String)| *n == k) && matches!(k.as_str(), "host" | "content-length" | "authorization" | "origin" | "x-noor-token" | "transfer-encoding" | "expect") {
            return Err(err(400, "repeated header"));
        }
        headers.push((k, v.trim().to_string()));
    }
    Ok(Head { method: method.to_string(), path: path.to_string(), headers })
}

/// The body length a request declares (0 when none). Chunked bodies are refused.
pub fn content_length(h: &Head, max: usize) -> Result<usize, HttpError> {
    if h.header("transfer-encoding").is_some() {
        return Err(err(411, "send a Content-Length body, not chunked"));
    }
    match h.header("content-length") {
        None => Ok(0),
        Some(v) => {
            let n: u64 = v.parse().map_err(|_| err(400, "bad Content-Length"))?;
            if n > max as u64 {
                return Err(err(413, "body too large"));
            }
            Ok(n as usize)
        }
    }
}

/// Reads exactly `n` body bytes; the buffer is reserved fallibly (no abort on a huge length).
pub fn read_body<R: Read>(r: &mut R, n: usize) -> Result<Vec<u8>, HttpError> {
    let mut body = Vec::new();
    body.try_reserve_exact(n).map_err(|_| err(507, "out of memory for the body"))?;
    r.take(n as u64).read_to_end(&mut body).map_err(|_| err(408, "read failed or timed out"))?;
    if body.len() != n {
        return Err(err(400, "body shorter than Content-Length"));
    }
    Ok(body)
}

fn reason(status: u16) -> &'static str {
    match status {
        100 => "Continue",
        200 => "OK",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        408 => "Request Timeout",
        409 => "Conflict",
        411 => "Length Required",
        413 => "Payload Too Large",
        431 => "Request Header Fields Too Large",
        503 => "Service Unavailable",
        505 => "HTTP Version Not Supported",
        507 => "Insufficient Storage",
        _ => "Error",
    }
}

/// Writes a JSON response and closes the exchange (Connection: close).
pub fn write_json<W: Write>(w: &mut W, status: u16, body: &serde_json::Value) -> io::Result<()> {
    let b = serde_json::to_vec(body).unwrap_or_default();
    // One buffer, one write: the socket has Nagle off, so `write!` straight to
    // it sent every formatted piece as its own packet (Windows check, 2026-12-11).
    let mut out = format!(
        "HTTP/1.1 {status} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n",
        reason(status),
        b.len()
    )
    .into_bytes();
    out.extend_from_slice(&b);
    w.write_all(&out)?;
    w.flush()
}

/// "100 Continue" for clients that wait for it before sending the body.
pub fn write_continue<W: Write>(w: &mut W) -> io::Result<()> {
    w.write_all(b"HTTP/1.1 100 Continue\r\n\r\n")?;
    w.flush()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::BufReader;

    fn head(s: &str) -> Result<Head, HttpError> {
        read_head(&mut BufReader::new(s.as_bytes()))
    }

    #[test]
    fn reads_a_request_head() {
        let h = head("POST /v1/push HTTP/1.1\r\nHost: 127.0.0.1:47960\r\nContent-Length: 12\r\nX-Noor-Token: abc\r\n\r\nbody").unwrap();
        assert_eq!((h.method.as_str(), h.path.as_str()), ("POST", "/v1/push"));
        assert_eq!(h.header("host"), Some("127.0.0.1:47960"));
        assert_eq!(h.header("x-noor-token"), Some("abc"));
        assert_eq!(content_length(&h, 100), Ok(12));
    }

    #[test]
    fn refuses_bad_heads() {
        assert_eq!(head("GET /\r\n\r\n").unwrap_err().status, 400);
        assert_eq!(head("GET / HTTP/2\r\n\r\n").unwrap_err().status, 505);
        assert_eq!(head("GET / HTTP/1.1\r\nno colon\r\n\r\n").unwrap_err().status, 400);
        assert_eq!(head("GET / HTTP/1.1\r\nHost: a\r\nHost: b\r\n\r\n").unwrap_err().status, 400);
        let many: String = (0..60).map(|i| format!("X-{i}: 1\r\n")).collect();
        assert_eq!(head(&format!("GET / HTTP/1.1\r\n{many}\r\n")).unwrap_err().status, 431);
        let long = "a".repeat(MAX_HEAD + 10);
        assert_eq!(head(&format!("GET /{long} HTTP/1.1\r\n\r\n")).unwrap_err().status, 431);
        // Closed before the blank line.
        assert_eq!(head("GET / HTTP/1.1\r\nHost: a\r\n").unwrap_err().status, 400);
        // Two tokens: refused, not "the first one wins".
        assert_eq!(head("GET / HTTP/1.1\r\nX-Noor-Token: a\r\nx-noor-token: b\r\n\r\n").unwrap_err().status, 400);
    }

    #[test]
    fn the_head_deadline_is_checked_before_every_read() {
        // A tick that fails on its third call: the head (one line per read here) stops there.
        let mut calls = 0;
        let mut tick = || {
            calls += 1;
            if calls > 2 { Err(HttpError { status: 408, message: "request head took too long" }) } else { Ok(()) }
        };
        let mut r = BufReader::with_capacity(8, "GET / HTTP/1.1\r\nHost: a\r\n\r\n".as_bytes());
        assert_eq!(read_head_with(&mut r, &mut tick).unwrap_err().status, 408);
    }

    #[test]
    fn body_limits() {
        let h = head("POST / HTTP/1.1\r\nContent-Length: 1000\r\n\r\n").unwrap();
        assert_eq!(content_length(&h, 999).unwrap_err().status, 413);
        let h = head("POST / HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n").unwrap();
        assert_eq!(content_length(&h, 999).unwrap_err().status, 411);
        let h = head("POST / HTTP/1.1\r\nContent-Length: -1\r\n\r\n").unwrap();
        assert_eq!(content_length(&h, 999).unwrap_err().status, 400);
        assert_eq!(read_body(&mut "abc".as_bytes(), 5).unwrap_err().status, 400);
        assert_eq!(read_body(&mut "abcdef".as_bytes(), 3).unwrap(), b"abc");
    }
}
