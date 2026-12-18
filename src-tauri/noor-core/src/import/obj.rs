//! OBJ (+ MTL) reader: the port of scene.ts readObj / parseMtl /
//! collectScene and of three.js r187 OBJLoader.parse, rule for rule, so the
//! parts handed to the collector are the ones the TS path produces (same
//! f32 positions, same face normals, same objects, groups and materials).
//!
//! Only what reaches the collector is kept: UVs and vertex colours are not
//! used by the import and are skipped (they never change positions,
//! normals, objects or material groups).

use super::collector::{Collector, Part, IDENTITY};
use super::types::{ImportFail, SourceMaterial};
use super::Report;
use crate::jsnum::{self, is_js_space};
use crate::mem::OutOfMemory;
use crate::progress::Progress;
use std::borrow::Cow;
use std::collections::{HashMap, HashSet};

/// JS line terminators (what `^`/`$` with the m flag and `.` stop at).
#[inline]
fn is_line_term(c: char) -> bool {
    matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}')
}

/// Byte offsets where a line starts in the `m`-flag sense (0 and after every terminator).
fn line_starts(text: &str) -> impl Iterator<Item = usize> + '_ {
    let b = text.as_bytes();
    std::iter::once(0).chain((0..b.len()).filter_map(move |i| match b[i] {
        b'\n' | b'\r' => Some(i + 1),
        // U+2028 / U+2029 are E2 80 A8 / E2 80 A9.
        0xA8 | 0xA9 if i >= 2 && b[i - 2] == 0xE2 && b[i - 1] == 0x80 => Some(i + 1),
        _ => None,
    }))
}

/// Non-empty pieces of `s.split(/\s+/)` (the empty first/last fields of JS split parse as NaN, the same as missing ones).
#[inline]
fn tokens(s: &str) -> impl Iterator<Item = &str> {
    s.split(is_js_space).filter(|t| !t.is_empty())
}

/// One `v` match of `/^v[ \t]+(\S+)[ \t]+(\S+)[ \t]+(\S+)/gm` at `p`: (end, [x, y, z]).
fn match_v(text: &str, p: usize) -> Option<(usize, [&str; 3])> {
    let b = text.as_bytes();
    if b.get(p) != Some(&b'v') {
        return None;
    }
    let mut i = p + 1;
    let mut out = [""; 3];
    for slot in out.iter_mut() {
        let s0 = i;
        while i < b.len() && (b[i] == b' ' || b[i] == b'\t') {
            i += 1;
        }
        if i == s0 {
            return None;
        }
        let t0 = i;
        for c in text[i..].chars() {
            if is_js_space(c) {
                break;
            }
            i += c.len_utf8();
        }
        if i == t0 {
            return None;
        }
        *slot = &text[t0..i];
    }
    Some((i, out))
}

/// `String(x)` for any double, as far as `parseFloat` reading it back is concerned (exact round trip; -0 prints "0").
fn js_num_text(x: f64) -> String {
    if x.is_nan() {
        "NaN".into()
    } else if x.is_infinite() {
        if x > 0.0 { "Infinity".into() } else { "-Infinity".into() }
    } else if x == 0.0 {
        "0".into()
    } else {
        // Shortest round-trip digits (Rust prints no exponent; parseFloat reads it back exactly).
        format!("{x}")
    }
}

/// scene.ts readObj pre-scan: far-away models (any |coord| > 1e4) get their `v`
/// lines rewritten relative to the rounded centre before the f32 rounding.
#[cfg(test)]
fn pre_offset(text: &str) -> Result<([f64; 3], Cow<'_, str>), OutOfMemory> {
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    let mut count = 0usize;
    for p in line_starts(text) {
        if let Some((_, t)) = match_v(text, p) {
            let v = [jsnum::to_number(t[0]), jsnum::to_number(t[1]), jsnum::to_number(t[2])];
            for k in 0..3 {
                // Only finite values count (review S3): one `v nan` or `v 1e309` must not decide the offset.
                if v[k].is_finite() {
                    if v[k] < lo[k] {
                        lo[k] = v[k];
                    }
                    if v[k] > hi[k] {
                        hi[k] = v[k];
                    }
                }
            }
            count += 1;
        }
    }
    let mut pre = [0f64; 3];
    let mut far = 0f64;
    for k in 0..3 {
        if lo[k] <= hi[k] {
            far = far.max(lo[k].abs()).max(hi[k].abs());
        }
    }
    if count == 0 || !(far > 1e4) {
        return Ok((pre, Cow::Borrowed(text)));
    }
    for k in 0..3 {
        pre[k] = if lo[k] <= hi[k] { jsnum::round((lo[k] + hi[k]) / 2.0) } else { 0.0 };
    }
    let mut out = String::new();
    out.try_reserve(text.len() + text.len() / 8).map_err(|_| OutOfMemory)?;
    let mut at = 0usize;
    for p in line_starts(text) {
        let Some((end, t)) = match_v(text, p) else { continue };
        let v = [jsnum::to_number(t[0]), jsnum::to_number(t[1]), jsnum::to_number(t[2])];
        // Each rewritten line can be longer than the source text (short coordinates); keep growth fallible.
        out.try_reserve(p - at + 80).map_err(|_| OutOfMemory)?;
        out.push_str(&text[at..p]);
        out.push_str("v ");
        out.push_str(&js_num_text(v[0] - pre[0]));
        out.push(' ');
        out.push_str(&js_num_text(v[1] - pre[1]));
        out.push(' ');
        out.push_str(&js_num_text(v[2] - pre[2]));
        at = end;
    }
    out.try_reserve(text.len() - at).map_err(|_| OutOfMemory)?;
    out.push_str(&text[at..]);
    Ok((pre, Cow::Owned(out)))
}

/// `s.replace(from, to)` that reports failure instead of aborting (S-4).
#[cfg(test)]
fn try_replace(s: &str, from: &str, to: &str) -> Result<String, OutOfMemory> {
    let mut out = String::new();
    out.try_reserve(s.len()).map_err(|_| OutOfMemory)?;
    let mut last = 0;
    for (i, _) in s.match_indices(from) {
        out.push_str(&s[last..i]);
        out.push_str(to);
        last = i + from.len();
    }
    out.push_str(&s[last..]);
    Ok(out)
}

/// `/^mtllib\s/m.test(text)`.
#[cfg(test)]
fn has_mtllib(text: &str) -> bool {
    line_starts(text).any(|p| text[p..].starts_with("mtllib") && text[p + 6..].chars().next().is_some_and(is_js_space))
}

/// pipeline.ts findMtl: the .mtl named by `mtllib`, else the first .mtl companion.
pub fn find_mtl<'a>(obj_text: &str, companions: &'a [(String, String)]) -> Option<&'a str> {
    let names: Vec<&str> = companions.iter().map(|(n, _)| n.as_str()).collect();
    find_mtl_index(obj_text, &names).map(|i| companions[i].1.as_str())
}

/// `find_mtl` by name only: which companion holds the materials (so only
/// that one is decoded, not every companion: re-review R-B1/S-4).
pub fn find_mtl_index(obj_text: &str, names: &[&str]) -> Option<usize> {
    let lib = scan_obj(obj_text.as_bytes(), &Progress::new()).ok().and_then(|s| s.mtllib);
    mtl_index(lib.as_deref(), names)
}

