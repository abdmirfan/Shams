//! Live-link wire format (docs/live-link.md section 4): frames sent by the
//! Rhino / Revit plugins and the object records inside them. Pure parsing
//! and validation, no state and no I/O, so every rule is unit-tested here.
//!
//! Frame (little endian, every field 4-byte aligned):
//!
//! ```text
//! 0   "NLNK"           magic
//! 4   u16 version      1
//! 6   u16 kind         1 begin, 2 objects, 3 delete, 4 commit, 5 bye
//! 8   u32 jsonLength
//! 12  JSON (UTF-8), zero-padded to a multiple of 4
//! ..  payload          object records (kind 2 only), back to back
//! ```
//!
//! Object record (the same bytes go into the .noorlink snapshot unchanged):
//!
//! ```text
//! u32 recordLength           whole record, this field included; multiple of 4
//! u32 layer                  index into the session's layer table
//! u32 idLength, id bytes     UTF-8, padded to 4; "owner" or "owner#k"
//! u32 nameLength, name bytes UTF-8, padded to 4
//! f64 origin x, y, z         metres, Noor axes (x east, y north, z up)
//! u32 vertexCount
//! u32 triangleCount
//! u32 groupCount
//! groupCount x (u32 material, u32 triangles)   consecutive triangle runs
//! f32 x 3 x vertexCount      positions relative to origin, metres
//! u32 x 3 x triangleCount    indices, counter-clockwise seen from outside
//! ```

use serde::Deserialize;
use std::fmt;

pub const FRAME_MAGIC: &[u8; 4] = b"NLNK";
pub const SNAPSHOT_MAGIC: &[u8; 8] = b"NOORLINK";
pub const VERSION: u16 = 1;

/// Largest JSON part of a frame (a delete frame can list many ids).
pub const MAX_JSON: usize = 4 << 20;
/// Bytes in an id (Rhino GUIDs are 36, Revit UniqueIds 45; "#k" for block pieces).
pub const MAX_ID: usize = 200;
pub const MAX_NAME: usize = 400;
/// Characters in a layer or material name, a document name, an app name.
pub const MAX_LABEL: usize = 255;
pub const MAX_VERTICES: u32 = 1 << 26;
pub const MAX_TRIANGLES: u32 = 1 << 26;
pub const MAX_GROUPS: u32 = 4096;
/// Table indices (layers, materials) must stay below this.
pub const MAX_TABLE_INDEX: u32 = 1 << 20;
/// Ids in one delete frame.
pub const MAX_DELETE_IDS: usize = 200_000;
/// |origin| limit (metres): beyond any georeferenced model on Earth.
pub const MAX_ORIGIN: f64 = 1e9;
/// |local coordinate| limit (metres): one object spans less than this.
pub const MAX_LOCAL: f32 = 1e7;

/// Fixed bytes of a record without id, name, groups and arrays.
const RECORD_FIXED: usize = 4 + 4 + 4 + 4 + 24 + 12;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Begin,
    Objects,
    Delete,
    Commit,
    Bye,
}

impl Kind {
    fn from_u16(v: u16) -> Option<Kind> {
        Some(match v {
            1 => Kind::Begin,
            2 => Kind::Objects,
            3 => Kind::Delete,
            4 => Kind::Commit,
            5 => Kind::Bye,
            _ => return None,
        })
    }
}

/// An error the plugin is told about: an HTTP status, a stable code and a message.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LinkError {
    pub status: u16,
    pub code: &'static str,
    pub message: String,
}

impl LinkError {
    pub fn bad(message: impl Into<String>) -> Self {
        LinkError { status: 400, code: "badFrame", message: message.into() }
    }
    pub fn new(status: u16, code: &'static str, message: impl Into<String>) -> Self {
        LinkError { status, code, message: message.into() }
    }
    /// The plugin must start again with a full sync (begin with full = true, seq 0).
    pub fn resync(message: impl Into<String>) -> Self {
        LinkError { status: 409, code: "resync", message: message.into() }
    }
}

