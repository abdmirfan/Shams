//! Model import (milestone 4): OBJ (+MTL) and STL readers, the part
//! collector (merge per layer, degenerate faces, normals, edges, unit and
//! axis guess) and the connected-piece split with normal repair, then the
//! per-layer picking BVH. The TS pipeline it mirrors: parse.ts parseModel ->
//! pipeline.ts finishParse -> split.ts prepareLayers (import worker).
//!
//! Input (NCB1): meta {name, options?, companions?: [names]}, arrays `file`
//! (u8) and `companion0..n` (u8). Output (NCB1): meta {report, layers:
//! [{name, groups, materials, objects | parts, edges, pieces}]}, arrays per
//! layer `l<i>.position|normal|index|edges|bvh|order|partStart|partCount`.
//! Errors: the JSON text of ImportFail ({code, params, message}); code
//! "fallback" means "use the TypeScript importer".

pub mod collector;
pub mod edges;
pub mod obj;
pub mod shells;
pub mod split;
pub mod stl;
pub mod types;
pub mod units;

use crate::bvh::{self, BuildOptions, Triangles};
use crate::progress::Progress;
use crate::wire::{Container, Reader, Writer};
use collector::Collector;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use types::{default_role, ImportFail, Layer};

/// types.ts MAX_FILE_BYTES: the limit for a file sent from the page (held in memory).
pub const MAX_FILE_BYTES: u64 = 1_610_612_736;
/// The limit for a file read from disk through the model cache (mapped, not on the heap):
/// beyond 2 GB models (task 2) the memory estimate decides, this only bounds the offsets.
pub const MAX_MAPPED_FILE_BYTES: u64 = 4 << 30;

// The memory model (M2.9). The import's heap peak is the largest of three
// moments, each built from what the code holds then, so it scales with the
// model the way the code does (M2.8's flat 140-175 B per triangle came out
// 1.4x too high for 40M triangles in objects, and low for a soup whose split
// tables had just doubled):
//
// - parsing (`parse_bytes`): the OBJ's f64 `v`/`vn` lists and every object's
//   f32 corners, all reserved exactly from a first pass, plus objects, names
//   and the file when it is on the heap;
// - the split of the largest one-object layer (`split_bytes`): the merged
//   layers plus the welder's and edge pass's tables, whose hash tables are
//   powers of two (sized here as the code sizes them) and whose records grow
//   by an eighth once big (bigalloc);
// - the picking BVH (`CORE_BVH_BYTES_PER_TRIANGLE` over the merged layers).
//
// Points and edges of the split layer come from samples (`Sample`): for an
// OBJ the vertex indices of its faces, for an STL the corners' coordinates,
// in windows spread over the file. A sample that misjudges a model is still
// stopped by the heap check in `Progress::cancelled` with `tooBigMemory`,
// never a crash (tests/memory_net.rs). tests/estimate_calibration.rs and the
// memtrace table in docs/native-core.md check the model against measured
// peaks from 20k to 40M triangles.

/// Per triangle while parsing: f32 position and normal per corner (72 B),
/// each object's arrays reserved exactly from the first pass (no growth room).
pub const CORE_PARSE_BYTES_PER_TRIANGLE: u64 = 72;
/// Per OBJ `v` line while parsing: f64 xyz, reserved exactly.
pub const CORE_BYTES_PER_OBJ_VERTEX: u64 = 24;
/// Per OBJ `vn` line while parsing: f64 xyz, reserved exactly.
pub const CORE_BYTES_PER_OBJ_NORMAL: u64 = 24;
/// Per triangle of a merged layer: f32 position per corner (36 B) and u32
/// index (12 B); normals come on top (`CORE_FLAT_NORMAL_BYTES` or
/// `CORE_SMOOTH_NORMAL_BYTES`).
pub const CORE_MERGED_BYTES_PER_TRIANGLE: u64 = 48;
/// A flat-shaded layer keeps one f32 normal per triangle until after the BVH
/// (M2.8).
pub const CORE_FLAT_NORMAL_BYTES: u64 = 12;
/// Smooth normals (OBJ `vn` for at least one triangle in eight): one per corner.
pub const CORE_SMOOTH_NORMAL_BYTES: u64 = 36;
/// Per triangle while the picking BVH is built, over the merged layers: the
/// triangle order (4 B), primitive bounds (24 B) and the nodes with a
/// parallel join's copy. Measured 42-44 B from 5M to 40M triangles.
pub const CORE_BVH_BYTES_PER_TRIANGLE: u64 = 46;
/// Per connected piece of a split layer: its start and count (u32 each).
pub const CORE_BYTES_PER_PIECE: u64 = 8;
/// Headroom on the whole estimate: the model follows the code's own sizes,
/// so this covers only what it leaves out (small vectors, the edges of a
/// sample window that are not quite representative).
pub const CORE_ESTIMATE_MARGIN: f64 = 0.03;
/// Extra peak per vertex position while feature edges are drawn (models up
/// to `collector::EDGE_TRIANGLE_LIMIT` triangles): the vertex and edge hash
/// tables of edges.rs grow with the distinct corners and edges. Measured
/// 146 B per triangle of soup (3 positions, 3 edges each) up to 1.5M
/// triangles; 64 B per position with headroom. STL counts 3 per triangle;
/// OBJ its `v` lines (shared corners cost once).
pub const CORE_BYTES_PER_EDGE_POSITION: u64 = 64;
/// Extra peak per triangle while feature edges are drawn: the edge lines
/// themselves stay in the result through split and BVH (boxes: 12 lines of
/// 24 B per 12 triangles), plus the edge pass's per-triangle tables.
/// Measured 67 B over the post-parse peak for one welded object of boxes at
/// 40k triangles (M2.8); 96 B with headroom.
pub const CORE_EDGE_BYTES_PER_TRIANGLE: u64 = 96;
/// Peak core memory per `o`/`g` line that starts an object with faces,
/// besides its record in the loader's list (`obj::OBJ_RECORD_BYTES` in a
/// vector that grows): its part and object range, names excluded (counted by
/// `CORE_NAME_COPIES`). Measured 610 B (a group per triangle, 1M and 2M) to
/// 667 B (objects of one box, 5M), plus headroom. Was 3072, which refused an
/// 11 MB file of 140k groups that needs 170 MB (Windows triage), then 1280
/// for the whole object.
pub const CORE_BYTES_PER_OBJ_GROUP: u64 = 700;
/// The same for an `o`/`g` line whose object gets no faces: measured 336 B
/// (2M empty groups; 560 B with the record at 20k), plus headroom.
pub const CORE_BYTES_PER_EMPTY_OBJ_GROUP: u64 = 360;
/// Peak core memory per `usemtl` line (material record, part, group):
/// measured 470-980 B (a material change per triangle, 2M), plus headroom.
pub const CORE_BYTES_PER_OBJ_MATERIAL: u64 = 1040;
/// Copies of an `o`/`g`/`usemtl` line's text held at the peak: measured 1x
/// (the part's name; 200-character names in 2M groups). The first
/// `collector::MAX_LAYERS` objects also name their layers (layer, order, set,
/// object range): `CORE_LAYER_NAME_COPIES` more of theirs.
pub const CORE_NAME_COPIES: u64 = 1;
pub const CORE_LAYER_NAME_COPIES: u64 = 4;
/// Peak core memory per `newmtl` line of an .mtl companion (map entry, clones).
pub const CORE_BYTES_PER_MTL_MATERIAL: u64 = 384;

/// What an import will need, from a quick scan before parsing (review B1).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Estimate {
    /// Triangles the file describes (faces fanned; exact for binary STL).
    pub triangles: u64,
    /// Peak bytes in the core, the file itself included.
    pub bytes: u64,
}