/// The pre-task-2 findMtl over the whole decoded text (parity oracle).
#[cfg(test)]
fn find_mtl_index_legacy(obj_text: &str, names: &[&str]) -> Option<usize> {
    // /^mtllib[ \t]+(.+?)\s*$/m
    let mut lib: Option<&str> = None;
    for p in line_starts(obj_text) {
        let rest = &obj_text[p..];
        if !rest.starts_with("mtllib") {
            continue;
        }
        let after = &rest[6..];
        let sp = after.len() - after.trim_start_matches([' ', '\t']).len();
        if sp == 0 {
            continue;
        }
        let body = &after[sp..];
        let line_end = body.find(is_line_term).unwrap_or(body.len());
        let line = &body[..line_end];
        // (.+?)\s*$ : at least one char, then trailing whitespace dropped.
        let trimmed = line.trim_end_matches(is_js_space);
        let cap = if !trimmed.is_empty() {
            trimmed
        } else if !line.is_empty() {
            &line[..line.chars().next().unwrap().len_utf8()]
        } else if sp >= 2 {
            // [ \t]+ gives its last character back to (.+?).
            &after[sp - 1..sp]
        } else {
            continue;
        };
        lib = Some(cap);
        break;
    }
    let get = |n: &str| names.iter().position(|k| *k == n);
    if let Some(l) = lib {
        let base = l.rsplit(['\\', '/']).next().unwrap_or(l);
        if let Some(t) = get(l).or_else(|| get(base)) {
            return Some(t);
        }
    }
    names.iter().position(|n| n.to_lowercase().ends_with(".mtl"))
}

/// scene.ts parseMtl.
pub fn parse_mtl(text: &str) -> HashMap<String, SourceMaterial> {
    try_parse_mtl(text).unwrap_or_default()
}

/// `parse_mtl` with fallible growth of the maps (re-review S-4: a 96 MB .mtl
/// of 6M materials peaked at 1.7 GB with an infallible map).
pub fn try_parse_mtl(text: &str) -> Result<HashMap<String, SourceMaterial>, OutOfMemory> {
    let mut out: HashMap<String, SourceMaterial> = HashMap::new();
    let mut cur: Option<String> = None;
    let mut has_d: HashSet<String> = HashSet::new();
    let to255 = |v: &str| -> i32 {
        let x = jsnum::round(jsnum::parse_float(v) * 255.0);
        // Math.max(0, Math.min(255, x)); NaN stays NaN and `<<` makes it 0.
        let c = if x.is_nan() { f64::NAN } else { x.min(255.0).max(0.0) };
        jsnum::to_int32(c)
    };
    // Math.max(0, Math.min(1, x)): NaN stays NaN, -0 becomes +0.
    let clamp01 = |x: f64| if x.is_nan() { f64::NAN } else if x <= 0.0 { 0.0 } else { x.min(1.0) };
    for raw in text.split('\n') {
        let line = jsnum::trim(raw);
        let mut it = tokens(line);
        let key = it.next().unwrap_or("");
        let rest: Vec<&str> = it.collect();
        if key == "newmtl" {
            let name = rest.join(" ");
            out.try_reserve(1).map_err(|_| OutOfMemory)?;
            out.insert(name.clone(), SourceMaterial { name: Some(name.clone()), color: 0xdcdcd8, opacity: 1.0, roughness: None, metalness: None, glass: None });
            has_d.remove(&name);
            cur = Some(name);
            continue;
        }
        let Some(c) = cur.as_ref() else { continue };
        let m = out.get_mut(c).unwrap();
        match key {
            "Kd" if rest.len() >= 3 => {
                let col = (to255(rest[0]) << 16) | (to255(rest[1]) << 8) | to255(rest[2]);
                m.color = col as u32;
            }
            "d" if !rest.is_empty() => {
                m.opacity = clamp01(jsnum::parse_float(rest[0]));
                has_d.try_reserve(1).map_err(|_| OutOfMemory)?;
                has_d.insert(c.clone());
            }
            "Tr" if !rest.is_empty() && !has_d.contains(c) => m.opacity = 1.0 - clamp01(jsnum::parse_float(rest[0])),
            "Pr" if !rest.is_empty() => m.roughness = Some(jsnum::parse_float(rest[0])),
            "Pm" if !rest.is_empty() => m.metalness = Some(jsnum::parse_float(rest[0])),
            _ => {}
        }
    }
    Ok(out)
}

// ------------------------------------------------------------------ OBJLoader port

#[derive(Clone, Debug)]
struct Mat {
    /// `index` as the loader stores it (not always the array position).
    index: Option<usize>,
    name: String,
    group_start: i64,
    group_end: i64,
    /// None for the default material pushed by `_finalize(true)` (no group fields).
    group_count: Option<i64>,
    inherited: bool,
}

#[derive(PartialEq, Clone, Copy)]
enum Kind {
    Mesh,
    Line,
    Points,
}

/// A run of consecutive triangles that use one source vertex twice (zero
/// area once baked, so the collector would drop them): counted, with the
/// bounds of their corners, instead of stored (review B1: a hostile
/// `f 1 2 1 2 1 2 ...` line made ~86 bytes of memory per byte of file).
#[derive(Clone, Copy, Debug)]
struct Skip {
    /// First logical vertex (in `nverts` units) of the run.
    at: usize,
    tris: usize,
    lo: [f32; 3],
    hi: [f32; 3],
}

/// Bytes of the loader's record of one object (the memory estimate counts one per `o`/`g` line).
pub const OBJ_RECORD_BYTES: u64 = std::mem::size_of::<Obj>() as u64;

struct Obj {
    name: String,
    /// Layer (scene.ts objDeclarations): the last `g` name, or the `o` name while no `g` was read.
    layer: String,
    from_declaration: bool,
    /// Vertex count of geometry.vertices (/3), including line and point
    /// vertices and the vertices of skipped triangles (logical count).
    nverts: usize,
    /// Stored vertices: the logical ones minus the skipped triangles'.
    vertices: Vec<f32>,
    normals: Vec<f32>,
    kind: Kind,
    materials: Vec<Mat>,
    skips: Vec<Skip>,
    /// The last skip run may grow (no material change since).
    run_open: bool,
}

impl Obj {
    fn new(name: &str, from_declaration: bool) -> Self {
        Obj {
            name: name.into(),
            layer: name.into(),
            from_declaration,
            nverts: 0,
            vertices: Vec::new(),
            normals: Vec::new(),
            kind: Kind::Mesh,
            materials: Vec::new(),
            skips: Vec::new(),
            run_open: false,
        }
    }

    /// Records a skipped triangle at the current logical position.
    fn skip(&mut self, q: [[f32; 3]; 3]) -> Result<(), ImportFail> {
        let at = self.nverts;
        let mut lo = q[0];
        let mut hi = q[0];
        for p in &q[1..] {
            for k in 0..3 {
                lo[k] = lo[k].min(p[k]);
                hi[k] = hi[k].max(p[k]);
            }
        }
        match self.skips.last_mut() {
            Some(s) if self.run_open && s.at + 3 * s.tris == at => {
                s.tris += 1;
                for k in 0..3 {
                    s.lo[k] = s.lo[k].min(lo[k]);
                    s.hi[k] = s.hi[k].max(hi[k]);
                }
            }
            _ => {
                crate::mem::grow(&mut self.skips, 1)?;
                self.skips.push(Skip { at, tris: 1, lo, hi });
            }
        }
        self.run_open = true;
        self.nverts += 3;
        Ok(())
    }