impl fmt::Display for LinkError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} ({})", self.message, self.code)
    }
}

/// A layer of the plugin's table: Rhino layer (full path) or Revit category.
#[derive(Debug, Clone, PartialEq, Deserialize, serde::Serialize)]
pub struct LayerDef {
    pub i: u32,
    pub name: String,
    /// "analysis" or "context"; absent = Noor decides from the name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
}

/// A material of the plugin's table.
#[derive(Debug, Clone, PartialEq, Deserialize, serde::Serialize)]
pub struct MaterialDef {
    pub i: u32,
    #[serde(default)]
    pub name: String,
    /// sRGB 0-255.
    pub color: [u8; 3],
    /// 1 = opaque, 0 = fully transparent.
    pub opacity: f64,
    /// Explicit glass flag (Revit windows); absent = Noor's rules (name, opacity).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub glass: Option<bool>,
}

/// The JSON part of a frame. Unknown fields are ignored (newer plugins).
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameMeta {
    pub session: String,
    pub seq: u64,
    #[serde(default)]
    pub full: bool,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub app: Option<String>,
    #[serde(default)]
    pub document: Option<String>,
    /// Display units of the source document ("mm", "cm", "m", "in", "ft"); geometry is always metres.
    #[serde(default)]
    pub units: Option<String>,
    /// True north in model axes (x, y); Noor turns it into its north angle.
    #[serde(default)]
    pub true_north: Option<[f64; 2]>,
    #[serde(default)]
    pub layers: Vec<LayerDef>,
    #[serde(default)]
    pub materials: Vec<MaterialDef>,
    /// Owner ids to delete (kind 3).
    #[serde(default)]
    pub ids: Vec<String>,
    /// Begin frames: the plugin instance (stays the same across its resyncs, so a plugin may
    /// always replace its own session; another one needs `takeOver`, docs section 5).
    #[serde(default)]
    pub client: Option<String>,
    /// Begin frames: replace the session of another program that is still active.
    #[serde(default)]
    pub take_over: bool,
}

/// A parsed frame; `payload` borrows the request body.
#[derive(Debug)]
pub struct Frame<'a> {
    pub kind: Kind,
    pub meta: FrameMeta,
    /// Offset of the payload in the body.
    pub payload_offset: usize,
    pub payload: &'a [u8],
}

pub const fn pad4(n: usize) -> usize {
    (n + 3) & !3
}

fn u32_at(b: &[u8], o: usize) -> Option<u32> {
    b.get(o..o + 4).map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
}
fn f64_at(b: &[u8], o: usize) -> Option<f64> {
    b.get(o..o + 8).map(|s| f64::from_le_bytes(s.try_into().unwrap_or([0; 8])))
}

/// Session ids: 8-64 characters of [A-Za-z0-9_-].
pub fn session_ok(s: &str) -> bool {
    (8..=64).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

/// A label shown in Noor (layer, material, document, app name): no control characters, bounded.
pub fn label_ok(s: &str, max_chars: usize) -> bool {
    s.chars().count() <= max_chars && !s.chars().any(|c| c.is_control())
}

/// An object id: 1..MAX_ID bytes, no control characters, at most one '#' (owner#piece).
pub fn id_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= MAX_ID && !s.chars().any(|c| c.is_control()) && s.matches('#').count() <= 1 && !s.starts_with('#')
}

/// The owner part of an id: everything before '#'.
pub fn owner_of(id: &str) -> &str {
    id.split('#').next().unwrap_or(id)
}