/// Length of `TextDecoder("utf-8").decode(bytes)`: every invalid sequence
/// becomes U+FFFD (3 bytes), so broken text can grow up to 3x when decoded.
pub fn decoded_len(bytes: &[u8]) -> u64 {
    let mut len = 0u64;
    let mut rest = bytes;
    loop {
        match std::str::from_utf8(rest) {
            Ok(_) => return len + rest.len() as u64,
            Err(e) => {
                let ok = e.valid_up_to();
                let bad = e.error_len().unwrap_or(rest.len() - ok);
                len += ok as u64 + 3;
                rest = &rest[ok + bad..];
            }
        }
    }
}

/// Faces in one sample window, and windows spread over the file.
pub const SAMPLE_WINDOW: usize = 1 << 16;
pub const SAMPLE_WINDOWS: usize = 8;

/// Distinct points and edges in the sample windows of a file. Each window
/// counts on its own, so a point or edge shared with a face outside it
/// counts as new: the ratios lean high, never low, for a file that is alike
/// throughout (a grid seen in strips of rows looks a little looser than it is).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Sample {
    pub tris: u64,
    pub points: u64,
    pub edges: u64,
}

impl Sample {
    /// Points per triangle (3 for a soup; 0.5 for a closed grid). No sample: a soup.
    fn points_per_tri(&self) -> f64 {
        if self.tris == 0 { 3.0 } else { (self.points as f64 / self.tris as f64).min(3.0) }
    }
    /// Edges per triangle (3 for a soup; 1.5 for a closed mesh).
    fn edges_per_tri(&self) -> f64 {
        if self.tris == 0 { 3.0 } else { (self.edges as f64 / self.tris as f64).min(3.0) }
    }
}

/// One sample window: points by key (an OBJ vertex index, an STL corner's
/// bytes), edges as pairs of point ids.
struct Window<K> {
    ids: std::collections::HashMap<K, u32>,
    edges: std::collections::HashSet<u64>,
    tris: u64,
}

impl<K: std::hash::Hash + Eq> Window<K> {
    fn new() -> Self {
        Window { ids: std::collections::HashMap::new(), edges: std::collections::HashSet::new(), tris: 0 }
    }
    fn id(&mut self, k: K) -> u32 {
        let n = self.ids.len() as u32;
        *self.ids.entry(k).or_insert(n)
    }
    /// A triangle's three edges (split.rs skips an edge whose ends weld together).
    fn tri(&mut self, a: u32, b: u32, c: u32) {
        self.tris += 1;
        for (x, y) in [(a, b), (b, c), (c, a)] {
            if x != y {
                self.edges.insert((x.min(y) as u64) << 32 | x.max(y) as u64);
            }
        }
    }
    fn close(&mut self, s: &mut Sample) {
        s.tris += self.tris;
        s.points += self.ids.len() as u64;
        s.edges += self.edges.len() as u64;
        self.ids.clear();
        self.edges.clear();
        self.tris = 0;
    }
}

/// What the scan before parsing found, for `peak_bytes`.
#[derive(Clone, Copy, Debug, Default)]
struct Shape {
    tris: u64,
    /// Held while parsing besides the parts: an OBJ's f64 lists, objects, materials and
    /// names; an ASCII STL's text copy and f64 corners.
    parse_extra: u64,
    /// Triangles copied while an OBJ object is cut into its materials (the largest
    /// material but the first of an object with several).
    copied: u64,
    smooth: bool,
    /// Triangles of the largest layer that is split into pieces (one object, one material).
    split: u64,
    /// Most welded points that layer can have (OBJ `v` lines; 3 per triangle).
    points_cap: u64,
    sample: Sample,
    /// Distinct vertex positions at most, for the feature-edge tables.
    edge_positions: u64,
}

/// Smallest power of two at least `x` (and at least 16, where the tables start).
fn pow2(x: u64) -> u64 {
    x.max(16).next_power_of_two()
}

/// Capacity a vector reaches from `first` to hold `need` elements of `size`
/// bytes, pushed one by one through `mem::grow`: an eighth more at a time once
/// it is big (bigalloc), doubling below that.
fn grown(first: u64, need: u64, size: u64) -> u64 {
    let mut c = first.max(1);
    while c < need {
        c = if c * size >= crate::bigalloc::BIG as u64 { c + (c / 8).max(1) } else { (2 * c).max(c + 1) };
    }
    c
}

/// Peak bytes split.rs adds over the merged layers while it splits a layer
/// of `n` triangles with `points` welded points and `edges` edges, phase by
/// phase as connected_components and shell_pieces hold their tables.
fn split_bytes(n: u64, points: u64, edges: u64) -> u64 {
    // Welding: corner ids (12 B per triangle), the chained table (at most half full) and
    // four i32 per point, which start at half a point per triangle.
    let first = n / 2;
    let welder = 12 * n + 4 * pow2((2 * first).max(2 * points)) + 16 * grown(first, points, 4);
    // Edge pass: corner ids, corner edges, the triangles' piece ids (12 + 12 + 4 B), the
    // open-addressed edge table (at most half full, starts at two slots per triangle), and
    // per edge its low end and first corner (8 B), second triangle (4 B) and valence (1 B).
    let records = 8 * grown(n, edges, 8) + 4 * grown(n, edges, 4) + grown(n, edges, 1);
    let edge_pass = 28 * n + 4 * pow2(2 * n.max(edges)) + records;
    // After it the table goes and the union-find arrays come (parent, fragments, parities).
    let unions = 37 * n + records;
    welder.max(edge_pass).max(unions)
}

/// Peak core bytes for a scanned model (the file itself not included).
fn peak_bytes(s: &Shape) -> u64 {
    let t = s.tris;
    let parse = s.parse_extra + (t + s.copied) * CORE_PARSE_BYTES_PER_TRIANGLE;
    let normals = if s.smooth { CORE_SMOOTH_NORMAL_BYTES } else { CORE_FLAT_NORMAL_BYTES };
    let merged = t * (CORE_MERGED_BYTES_PER_TRIANGLE + normals);
    // The split layer's points and edges from the sample, a little over (a table that doubles
    // just past the sample's count), never more than the layer can have.
    let n = s.split;
    let points = ((s.sample.points_per_tri() * n as f64 * 1.02).ceil() as u64).min(s.points_cap.min(3 * n));
    let edges = ((s.sample.edges_per_tri() * n as f64 * 1.02).ceil() as u64).min(3 * n);
    // A piece has three points at least.
    let pieces = n.min(points / 3);
    let split = if n >= 2 { split_bytes(n, points, edges) } else { 0 };
    let bvh = t * CORE_BVH_BYTES_PER_TRIANGLE + pieces * CORE_BYTES_PER_PIECE;
    let post = merged + split.max(bvh);
    let edges = if t <= collector::EDGE_TRIANGLE_LIMIT as u64 { s.edge_positions.min(3 * t) * CORE_BYTES_PER_EDGE_POSITION + t * CORE_EDGE_BYTES_PER_TRIANGLE } else { 0 };
    ((parse.max(post) + edges) as f64 * (1.0 + CORE_ESTIMATE_MARGIN)).ceil() as u64
}

/// The vertex index an OBJ face token names (before any `/`), as the reader
/// resolves it: 1-based, or negative from the last `v` so far.
fn obj_index(token: &str, verts: u64) -> Option<u64> {
    let t = token.split('/').next()?;
    let v: i64 = t.parse().ok()?;
    match v {
        v if v > 0 => Some(v as u64 - 1),
        v if v < 0 => verts.checked_sub(v.unsigned_abs()),
        _ => None,
    }
}