    fn finalize(&mut self, end: bool) -> Option<usize> {
        let last = if self.materials.is_empty() { None } else { Some(self.materials.len() - 1) };
        if let Some(li) = last {
            let m = &mut self.materials[li];
            if m.group_end == -1 {
                m.group_end = self.nverts as i64;
                m.group_count = Some(m.group_end - m.group_start);
                m.inherited = false;
            }
        }
        if end && self.materials.len() > 1 {
            let mut mi = self.materials.len();
            while mi > 0 {
                mi -= 1;
                if self.materials[mi].group_count.is_some_and(|c| c <= 0) {
                    self.materials.remove(mi);
                }
            }
        }
        if end && self.materials.is_empty() {
            self.materials.push(Mat { index: None, name: String::new(), group_start: 0, group_end: 0, group_count: None, inherited: false });
        }
        last
    }

    fn start_material(&mut self, name: &str) -> Result<(), OutOfMemory> {
        // A skip run never spans a material boundary (each part gets exact bounds).
        self.run_open = false;
        // `previous` is the object returned by _finalize(false): the last material.
        let prev = self.finalize(false).map(|i| self.materials[i].clone());
        if let Some(p) = &prev {
            if p.inherited || p.group_count.is_some_and(|c| c <= 0) {
                // splice(previous.index, 1); an undefined index splices at 0.
                let ix = p.index.unwrap_or(0);
                if ix < self.materials.len() {
                    self.materials.remove(ix);
                }
            }
        }
        let m = Mat {
            index: Some(self.materials.len()),
            name: name.into(),
            group_start: prev.as_ref().map(|p| p.group_end).unwrap_or(0),
            group_end: -1,
            group_count: Some(-1),
            inherited: false,
        };
        crate::mem::grow(&mut self.materials, 1)?;
        self.materials.push(m);
        Ok(())
    }
}

struct State {
    vertices: Vec<f64>,
    normals: Vec<f64>,
    objects: Vec<Obj>,
    /// Last `g` and `o` names read (scene.ts objDeclarations).
    group: Option<String>,
    object: Option<String>,
}

impl State {
    /// A `g` or `o` line: a new object, on the layer of the last `g` (else its `o` name), named
    /// after the last `o` (else the `g` name). review IMP-1: `g Walls` + `o Wall_N` kept only "Wall_N".
    fn declare(&mut self, kind: char, name: String) -> Result<(), OutOfMemory> {
        if kind == 'g' {
            self.group = Some(name);
        } else {
            self.object = Some(name);
        }
        let display = self.object.clone().or_else(|| self.group.clone()).unwrap_or_default();
        let layer = self.group.clone().or_else(|| self.object.clone()).unwrap_or_default();
        self.start_object(&display, true)?;
        self.obj().layer = layer;
        Ok(())
    }

    fn obj(&mut self) -> &mut Obj {
        self.objects.last_mut().unwrap()
    }

    fn start_object(&mut self, name: &str, from_declaration: bool) -> Result<(), OutOfMemory> {
        if let Some(o) = self.objects.last_mut() {
            if !o.from_declaration {
                o.name = name.into();
                o.layer = name.into();
                o.from_declaration = from_declaration;
                return Ok(());
            }
        }
        crate::mem::grow(&mut self.objects, 1)?;
        let previous = self.objects.last().and_then(|o| o.materials.last().cloned());
        if let Some(o) = self.objects.last_mut() {
            o.finalize(true);
        }
        let mut o = Obj::new(name, from_declaration);
        if let Some(p) = previous {
            if !p.name.is_empty() {
                o.materials.push(Mat { index: Some(0), name: p.name, group_start: 0, group_end: -1, group_count: Some(-1), inherited: true });
            }
        }
        self.objects.push(o);
        Ok(())
    }
}

/// `src[i]` of a JS array (undefined -> NaN).
#[inline]
fn at(src: &[f64], i: f64) -> f64 {
    if i >= 0.0 && i < src.len() as f64 && i.fract() == 0.0 {
        src[i as usize]
    } else {
        f64::NAN
    }
}

/// parseVertexIndex / parseNormalIndex: `(index >= 0 ? index - 1 : index + len / 3) * 3`.
#[inline]
fn vindex(value: Option<&str>, len: usize) -> f64 {
    let index = value.map(jsnum::parse_int10).unwrap_or(f64::NAN);
    (if index >= 0.0 { index - 1.0 } else { index + (len / 3) as f64 }) * 3.0
}

/// One face vertex token `v/vt/vn`: the vertex and normal fields.
#[derive(Clone, Copy)]
struct FaceVertex<'a> {
    v: Option<&'a str>,
    n: Option<&'a str>,
}

#[inline]
fn face_vertex(tok: &str) -> FaceVertex<'_> {
    let mut it = tok.split('/');
    let v = it.next();
    let _ = it.next();
    FaceVertex { v, n: it.next() }
}

/// Below this |coordinate| (f32) a baked difference cannot overflow, so a
/// triangle with a repeated vertex is surely removed as zero-area later.
const SKIP_COORD_LIMIT: f32 = 1e38;

fn add_face(st: &mut State, v: [FaceVertex; 3]) -> Result<(), ImportFail> {
    let vlen = st.vertices.len();
    let ia = vindex(v[0].v, vlen);
    let ib = vindex(v[1].v, vlen);
    let ic = vindex(v[2].v, vlen);
    let src = &st.vertices;
    let p = |i: f64| [at(src, i), at(src, i + 1.0), at(src, i + 2.0)];
    let (a, b, c) = (p(ia), p(ib), p(ic));
    let o = st.objects.last_mut().unwrap();
    if ia == ib || ib == ic || ia == ic {
        // (A NaN index never compares equal.) Two corners are the same source vertex:
        // the triangle is zero-area after baking and parts.ts removeDegenerate drops it.
        let q = [a, b, c].map(|x| x.map(|y| y as f32));
        if q.iter().flatten().all(|y| y.is_finite() && y.abs() < SKIP_COORD_LIMIT) {
            return o.skip(q);
        }
    }
    o.run_open = false;
    crate::mem::grow(&mut o.vertices, 9)?;
    crate::mem::grow(&mut o.normals, 9)?;
    for q in [a, b, c] {
        o.vertices.extend(q.iter().map(|&x| x as f32));
    }
    o.nverts += 3;
    let na = v[0].n;
    if na.is_some_and(|s| !s.is_empty()) {
        let nlen = st.normals.len();
        let src = &st.normals;
        for vv in v {
            let i = vindex(vv.n, nlen);
            o.normals.extend([at(src, i), at(src, i + 1.0), at(src, i + 2.0)].iter().map(|&x| x as f32));
        }
    } else {
        // addFaceNormal: cb = C - B, ab = A - B, cb x ab, normalize (length || 1).
        let cb = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
        let ab = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
        let x = cb[1] * ab[2] - cb[2] * ab[1];
        let y = cb[2] * ab[0] - cb[0] * ab[2];
        let z = cb[0] * ab[1] - cb[1] * ab[0];
        let len = (x * x + y * y + z * z).sqrt();
        let s = if len == 0.0 || len.is_nan() { 1.0 } else { len };
        let inv = 1.0 / s;
        let n = [(x * inv) as f32, (y * inv) as f32, (z * inv) as f32];
        for _ in 0..3 {
            o.normals.extend_from_slice(&n);
        }
    }
    Ok(())
}