fn check_meta(kind: Kind, m: &FrameMeta) -> Result<(), LinkError> {
    if !session_ok(&m.session) {
        return Err(LinkError::bad("session must be 8-64 characters of A-Z, a-z, 0-9, - and _"));
    }
    for (what, v) in [("source", &m.source), ("app", &m.app), ("document", &m.document)] {
        if let Some(s) = v {
            if !label_ok(s, MAX_LABEL) {
                return Err(LinkError::bad(format!("{what} is too long or has control characters")));
            }
        }
    }
    if let Some(src) = &m.source {
        if src != "rhino" && src != "revit" && src != "test" {
            return Err(LinkError::bad("source must be rhino, revit or test"));
        }
    }
    if let Some(u) = &m.units {
        if !["mm", "cm", "m", "in", "ft"].contains(&u.as_str()) {
            return Err(LinkError::bad("units must be mm, cm, m, in or ft"));
        }
    }
    if let Some([x, y]) = m.true_north {
        if !(x.is_finite() && y.is_finite()) || x.hypot(y) < 1e-9 {
            return Err(LinkError::bad("trueNorth must be a non-zero finite vector"));
        }
    }
    for l in &m.layers {
        if l.i >= MAX_TABLE_INDEX || l.name.is_empty() || !label_ok(&l.name, MAX_LABEL) {
            return Err(LinkError::bad(format!("bad layer entry {}", l.i)));
        }
        if let Some(r) = &l.role {
            if r != "analysis" && r != "context" {
                return Err(LinkError::bad("layer role must be analysis or context"));
            }
        }
    }
    for mt in &m.materials {
        if mt.i >= MAX_TABLE_INDEX || !label_ok(&mt.name, MAX_LABEL) || !(0.0..=1.0).contains(&mt.opacity) {
            return Err(LinkError::bad(format!("bad material entry {}", mt.i)));
        }
    }
    if m.ids.len() > MAX_DELETE_IDS {
        return Err(LinkError::bad("too many ids in one delete frame"));
    }
    if m.ids.iter().any(|id| !id_ok(id) || id.contains('#')) {
        return Err(LinkError::bad("delete ids must be owner ids (no '#')"));
    }
    if kind != Kind::Delete && !m.ids.is_empty() {
        return Err(LinkError::bad("ids are only allowed in delete frames"));
    }
    if kind != Kind::Begin && (m.full || m.source.is_some() || m.document.is_some() || m.client.is_some() || m.take_over) {
        return Err(LinkError::bad("full, source, document, client and takeOver are only allowed in begin frames"));
    }
    if m.client.as_deref().is_some_and(|c| !session_ok(c)) {
        return Err(LinkError::bad("client must be 8-64 characters of A-Z, a-z, 0-9, - and _"));
    }
    Ok(())
}

/// Parses and checks a frame (header, JSON, payload presence). Records are checked by `parse_records`.
pub fn parse_frame(body: &[u8]) -> Result<Frame<'_>, LinkError> {
    if body.len() < 12 || &body[0..4] != FRAME_MAGIC {
        return Err(LinkError::bad("not a Noor link frame (magic NLNK)"));
    }
    let version = u16::from_le_bytes([body[4], body[5]]);
    if version != VERSION {
        return Err(LinkError::new(400, "version", format!("frame version {version}; this Noor speaks version {VERSION}")));
    }
    let kind = Kind::from_u16(u16::from_le_bytes([body[6], body[7]])).ok_or_else(|| LinkError::bad("unknown frame kind"))?;
    let json_len = u32_at(body, 8).unwrap_or(0) as usize;
    if json_len == 0 || json_len > MAX_JSON {
        return Err(LinkError::bad("JSON part missing or too large"));
    }
    let json_end = 12usize.checked_add(json_len).filter(|&e| e <= body.len()).ok_or_else(|| LinkError::bad("JSON part runs past the end"))?;
    let payload_offset = 12 + pad4(json_len);
    if payload_offset > body.len() {
        return Err(LinkError::bad("JSON padding runs past the end"));
    }
    let meta: FrameMeta = serde_json::from_slice(&body[12..json_end]).map_err(|e| LinkError::bad(format!("JSON: {e}")))?;
    check_meta(kind, &meta)?;
    let payload = &body[payload_offset..];
    if kind != Kind::Objects && !payload.is_empty() {
        return Err(LinkError::bad("only objects frames carry a payload"));
    }
    Ok(Frame { kind, meta, payload_offset, payload })
}