/// Counts what an OBJ holds without parsing it, line by line with the
/// reader's own rules (re-review R-B1): split on `\n`, JS whitespace
/// (form feed, NBSP, ...) between tokens, any line starting with `f` is a
/// face, `o`/`g`/`usemtl` lines cost an object or material each. Objects as
/// the loader makes them (an `o`/`g` line before any other renames the first
/// object, faces before it included) give the layer that is split and the
/// material cut; faces in `SAMPLE_WINDOWS` windows give points and edges.
fn estimate_obj(bytes: &[u8], in_heap: bool, progress: Option<&Progress>) -> Result<Estimate, ImportFail> {
    let (mut tris, mut verts, mut normals, mut groups, mut mats, mut names) = (0u64, 0u64, 0u64, 0u64, 0u64, 0u64);
    // A face whose corners name different `vn`: its layer keeps a normal per corner.
    let mut smooth = false;
    // Text of the `o`/`g` lines that may name a layer.
    let mut layer_names = 0u64;
    let mut longest = 0u64;
    // The current object: its triangles, the current material's, how many materials have
    // faces and the largest of them but the first.
    let (mut declared, mut obj, mut seg, mut segs, mut later) = (false, 0u64, 0u64, 0u32, 0u64);
    // The loader gives a new object the last material of the one before (once any `usemtl`
    // was seen); an object without a material yet puts the faces before its first `usemtl`
    // in that material (no segment of their own).
    let (mut mtl_seen, mut has_mtl) = (false, false);
    // `o`/`g` lines whose object got no faces (cheaper: no part, no object range).
    let mut empty = 0u64;
    let (mut split, mut copied) = (0u64, 0u64);
    let end_segment = |seg: &mut u64, segs: &mut u32, later: &mut u64| {
        if *seg > 0 {
            *segs += 1;
            if *segs > 1 {
                *later = (*later).max(*seg);
            }
        }
        *seg = 0;
    };
    let mut sample = Sample::default();
    let mut window: Window<u64> = Window::new();
    let (mut sampling, mut next) = (false, 0usize);
    let mut at = 0usize;
    let mut ids: Vec<u32> = Vec::new();
    for (k, raw) in bytes.split(|&b| b == b'\n').enumerate() {
        longest = longest.max(raw.len() as u64);
        if k & 0x3FFF == 0x3FFF && progress.is_some_and(|p| p.cancelled()) {
            return Err(ImportFail::aborted());
        }
        if !sampling && next < SAMPLE_WINDOWS && at >= bytes.len() * next / SAMPLE_WINDOWS {
            sampling = true;
            next += 1;
        }
        at += raw.len() + 1;
        let text = String::from_utf8_lossy(raw);
        let line = crate::jsnum::trim_start(&text);
        let Some(first) = line.chars().next() else { continue };
        match first {
            'f' => {
                let tokens = line[1..].split(crate::jsnum::is_js_space).filter(|t| !t.is_empty());
                let n = tokens.clone().count() as u64;
                let t = n.saturating_sub(2);
                if !smooth && t > 0 {
                    // `v/vt/vn`: the text of the third field (two spellings of one `vn` only over-count).
                    let mut vn = tokens.clone().map(|tok| tok.splitn(3, '/').nth(2).unwrap_or(""));
                    let first = vn.next().unwrap_or("");
                    smooth = vn.any(|x| x != first);
                }
                tris += t;
                obj += t;
                seg += t;
                if sampling && t > 0 {
                    ids.clear();
                    for tok in tokens {
                        match obj_index(tok, verts) {
                            Some(v) => ids.push(window.id(v)),
                            None => break,
                        }
                    }
                    if ids.len() as u64 == n {
                        for j in 1..ids.len() - 1 {
                            window.tri(ids[0], ids[j], ids[j + 1]);
                        }
                    }
                    if window.tris >= SAMPLE_WINDOW as u64 {
                        window.close(&mut sample);
                        sampling = false;
                    }
                }
            }
            'v' => match line.split(crate::jsnum::is_js_space).next().unwrap_or("") {
                "v" => verts += 1,
                "vn" => normals += 1,
                _ => {}
            },
            'o' | 'g' => {
                groups += 1;
                names += raw.len() as u64;
                if groups <= collector::MAX_LAYERS as u64 {
                    layer_names += raw.len() as u64;
                }
                // A new object, unless this names the first one (faces before it included).
                if declared {
                    end_segment(&mut seg, &mut segs, &mut later);
                    if segs > 1 {
                        copied = copied.max(later);
                    } else {
                        split = split.max(obj);
                    }
                    empty += (obj == 0) as u64;
                    (obj, segs, later) = (0, 0, 0);
                    has_mtl = mtl_seen;
                }
                declared = true;
            }
            'u' if line.starts_with("usemtl ") => {
                mats += 1;
                names += raw.len() as u64;
                if has_mtl {
                    end_segment(&mut seg, &mut segs, &mut later);
                }
                (mtl_seen, has_mtl) = (true, true);
            }
            _ => {}
        }
    }
    end_segment(&mut seg, &mut segs, &mut later);
    if segs > 1 {
        copied = copied.max(later);
    } else {
        split = split.max(obj);
    }
    empty += (declared && obj == 0) as u64;
    window.close(&mut sample);
    // The text is read in place, segment by segment (obj.rs read_obj_bytes): the file itself when
    // it is in memory (an upload; a mapped file costs no heap), plus one segment decoded (up to 3x
    // for invalid UTF-8) and rewritten, and a joined line.
    let text = if in_heap { bytes.len() as u64 } else { 0 } + 4 * longest;
    let shape = Shape {
        tris,
        // The f64 vertex and normal lists live only while parsing.
        parse_extra: verts * CORE_BYTES_PER_OBJ_VERTEX
            + normals * CORE_BYTES_PER_OBJ_NORMAL
            + obj::OBJ_RECORD_BYTES * grown(4, groups + 1, obj::OBJ_RECORD_BYTES)
            + (groups - empty) * CORE_BYTES_PER_OBJ_GROUP
            + empty * CORE_BYTES_PER_EMPTY_OBJ_GROUP
            + mats * CORE_BYTES_PER_OBJ_MATERIAL
            + names * CORE_NAME_COPIES
            + layer_names * CORE_LAYER_NAME_COPIES,
        copied,
        smooth,
        split,
        points_cap: verts,
        sample,
        edge_positions: verts,
    };
    Ok(Estimate { triangles: tris, bytes: text + peak_bytes(&shape) })
}

/// Points and edges of an STL in `SAMPLE_WINDOWS` windows of `SAMPLE_WINDOW`
/// neighbouring facets spread over the file (all of it when it is smaller).
/// STL has no shared vertices: a corner is a point by its coordinates (the
/// four bytes of each, or the text after `vertex`: exporters write a point
/// the same way each time).
pub fn stl_sample(bytes: &[u8], binary: bool) -> Sample {
    let mut s = Sample::default();
    if binary {
        let n = (bytes.len().saturating_sub(84)) / 50;
        let n = n.min(u32::from_le_bytes([bytes[80], bytes[81], bytes[82], bytes[83]]) as usize);
        let mut w: Window<[u8; 12]> = Window::new();
        let mut from = 0usize;
        for k in 0..SAMPLE_WINDOWS {
            let first = (n.saturating_sub(SAMPLE_WINDOW) * k / (SAMPLE_WINDOWS - 1)).max(from);
            let last = (first + SAMPLE_WINDOW).min(n);
            for t in first..last {
                let mut c = [0u32; 3];
                for (j, id) in c.iter_mut().enumerate() {
                    let o = 84 + t * 50 + 12 + 12 * j;
                    let mut p = [0u8; 12];
                    p.copy_from_slice(&bytes[o..o + 12]);
                    *id = w.id(p);
                }
                w.tri(c[0], c[1], c[2]);
            }
            w.close(&mut s);
            from = last;
        }
    } else {
        // ASCII: three `vertex` lines per facet, windows starting at spread byte offsets.
        let step = bytes.len() / SAMPLE_WINDOWS;
        let mut w: Window<&[u8]> = Window::new();
        let mut from = 0usize;
        for k in 0..SAMPLE_WINDOWS {
            let start = (k * step).max(from);
            if start >= bytes.len() {
                break;
            }
            let mut c = [0u32; 3];
            let (mut j, mut end) = (0usize, start);
            // Lines after the first (cut) one; `end` follows where the window stops.
            let mut lines = bytes[start..].split(|&b| b == b'\n');
            if let Some(cut) = lines.next() {
                end += cut.len() + 1;
            }
            for line in lines {
                end += line.len() + 1;
                if let Some(rest) = line.trim_ascii().strip_prefix(b"vertex") {
                    c[j] = w.id(rest.trim_ascii());
                    j += 1;
                    if j == 3 {
                        w.tri(c[0], c[1], c[2]);
                        j = 0;
                        if w.tris >= SAMPLE_WINDOW as u64 {
                            break;
                        }
                    }
                }
            }
            w.close(&mut s);
            from = end.min(bytes.len());
        }
    }
    s
}