/// Skipped triangles that start in logical vertices [from, to), and the box of their corners.
/// `skips` are in increasing, non-overlapping `at` order (appended while
/// reading), so only the runs that overlap the range are visited: O(log S +
/// overlapping runs) per call, not O(S) (re-review S-1: 49 s for 4 MB).
fn skipped_in(skips: &[Skip], from: usize, to: usize) -> (usize, Option<([f64; 3], [f64; 3])>) {
    let mut n = 0usize;
    let mut bx: Option<([f64; 3], [f64; 3])> = None;
    let first = skips.partition_point(|s| s.at + 3 * s.tris <= from);
    for s in &skips[first..] {
        let end = s.at + 3 * s.tris;
        if s.at >= to {
            break;
        }
        if end <= from {
            continue;
        }
        // Triangles of the run inside the range.
        let first = if s.at >= from { 0 } else { (from - s.at).div_ceil(3) };
        let last = if end <= to { s.tris } else { (to - s.at).div_ceil(3) };
        if last <= first {
            continue;
        }
        n += last - first;
        let (lo, hi) = bx.get_or_insert(([f64::INFINITY; 3], [f64::NEG_INFINITY; 3]));
        for k in 0..3 {
            lo[k] = lo[k].min(s.lo[k] as f64);
            hi[k] = hi[k].max(s.hi[k] as f64);
        }
    }
    (n, bx)
}

/// Vertex pushed by `l` / `p` lines (only counted: such objects are skipped).
fn add_loose_vertex(st: &mut State, kind: Kind, n: usize) {
    let o = st.obj();
    o.kind = kind;
    o.nverts += n;
}

/// OBJLoader.parse + collectScene + readObj. Returns the pre-offset.
/// What the reader needs to know before reading (pass 1 over the bytes; task 2: no copy of the text).
pub struct ObjScan {
    /// scene.ts pre-offset: the rounded centre subtracted from far-away models (zero otherwise).
    pre: [f64; 3],
    far: bool,
    /// `/^mtllib\s/m` matches.
    has_mtllib: bool,
    /// The first `mtllib` capture (pipeline.ts findMtl).
    pub mtllib: Option<String>,
    /// The text is more than JS whitespace.
    pub non_empty: bool,
    /// `v` and `vn` lines (capacity of the shared arrays).
    vertices: usize,
    normals: usize,
    /// Fan triangles per run of lines between `o`/`g` lines (capacity of each object's arrays).
    runs: Vec<usize>,
}

/// The file in `\n`-separated segments, each decoded on its own (invalid UTF-8 -> U+FFFD, as
/// TextDecoder: a maximal invalid subpart never contains the ASCII `\n`, so decoding piece by piece
/// gives the same text), with whether a `\n` follows. The BOM is the caller's to strip.
fn segments(bytes: &[u8]) -> impl Iterator<Item = (usize, Cow<'_, str>, bool)> {
    let mut at = 0usize;
    let mut done = false;
    std::iter::from_fn(move || {
        if done {
            return None;
        }
        let rest = &bytes[at..];
        let (seg, followed) = match rest.iter().position(|&b| b == b'\n') {
            Some(i) => (&rest[..i], true),
            None => {
                done = true;
                (rest, false)
            }
        };
        let start = at;
        at += seg.len() + 1;
        let text = match std::str::from_utf8(seg) {
            Ok(t) => Cow::Borrowed(t),
            Err(_) => {
                let mut o = String::with_capacity(seg.len() + 8);
                for chunk in seg.utf8_chunks() {
                    o.push_str(chunk.valid());
                    if !chunk.invalid().is_empty() {
                        o.push('\u{FFFD}');
                    }
                }
                Cow::Owned(o)
            }
        };
        Some((start, text, followed))
    })
}

/// The `(.+?)` of `/^mtllib[ \t]+(.+?)\s*$/m` at line start `p` of `seg`, if it matches.
fn mtllib_capture(seg: &str, p: usize) -> Option<&str> {
    let rest = &seg[p..];
    if !rest.starts_with("mtllib") {
        return None;
    }
    let after = &rest[6..];
    let sp = after.len() - after.trim_start_matches([' ', '\t']).len();
    if sp == 0 {
        return None;
    }
    let body = &after[sp..];
    let line_end = body.find(is_line_term).unwrap_or(body.len());
    let line = &body[..line_end];
    // (.+?)\s*$ : at least one char, then trailing whitespace dropped.
    let trimmed = line.trim_end_matches(is_js_space);
    if !trimmed.is_empty() {
        Some(trimmed)
    } else if !line.is_empty() {
        Some(&line[..line.chars().next().unwrap().len_utf8()])
    } else if sp >= 2 {
        // [ \t]+ gives its last character back to (.+?).
        Some(&after[sp - 1..sp])
    } else {
        None
    }
}

/// OBJLoader.parse's text normalisation ("\r\n" -> "\n", then "\\\n" -> "") and
/// split('\n'), one segment at a time: a logical line is copied only when a
/// backslash-newline joins segments.
struct Joiner {
    buf: String,
    joining: bool,
}

impl Joiner {
    fn new() -> Self {
        Joiner { buf: String::new(), joining: false }
    }

    /// Feeds one segment (already rewritten, if far); calls `f` with every complete line.
    fn feed(&mut self, piece: &str, followed: bool, f: &mut impl FnMut(&str) -> Result<(), ImportFail>) -> Result<(), ImportFail> {
        let mut s = piece;
        if followed {
            if let Some(t) = s.strip_suffix('\r') {
                s = t;
            }
            if let Some(t) = s.strip_suffix('\\') {
                self.buf.try_reserve(t.len()).map_err(|_| OutOfMemory)?;
                self.buf.push_str(t);
                self.joining = true;
                return Ok(());
            }
        }
        if self.joining {
            self.buf.try_reserve(s.len()).map_err(|_| OutOfMemory)?;
            self.buf.push_str(s);
            let r = f(&self.buf);
            self.buf.clear();
            self.joining = false;
            r
        } else {
            f(s)
        }
    }
}

/// The token count of `tokens(&line[1..])` for an `f` line, as fan triangles.
#[inline]
fn fan_triangles(line: &str) -> usize {
    tokens(&line[1..]).count().saturating_sub(2)
}