/// What the state needs to know about a record (the bytes themselves are kept as they came).
#[derive(Debug, Clone, PartialEq)]
pub struct RecordInfo {
    /// Byte range of the record in the buffer it was parsed from.
    pub start: usize,
    pub end: usize,
    pub id: String,
    pub layer: u32,
    pub vertices: u32,
    pub triangles: u32,
    /// Material indices used (unique, sorted).
    pub materials: Vec<u32>,
}

fn utf8_field(b: &[u8], o: usize, max: usize, what: &str) -> Result<(String, usize), LinkError> {
    let n = u32_at(b, o).ok_or_else(|| LinkError::bad(format!("{what} length missing")))? as usize;
    if n > max {
        return Err(LinkError::bad(format!("{what} longer than {max} bytes")));
    }
    let s = b.get(o + 4..o + 4 + n).ok_or_else(|| LinkError::bad(format!("{what} runs past the record")))?;
    let s = std::str::from_utf8(s).map_err(|_| LinkError::bad(format!("{what} is not UTF-8")))?;
    Ok((s.to_string(), o + 4 + pad4(n)))
}

/// Parses and validates one record starting at `o` in `b`; returns its info.
/// Every count is checked against the record length before any array is read,
/// every index against the vertex count, every coordinate for being finite.
pub fn parse_record(b: &[u8], o: usize) -> Result<RecordInfo, LinkError> {
    let len = u32_at(b, o).ok_or_else(|| LinkError::bad("record length missing"))? as usize;
    if len < RECORD_FIXED || !len.is_multiple_of(4) {
        return Err(LinkError::bad("record length is not a multiple of 4 or too small"));
    }
    let end = o.checked_add(len).filter(|&e| e <= b.len()).ok_or_else(|| LinkError::bad("record runs past the end of the frame"))?;
    let r = &b[o..end];
    let layer = u32_at(r, 4).unwrap_or(0);
    let (id, p) = utf8_field(r, 8, MAX_ID, "id")?;
    if !id_ok(&id) {
        return Err(LinkError::bad("bad object id"));
    }
    // From here on a refusal names the object, so the plugin's log says which one to fix.
    let (vc, tc, materials) = record_body(r, p).map_err(|e| LinkError { message: format!("object {id}: {}", e.message), ..e })?;
    Ok(RecordInfo { start: o, end, id, layer, vertices: vc, triangles: tc, materials })
}