/// What reading a companion adds to the heap beyond its own bytes: an .mtl
/// is decoded and parsed (decoded text, map entries); other companions are
/// only hashed, which holds nothing. Every .mtl is counted (the one the OBJ
/// names is found only later), so this is an upper bound.
pub fn estimate_companion(name: &str, bytes: &[u8]) -> u64 {
    if !name.to_lowercase().ends_with(".mtl") {
        return 0;
    }
    let newmtl = bytes.split(|&b| b == b'\n').filter(|l| {
        let t = String::from_utf8_lossy(l);
        crate::jsnum::trim_start(&t).starts_with("newmtl")
    }).count() as u64;
    decoded_len(bytes) + newmtl * CORE_BYTES_PER_MTL_MATERIAL
}

/// Counts what the file holds without parsing it.
pub fn estimate(format: &str, bytes: &[u8]) -> Estimate {
    estimate_with(format, bytes, true, None).unwrap_or_default()
}

/// `estimate` with cancel checks (a 1.5 GB scan takes seconds).
pub fn estimate_with(format: &str, bytes: &[u8], in_heap: bool, progress: Option<&Progress>) -> Result<Estimate, ImportFail> {
    let len = bytes.len() as u64;
    let heap = if in_heap { len } else { 0 };
    match format {
        "obj" => estimate_obj(bytes, in_heap, progress),
        _ => {
            let binary = stl::is_binary_stl(bytes);
            let tris = if binary {
                // The facet count, but never more facets than the file holds (a short file falls back).
                (u32::from_le_bytes([bytes[80], bytes[81], bytes[82], bytes[83]]) as u64).min((len - 84) / 50)
            } else {
                // ASCII: three `vertex` lines per facet (f64 xyz each while reading).
                let n = bytes.windows(6).filter(|w| w == b"vertex").count() as u64;
                n / 3 + 1
            };
            // ASCII text is decoded into a copy when it is not valid UTF-8, and its corners are
            // read as f64 (72 B a triangle, growing by an eighth) before the f32 parts (36 B, no
            // normals) are made: 45 B a triangle over the parts. One object: one layer, split.
            let ascii = if binary {
                0
            } else {
                let copy = if std::str::from_utf8(bytes).is_ok() { 0 } else { decoded_len(bytes) };
                copy + 45 * tris
            };
            let shape = Shape {
                tris,
                parse_extra: ascii,
                copied: 0,
                smooth: false,
                split: tris,
                points_cap: 3 * tris,
                sample: stl_sample(bytes, binary),
                edge_positions: 3 * tris,
            };
            Ok(Estimate { triangles: tris, bytes: heap + peak_bytes(&shape) })
        }
    }
}

/// Gigabytes for a message, rounded up to a tenth: a model that needs 26 MB
/// reads "0.1 GB", never "0.0 GB".
fn gb_up(bytes: u64) -> String {
    format!("{:.1}", (bytes as f64 / (1u64 << 30) as f64 * 10.0).ceil() / 10.0)
}

/// Gigabytes for a message, rounded down to a tenth (memory said to be free is never overstated).
fn gb_down(bytes: u64) -> String {
    format!("{:.1}", (bytes as f64 / (1u64 << 30) as f64 * 10.0).floor() / 10.0)
}

/// Millions of triangles for a message, at least 0.1.
fn mtris(e: &Estimate) -> String {
    let m = (e.triangles as f64 / 1e5).round() / 10.0;
    if m >= 0.1 { format!("{m}") } else { "0.1".into() }
}

/// The `tooBigMemory` error with the model's size for the message.
fn too_big(e: &Estimate) -> ImportFail {
    ImportFail::out_of_memory().with("mtris", mtris(e)).with("gb", gb_up(e.bytes))
}

/// The `needsMemoryOk` answer: the model fits under the hard cap but not the
/// comfortable budget, so the page asks the user ("Open anyway") and imports
/// again with `open_anyway`. `gb`: the estimate (rounded up); `freeGb`: the
/// memory available now as the core reads it (rounded down).
fn needs_ok(e: &Estimate, b: &Budget) -> ImportFail {
    ImportFail::new("needsMemoryOk").with("mtris", mtris(e)).with("gb", gb_up(e.bytes)).with("freeGb", gb_down(b.available))
}

/// What an import may use. Up to `comfortable` (mem::import_budget) it runs
/// without asking. Above that and up to `hard` (mem::hard_cap_from) it
/// answers `needsMemoryOk` unless `open_anyway` (the user chose "Open
/// anyway"), and then runs with `hard` as its run-time cap. Above `hard` it
/// answers `tooBigMemory`. The page only says yes or no: the core works out
/// both figures itself.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Budget {
    pub comfortable: u64,
    pub hard: u64,
    /// Memory available now (for the question's "free now").
    pub available: u64,
    pub open_anyway: bool,
}

impl Budget {
    /// One fixed budget: nothing to ask, above it `tooBigMemory` (tests, a caller's lower budget).
    pub fn fixed(bytes: u64) -> Self {
        Budget { comfortable: bytes, hard: bytes, available: bytes, open_anyway: false }
    }
    /// This machine's budgets now (mem::import_budgets).
    pub fn system(open_anyway: bool) -> Self {
        let b = crate::mem::import_budgets();
        Budget { comfortable: b.comfortable, hard: b.hard, available: b.available, open_anyway }
    }
    /// The run-time heap cap.
    pub fn cap(&self) -> u64 {
        if self.open_anyway { self.hard } else { self.comfortable }
    }
}

/// ParseOptions keys the native importer knows (only IFC uses any today).
const KNOWN_OPTIONS: &[&str] = &["ifcIncludeServices"];

/// The report fields the readers fill in (the rest are set by finish_parse).
#[derive(Default)]
pub struct Report {
    pub objects: u64,
    pub skipped_no_mesh: u64,
    pub skipped_other: u64,
    pub warnings: Vec<String>,
}

fn hex(d: &[u8]) -> String {
    d.iter().map(|b| format!("{b:02x}")).collect()
}

/// hash.ts sha256Hex.
pub fn sha256_hex(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}

/// sha256_hex in 64 MB steps with a cancel check between them (re-review N-a: 4 s at 1.5 GB).
pub fn sha256_hex_cancellable(bytes: &[u8], progress: &Progress) -> Result<String, ImportFail> {
    let mut h = Sha256::new();
    for c in bytes.chunks(64 << 20) {
        if progress.cancelled() {
            return Err(ImportFail::aborted());
        }
        h.update(c);
    }
    Ok(hex(&h.finalize()))
}

/// hash.ts combinedSha256 (names sorted as JS sorts strings: by UTF-16 code units).
pub fn combined_sha256(main_name: &str, main_sha: &str, companions: &[(String, &[u8])]) -> Option<String> {
    if companions.is_empty() {
        return None;
    }
    let mut names: Vec<&(String, &[u8])> = companions.iter().collect();
    names.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
    let mut text = format!("{main_name}\t{main_sha}\n");
    for (n, b) in names {
        text.push_str(&format!("{n}\t{}\n", sha256_hex(b)));
    }
    Some(sha256_hex(text.as_bytes()))
}

/// TextDecoder("utf-8").decode: lossy (U+FFFD per invalid sequence, as
/// String::from_utf8_lossy), BOM dropped; the buffer reserved fallibly with
/// its exact final size (re-review S-4: invalid text grows up to 3x).
fn decode(bytes: &[u8]) -> Result<String, crate::mem::OutOfMemory> {
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    let mut out = String::new();
    out.try_reserve_exact(decoded_len(bytes) as usize).map_err(|_| crate::mem::OutOfMemory)?;
    for chunk in bytes.utf8_chunks() {
        out.push_str(chunk.valid());
        if !chunk.invalid().is_empty() {
            out.push('\u{FFFD}');
        }
    }
    Ok(out)
}