/// Pass 1: what pre_offset, has_mtllib, findMtl and the empty check read from the
/// whole text, plus capacities, without holding a copy of it.
pub fn scan_obj(bytes: &[u8], progress: &Progress) -> Result<ObjScan, ImportFail> {
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    let mut count = 0usize;
    let mut sc = ObjScan { pre: [0.0; 3], far: false, has_mtllib: false, mtllib: None, non_empty: false, vertices: 0, normals: 0, runs: vec![0] };
    let mut joiner = Joiner::new();
    let total = bytes.len().max(1) as u64;
    progress.stage("parse", total);
    for (k, (at, seg, followed)) in segments(bytes).enumerate() {
        if k & 0x3FFF == 0x3FFF {
            if progress.cancelled() {
                return Err(ImportFail::aborted());
            }
            progress.set_done(at as u64 / 4);
        }
        let seg: &str = &seg;
        if !sc.non_empty && seg.chars().any(|c| !is_js_space(c)) {
            sc.non_empty = true;
        }
        for p in line_starts(seg) {
            if let Some((_, t)) = match_v(seg, p) {
                let v = [jsnum::to_number(t[0]), jsnum::to_number(t[1]), jsnum::to_number(t[2])];
                for k in 0..3 {
                    // Only finite values count (review S3): one `v nan` or `v 1e309` must not decide the offset.
                    if v[k].is_finite() {
                        lo[k] = lo[k].min(v[k]);
                        hi[k] = hi[k].max(v[k]);
                    }
                }
                count += 1;
            } else if seg.as_bytes().get(p) == Some(&b'm') {
                // /^mtllib\s/m: the character after "mtllib" may be the \n that ends the segment.
                if seg[p..].starts_with("mtllib") && (seg[p + 6..].chars().next().map_or(followed, is_js_space)) {
                    sc.has_mtllib = true;
                }
                if sc.mtllib.is_none() {
                    sc.mtllib = mtllib_capture(seg, p).map(String::from);
                }
            }
        }
        // Capacities from the lines as the reader will see them (unrewritten: only `v` values change).
        joiner.feed(seg, followed, &mut |line: &str| {
            let line = jsnum::trim_start(line);
            match line.as_bytes().first() {
                Some(b'v') => match tokens(line).next() {
                    Some("v") => sc.vertices += 1,
                    Some("vn") => sc.normals += 1,
                    _ => {}
                },
                Some(b'f') => *sc.runs.last_mut().unwrap() += fan_triangles(line),
                Some(b'o' | b'g') => {
                    crate::mem::grow(&mut sc.runs, 1)?;
                    sc.runs.push(0);
                }
                _ => {}
            }
            Ok(())
        })?;
    }
    let mut far = 0f64;
    for k in 0..3 {
        if lo[k] <= hi[k] {
            far = far.max(lo[k].abs()).max(hi[k].abs());
        }
    }
    if count > 0 && far > 1e4 {
        sc.far = true;
        for k in 0..3 {
            sc.pre[k] = if lo[k] <= hi[k] { jsnum::round((lo[k] + hi[k]) / 2.0) } else { 0.0 };
        }
    }
    Ok(sc)
}

/// pre_offset's rewrite of one segment: every `v x y z` at a line start becomes `v x' y' z'`
/// (x' = String(x - pre)), the rest of the line kept.
fn rewrite_far<'a>(seg: &'a str, pre: &[f64; 3]) -> Result<Cow<'a, str>, OutOfMemory> {
    let mut out: Option<String> = None;
    let mut at = 0usize;
    for p in line_starts(seg) {
        let Some((end, t)) = match_v(seg, p) else { continue };
        let o = out.get_or_insert_with(String::new);
        o.try_reserve(p - at + 80).map_err(|_| OutOfMemory)?;
        o.push_str(&seg[at..p]);
        o.push_str("v ");
        for k in 0..3 {
            if k > 0 {
                o.push(' ');
            }
            o.push_str(&js_num_text(jsnum::to_number(t[k]) - pre[k]));
        }
        at = end;
    }
    Ok(match out {
        Some(mut o) => {
            o.try_reserve(seg.len() - at).map_err(|_| OutOfMemory)?;
            o.push_str(&seg[at..]);
            Cow::Owned(o)
        }
        None => Cow::Borrowed(seg),
    })
}

/// `mtl` index among `names` (pipeline.ts findMtl) from the scan's mtllib capture.
pub fn mtl_index(lib: Option<&str>, names: &[&str]) -> Option<usize> {
    let get = |n: &str| names.iter().position(|k| *k == n);
    if let Some(l) = lib {
        let base = l.rsplit(['\\', '/']).next().unwrap_or(l);
        if let Some(t) = get(l).or_else(|| get(base)) {
            return Some(t);
        }
    }
    names.iter().position(|n| n.to_lowercase().ends_with(".mtl"))
}

/// One line of OBJLoader.parse's loop; true when it was an `o`/`g` line.
fn obj_line(st: &mut State, raw: &str, progress: &Progress) -> Result<bool, ImportFail> {
    let line = jsnum::trim_start(raw);
    let Some(first) = line.chars().next() else { return Ok(false) };
    match first {
        '#' => {}
        'v' => {
            let mut it = tokens(line);
            let key = it.next().unwrap_or("");
            match key {
                "v" => {
                    let x = it.next().map(jsnum::parse_float).unwrap_or(f64::NAN);
                    let y = it.next().map(jsnum::parse_float).unwrap_or(f64::NAN);
                    let z = it.next().map(jsnum::parse_float).unwrap_or(f64::NAN);
                    crate::mem::grow(&mut st.vertices, 3)?;
                    st.vertices.extend([x, y, z]);
                }
                "vn" => {
                    let x = it.next().map(jsnum::parse_float).unwrap_or(f64::NAN);
                    let y = it.next().map(jsnum::parse_float).unwrap_or(f64::NAN);
                    let z = it.next().map(jsnum::parse_float).unwrap_or(f64::NAN);
                    crate::mem::grow(&mut st.normals, 3)?;
                    st.normals.extend([x, y, z]);
                }
                _ => {}
            }
        }
        'f' => {
            // A fan over the vertices, without collecting them (an n-gon line can be huge).
            let mut it = tokens(&line[1..]).map(face_vertex);
            if let (Some(first), Some(mut prev)) = (it.next(), it.next()) {
                for (j, cur) in it.enumerate() {
                    add_face(st, [first, prev, cur])?;
                    prev = cur;
                    if j & 0xFFFF == 0xFFFF && progress.cancelled() {
                        return Err(ImportFail::aborted());
                    }
                }
            }
        }
        'l' => {
            // addLineGeometry: 2 vertices per segment.
            let rest = jsnum::trim(&line[1..]);
            let n = if line.contains('/') {
                tokens(rest).filter(|p| !p.split('/').next().unwrap_or("").is_empty()).count()
            } else if rest.is_empty() {
                1 // "".split(/\s+/) is [""]
            } else {
                tokens(rest).count()
            };
            add_loose_vertex(st, Kind::Line, 2 * n.saturating_sub(1));
        }
        'p' => {
            let rest = jsnum::trim(&line[1..]);
            let n = if rest.is_empty() { 1 } else { tokens(rest).count() };
            add_loose_vertex(st, Kind::Points, n);
        }
        'o' | 'g' => {
            // /^[og]\s*(.+)?/ then name = result[0].slice(1).trim()
            let s = &line[1..];
            let ws = s.len() - s.trim_start_matches(is_js_space).len();
            let body = &s[ws..];
            let end = body.find(is_line_term).unwrap_or(body.len());
            let name = jsnum::trim(&s[..ws + end]).to_string();
            st.declare(if line.starts_with('g') { 'g' } else { 'o' }, name)?;
                return Ok(true);
        }
        _ => {
            if let Some(rest) = line.strip_prefix("usemtl ") {
                let name = jsnum::trim(rest).to_string();
                st.obj().start_material(&name)?;
            }
            // mtllib, usemap, s and anything else change nothing that reaches the collector.
        }
    }
    Ok(false)
}