/// The part of a record after its id: name, origin, counts, groups, positions, indices.
/// Returns the vertex and triangle counts and the material indices used (unique, sorted).
fn record_body(r: &[u8], p: usize) -> Result<(u32, u32, Vec<u32>), LinkError> {
    let (name, p) = utf8_field(r, p, MAX_NAME, "name")?;
    if name.chars().any(|c| c.is_control()) {
        return Err(LinkError::bad("object name has control characters"));
    }
    let mut origin = [0f64; 3];
    for (k, v) in origin.iter_mut().enumerate() {
        *v = f64_at(r, p + 8 * k).ok_or_else(|| LinkError::bad("origin runs past the record"))?;
        if !v.is_finite() || v.abs() > MAX_ORIGIN {
            return Err(LinkError::bad("origin is not finite or too far"));
        }
    }
    let p = p + 24;
    let (vc, tc, gc) = match (u32_at(r, p), u32_at(r, p + 4), u32_at(r, p + 8)) {
        (Some(a), Some(b), Some(c)) => (a, b, c),
        _ => return Err(LinkError::bad("counts run past the record")),
    };
    if !(3..=MAX_VERTICES).contains(&vc) || !(1..=MAX_TRIANGLES).contains(&tc) {
        return Err(LinkError::bad(format!("{vc} vertices and {tc} triangles (at least 3 and 1, at most {MAX_VERTICES} and {MAX_TRIANGLES})")));
    }
    if !(1..=MAX_GROUPS).contains(&gc) {
        return Err(LinkError::bad(format!("{gc} material runs (1 to {MAX_GROUPS}; sort the triangles by material)")));
    }
    let p = p + 12;
    let len = r.len();
    let need = (p as u64) + 8 * gc as u64 + 12 * vc as u64 + 12 * tc as u64;
    if need != len as u64 {
        return Err(LinkError::bad(format!("record length {len} does not match its counts ({need})")));
    }
    let mut materials = Vec::new();
    let mut sum: u64 = 0;
    for g in 0..gc as usize {
        let m = u32_at(r, p + 8 * g).unwrap_or(u32::MAX);
        let n = u32_at(r, p + 8 * g + 4).unwrap_or(0);
        if m >= MAX_TABLE_INDEX || n == 0 {
            return Err(LinkError::bad("bad material group"));
        }
        sum += n as u64;
        materials.push(m);
    }
    if sum != tc as u64 {
        return Err(LinkError::bad("material groups do not add up to the triangle count"));
    }
    materials.sort_unstable();
    materials.dedup();
    let pos = p + 8 * gc as usize;
    for k in 0..3 * vc as usize {
        let s = &r[pos + 4 * k..pos + 4 * k + 4];
        let v = f32::from_le_bytes([s[0], s[1], s[2], s[3]]);
        if !v.is_finite() || v.abs() > MAX_LOCAL {
            return Err(LinkError::bad("vertex coordinate is not finite or too far from the object origin"));
        }
    }
    let idx = pos + 12 * vc as usize;
    for k in 0..3 * tc as usize {
        if u32_at(r, idx + 4 * k).unwrap_or(u32::MAX) >= vc {
            return Err(LinkError::bad("triangle index out of range"));
        }
    }
    Ok((vc, tc, materials))
}

/// Parses every record of an objects frame's payload. `base` is the payload's offset in the body,
/// so the returned ranges index the body.
pub fn parse_records(payload: &[u8], base: usize) -> Result<Vec<RecordInfo>, LinkError> {
    let mut out = Vec::new();
    let mut o = 0;
    while o < payload.len() {
        let mut r = parse_record(payload, o)?;
        o = r.end;
        r.start += base;
        r.end += base;
        out.push(r);
    }
    if out.is_empty() {
        return Err(LinkError::bad("objects frame without records"));
    }
    Ok(out)
}

// ---------------------------------------------------------------- encoding (tests, tools)

/// Builds a record (tests and the e2e example; the plugins have their own encoder).
pub fn encode_record(id: &str, name: &str, layer: u32, origin: [f64; 3], positions: &[f32], indices: &[u32], groups: &[(u32, u32)]) -> Vec<u8> {
    let mut b = Vec::new();
    b.extend_from_slice(&0u32.to_le_bytes());
    b.extend_from_slice(&layer.to_le_bytes());
    for s in [id, name] {
        b.extend_from_slice(&(s.len() as u32).to_le_bytes());
        b.extend_from_slice(s.as_bytes());
        b.resize(pad4(b.len()), 0);
    }
    for v in origin {
        b.extend_from_slice(&v.to_le_bytes());
    }
    for n in [(positions.len() / 3) as u32, (indices.len() / 3) as u32, groups.len() as u32] {
        b.extend_from_slice(&n.to_le_bytes());
    }
    for (m, n) in groups {
        b.extend_from_slice(&m.to_le_bytes());
        b.extend_from_slice(&n.to_le_bytes());
    }
    for v in positions {
        b.extend_from_slice(&v.to_le_bytes());
    }
    for i in indices {
        b.extend_from_slice(&i.to_le_bytes());
    }
    let n = b.len() as u32;
    b[0..4].copy_from_slice(&n.to_le_bytes());
    b
}

