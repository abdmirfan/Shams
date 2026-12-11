//! Radiance scene check, streaming (scenes of big models run to gigabytes).
//!
//! It reads a scene the way Radiance's `readobj` does, object by object:
//!
//! ```text
//! modifier type identifier
//! nS string ... nI int ... nR real ...
//! ```
//!
//! (`alias` takes one more word instead of the counts). At the start of an
//! object, after white space, `#` starts a comment to the end of the line and
//! `!` would run the rest of the line as a shell command. So:
//! - comments are skipped: gensky/gendaylit/xform write the time
//!   (`# Local solar time: 12:03`), warnings with `!` and program paths there;
//! - `!` is refused anywhere outside a comment (also inside an object, where
//!   a function file name such as `!cmd` would be opened through a pipe);
//! - quotes are refused (Radiance reads a quoted word as one argument, which
//!   this check does not model; Noor never writes them);
//! - string arguments, where primitives name the files they open (colorpict,
//!   brightfunc, BSDF, ...), may not be paths: no '/', '\\' or ':', no "..",
//!   no leading '~'. Library files are found by plain name through RAYPATH.
//!   Modifier names and identifiers are not files: `Concrete/Plaster` is fine;
//! - `instance` and `mesh` are refused: they load other octrees and meshes,
//!   which would need their own checks, and Noor's scenes do not use them.
//!
//! A scene that does not follow the grammar is refused: Noor writes its
//! scenes itself, and a check that lost its place could miss a command.

#[derive(Debug, Clone, Copy, PartialEq)]
enum Field { Modifier, Type, Ident, AliasOf, Count(Part), Arg(Part) }

#[derive(Debug, Clone, Copy, PartialEq)]
enum Part { Strings, Ints, Reals }

pub struct SceneCheck {
    name: String,
    field: Field,
    /// Arguments of the current part still to read.
    left: u64,
    tok: Vec<u8>,
    in_comment: bool,
    /// Bytes of the current comment so far.
    comment_len: usize,
    /// Line number, for messages.
    line: u64,
    err: Option<String>,
}

/// Radiance reads words with `fgetword(buf, MAXSTR, fp)` (MAXSTR is 512 in
/// the pinned build): a longer word is cut and its rest read as the next
/// word, which would put this check out of step with Radiance. So no word
/// may come near that length.
const MAX_TOKEN: usize = 127;
const MAX_COUNT: u64 = 1 << 24;
/// Longest comment line (readobj's buffer holds 2047 characters; CRLF only shortens
/// what it reads, so counting raw bytes is safe).
const MAX_COMMENT: usize = 1000;

impl SceneCheck {
    pub fn new(name: &str) -> SceneCheck {
        SceneCheck { name: name.into(), field: Field::Modifier, left: 0, tok: Vec::new(), in_comment: false, comment_len: 0, line: 1, err: None }
    }

    fn fail(&mut self, why: String) {
        if self.err.is_none() { self.err = Some(format!("{} line {}: {why}", self.name, self.line)); }
    }

    fn at_object_start(&self) -> bool { self.field == Field::Modifier && self.tok.is_empty() }

    pub fn feed(&mut self, bytes: &[u8]) {
        for &b in bytes {
            if self.err.is_some() { return; }
            if b == b'\n' { self.line += 1; }
            if self.in_comment {
                if b == b'\n' { self.in_comment = false; continue; }
                // readobj reads a comment with fgets into a 2048-byte buffer: the rest
                // of a longer line is read as new input, where '!' runs a command (C-1).
                self.comment_len += 1;
                if self.comment_len > MAX_COMMENT { self.fail(format!("comment longer than {MAX_COMMENT} characters")); return; }
                continue;
            }
            if b.is_ascii_whitespace() || b == 0x0b {
                if !self.tok.is_empty() { self.end_token(); }
                continue;
            }
            if self.at_object_start() && b == b'#' { self.in_comment = true; self.comment_len = 1; continue; }
            match b {
                b'!' => { self.fail("shell commands are not allowed in scenes".into()); return; }
                b'"' | b'\'' => { self.fail("quotes are not allowed in scenes".into()); return; }
                0 => { self.fail("not a text scene".into()); return; }
                _ => {}
            }
            if self.tok.len() >= MAX_TOKEN { self.fail(format!("word longer than {MAX_TOKEN} characters (Radiance would split it)")); return; }
            self.tok.push(b);
        }
    }