/// read_obj on decoded text (tests and small inputs).
pub fn read_obj(text: &str, collector: &mut Collector, report: &mut Report, mtl: Option<&str>, progress: &Progress) -> Result<[f64; 3], ImportFail> {
    let scan = scan_obj(text.as_bytes(), progress)?;
    read_obj_bytes(text.as_bytes(), &scan, collector, report, mtl, progress)
}

/// scene.ts readObj + OBJLoader.parse over the file's bytes (BOM already
/// stripped), without a decoded, rewritten or normalised copy of the text:
/// the same lines as decode -> pre_offset -> "\r\n"->"\n" -> "\\\n"->"" -> split('\n').
pub fn read_obj_bytes(bytes: &[u8], scan: &ObjScan, collector: &mut Collector, report: &mut Report, mtl: Option<&str>, progress: &Progress) -> Result<[f64; 3], ImportFail> {
    // An empty .mtl is no .mtl (TS `!mtl`: "" is falsy), re-review S-3.
    let mtl = mtl.filter(|m| !m.is_empty());
    let pre = scan.pre;
    let materials = match mtl {
        Some(m) => Some(try_parse_mtl(m)?),
        None => None,
    };
    if scan.has_mtllib && mtl.is_none() {
        report.warnings.push("mtlMissing".into());
    }
    let total = bytes.len().max(1) as u64;
    progress.stage("parse", total);
    let mut st = State { vertices: crate::mem::try_capacity(3 * scan.vertices)?, normals: crate::mem::try_capacity(3 * scan.normals)?, objects: Vec::new(), group: None, object: None };
    st.start_object("", false)?;
    // Each run's arrays are sized from pass 1 (no doubling of a 2 GB model's largest object).
    let mut run = 0usize;
    let reserve = |st: &mut State, run: usize| -> Result<(), OutOfMemory> {
        let n = 9 * scan.runs.get(run).copied().unwrap_or(0);
        let o = st.obj();
        o.vertices.try_reserve(n).map_err(|_| OutOfMemory)?;
        o.normals.try_reserve(n).map_err(|_| OutOfMemory)
    };
    reserve(&mut st, 0)?;
    let mut joiner = Joiner::new();
    let mut lines = 0usize;
    for (at, seg, followed) in segments(bytes) {
        lines += 1;
        if lines & 0x3FFF == 0 {
            if progress.cancelled() {
                return Err(ImportFail::aborted());
            }
            progress.set_done(at as u64);
        }
        let piece = if scan.far { rewrite_far(&seg, &pre)? } else { Cow::Borrowed(&*seg) };
        joiner.feed(&piece, followed, &mut |raw: &str| {
            let new_object = obj_line(&mut st, raw, progress)?;
            if new_object {
                run += 1;
                reserve(&mut st, run)?;
            }
            Ok(())
        })?;
    }
    if let Some(o) = st.objects.last_mut() {
        o.finalize(true);
    }
    progress.set_done(total);
    finish_objects(st, collector, report, &materials, pre, progress)
}

/// The loader's objects as collector parts (OBJLoader result -> scene.ts collectScene).
fn finish_objects(mut st: State, collector: &mut Collector, report: &mut Report, materials: &Option<HashMap<String, SourceMaterial>>, pre: [f64; 3], progress: &Progress) -> Result<[f64; 3], ImportFail> {
    let has_primitives = !(st.objects.len() == 1 && st.objects[0].nverts == 0);
    if !has_primitives {
        if !st.vertices.is_empty() {
            report.skipped_other += 1; // the loader's Points cloud
        }
        return Ok(pre);
    }
    let mut n = 0usize;
    let objects = std::mem::take(&mut st.objects);
    for mut o in objects {
        if progress.cancelled() {
            return Err(ImportFail::aborted());
        }
        if o.nverts == 0 {
            continue;
        }
        if o.kind != Kind::Mesh {
            report.skipped_other += 1;
            continue;
        }
        let layer = if o.layer.is_empty() { "default".to_string() } else { o.layer.clone() };
        report.objects += 1;
        let id = format!("o{n}");
        n += 1;
        // createdMaterials: one three.js material per source material (name decides ours).
        let mat_of = |i: usize| -> SourceMaterial {
            let m = o.materials.get(i).or_else(|| o.materials.first());
            let name = m.map(|m| m.name.as_str()).unwrap_or("");
            if !name.is_empty() {
                if let Some(sm) = materials.as_ref().and_then(|ms| ms.get(name)) {
                    return sm.clone();
                }
            }
            // sourceMaterial(MeshPhongMaterial): white, opaque, name if any.
            SourceMaterial { name: if name.is_empty() { None } else { Some(name.to_string()) }, color: 0xffffff, opacity: 1.0, roughness: None, metalness: None, glass: None }
        };
        let part = |position: Vec<f32>, normal: Vec<f32>, material: SourceMaterial, skipped: usize, skipped_box: Option<([f64; 3], [f64; 3])>| Part {
            layer: layer.clone(),
            object_id: id.clone(),
            name: Some(o.name.clone()),
            position,
            normal: Some(normal),
            index: None,
            matrix: Some(IDENTITY),
            material,
            skipped,
            skipped_box,
        };
        if o.materials.len() <= 1 {
            let mat = mat_of(0);
            let (skipped, skipped_box) = skipped_in(&o.skips, 0, usize::MAX);
            let Obj { vertices, normals, .. } = o;
            collector.add(part(vertices, normals, mat, skipped, skipped_box));
            continue;
        }
        // Logical float offsets (what the loader's arrays would hold) -> stored ones.
        let prefix: Vec<usize> = std::iter::once(0).chain(o.skips.iter().scan(0usize, |acc, s| {
            *acc += s.tris;
            Some(*acc)
        })).collect();
        let stored = |x: usize| -> usize {
            // Skipped triangles that start before logical float x (boundaries fall between faces).
            let k = o.skips.partition_point(|s| 3 * s.at < x);
            let mut n = prefix[k];
            if k > 0 {
                let s = &o.skips[k - 1];
                let end = 3 * (s.at + 3 * s.tris);
                if end > x {
                    // x inside a run: only the triangles that start before it.
                    n -= s.tris - (x - 3 * s.at).div_ceil(9);
                }
            }
            x - 9 * n
        };
        let len = (3 * o.nverts) as i64;
        // Each material's range: subarray(start * 3, min(len, (start + count) * 3)), clamped like JS.
        let ranges: Vec<(usize, usize)> = o.materials.iter().map(|m| {
            let count = m.group_count.unwrap_or(0);
            let s = (m.group_start * 3).clamp(0, len);
            let e = ((m.group_start + count) * 3).min(len).max(0);
            (s as usize, e.max(s) as usize)
        }).collect();
        // The parts are cut from the last material back: each is copied out, then the object's
        // arrays shrink to what the earlier materials still read (the largest stored end among
        // them), and the first material keeps the arrays themselves when it starts at 0. So the
        // object is never held twice: a one-object OBJ with four materials peaked at 160 B per
        // triangle while parsing, against 72 B for its parts (M2.9).
        let mut keep: Vec<usize> = Vec::with_capacity(ranges.len());
        let mut end = 0usize;
        for &(_, e) in &ranges {
            keep.push(end);
            end = end.max(stored(e));
        }
        let mut vertices = std::mem::take(&mut o.vertices);
        let mut normals = std::mem::take(&mut o.normals);
        let mut parts: Vec<Part> = Vec::new();
        crate::mem::grow(&mut parts, ranges.len())?;
        for mi in (0..ranges.len()).rev() {
            if mi & 0xFFF == 0xFFF && progress.cancelled() {
                return Err(ImportFail::aborted());
            }
            let (s, e) = ranges[mi];
            let (ps, pe) = (stored(s), stored(e));
            let (skipped, skipped_box) = skipped_in(&o.skips, s / 3, e / 3);
            let (pv, pn) = if ps == 0 && pe == vertices.len() && keep[mi] == 0 {
                (std::mem::take(&mut vertices), std::mem::take(&mut normals))
            } else {
                let copied = (crate::mem::try_copy(&vertices[ps..pe])?, crate::mem::try_copy(&normals[ps..pe])?);
                if keep[mi] < vertices.len() {
                    vertices.truncate(keep[mi]);
                    vertices.shrink_to_fit();
                    normals.truncate(keep[mi]);
                    normals.shrink_to_fit();
                }
                copied
            };
            parts.push(part(pv, pn, mat_of(mi), skipped, skipped_box));
        }
        drop((vertices, normals));
        for p in parts.into_iter().rev() {
            collector.add(p);
        }
    }
    Ok(pre)
}