/// Everything the import produces before encoding.
pub struct Imported {
    pub report: Map<String, Value>,
    pub layers: Vec<Layer>,
    /// Seconds per stage (hash, parse, merge, split, bvh), for the perf tests.
    pub timings: Vec<(&'static str, f64)>,
}

/// parse.ts parseModel + finishParse + split.ts prepareLayers, for OBJ and
/// STL, within `budget` bytes of peak memory (mem::import_budget).
pub fn import(name: &str, bytes: &[u8], companions: &[(String, &[u8])], options: Value, progress: &Progress) -> Result<Imported, ImportFail> {
    import_budgeted(name, bytes, companions, options, progress, Budget::system(false))
}

/// `import` with one fixed memory budget (tests).
pub fn import_within(name: &str, bytes: &[u8], companions: &[(String, &[u8])], options: Value, progress: &Progress, budget: u64) -> Result<Imported, ImportFail> {
    import_budgeted(name, bytes, companions, options, progress, Budget::fixed(budget))
}

/// `import` with explicit budgets.
pub fn import_budgeted(name: &str, bytes: &[u8], companions: &[(String, &[u8])], options: Value, progress: &Progress, budget: Budget) -> Result<Imported, ImportFail> {
    import_ext(name, bytes, None, true, companions, options, progress, budget)
}

/// Import of a file mapped from the private model cache (task 2): its bytes are not on the heap
/// and its SHA-256 was computed while copying it there.
pub fn import_mapped(name: &str, bytes: &[u8], sha256: &str, companions: &[(String, &[u8])], options: Value, progress: &Progress, budget: Budget) -> Result<Imported, ImportFail> {
    import_ext(name, bytes, Some(sha256), false, companions, options, progress, budget)
}

#[allow(clippy::too_many_arguments)]
fn import_ext(name: &str, bytes: &[u8], known_sha: Option<&str>, in_heap: bool, companions: &[(String, &[u8])], options: Value, progress: &Progress, budget: Budget) -> Result<Imported, ImportFail> {
    let mut est = Estimate::default();
    // The safety net: whatever the estimate said, the job stops near its cap (Progress::cancelled).
    // The cap covers a file on the heap too (the estimate counts it), and that file is already
    // in the heap count the cap starts from: it is not allowed twice. Nor are companions that came
    // in the request (review N3 of M2.8).
    let cap = budget.cap();
    let held = bytes.len() as u64 + companions.iter().map(|(_, b)| b.len() as u64).sum::<u64>();
    progress.set_memory_budget(if in_heap { cap.saturating_sub(held) } else { cap });
    import_inner(name, bytes, known_sha, in_heap, companions, options, progress, &budget, &mut est).map_err(|e| {
        let over = progress.over_memory();
        if e.code == "tooBigMemory" || (e.code == "aborted" && over) {
            // A job stopped at run time needed more than its cap, whatever the estimate said:
            // the message's "{gb}" is never below the cap it ran out of (review N-f).
            est.bytes = est.bytes.max(cap);
            // Stopped by the heap check under the comfortable budget: the user may still choose
            // to go up to the hard cap (a failed reservation is a real shortage: no question).
            if over && !budget.open_anyway && est.bytes < budget.hard {
                needs_ok(&est, &budget)
            } else {
                too_big(&est)
            }
        } else {
            e
        }
    })
}

#[allow(clippy::too_many_arguments)]
fn import_inner(name: &str, bytes: &[u8], known_sha: Option<&str>, in_heap: bool, companions: &[(String, &[u8])], options: Value, progress: &Progress, budget: &Budget, est: &mut Estimate) -> Result<Imported, ImportFail> {
    if bytes.is_empty() {
        return Err(ImportFail::new("empty"));
    }
    let limit = if in_heap { MAX_FILE_BYTES } else { MAX_MAPPED_FILE_BYTES };
    if bytes.len() as u64 > limit {
        return Err(ImportFail::new("tooBig").with("gb", format!("{:.1}", limit as f64 / (1u64 << 30) as f64)));
    }
    let ext = name.rsplit('.').next().unwrap_or("").to_lowercase();
    let format = match ext.as_str() {
        "obj" => "obj",
        "stl" => "stl",
        _ => return Err(ImportFail::fallback("format not handled by the native importer")),
    };
    // An option the core does not know might change OBJ/STL reading one day (review N6).
    if let Some(o) = options.as_object() {
        if let Some(k) = o.keys().find(|k| !KNOWN_OPTIONS.contains(&k.as_str())) {
            return Err(ImportFail::fallback(&format!("unknown parse option {k}")));
        }
    }
    *est = estimate_with(format, bytes, in_heap, Some(progress))?;
    // Companions: what is really held (review NB1): the bytes themselves when they came in the
    // request (in the heap; a mapped cache file is not), plus an .mtl's decoded text and materials.
    est.bytes += companions.iter().map(|(n, b)| if in_heap { b.len() as u64 } else { 0 } + estimate_companion(n, b)).sum::<u64>();
    // NOOR_CORE_MEMTRACE=1: heap high-water mark per stage on stderr (perf work, docs/native-core.md).
    let trace = std::env::var_os("NOOR_CORE_MEMTRACE").is_some();
    if trace {
        eprintln!("memtrace estimate: {} MiB for {} triangles, budget {} MiB, hard cap {} MiB", est.bytes >> 20, est.triangles, budget.comfortable >> 20, budget.hard >> 20);
    }
    if est.bytes > budget.hard {
        return Err(ImportFail::out_of_memory());
    }
    if est.bytes > budget.comfortable && !budget.open_anyway {
        return Err(needs_ok(est, budget));
    }
    let default_up = if format == "obj" { "y" } else { "z" };
    let mut timings = Vec::new();
    let mut t0 = std::time::Instant::now();
    if trace {
        crate::mem::track_peak(true);
    }
    let mut lap = |label: &'static str| {
        timings.push((label, t0.elapsed().as_secs_f64()));
        if trace {
            eprintln!("memtrace {label}: {:.2} s, peak {} MiB, live {} MiB", t0.elapsed().as_secs_f64(), crate::mem::peak_bytes() >> 20, crate::mem::live_bytes() >> 20);
            crate::mem::reset_peak();
        }
        t0 = std::time::Instant::now();
    };
    progress.stage("read", 0);
    let sha = match known_sha {
        Some(s) => s.to_string(),
        None => sha256_hex_cancellable(bytes, progress)?,
    };
    let combined = combined_sha256(name, &sha, companions);
    let mut report = Report::default();
    let mut collector = Collector::new();
    lap("hash");
    progress.stage("parse", 0);
    let pre = if format == "obj" {
        // Read straight from the bytes (task 2: no decoded, rewritten or normalised copy of the text).
        let body = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
        let scan = obj::scan_obj(body, progress)?;
        if !scan.non_empty {
            return Err(ImportFail::new("empty"));
        }
        // Only the companion that holds the materials is decoded.
        let names: Vec<&str> = companions.iter().map(|(n, _)| n.as_str()).collect();
        let mtl = match obj::mtl_index(scan.mtllib.as_deref(), &names) {
            Some(i) => Some(decode(companions[i].1)?),
            None => None,
        };
        obj::read_obj_bytes(body, &scan, &mut collector, &mut report, mtl.as_deref(), progress)?
    } else {
        stl::read_stl(bytes, name, &mut collector, &mut report)?
    };
    if progress.cancelled() {
        return Err(ImportFail::aborted());
    }
    lap("parse");
    // Flat-shaded layers keep one normal per triangle through split and BVH (M2.8).
    let out = collector.finish_compact(progress)?;
    lap("merge");
    if out.triangles == 0 {
        if report.skipped_no_mesh > 0 {
            return Err(ImportFail::new("noMesh").with("n", report.skipped_no_mesh));
        }
        return Err(ImportFail::new("noGeometry").with("other", report.skipped_other));
    }
    let (up, ambiguous, by_size) = units::detect_up_axis(out.axis_area, default_up, out.size);
    if by_size {
        report.warnings.push("axisBySize".into());
    } else if ambiguous {
        report.warnings.push("axisAmbiguous".into());
    }
    let unit = units::guess_units(out.size, up, out.feature);
    let mut layers = out.layers;
    for l in layers.iter_mut() {
        if l.name.is_empty() {
            l.name = "default".into();
        }
    }
    let mut roles = Map::new();
    let mut tri = Map::new();
    for l in &layers {
        roles.insert(l.name.clone(), json!(default_role(&l.name)));
        tri.insert(l.name.clone(), json!(l.index.len() / 3));
    }