    fn count(&mut self) -> Option<u64> {
        let s = std::str::from_utf8(&self.tok).ok()?;
        s.parse::<u64>().ok().filter(|n| *n <= MAX_COUNT)
    }

    fn end_token(&mut self) {
        match self.field {
            Field::Modifier => self.field = Field::Type,
            Field::Type => {
                match self.tok.as_slice() {
                    b"instance" | b"mesh" => {
                        let t = String::from_utf8_lossy(&self.tok).into_owned();
                        self.fail(format!("{t} primitives are not allowed (they load other files)"));
                    }
                    b"alias" => { self.field = Field::Ident; self.left = u64::MAX; }
                    _ => { self.field = Field::Ident; self.left = 0; }
                }
            }
            Field::Ident => {
                self.field = if self.left == u64::MAX { Field::AliasOf } else { Field::Count(Part::Strings) };
            }
            Field::AliasOf => self.field = Field::Modifier,
            Field::Count(part) => {
                let Some(n) = self.count() else {
                    let t = String::from_utf8_lossy(&self.tok).into_owned();
                    self.fail(format!("expected an argument count, found \"{t}\""));
                    return;
                };
                self.left = n;
                self.field = if n > 0 { Field::Arg(part) } else { next_part(part) };
            }
            Field::Arg(part) => {
                match part {
                    Part::Strings => self.check_string(),
                    // Radiance refuses non-numbers here; refusing them too keeps both in step.
                    Part::Ints | Part::Reals if !is_number(&self.tok, part == Part::Ints) => {
                        let t = String::from_utf8_lossy(&self.tok).into_owned();
                        self.fail(format!("expected a number, found \"{t}\""));
                        return;
                    }
                    _ => {}
                }
                self.left -= 1;
                if self.left == 0 { self.field = next_part(part); }
            }
        }
        self.tok.clear();
    }

    fn check_string(&mut self) {
        let t = &self.tok;
        if t.iter().any(|b| matches!(b, b'/' | b'\\' | b':')) || t.windows(2).any(|w| w == b"..") || t.first() == Some(&b'~') {
            let t = String::from_utf8_lossy(t).into_owned();
            self.fail(format!("file paths are not allowed in scenes ({t}); use plain file names"));
        }
    }

    /// The verdict, once all bytes are fed.
    pub fn finish(mut self) -> Result<(), String> {
        if !self.tok.is_empty() && !self.in_comment { self.end_token(); }
        match self.err {
            Some(e) => Err(e),
            None if self.field != Field::Modifier => Err(format!("{}: the last object is incomplete", self.name)),
            None => Ok(()),
        }
    }
}

/// Numbers as Radiance's isint/isflt accept them (no "inf" or "nan").
fn is_number(t: &[u8], int: bool) -> bool {
    let Ok(s) = std::str::from_utf8(t) else { return false };
    if int { return s.parse::<i64>().is_ok(); }
    s.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'+' | b'-' | b'.' | b'e' | b'E')) && s.parse::<f64>().is_ok()
}

fn next_part(p: Part) -> Field {
    match p {
        Part::Strings => Field::Count(Part::Ints),
        Part::Ints => Field::Count(Part::Reals),
        Part::Reals => Field::Modifier,
    }
}

/// Checks a whole scene from a reader.
pub fn check_reader(name: &str, mut r: impl std::io::Read) -> Result<(), String> {
    let mut c = SceneCheck::new(name);
    let mut buf = vec![0u8; 1 << 16];
    loop {
        let n = r.read(&mut buf).map_err(|e| format!("{name}: {e}"))?;
        if n == 0 { break; }
        c.feed(&buf[..n]);
        if c.err.is_some() { break; }
    }
    c.finish()
}