#[cfg(test)]
mod tests {
    use super::*;

    // The pre-task-2 reader (decode -> pre_offset -> CRLF -> backslash-newline -> split), kept as the parity oracle.
    #[allow(dead_code)]
fn read_obj_legacy(text: &str, collector: &mut Collector, report: &mut Report, mtl: Option<&str>, progress: &Progress) -> Result<[f64; 3], ImportFail> {
    // An empty .mtl is no .mtl (TS `!mtl`: "" is falsy), re-review S-3.
    let mtl = mtl.filter(|m| !m.is_empty());
    let (pre, text) = pre_offset(text)?;
    let materials = match mtl {
        Some(m) => Some(try_parse_mtl(m)?),
        None => None,
    };
    if has_mtllib(&text) && mtl.is_none() {
        report.warnings.push("mtlMissing".into());
    }
    // OBJLoader.parse text normalisation.
    let mut t: Cow<str> = text;
    if t.contains("\r\n") {
        t = Cow::Owned(try_replace(&t, "\r\n", "\n")?);
    }
    if t.contains("\\\n") {
        t = Cow::Owned(try_replace(&t, "\\\n", "")?);
    }
    let total = t.len().max(1) as u64;
    progress.stage("parse", total);
    let mut st = State { vertices: Vec::new(), normals: Vec::new(), objects: Vec::new(), group: None, object: None };
    st.start_object("", false)?;
    let mut done = 0usize;
    let mut lines = 0usize;
    for raw in t.split('\n') {
        done += raw.len() + 1;
        lines += 1;
        if lines & 0x3FFF == 0 {
            if progress.cancelled() {
                return Err(ImportFail::aborted());
            }
            progress.set_done(done as u64);
        }
        let line = jsnum::trim_start(raw);
        let Some(first) = line.chars().next() else { continue };
        match first {
            '#' => {}
            'v' => {
                let mut it = tokens(line);
                let key = it.next().unwrap_or("");
                match key {
                    "v" => {
                        let x = it.next().map(jsnum::parse_float).unwrap_or(f64::NAN);
                        let y = it.next().map(jsnum::parse_float).unwrap_or(f64::NAN);
                        let z = it.next().map(jsnum::parse_float).unwrap_or(f64::NAN);
                        crate::mem::grow(&mut st.vertices, 3)?;
                        st.vertices.extend([x, y, z]);
                    }
                    "vn" => {
                        let x = it.next().map(jsnum::parse_float).unwrap_or(f64::NAN);
                        let y = it.next().map(jsnum::parse_float).unwrap_or(f64::NAN);
                        let z = it.next().map(jsnum::parse_float).unwrap_or(f64::NAN);
                        crate::mem::grow(&mut st.normals, 3)?;
                        st.normals.extend([x, y, z]);
                    }
                    _ => {}
                }
            }
            'f' => {
                // A fan over the vertices, without collecting them (an n-gon line can be huge).
                let mut it = tokens(&line[1..]).map(face_vertex);
                if let (Some(first), Some(mut prev)) = (it.next(), it.next()) {
                    for (j, cur) in it.enumerate() {
                        add_face(&mut st, [first, prev, cur])?;
                        prev = cur;
                        if j & 0xFFFF == 0xFFFF && progress.cancelled() {
                            return Err(ImportFail::aborted());
                        }
                    }
                }
            }
            'l' => {
                // addLineGeometry: 2 vertices per segment.
                let rest = jsnum::trim(&line[1..]);
                let n = if line.contains('/') {
                    tokens(rest).filter(|p| !p.split('/').next().unwrap_or("").is_empty()).count()
                } else if rest.is_empty() {
                    1 // "".split(/\s+/) is [""]
                } else {
                    tokens(rest).count()
                };
                add_loose_vertex(&mut st, Kind::Line, 2 * n.saturating_sub(1));
            }
            'p' => {
                let rest = jsnum::trim(&line[1..]);
                let n = if rest.is_empty() { 1 } else { tokens(rest).count() };
                add_loose_vertex(&mut st, Kind::Points, n);
            }
            'o' | 'g' => {
                // /^[og]\s*(.+)?/ then name = result[0].slice(1).trim()
                let s = &line[1..];
                let ws = s.len() - s.trim_start_matches(is_js_space).len();
                let body = &s[ws..];
                let end = body.find(is_line_term).unwrap_or(body.len());
                let name = jsnum::trim(&s[..ws + end]).to_string();
                st.declare(if line.starts_with('g') { 'g' } else { 'o' }, name)?;
            }
            _ => {
                if let Some(rest) = line.strip_prefix("usemtl ") {
                    let name = jsnum::trim(rest).to_string();
                    st.obj().start_material(&name)?;
                }
                // mtllib, usemap, s and anything else change nothing that reaches the collector.
            }
        }
    }
        if let Some(o) = st.objects.last_mut() {
            o.finalize(true);
        }
        progress.set_done(total);
        finish_objects(st, collector, report, &materials, pre, progress)
    }

    /// Everything the collector and report hold after a read, as text (parity comparisons).
    fn digest(c: Collector, r: &Report, pre: [f64; 3]) -> String {
        let out = match c.finish(&Progress::new()) {
            Ok(o) => o,
            Err(e) => return format!("finish error {}", e.code),
        };
        let mut d = format!("pre {:?} objects {} noMesh {} other {} warn {:?} tris {} degen {} nonfinite {} origin {:?}\n", pre.map(f64::to_bits), r.objects, r.skipped_no_mesh, r.skipped_other, r.warnings, out.triangles, out.degenerate, out.non_finite, out.origin.map(f64::to_bits));
        for l in &out.layers {
            let bits = |v: &[f32]| v.iter().map(|x| x.to_bits()).collect::<Vec<_>>();
            d += &format!("{} {:?} {:?} {:?} {:?} {:?} {:?}\n", l.name, bits(&l.position), bits(&l.normal), l.index, l.groups, l.materials, l.objects);
        }
        d
    }

    fn lossy(b: &[u8]) -> String {
        let mut o = String::new();
        for chunk in b.utf8_chunks() {
            o.push_str(chunk.valid());
            if !chunk.invalid().is_empty() {
                o.push('\u{FFFD}');
            }
        }
        o
    }