    // split.ts prepareLayers: one-object layers split into pieces, then picking BVHs.
    let mut flipped = 0usize;
    for l in layers.iter_mut() {
        if progress.cancelled() {
            return Err(ImportFail::aborted());
        }
        let n = l.index.len() / 3;
        if l.objects.len() <= 1 && n > 1 {
            progress.stage("split", 1000);
            if let Some(r) = split::split_into_pieces(&l.position, &l.index, &l.groups, Some(progress))? {
                l.index = r.index;
                l.groups = r.groups;
                if r.starts.len() > 1 {
                    l.objects = Vec::new();
                    l.parts = Some((r.starts, r.counts));
                }
                flipped += r.flipped;
            }
        }
        l.pieces = true;
    }
    // split.ts prepareLayers: closed solids and open objects for the report (review IMP-13).
    let shell_report = shells::shell_counts(&layers);
    lap("split");
    let total: usize = layers.iter().map(|l| l.index.len() / 3).sum();
    progress.stage("bvh", total as u64);
    let mut done = 0u64;
    for l in layers.iter_mut() {
        if progress.cancelled() {
            return Err(ImportFail::aborted());
        }
        let b = crate::pool().install(|| bvh::try_build(&Triangles { pos: &l.position, index: Some(&l.index) }, BuildOptions::default(), Some(progress))).map_err(|e| match e {
            bvh::BuildError::Cancelled => ImportFail::aborted(),
            bvh::BuildError::OutOfMemory => ImportFail::out_of_memory(),
            bvh::BuildError::LeafOverflow => ImportFail::stacked_faces(),
        })?;
        l.bvh = Some((b.nodes, b.order));
        done += (l.index.len() / 3) as u64;
        progress.set_done(done);
    }

    for l in layers.iter_mut() {
        l.expand_normals()?;
    }
    lap("bvh");
    let num = |x: f64| serde_json::Number::from_f64(x).map(Value::Number).unwrap_or(Value::Null);
    let mut r = Map::new();
    r.insert("fileName".into(), json!(name));
    r.insert("sha256".into(), json!(sha));
    if let Some(c) = combined {
        r.insert("sha256Combined".into(), json!(c));
        let mut names: Vec<&String> = companions.iter().map(|(n, _)| n).collect();
        names.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
        r.insert("companionFiles".into(), json!(names));
    }
    r.insert("format".into(), json!(format));
    r.insert("units".into(), json!(unit));
    r.insert("unitsGuessed".into(), json!(true));
    r.insert("upAxis".into(), json!(up));
    r.insert("upAxisGuessed".into(), json!(true));
    r.insert("triangles".into(), json!(out.triangles));
    r.insert("objects".into(), json!(report.objects));
    r.insert("layers".into(), json!(layers.iter().map(|l| l.name.clone()).collect::<Vec<_>>()));
    r.insert("layerRoles".into(), Value::Object(roles));
    r.insert("layerTriangles".into(), Value::Object(tri));
    r.insert("size".into(), json!([0, 0, 0]));
    r.insert("skippedNoMesh".into(), json!(report.skipped_no_mesh));
    r.insert("skippedOther".into(), json!(report.skipped_other));
    r.insert("shift".into(), json!([0, 0, 0]));
    r.insert("sourceOrigin".into(), json!([num(pre[0] + out.origin[0]), num(pre[1] + out.origin[1]), num(pre[2] + out.origin[2])]));
    r.insert("degenerateRemoved".into(), json!(out.degenerate));
    if out.non_finite > 0 {
        r.insert("nonFiniteRemoved".into(), json!(out.non_finite));
    }
    if flipped > 0 {
        r.insert("normalsFixed".into(), json!(flipped));
    }
    r.insert("options".into(), if options.is_object() { options } else { json!({}) });
    r.insert("edgesOff".into(), json!(out.edges_off));
    if let Some(sh) = shell_report {
        r.insert("shells".into(), sh);
    }
    r.insert("warnings".into(), json!(report.warnings));
    Ok(Imported { report: r, layers, timings })
}

/// Material as JSON; NaN numbers (possible from a broken .mtl) go as the string "NaN".
fn material_json(m: &types::SourceMaterial) -> Value {
    let num = |x: f64| serde_json::Number::from_f64(x).map(Value::Number).unwrap_or_else(|| json!(if x.is_nan() { "NaN" } else if x > 0.0 { "Infinity" } else { "-Infinity" }));
    let mut o = Map::new();
    if let Some(n) = &m.name {
        o.insert("name".into(), json!(n));
    }
    o.insert("color".into(), json!(m.color));
    o.insert("opacity".into(), num(m.opacity));
    if let Some(v) = m.roughness {
        o.insert("roughness".into(), num(v));
    }
    if let Some(v) = m.metalness {
        o.insert("metalness".into(), num(v));
    }
    if let Some(g) = m.glass {
        o.insert("glass".into(), json!(g));
    }
    Value::Object(o)
}

/// Encodes an import result as NCB1 (see the module comment). The layers'
/// arrays move into the container as they are: nothing is copied here, and a
/// result kept for the page to read in pieces exists once (2 GB work, step 3).
pub fn encode(imp: Imported, seconds: f64) -> Container {
    encode_with(imp, seconds, None)
}

/// `encode` with an extra meta field (`cache`: the model cache entries of a path import).
pub fn encode_with(mut imp: Imported, seconds: f64, cache: Option<Value>) -> Container {
    let mut w = Writer::new(Value::Null);
    let mut layers = Vec::new();
    let timings = std::mem::take(&mut imp.timings);
    for (i, l) in imp.layers.into_iter().enumerate() {
        // A flat layer holds one normal per triangle until expand_normals (after the BVH).
        debug_assert!(!l.flat_normals, "layer {i}: normals not expanded before encoding");
        let p = format!("l{i}.");
        let mut lm = Map::new();
        lm.insert("name".into(), json!(l.name));
        lm.insert("groups".into(), json!(l.groups.iter().map(|g| json!({"start": g.start, "count": g.count, "materialIndex": g.material_index})).collect::<Vec<_>>()));
        lm.insert("materials".into(), Value::Array(l.materials.iter().map(material_json).collect()));
        // Split pieces (id "part<i>", no name) go as two arrays; source objects as JSON.
        let parts = l.parts.is_some() || (l.objects.len() > 1 && l.objects.iter().enumerate().all(|(k, o)| o.name.is_empty() && o.id == format!("part{k}")));
        let has_edges = l.edges.is_some();
        w.f32s_owned(&format!("{p}position"), l.position);
        w.f32s_owned(&format!("{p}normal"), l.normal);
        w.u32s_owned(&format!("{p}index"), l.index);
        if let Some(e) = l.edges {
            w.f32s_owned(&format!("{p}edges"), e);
        }
        if let Some((nodes, order)) = l.bvh {
            w.u32s_owned(&format!("{p}bvh"), nodes);
            w.u32s_owned(&format!("{p}order"), order);
        }
        if parts {
            let (s, c): (Vec<u32>, Vec<u32>) = match l.parts {
                Some(sc) => sc,
                None => (l.objects.iter().map(|o| o.start).collect(), l.objects.iter().map(|o| o.count).collect()),
            };
            lm.insert("parts".into(), json!(s.len()));
            w.u32s_owned(&format!("{p}partStart"), s);
            w.u32s_owned(&format!("{p}partCount"), c);
        } else {
            lm.insert("objects".into(), json!(l.objects.iter().map(|o| json!({"id": o.id, "name": o.name, "start": o.start, "count": o.count})).collect::<Vec<_>>()));
        }
        lm.insert("edges".into(), json!(has_edges));
        lm.insert("pieces".into(), json!(l.pieces));
        layers.push(Value::Object(lm));
    }
    let mut meta = json!({ "report": Value::Object(imp.report), "layers": layers, "seconds": seconds, "timings": timings.iter().map(|(k, v)| json!([k, v])).collect::<Vec<_>>() });
    if let Some(c) = cache {
        meta["cache"] = c;
    }
    w.set_meta(meta);
    w.into_container()
}