/// Builds a frame from its JSON and payload.
pub fn encode_frame(kind: u16, json: &serde_json::Value, payload: &[u8]) -> Vec<u8> {
    let j = serde_json::to_vec(json).unwrap_or_default();
    let mut b = Vec::with_capacity(12 + pad4(j.len()) + payload.len());
    b.extend_from_slice(FRAME_MAGIC);
    b.extend_from_slice(&VERSION.to_le_bytes());
    b.extend_from_slice(&kind.to_le_bytes());
    b.extend_from_slice(&(j.len() as u32).to_le_bytes());
    b.extend_from_slice(&j);
    b.resize(pad4(b.len()), 0);
    b.extend_from_slice(payload);
    b
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use serde_json::json;

    /// A unit cube (metres) at `origin`, outward counter-clockwise triangles, one material.
    pub fn cube(id: &str, layer: u32, material: u32, origin: [f64; 3]) -> Vec<u8> {
        let p: Vec<f32> = vec![0., 0., 0., 1., 0., 0., 1., 1., 0., 0., 1., 0., 0., 0., 1., 1., 0., 1., 1., 1., 1., 0., 1., 1.];
        let i: Vec<u32> = vec![0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
        encode_record(id, "cube", layer, origin, &p, &i, &[(material, 12)])
    }

    #[test]
    fn a_cube_record_round_trips() {
        let r = cube("abc", 2, 5, [10.0, 20.0, 0.5]);
        assert_eq!(r.len() % 4, 0);
        let info = parse_record(&r, 0).unwrap();
        assert_eq!((info.id.as_str(), info.layer, info.vertices, info.triangles), ("abc", 2, 8, 12));
        assert_eq!(info.materials, vec![5]);
        assert_eq!((info.start, info.end), (0, r.len()));
    }

    #[test]
    fn records_with_wrong_counts_are_refused() {
        let good = cube("a", 0, 0, [0.0; 3]);
        // Length field lies (one word short).
        let mut b = good.clone();
        let n = (b.len() - 4) as u32;
        b[0..4].copy_from_slice(&n.to_le_bytes());
        assert!(parse_record(&b, 0).is_err());
        // Index out of range.
        let mut b = good.clone();
        let last = b.len() - 4;
        b[last..].copy_from_slice(&99u32.to_le_bytes());
        assert_eq!(parse_record(&b, 0).unwrap_err().message, "object a: triangle index out of range");
        // A NaN coordinate.
        let p: Vec<f32> = vec![0., 0., 0., f32::NAN, 0., 0., 0., 1., 0.];
        let b = encode_record("a", "", 0, [0.0; 3], &p, &[0, 1, 2], &[(0, 1)]);
        assert!(parse_record(&b, 0).unwrap_err().message.contains("not finite"));
        // Groups that do not add up.
        let p: Vec<f32> = vec![0., 0., 0., 1., 0., 0., 0., 1., 0.];
        let b = encode_record("a", "", 0, [0.0; 3], &p, &[0, 1, 2], &[(0, 2)]);
        assert!(parse_record(&b, 0).is_err());
        // An infinite origin.
        let b = encode_record("a", "", 0, [f64::INFINITY, 0.0, 0.0], &p, &[0, 1, 2], &[(0, 1)]);
        assert!(parse_record(&b, 0).is_err());
        // Truncated record.
        assert!(parse_record(&good[..good.len() - 8], 0).is_err());
        // Bad ids: control character, two '#', leading '#'.
        for id in ["a\u{1}b", "a#b#c", "#a", ""] {
            let b = encode_record(id, "", 0, [0.0; 3], &p, &[0, 1, 2], &[(0, 1)]);
            assert!(parse_record(&b, 0).is_err(), "{id:?}");
        }
        // More material runs than MAX_GROUPS: refused, and the message names the object (review B1).
        let n = MAX_GROUPS + 1;
        let p: Vec<f32> = vec![0., 0., 0., 1., 0., 0., 0., 1., 0.];
        let idx: Vec<u32> = (0..n).flat_map(|_| [0, 1, 2]).collect();
        let groups: Vec<(u32, u32)> = (0..n).map(|k| (k % 2, 1)).collect();
        let b = encode_record("wall-17", "", 0, [0.0; 3], &p, &idx, &groups);
        let e = parse_record(&b, 0).unwrap_err();
        assert!(e.message.starts_with("object wall-17: 4097 material runs"), "{}", e.message);
        // Huge counts are refused before any array is touched (no allocation from the header).
        let mut b = good.clone();
        let vc_at = 4 + 4 + 4 + 4 + 4 + 4 + 24; // len, layer, idLen, "a"+pad, nameLen, "cube", origin
        b[vc_at..vc_at + 4].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(parse_record(&b, 0).is_err());
    }

    #[test]
    fn frames_are_checked() {
        let f = encode_frame(1, &json!({"session": "abcdefgh", "seq": 0, "full": true, "source": "rhino", "document": "House.3dm", "units": "mm"}), &[]);
        let fr = parse_frame(&f).unwrap();
        assert_eq!(fr.kind, Kind::Begin);
        assert!(fr.meta.full);
        assert_eq!(fr.meta.units.as_deref(), Some("mm"));
        // Wrong magic, version, kind.
        let mut b = f.clone();
        b[0] = b'X';
        assert!(parse_frame(&b).is_err());
        let mut b = f.clone();
        b[4] = 2;
        assert_eq!(parse_frame(&b).unwrap_err().code, "version");
        let mut b = f.clone();
        b[6] = 9;
        assert!(parse_frame(&b).is_err());
        // Short session, bad units, unknown source, payload on a begin frame.
        assert!(parse_frame(&encode_frame(1, &json!({"session": "abc", "seq": 0}), &[])).is_err());
        assert!(parse_frame(&encode_frame(1, &json!({"session": "abcdefgh", "seq": 0, "units": "km"}), &[])).is_err());
        assert!(parse_frame(&encode_frame(1, &json!({"session": "abcdefgh", "seq": 0, "source": "sketchup"}), &[])).is_err());
        assert!(parse_frame(&encode_frame(1, &json!({"session": "abcdefgh", "seq": 0}), &[0, 0, 0, 0])).is_err());
        // Layer names: no control characters; roles only analysis/context.
        assert!(parse_frame(&encode_frame(2, &json!({"session": "abcdefgh", "seq": 1, "layers": [{"i": 0, "name": "a\nb"}]}), &[])).is_err());
        assert!(parse_frame(&encode_frame(2, &json!({"session": "abcdefgh", "seq": 1, "layers": [{"i": 0, "name": "Walls", "role": "x"}]}), &[])).is_err());
        // Material opacity in 0..1, colour bytes.
        assert!(parse_frame(&encode_frame(4, &json!({"session": "abcdefgh", "seq": 1, "materials": [{"i": 0, "color": [1, 2, 3], "opacity": 1.5}]}), &[])).is_err());
        assert!(parse_frame(&encode_frame(4, &json!({"session": "abcdefgh", "seq": 1, "materials": [{"i": 0, "color": [1, 2, 300], "opacity": 1}]}), &[])).is_err());
        // Delete ids are owners.
        assert!(parse_frame(&encode_frame(3, &json!({"session": "abcdefgh", "seq": 1, "ids": ["a#1"]}), &[])).is_err());
        assert!(parse_frame(&encode_frame(3, &json!({"session": "abcdefgh", "seq": 1, "ids": ["a"]}), &[])).is_ok());
        // JSON length past the end.
        let mut b = f.clone();
        b[8..12].copy_from_slice(&10_000u32.to_le_bytes());
        assert!(parse_frame(&b).is_err());
        // Not JSON.
        let mut b = encode_frame(4, &json!({"session": "abcdefgh", "seq": 1}), &[]);
        b[12] = b'!';
        assert!(parse_frame(&b).is_err());
    }

    #[test]
    fn owner_of_splits_at_the_hash() {
        assert_eq!(owner_of("abc#3"), "abc");
        assert_eq!(owner_of("abc"), "abc");
    }
}