pub fn check(name: &str, bytes: &[u8]) -> Result<(), String> { check_reader(name, bytes) }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn radiance_output_passes() {
        // gensky output (comments with ':' and a path), gendaylit's warning with '!', a modifier with '/'.
        let gensky = b"# C:\\Noor\\packs\\radiance\\bin\\gensky.exe 6 21 12 -a 33.3 -o -44.4 -m -45\n# Local solar time: 12.03\n# Solar altitude and azimuth: 80.1 -10.2\n\
            void light solar\n0\n0\n3 6.88e+06 6.88e+06 6.88e+06\n\nsolar source sun\n0\n0\n4 0.1 -0.2 0.97 0.5\n\
            void brightfunc skyfunc\n2 skybr skybright.cal\n0\n7 1 3.46e+01 4.0e+01 6.47e-01 0.1 -0.2 0.97\n";
        check("sky.rad", gensky).unwrap();
        check("sky.rad", b"# WARNING: diffuse irradiance estimation!\nvoid plastic Concrete/Plaster:1\n0\n0\n5 .5 .5 .5 0 0\n").unwrap();
        check("a.rad", b"void plastic m\n0\n0\n5 1e-5 .5 .5 0 0\nm polygon p.1 0 0 9 0 0 0 1 0 0 1 1 0").unwrap();
        check("a.rad", b"mat alias other mat2\nother polygon p 0 0 9 0 0 0 1 0 0 1 1 0\n").unwrap();
        check("a.rad", b"").unwrap();
        // '#' inside an object is a word, as in readobj.
        check("a.rad", b"void plastic #m\n0\n0\n5 .5 .5 .5 0 0\n").unwrap();
    }

    #[test]
    fn commands_paths_and_odd_input_are_refused() {
        for (bad, why) in [
            (&b"!xform -t 1 0 0 x.rad"[..], "shell"),
            (b"void plastic m 0 0 5 .5 .5 .5 0 0\n  !touch pwned", "shell"),
            (b"void plastic m 0 0 5 .5 .5 .5 0 0\r!touch pwned", "shell"),
            (b"void brightfunc f 2 x !cat 0 0", "shell"),
            (b"void colorpict p 7 r g b \\\\host\\share\\x.hdr . u v 0 0", "paths"),
            (b"void brightfunc f 2 x /etc/x.cal 0 0", "paths"),
            (b"void brightfunc f 2 x C:x.cal 0 0", "paths"),
            (b"void brightfunc f 2 x ~x.cal 0 0", "paths"),
            (b"void brightfunc f 2 x a..b 0 0", "paths"),
            (b"void instance i 1 x.oct 0 0", "instance"),
            (b"void mesh m 1 m.rtm 0 0", "mesh"),
            (b"void brightfunc f 2 x \"a b\" 0 0", "quotes"),
            (b"void plastic m\n0\n0\n5 .5 .5", "incomplete"),
            (b"void plastic m x 0 0", "count"),
            (b"void plastic m 99999999999 0 0", "count"),
            (b"void plastic m\0 0 0 0", "text"),
            (b"void plastic m 0 0 5 .5 x .5 0 0", "number"),
            (b"void plastic m 0 0 1 inf", "number"),
        ] {
            let e = check("s.rad", bad).unwrap_err();
            assert!(e.contains(why), "{} -> {e}", String::from_utf8_lossy(bad));
        }
        // A long comment: readobj reads its tail (past 2047 bytes) as new input (C-1).
        let mut long = b"#".to_vec();
        long.extend(std::iter::repeat_n(b'a', 2047));
        long.extend(b"!touch pwned\n");
        assert!(check("s.rad", &long).unwrap_err().contains("comment"));
        let mut ok = b"#".to_vec();
        ok.extend(std::iter::repeat_n(b'a', 999));
        ok.extend(b"\nvoid plastic m 0 0 5 .5 .5 .5 0 0\n");
        check("s.rad", &ok).unwrap();
        // A comment ends at the line end: a command on the next line is caught.
        assert!(check("s.rad", b"# c\n!touch pwned\n").unwrap_err().contains("shell"));
        // A word Radiance would cut in two (H-1).
        let long = format!("void plastic {} 0 0 0", "m".repeat(130));
        assert!(check("s.rad", long.as_bytes()).unwrap_err().contains("longer"));
        // Streaming: a command split across reads is still seen.
        let mut c = SceneCheck::new("s.rad");
        c.feed(b"void plastic m 0 0 0\n ");
        c.feed(b"!touch");
        assert!(c.finish().is_err());
    }
}