/// The companions as the TS importer sees them (importer.ts builds a
/// `Record<string, ...>` by name): one entry per name, at the place of its
/// first file and with the bytes of its last; integer-like names first, in
/// ascending order (ECMAScript own-key order). Decides the .mtl found, the
/// combined hash and the names reported.
pub fn as_record<B>(list: Vec<(String, B)>) -> Vec<(String, B)> {
    let mut out: Vec<(String, B)> = Vec::with_capacity(list.len());
    for (n, b) in list {
        match out.iter_mut().find(|(m, _)| *m == n) {
            Some(e) => e.1 = b,
            None => out.push((n, b)),
        }
    }
    // ECMAScript array index: "0" or no leading zero, at most 2^32 - 2.
    let index = |s: &str| -> Option<u64> {
        if s.is_empty() || s.len() > 10 || !s.bytes().all(|c| c.is_ascii_digit()) || (s.len() > 1 && s.starts_with('0')) {
            return None;
        }
        s.parse::<u64>().ok().filter(|&v| v < u32::MAX as u64)
    };
    // Stable: string keys keep their insertion order.
    out.sort_by_key(|(n, _)| match index(n) {
        Some(v) => (0, v),
        None => (1, 0),
    });
    out
}

/// Import job (ops.rs "import").
pub fn run(r: &Reader, progress: &Progress) -> Result<Container, String> {
    let name = r.meta.get("name").and_then(|v| v.as_str()).ok_or("import: meta.name missing")?.to_string();
    let bytes = r.u8_slice("file")?.ok_or("import: array file missing")?;
    let names: Vec<String> = r.meta.get("companions").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
    // Borrowed from the request: no copy of the companions (re-review S-4).
    let mut companions: Vec<(String, &[u8])> = Vec::new();
    for (i, n) in names.into_iter().enumerate() {
        let b = r.u8_slice(&format!("companion{i}"))?.ok_or_else(|| format!("import: array companion{i} missing"))?;
        companions.push((n, b));
    }
    check_companions(companions.iter().map(|(_, b)| b.len() as u64)).map_err(|e| e.to_json())?;
    let companions = as_record(companions);
    let options = r.meta.get("options").cloned().unwrap_or(json!({}));
    let t0 = std::time::Instant::now();
    // "Open anyway": the user agreed to go past the comfortable budget, up to the hard cap the
    // core works out itself. A caller may lower the budget (tests), never raise it: one fixed budget.
    let open_anyway = r.meta.get("openAnyway").and_then(|v| v.as_bool()) == Some(true);
    let system = Budget::system(open_anyway);
    let budget = r.meta.get("memoryBudget").and_then(|v| v.as_u64()).map_or(system, |b| Budget::fixed(b.min(system.comfortable)));
    match import_budgeted(&name, bytes, &companions, options, progress, budget) {
        Ok(imp) => Ok(encode(imp, t0.elapsed().as_secs_f64())),
        Err(e) => Err(e.to_json()),
    }
}

/// The largest companion read from disk (an .mtl or a texture list; never the model).
pub const MAX_COMPANION_BYTES: u64 = 256 << 20;
/// Most companions opened with one model (an import, or a project file's
/// companions/ entries).
pub const MAX_COMPANIONS: usize = 32;
/// Most bytes of all companions together (review NB1). Only an OBJ's .mtl is
/// ever read; other companions (textures, a glTF's .bin) are kept only so a
/// saved project holds the files that were opened. One companion at its own
/// limit fits, or many small ones; 32 at 256 MB each (8 GiB, unpacked from an
/// 8 MB project file) do not. So one import or project open copies at most
/// the model plus 256 MB into the model cache.
pub const MAX_COMPANION_TOTAL: u64 = 256 << 20;

/// Refuses a companion list over MAX_COMPANIONS or MAX_COMPANION_TOTAL, from
/// the sizes alone: called before anything is read or copied.
pub fn check_companions(sizes: impl IntoIterator<Item = u64>) -> Result<(), ImportFail> {
    let (mut n, mut total) = (0usize, 0u64);
    for s in sizes {
        n += 1;
        total = total.saturating_add(s);
    }
    if n > MAX_COMPANIONS || total > MAX_COMPANION_TOTAL {
        return Err(ImportFail::new("companionsTooBig").with("mb", MAX_COMPANION_TOTAL >> 20).with("n", MAX_COMPANIONS as u64));
    }
    Ok(())
}

/// Import of a model file on disk (task 2): the model and its companions are
/// copied into the private cache (hashed on the way) and the model is read
/// through a map of its copy. The answer's meta carries `cache`: the cache
/// entries `{model: {sha256, size, file}, companions: [{name, sha256, size, file}]}`
/// that saving uses instead of the page holding the file.
pub fn run_path(model: &std::path::Path, name: &str, companions: &[(String, std::path::PathBuf)], options: Value, cache_dir: &std::path::Path, progress: &Progress) -> Result<Container, String> {
    run_path_with(model, name, companions, options, cache_dir, progress, false)
}

/// `run_path`, with `open_anyway` when the user agreed to use more than the comfortable memory
/// budget after a `needsMemoryOk` answer (see `Budget`).
pub fn run_path_with(model: &std::path::Path, name: &str, companions: &[(String, std::path::PathBuf)], options: Value, cache_dir: &std::path::Path, progress: &Progress, open_anyway: bool) -> Result<Container, String> {
    use crate::modelfile::{copy_into_cache, CopyError, Mapped};
    let fail = |e: String| if progress.cancelled() { ImportFail::aborted().to_json() } else { ImportFail::new("badFile").with("detail", e).to_json() };
    let copy_fail = |e: CopyError| match e {
        CopyError::Cancelled => ImportFail::aborted().to_json(),
        CopyError::DiskFull { needed } => ImportFail::new("diskFull").with("gb", gb_up(needed)).to_json(),
        CopyError::Io(e) => fail(e),
    };
    let t0 = std::time::Instant::now();
    // The size limits before the copy, so files that will be refused are not copied first.
    let size = std::fs::metadata(model).map_err(|e| fail(e.to_string()))?.len();
    if size > MAX_MAPPED_FILE_BYTES {
        return Err(ImportFail::new("tooBig").with("gb", format!("{:.1}", MAX_MAPPED_FILE_BYTES as f64 / (1u64 << 30) as f64)).to_json());
    }
    let mut comp_sizes = Vec::with_capacity(companions.len());
    for (_, p) in companions {
        let size = std::fs::metadata(p).map_err(|e| fail(e.to_string()))?.len();
        if size > MAX_COMPANION_BYTES {
            return Err(ImportFail::new("tooBig").with("gb", "0.25").to_json());
        }
        comp_sizes.push(size);
    }
    check_companions(comp_sizes).map_err(|e| e.to_json())?;
    // A model already in the cache (a project's unpacked model, a re-import) is used where it is:
    // cache files are named by the hash they were checked against when written (review S4).
    let in_cache = |p: &std::path::Path| if p.parent() == Some(cache_dir) { crate::modelfile::Cached::existing(p) } else { None };
    let cached = match in_cache(model) {
        Some(c) => c,
        None => copy_into_cache(model, cache_dir, progress).map_err(copy_fail)?,
    };
    // Companions are read through maps of their cache copies, as the model is: none is copied
    // onto the heap (review NB1); only an .mtl the OBJ uses is decoded.
    let mut comps: Vec<(String, Mapped)> = Vec::new();
    let mut comp_meta = Vec::new();
    for (n, p) in companions {
        let c = match in_cache(p) {
            Some(c) => c,
            None => copy_into_cache(p, cache_dir, progress).map_err(copy_fail)?,
        };
        comp_meta.push(json!({ "name": n, "sha256": c.sha256, "size": c.size, "file": c.path.file_name().and_then(|f| f.to_str()).unwrap_or("") }));
        comps.push((n.clone(), Mapped::open(&c.path).map_err(fail)?));
    }
    // Again with the sizes copied (a file that grew since it was measured).
    check_companions(comps.iter().map(|(_, m)| m.bytes().len() as u64)).map_err(|e| e.to_json())?;
    let comps = as_record(comps);
    let borrowed: Vec<(String, &[u8])> = comps.iter().map(|(n, m)| (n.clone(), m.bytes())).collect();
    let map = Mapped::open(&cached.path).map_err(fail)?;
    let cache = json!({
        "model": { "sha256": cached.sha256, "size": cached.size, "file": cached.path.file_name().and_then(|f| f.to_str()).unwrap_or("") },
        "companions": comp_meta,
    });
    match import_mapped(name, map.bytes(), &cached.sha256, &borrowed, options, progress, Budget::system(open_anyway)) {
        Ok(imp) => Ok(encode_with(imp, t0.elapsed().as_secs_f64(), Some(cache))),
        // The cache copies are made: "Open anyway" imports them again by name ({cached, name})
        // instead of copying and hashing the user's file a second time.
        Err(e) if e.code == "needsMemoryOk" => Err(e.with("cache", cache).to_json()),
        Err(e) => Err(e.to_json()),
    }
}