    /// Task 2: reading the bytes in segments gives exactly what decode -> pre_offset -> CRLF ->
    /// backslash-newline -> split gave, on files built from the awkward cases (far models, CR,
    /// CRLF, U+2028, backslash continuations, a backslash ending a v token, invalid UTF-8, NaN
    /// tokens, n-gons, o/g/usemtl/mtllib, l and p lines).
    #[test]
    fn byte_reader_matches_the_text_pipeline() {
        let pieces: &[&[u8]] = &[
            b"v 1 2 3", b"v 20000.5 -3 7", b"v 1e5abc 2 3", b"v nan 1 2", b"v 99999.25 1 2 0.5 0.5 0.5", b"v 1 2", b"v\t3\t4\t5",
            b"vn 0 0 1", b"vn 1 0 0", b"vt 0 0",
            b"f 1 2 3", b"f -1 -2 -3", b"f 1/1/1 2/2/2 3/3/3", b"f 1//1 2//2 3//1 4//2", b"f 1 2 3 4 5 6", b"f 1 1 2", b"f 2 x 3",
            b"o box", b"g", b"g  wall \\", b"o", b"usemtl Glass", b"usemtl ", b"mtllib a.mtl", b"mtllib  ", b"mtllib\tdir\\b.mtl  ",
            b"l 1 2 3", b"l 1/1 2/2", b"p 1 2", b"# comment", b"", b"   ", b"s off",
            b"v 1 2 3\\", b"f 1 2 \\", b"v 30000 1 2\r", b"\r", b"v 1 2 3\rv 50000 2 3", b"v 1 2 3\xe2\x80\xa8v 4 5 60000",
            b"\xff\xfe", b"v 1 \xc3 3", b"\xef\xbb\xbfv 1 2 3", b"\xc2\xa0v 1 2 3", b"f 1 2 3\x0c",
        ];
        let seps: &[&[u8]] = &[b"\n", b"\r\n", b"\\\n", b"\\\r\n", b"\n\n", b"\r\r\n", b"\\\\\n"];
        let names = ["a.mtl", "b.mtl", "x.MTL", "c.txt"];
        let mut seed = 12345u64;
        let mut rnd = |n: usize| {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((seed >> 33) as usize) % n
        };
        for case in 0..20000 {
            let mut b: Vec<u8> = Vec::new();
            for _ in 0..(1 + rnd(40)) {
                b.extend_from_slice(pieces[rnd(pieces.len())]);
                b.extend_from_slice(seps[if rnd(3) == 0 { rnd(seps.len()) } else { 0 }]);
            }
            if rnd(4) == 0 {
                b.pop();
            }
            let text = lossy(&b);
            let (mut c1, mut r1) = (Collector::new(), Report::default());
            let old = read_obj_legacy(&text, &mut c1, &mut r1, None, &Progress::new());
            let (mut c2, mut r2) = (Collector::new(), Report::default());
            let scan = scan_obj(&b, &Progress::new()).unwrap();
            let new = read_obj_bytes(&b, &scan, &mut c2, &mut r2, None, &Progress::new());
            match (old, new) {
                (Ok(p1), Ok(p2)) => assert_eq!(digest(c1, &r1, p1), digest(c2, &r2, p2), "case {case}: {:?}", String::from_utf8_lossy(&b)),
                (Err(e1), Err(e2)) => assert_eq!(e1.code, e2.code, "case {case}"),
                (o, n) => panic!("case {case}: old {:?} new {:?} for {:?}", o.map(|_| ()), n.map(|_| ()), String::from_utf8_lossy(&b)),
            }
            assert_eq!(crate::jsnum::trim(&text).is_empty(), !scan.non_empty, "case {case}");
            assert_eq!(find_mtl_index_legacy(&text, &names), mtl_index(scan.mtllib.as_deref(), &names), "case {case}: {:?}", text);
        }
    }

    #[test]
    fn memory_safety_net_stops_a_misjudged_file() {
        // 400k objects with one triangle each: the reader's own memory, not the
        // pre-parse estimate, must stop it once the heap passes the job's cap.
        let mut text = String::new();
        for i in 0..400_000 {
            text.push_str(&format!("g o{i}\nv {i} 0 0\nv {i} 1 0\nv {i} 0 1\nf -3 -2 -1\n"));
        }
        let progress = Progress::new();
        progress.set_memory_budget(16 << 20);
        let mut c = Collector::new();
        let mut r = Report::default();
        let e = read_obj(&text, &mut c, &mut r, None, &progress).expect_err("must stop");
        assert_eq!(e.code, "aborted");
        assert!(progress.over_memory(), "stopped by the memory cap, not a user cancel");
        // Without a cap the same text reads fine.
        let p2 = Progress::new();
        let mut c2 = Collector::new();
        assert!(read_obj(&text, &mut c2, &mut Report::default(), None, &p2).is_ok());
    }

    #[test]
    fn empty_mtl_is_missing() {
        let mut c = Collector::new();
        let mut r = Report::default();
        read_obj("mtllib m.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n", &mut c, &mut r, Some(""), &Progress::new()).unwrap();
        assert_eq!(r.warnings, vec!["mtlMissing".to_string()]);
    }

    #[test]
    fn skip_runs_are_not_quadratic() {
        // re-review S-1: 80k material switches with repeated-vertex faces took 49 s.
        let mut text = String::from("v 0 0 0\nv 1 0 0\nv 0 1 0\n");
        for _ in 0..80_000 {
            text.push_str("usemtl a\nf 1 1 2\nf 1 2 3\nusemtl b\nf 2 2 3\nf 1 3 2\n");
        }
        let t = std::time::Instant::now();
        let mut c = Collector::new();
        read_obj(&text, &mut c, &mut Report::default(), None, &Progress::new()).unwrap();
        assert!(t.elapsed().as_secs_f64() < 10.0, "took {:?}", t.elapsed());
    }

    #[test]
    fn num_text_round_trips() {
        for x in [1.5, -0.0, 0.1 + 0.2, 1e21, 1e-7, 123456789.123, f64::MAX, f64::MIN_POSITIVE, 5e-324] {
            let t = js_num_text(x);
            let y = jsnum::parse_float(&t);
            assert!(y == x || (x == 0.0 && y == 0.0), "{x} -> {t} -> {y}");
            if x == 0.0 {
                assert!(y.is_sign_positive());
            }
        }
    }

    #[test]
    fn mtl_basics() {
        let m = parse_mtl("newmtl Glass\nKd 0.5 0.5 1\nd 0.3\nTr 0.9\nnewmtl a b\nKd x 1 1\nTr 0.25\n");
        let g = &m["Glass"];
        assert_eq!(g.color, (128 << 16) | (128 << 8) | 255);
        assert_eq!(g.opacity, 0.3);
        let ab = &m["a b"];
        assert_eq!(ab.color, 0x00ffff);
        assert_eq!(ab.opacity, 0.75);
    }

    #[test]
    fn find_mtl_rules() {
        let c = vec![("x.MTL".to_string(), "X".to_string()), ("house.mtl".to_string(), "H".to_string())];
        assert_eq!(find_mtl("mtllib dir\\house.mtl  \r\nv 1 2 3", &c), Some("H"));
        assert_eq!(find_mtl("v 1 2 3", &c), Some("X"));
    }
}