/// Copies files into the model cache (hashed on the way) without importing
/// them: models the page parses itself (IFC, 3DM, glTF, ...), so a project
/// saves them from the cache like an OBJ (review S7). `files`: the model, then
/// its companions (held to the companion limits before anything is copied).
/// A file already in the cache is used where it is. Answer meta `files`:
/// [{sha256, size, file}] in the order given. A copy made before a failure is
/// left for pruning.
pub fn cache_files(files: &[std::path::PathBuf], cache_dir: &std::path::Path, progress: &Progress) -> Result<Container, String> {
    use crate::modelfile::{copy_into_cache, Cached, CopyError};
    let mut sizes = Vec::with_capacity(files.len());
    for f in files.iter().skip(1) {
        let size = std::fs::metadata(f).map_err(|e| ImportFail::new("badFile").with("detail", e.to_string()).to_json())?.len();
        if size > MAX_COMPANION_BYTES {
            return Err(ImportFail::new("tooBig").with("gb", "0.25").to_json());
        }
        sizes.push(size);
    }
    check_companions(sizes).map_err(|e| e.to_json())?;
    let mut out = Vec::with_capacity(files.len());
    for f in files {
        let c = match if f.parent() == Some(cache_dir) { Cached::existing(f) } else { None } {
            Some(c) => c,
            None => copy_into_cache(f, cache_dir, progress).map_err(|e| match e {
                CopyError::Cancelled => ImportFail::aborted().to_json(),
                CopyError::DiskFull { needed } => ImportFail::new("diskFull").with("gb", gb_up(needed)).to_json(),
                CopyError::Io(_) if progress.cancelled() => ImportFail::aborted().to_json(),
                CopyError::Io(e) => ImportFail::new("badFile").with("detail", e).to_json(),
            })?,
        };
        out.push(json!({ "sha256": c.sha256, "size": c.size, "file": c.path.file_name().and_then(|f| f.to_str()).unwrap_or("") }));
    }
    Ok(Writer::new(json!({ "files": out })).into_container())
}

#[cfg(test)]
mod cache_tests {
    use crate::progress::Progress;

    /// Review S4: importing a file that is already in the model cache (a
    /// project's unpacked model) neither copies nor re-hashes it.
    #[test]
    fn a_model_in_the_cache_is_imported_where_it_is() {
        let d = std::env::temp_dir().join(format!("noor-runpath-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let cache = d.join("cache");
        std::fs::create_dir_all(&cache).unwrap();
        let src = d.join("m.obj");
        std::fs::write(&src, b"o a\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n").unwrap();
        let c = crate::modelfile::copy_into_cache(&src, &cache, &Progress::new()).unwrap();
        let before = std::fs::metadata(&c.path).unwrap().modified().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        let out = super::run_path(&c.path, "m.obj", &[], serde_json::json!({}), &cache, &Progress::new()).unwrap();
        let meta = crate::wire::Reader::parse(&out.try_into_bytes().unwrap()).unwrap().meta;
        assert_eq!(meta["cache"]["model"]["sha256"], serde_json::json!(c.sha256));
        assert_eq!(std::fs::read_dir(&cache).unwrap().count(), 1, "no new file, no part file");
        assert!(std::fs::metadata(&c.path).unwrap().modified().unwrap() >= before);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn files_are_cached_without_import_and_a_cached_one_is_not_copied_again() {
        let d = std::env::temp_dir().join(format!("noor-cachefiles-{}", std::process::id()));
        let cache = d.join("cache");
        std::fs::create_dir_all(&d).unwrap();
        let src = d.join("house.ifc");
        std::fs::write(&src, b"ISO-10303-21;").unwrap();
        let read = |out: crate::wire::Container| crate::wire::Reader::parse(&out.try_into_bytes().unwrap()).unwrap().meta["files"].clone();
        let first = read(super::cache_files(std::slice::from_ref(&src), &cache, &Progress::new()).unwrap());
        let name = first[0]["file"].as_str().unwrap().to_string();
        assert!(name.ends_with(".ifc") && crate::modelfile::is_cache_name(&name));
        assert_eq!(first[0]["size"], serde_json::json!(13));
        let again = read(super::cache_files(&[cache.join(&name)], &cache, &Progress::new()).unwrap());
        assert_eq!(again, first);
        assert_eq!(std::fs::read_dir(&cache).unwrap().count(), 1);
        let p = Progress::new();
        p.cancel();
        let other = d.join("other.3dm");
        std::fs::write(&other, b"3D Geometry").unwrap();
        assert!(super::cache_files(&[other], &cache, &p).err().unwrap().contains("aborted"));
        let _ = std::fs::remove_dir_all(&d);
    }
}

#[cfg(test)]
mod budget_tests {
    use super::*;

    /// Over the comfortable budget but within the hard cap: needsMemoryOk with the estimate and
    /// the memory free now; with open_anyway it imports; over the hard cap: tooBigMemory.
    #[test]
    fn needs_memory_ok_then_open_anyway() {
        let mut obj = String::new();
        for i in 0..2000 {
            obj.push_str(&format!("v {i} 0 0\nv {i} 1 0\nv {i} 0 1\nf {} {} {}\n", 3 * i + 1, 3 * i + 2, 3 * i + 3));
        }
        let est = estimate("obj", obj.as_bytes()).bytes;
        // A hard cap far above the estimate: the heap check counts the whole process, and other
        // tests allocate in parallel.
        let b = Budget { comfortable: est / 2, hard: 1 << 40, available: 5 << 30, open_anyway: false };
        let run = |b: Budget| import_budgeted("m.obj", obj.as_bytes(), &[], json!({}), &Progress::new(), b);
        let e = run(b).err().expect("asks first");
        assert_eq!(e.code, "needsMemoryOk");
        assert_eq!(e.params["freeGb"], json!("5.0"));
        assert_eq!(e.params["gb"], json!(gb_up(est)));
        assert!(run(Budget { open_anyway: true, ..b }).is_ok());
        assert_eq!(run(Budget { hard: est / 2, ..b }).err().unwrap().code, "tooBigMemory");
        assert_eq!(run(Budget::fixed(est / 2)).err().unwrap().code, "tooBigMemory");
        assert!(run(Budget::fixed(1 << 40)).is_ok());
    }
}
