//! The linked model as Noor last received it, and the transactions that
//! change it (docs/live-link.md sections 5-6).
//!
//! A plugin talks in sessions. `begin {full: true, seq: 0}` opens a session
//! and a transaction that will replace everything; `begin {full: false}`
//! opens one that changes only what it names. Then `objects` frames (records
//! upserted per owner: the first record of an owner in a transaction
//! replaces all of that owner's old records), `delete` frames (owner ids),
//! and `commit`, which applies the transaction in one step and bumps the
//! revision. Every frame carries the session id and the next sequence
//! number; a gap, another session or a failed frame means the plugin must
//! start again with a full sync (409 "resync"). A failed transaction never
//! changes the model.
//!
//! Records are kept as the bytes that came, in the request body they came in
//! (`Arc<Vec<u8>>` + range: no copy). At commit, records whose body is less
//! than half alive (the rest replaced or deleted) are copied out, so a small
//! survivor never keeps a large old body in memory.
//!
//! A snapshot (the .noorlink file the import pipeline reads and the project
//! saves) is a header plus the records in id order; it is never built as one
//! buffer here: `Snapshot::read` copies the requested piece straight from
//! the records.

use super::protocol::{self, owner_of, Frame, Kind, LayerDef, LinkError, MaterialDef, RecordInfo};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::ops::Range;
use std::sync::Arc;
use std::time::{Duration, Instant};

/// Largest snapshot: the import limit for files (src/import/types.ts MAX_FILE_BYTES).
pub const MAX_MODEL_BYTES: u64 = 1_610_612_736;
/// An open transaction nobody added to for this long is dropped.
pub const TX_TTL: Duration = Duration::from_secs(300);
/// A session that sent a frame this recently is "active": another program cannot take the
/// link over without asking (`takeOver`), docs section 5.
pub const ACTIVE_WINDOW: Duration = Duration::from_secs(30);

/// One object record (or one piece of a Rhino block instance).
#[derive(Clone, Debug)]
pub struct Rec {
    body: Arc<Vec<u8>>,
    range: Range<usize>,
    triangles: u32,
}

impl Rec {
    fn bytes(&self) -> &[u8] {
        &self.body[self.range.clone()]
    }
    fn len(&self) -> usize {
        self.range.len()
    }
}

/// Source document details shown in Noor and written into the snapshot.
#[derive(Clone, Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DocInfo {
    pub source: String,
    pub app: String,
    pub document: String,
    pub units: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub true_north: Option<[f64; 2]>,
}

struct Tx {
    full: bool,
    info: Option<DocInfo>,
    layers: BTreeMap<u32, LayerDef>,
    materials: BTreeMap<u32, MaterialDef>,
    /// Owners whose records this transaction replaces (upserted or deleted).
    owners: BTreeSet<String>,
    upserts: BTreeMap<String, Rec>,
    bytes: u64,
    touched: Instant,
}

/// What a frame did.
#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    /// A transaction was opened (or a frame added to it).
    Open,
    /// The transaction was applied: the new revision.
    Committed(u64),
    /// The transaction changed nothing (the same bytes, tables and document details as
    /// before): no new revision, so Noor does not import the model again.
    Unchanged(u64),
    /// The plugin said goodbye.
    Closed,
}

#[derive(Default)]
pub struct LinkModel {
    session: Option<String>,
    /// The plugin instance that owns the session (begin frame `client`).
    client: Option<String>,
    /// When the session last sent a frame that was applied.
    last_active: Option<Instant>,
    /// The program the current one replaced (its session and client): it is refused with
    /// `taken` however long the current program stays idle, so the two never take the link
    /// back and forth. Cleared when the current program says bye.
    displaced: Option<(String, Option<String>)>,
    seq: u64,
    /// After a failed frame: only a full begin is accepted.
    needs_full: bool,
    tx: Option<Tx>,
    pub info: DocInfo,
    layers: BTreeMap<u32, LayerDef>,
    materials: BTreeMap<u32, MaterialDef>,
    objects: BTreeMap<String, Rec>,
    pub revision: u64,
    bytes: u64,
    triangles: u64,
}

/// Counts shown in Noor's status line.
#[derive(Clone, Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Counts {
    pub objects: usize,
    pub triangles: u64,
    pub bytes: u64,
    pub layers: usize,
}

impl LinkModel {
    pub fn counts(&self) -> Counts {
        Counts { objects: self.objects.len(), triangles: self.triangles, bytes: self.bytes, layers: self.layers.len() }
    }

    pub fn session(&self) -> Option<&str> {
        self.session.as_deref()
    }
    pub fn seq(&self) -> u64 {
        self.seq
    }
    pub fn in_transaction(&self) -> bool {
        self.tx.is_some()
    }

    /// Drops a transaction nobody added to for TX_TTL (the plugin went away mid-sync).
    pub fn expire(&mut self, now: Instant) {
        if self.tx.as_ref().is_some_and(|t| now.duration_since(t.touched) > TX_TTL) {
            self.tx = None;
            self.needs_full = true;
        }
    }

    /// Applies one frame. `body` is the request body the frame was parsed from.
    /// On any error the open transaction is dropped and only a full sync is accepted next.
    pub fn apply(&mut self, frame: &Frame<'_>, body: &Arc<Vec<u8>>) -> Result<Outcome, LinkError> {
        self.apply_parsed(frame, body, None)
    }

    /// A frame that failed before it reached the model (bad records): the transaction ends as
    /// for any failed frame, and only a full sync is accepted next. A frame of another session
    /// changes nothing (it must not break the session that owns the link).
    pub fn fail(&mut self, frame: &Frame<'_>, e: LinkError) -> Result<Outcome, LinkError> {
        if self.session.as_deref() == Some(frame.meta.session.as_str()) {
            self.tx = None;
            self.needs_full = true;
        }
        Err(e)
    }

    /// Source details of the session that owns the link, while it is active (for `hello`).
    /// The plugin instance that owns the current session (its begin frame's `client`), if it said.
    pub fn client(&self) -> Option<&str> {
        self.client.as_deref()
    }

    pub fn active_link(&self, now: Instant) -> Option<&DocInfo> {
        let active = self.tx.is_some() || self.last_active.is_some_and(|t| now.duration_since(t) < ACTIVE_WINDOW);
        // During a full sync the new document's details are still in the transaction.
        let info = self.tx.as_ref().and_then(|t| t.info.as_ref()).unwrap_or(&self.info);
        (self.session.is_some() && active).then_some(info)
    }

    /// Whether a full begin of another session must be refused: the current session's owner
    /// (another program) is still active and the new one did not ask to take over.
    fn taken(&self, m: &protocol::FrameMeta, now: Instant) -> Option<LinkError> {
        if m.take_over || (m.client.is_some() && m.client == self.client) {
            return None;
        }
        let displaced = m.client.is_some() && self.displaced.as_ref().is_some_and(|d| d.1 == m.client);
        let info = if displaced { &self.info } else { self.active_link(now)? };
        Some(Self::taken_error(info))
    }

    fn taken_error(info: &DocInfo) -> LinkError {
        let who = if info.app.is_empty() { info.source.clone() } else { info.app.clone() };
        let doc = if info.document.is_empty() { String::new() } else { format!(" \u{2013} {}", info.document) };
        LinkError::new(409, "taken", format!("Noor is linked to {who}{doc}; disconnect it there first, or take the link over"))
    }

    /// As `apply`, with the records of an objects frame already parsed (by the caller, off any lock).
    pub fn apply_parsed(&mut self, frame: &Frame<'_>, body: &Arc<Vec<u8>>, records: Option<Vec<RecordInfo>>) -> Result<Outcome, LinkError> {
        let m = &frame.meta;
        let now = Instant::now();
        let current = self.session.as_deref() == Some(m.session.as_str());
        // A frame of the program that was replaced: it is told, not asked to resync.
        if !current && !m.take_over && self.displaced.as_ref().is_some_and(|d| d.0 == m.session) {
            return Err(Self::taken_error(&self.info));
        }
        if !current {
            // Frames of another session never touch this one: a full begin may replace it
            // (unless its program is still active), anything else is told to resync.
            if frame.kind != Kind::Begin || !m.full {
                return Err(LinkError::resync("unknown session: send a full sync"));
            }
            if let Some(e) = self.taken(m, now) {
                return Err(e);
            }
        }
        let previous = if !current && frame.kind == Kind::Begin && m.full { self.session.clone().map(|s| (s, self.client.clone())) } else { None };
        let r = self.apply_inner(frame, body, records);
        match &r {
            Err(_) => {
                self.tx = None;
                self.needs_full = true;
            }
            Ok(Outcome::Closed) => {
                self.client = None;
                self.last_active = None;
                self.displaced = None;
            }
            Ok(_) => {
                if frame.kind == Kind::Begin && m.full {
                    // Another program's session replaced: remember it (its own resync is not a replacement).
                    if let Some(old) = previous.filter(|(_, c)| c.is_none() || *c != m.client) {
                        self.displaced = Some(old);
                    } else if self.displaced.as_ref().is_some_and(|d| d.1.is_some() && d.1 == m.client) {
                        self.displaced = None; // the displaced program took the link back, as asked
                    }
                    self.client = m.client.clone();
                }
                self.last_active = Some(now);
            }
        }
        r
    }

    fn apply_inner(&mut self, frame: &Frame<'_>, body: &Arc<Vec<u8>>, records: Option<Vec<RecordInfo>>) -> Result<Outcome, LinkError> {
        let m = &frame.meta;
        if frame.kind == Kind::Begin && m.full {
            if m.seq != 0 {
                return Err(LinkError::resync("a full begin starts at seq 0"));
            }
            let info = DocInfo {
                source: m.source.clone().unwrap_or_default(),
                app: m.app.clone().unwrap_or_default(),
                document: m.document.clone().unwrap_or_default(),
                units: m.units.clone().unwrap_or_else(|| "m".into()),
                true_north: m.true_north,
            };
            if info.source.is_empty() {
                return Err(LinkError::bad("a full begin names its source"));
            }
            self.session = Some(m.session.clone());
            self.seq = 0;
            self.needs_full = false;
            self.tx = Some(Tx {
                full: true,
                info: Some(info),
                layers: BTreeMap::new(),
                materials: BTreeMap::new(),
                owners: BTreeSet::new(),
                upserts: BTreeMap::new(),
                bytes: 0,
                touched: Instant::now(),
            });
            self.stage_tables(m);
            return Ok(Outcome::Open);
        }
        // Everything else continues the session, in order.
        if self.needs_full || self.session.as_deref() != Some(m.session.as_str()) {
            return Err(LinkError::resync("unknown session: send a full sync"));
        }
        if m.seq != self.seq + 1 {
            return Err(LinkError::resync(format!("expected seq {}, got {}", self.seq + 1, m.seq)));
        }
        match frame.kind {
            Kind::Begin => {
                if self.tx.is_some() {
                    return Err(LinkError::resync("a transaction is already open"));
                }
                let info = DocInfo {
                    units: m.units.clone().unwrap_or_else(|| self.info.units.clone()),
                    true_north: m.true_north.or(self.info.true_north),
                    ..self.info.clone()
                };
                self.tx = Some(Tx {
                    full: false,
                    info: Some(info),
                    layers: BTreeMap::new(),
                    materials: BTreeMap::new(),
                    owners: BTreeSet::new(),
                    upserts: BTreeMap::new(),
                    bytes: 0,
                    touched: Instant::now(),
                });
                self.stage_tables(m);
                self.seq = m.seq;
                Ok(Outcome::Open)
            }
            Kind::Objects => {
                let recs = match records {
                    Some(r) => r,
                    None => protocol::parse_records(frame.payload, frame.payload_offset)?,
                };
                self.stage_tables(m);
                let tx = self.tx.as_ref().ok_or_else(|| LinkError::resync("objects without begin"))?;
                // Layers and materials must be known (this transaction's tables, plus the model's for a delta).
                for r in &recs {
                    if !self.layer_known(tx, r.layer) {
                        return Err(LinkError::bad(format!("object {} names layer {} that is not in the table", r.id, r.layer)));
                    }
                    if let Some(mi) = r.materials.iter().find(|&&mi| !self.material_known(tx, mi)) {
                        return Err(LinkError::bad(format!("object {} names material {mi} that is not in the table", r.id)));
                    }
                }
                let tx = self.tx.as_mut().ok_or_else(|| LinkError::resync("objects without begin"))?;
                for RecordInfo { start, end, id, triangles, .. } in recs {
                    let owner = owner_of(&id).to_string();
                    tx.owners.insert(owner);
                    tx.bytes += (end - start) as u64;
                    let rec = Rec { body: body.clone(), range: start..end, triangles };
                    if let Some(old) = tx.upserts.insert(id.clone(), rec) {
                        tx.bytes -= old.len() as u64;
                    }
                }
                if tx.bytes > MAX_MODEL_BYTES {
                    return Err(LinkError::new(413, "tooBig", "the model is larger than Noor's import limit (1.5 GB)"));
                }
                tx.touched = Instant::now();
                self.seq = m.seq;
                Ok(Outcome::Open)
            }
            Kind::Delete => {
                self.stage_tables(m);
                let tx = self.tx.as_mut().ok_or_else(|| LinkError::resync("delete without begin"))?;
                for id in &m.ids {
                    // A delete wins over upserts of the same owner earlier in this transaction.
                    let gone: Vec<String> = owned_ids(&tx.upserts, id).collect();
                    for k in gone {
                        if let Some(old) = tx.upserts.remove(&k) {
                            tx.bytes -= old.len() as u64;
                        }
                    }
                    tx.owners.insert(id.clone());
                }
                tx.touched = Instant::now();
                self.seq = m.seq;
                Ok(Outcome::Open)
            }
            Kind::Commit => {
                self.stage_tables(m);
                let tx = self.tx.take().ok_or_else(|| LinkError::resync("commit without begin"))?;
                self.seq = m.seq;
                self.commit(tx)
            }
            Kind::Bye => {
                self.tx = None;
                self.session = None;
                self.seq = 0;
                Ok(Outcome::Closed)
            }
        }
    }

    fn stage_tables(&mut self, m: &protocol::FrameMeta) {
        if let Some(tx) = self.tx.as_mut() {
            for l in &m.layers {
                tx.layers.insert(l.i, l.clone());
            }
            for mt in &m.materials {
                tx.materials.insert(mt.i, mt.clone());
            }
        }
    }

    fn layer_known(&self, tx: &Tx, i: u32) -> bool {
        tx.layers.contains_key(&i) || (!tx.full && self.layers.contains_key(&i))
    }
    fn material_known(&self, tx: &Tx, i: u32) -> bool {
        tx.materials.contains_key(&i) || (!tx.full && self.materials.contains_key(&i))
    }

    /// Applies a transaction in one step: every check comes before the first change, so
    /// nothing changes when it fails. The model is changed in place (no copy of its tables).
    /// Every record was checked against the tables when it was staged, and a delta can only
    /// add or redefine table entries, never remove them, so the old objects stay valid.
    fn commit(&mut self, tx: Tx) -> Result<Outcome, LinkError> {
        let removed: Vec<String> = if tx.full {
            Vec::new()
        } else {
            let mut v: Vec<String> = tx.owners.iter().flat_map(|o| owned_ids(&self.objects, o)).collect();
            v.sort_unstable();
            v.dedup();
            v
        };
        let (gone_bytes, gone_tris) = if tx.full {
            (self.bytes, self.triangles)
        } else {
            removed.iter().filter_map(|k| self.objects.get(k)).fold((0u64, 0u64), |(b, t), r| (b + r.len() as u64, t + r.triangles as u64))
        };
        let new_bytes = self.bytes - gone_bytes + tx.bytes;
        if new_bytes > MAX_MODEL_BYTES {
            return Err(LinkError::new(413, "tooBig", "the model is larger than Noor's import limit (1.5 GB)"));
        }
        if self.revision > 0 && self.same_as(&tx, &removed) {
            return Ok(Outcome::Unchanged(self.revision));
        }
        let new_tris: u64 = tx.upserts.values().map(|r| r.triangles as u64).sum();
        if tx.full {
            self.layers = tx.layers;
            self.materials = tx.materials;
            self.objects = tx.upserts;
        } else {
            for k in &removed {
                self.objects.remove(k);
            }
            self.layers.extend(tx.layers);
            self.materials.extend(tx.materials);
            self.objects.extend(tx.upserts);
        }
        compact(&mut self.objects);
        if let Some(info) = tx.info {
            self.info = info;
        }
        // Kept up to date here (no pass over every object per commit).
        self.bytes = new_bytes;
        self.triangles = self.triangles - gone_tris + new_tris;
        debug_assert_eq!(self.bytes, self.objects.values().map(|r| r.len() as u64).sum::<u64>());
        debug_assert_eq!(self.triangles, self.objects.values().map(|r| r.triangles as u64).sum::<u64>());
        self.revision += 1;
        Ok(Outcome::Committed(self.revision))
    }

    /// True when committing `tx` would leave the model byte for byte as it is: the same
    /// document details, table entries and records (compared as the bytes received).
    /// Plugins resend unchanged objects after many harmless edits (a Revit comment, a Rhino
    /// object name, a full resync); those must not make Noor import the model again.
    fn same_as(&self, tx: &Tx, removed: &[String]) -> bool {
        if tx.info.as_ref().is_some_and(|i| *i != self.info) {
            return false;
        }
        if tx.full {
            if tx.layers != self.layers || tx.materials != self.materials || tx.upserts.len() != self.objects.len() {
                return false;
            }
        } else {
            if tx.layers.iter().any(|(i, l)| self.layers.get(i) != Some(l)) || tx.materials.iter().any(|(i, m)| self.materials.get(i) != Some(m)) {
                return false;
            }
            // Everything removed comes back (same ids), and nothing new is added.
            if removed.len() != tx.upserts.len() || removed.iter().any(|k| !tx.upserts.contains_key(k)) {
                return false;
            }
        }
        tx.upserts.iter().all(|(k, r)| self.objects.get(k).is_some_and(|o| o.bytes() == r.bytes()))
    }

    /// The model as a .noorlink snapshot (the records are shared, not copied). None when empty.
    pub fn snapshot(&self) -> Option<Snapshot> {
        if self.objects.is_empty() {
            return None;
        }
        let header = serde_json::json!({
            "format": "noorlink",
            "version": protocol::VERSION,
            "source": self.info.source,
            "app": self.info.app,
            "document": self.info.document,
            "units": self.info.units,
            "trueNorth": self.info.true_north,
            "layers": self.layers.values().collect::<Vec<_>>(),
            "materials": self.materials.values().collect::<Vec<_>>(),
            "objects": self.objects.len(),
            "triangles": self.triangles,
        });
        let json = serde_json::to_vec(&header).ok()?;
        let mut head = Vec::with_capacity(16 + protocol::pad4(json.len()));
        head.extend_from_slice(protocol::SNAPSHOT_MAGIC);
        head.extend_from_slice(&(protocol::VERSION as u32).to_le_bytes());
        head.extend_from_slice(&(json.len() as u32).to_le_bytes());
        head.extend_from_slice(&json);
        head.resize(protocol::pad4(head.len()), 0);
        let mut ends = Vec::with_capacity(self.objects.len());
        let mut at = head.len() as u64;
        let recs: Vec<Rec> = self.objects.values().cloned().collect();
        for r in &recs {
            at += r.len() as u64;
            ends.push(at);
        }
        Some(Snapshot { revision: self.revision, head, recs, ends, len: at, name: snapshot_name(&self.info) })
    }
}

/// Ids in `map` that belong to `owner` ("owner" itself and "owner#k").
fn owned_ids<'a, V>(map: &'a BTreeMap<String, V>, owner: &str) -> impl Iterator<Item = String> + 'a {
    let exact = map.contains_key(owner).then(|| owner.to_string());
    let lo = format!("{owner}#");
    let hi = format!("{owner}$"); // '$' follows '#' in ASCII: the range is exactly "owner#..."
    exact.into_iter().chain(map.range(lo..hi).map(|(k, _)| k.clone()))
}

/// Copies out records whose body is less than half alive, so old bodies can be freed.
fn compact(objects: &mut BTreeMap<String, Rec>) {
    let mut live: HashMap<*const Vec<u8>, usize> = HashMap::new();
    for r in objects.values() {
        *live.entry(Arc::as_ptr(&r.body)).or_default() += r.len();
    }
    for r in objects.values_mut() {
        let used = live.get(&Arc::as_ptr(&r.body)).copied().unwrap_or(0);
        if used * 2 < r.body.len() {
            let own = r.bytes().to_vec();
            let n = own.len();
            r.body = Arc::new(own);
            r.range = 0..n;
        }
    }
}

/// File name of a snapshot: the document's name without its extension, then the source.
pub fn snapshot_name(info: &DocInfo) -> String {
    let doc = info.document.rsplit(['/', '\\']).next().unwrap_or("");
    let base = doc.rsplit_once('.').map(|(b, _)| b).filter(|b| !b.is_empty()).unwrap_or(doc);
    let base: String = base.chars().filter(|c| !c.is_control() && !"<>:\"/\\|?*".contains(*c)).take(80).collect();
    let base = if base.trim().is_empty() { "Model".to_string() } else { base.trim().to_string() };
    let src = match info.source.as_str() {
        "rhino" => "Rhino",
        "revit" => "Revit",
        _ => "link",
    };
    format!("{base} ({src} link).noorlink")
}

/// A model state as a .noorlink file, read in pieces (never one buffer).
pub struct Snapshot {
    pub revision: u64,
    head: Vec<u8>,
    recs: Vec<Rec>,
    /// End offset of each record in the file.
    ends: Vec<u64>,
    pub len: u64,
    pub name: String,
}

impl Snapshot {
    /// Up to `max` bytes from `offset` (fewer at the end).
    pub fn read(&self, offset: u64, max: usize) -> Vec<u8> {
        let end = offset.saturating_add(max as u64).min(self.len);
        if offset >= end {
            return Vec::new();
        }
        let mut out = Vec::with_capacity((end - offset) as usize);
        let mut at = offset;
        let hl = self.head.len() as u64;
        if at < hl {
            let e = end.min(hl);
            out.extend_from_slice(&self.head[at as usize..e as usize]);
            at = e;
        }
        // First record that ends after `at`.
        let mut k = self.ends.partition_point(|&e| e <= at);
        while at < end && k < self.recs.len() {
            let r_end = self.ends[k];
            let r_start = r_end - self.recs[k].len() as u64;
            let s = (at - r_start) as usize;
            let e = (end.min(r_end) - r_start) as usize;
            out.extend_from_slice(&self.recs[k].bytes()[s..e]);
            at = r_start + e as u64;
            k += 1;
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::super::protocol::tests::cube;
    use super::super::protocol::{encode_frame, parse_frame};
    use super::*;
    use serde_json::json;

    fn send(m: &mut LinkModel, kind: u16, meta: serde_json::Value, payload: &[u8]) -> Result<Outcome, LinkError> {
        let body = Arc::new(encode_frame(kind, &meta, payload));
        let f = parse_frame(&body)?;
        m.apply(&f, &body)
    }

    const S: &str = "session-1";

    fn tables() -> serde_json::Value {
        json!([{ "i": 0, "name": "Walls" }, { "i": 7, "name": "Site", "role": "context" }])
    }
    fn mats() -> serde_json::Value {
        json!([{ "i": 0, "name": "Concrete", "color": [200, 200, 200], "opacity": 1.0 }, { "i": 1, "name": "Glass", "color": [150, 200, 220], "opacity": 0.3, "glass": true }])
    }

    fn full_sync(m: &mut LinkModel) -> u64 {
        send(m, 1, json!({"session": S, "seq": 0, "full": true, "source": "rhino", "document": "C:\\work\\House.3dm", "units": "mm", "layers": tables(), "materials": mats()}), &[]).unwrap();
        let mut p = cube("A", 0, 0, [0.0; 3]);
        p.extend(cube("B", 7, 1, [5.0, 0.0, 0.0]));
        p.extend(cube("C#0", 0, 0, [9.0, 0.0, 0.0]));
        p.extend(cube("C#1", 7, 1, [9.0, 3.0, 0.0]));
        send(m, 2, json!({"session": S, "seq": 1}), &p).unwrap();
        match send(m, 4, json!({"session": S, "seq": 2}), &[]).unwrap() {
            Outcome::Committed(r) | Outcome::Unchanged(r) => r,
            o => panic!("{o:?}"),
        }
    }

    fn ids(m: &LinkModel) -> Vec<String> {
        m.objects.keys().cloned().collect()
    }

    #[test]
    fn full_sync_then_delta() {
        let mut m = LinkModel::default();
        assert_eq!(full_sync(&mut m), 1);
        assert_eq!(ids(&m), ["A", "B", "C#0", "C#1"]);
        assert_eq!(m.counts().triangles, 48);
        assert_eq!(m.info.units, "mm");
        // Delta: B changes, C (both pieces) goes, D comes.
        send(&mut m, 1, json!({"session": S, "seq": 3}), &[]).unwrap();
        let mut p = cube("B", 0, 0, [6.0, 0.0, 0.0]);
        p.extend(cube("D", 0, 0, [0.0, 9.0, 0.0]));
        send(&mut m, 2, json!({"session": S, "seq": 4}), &p).unwrap();
        send(&mut m, 3, json!({"session": S, "seq": 5, "ids": ["C"]}), &[]).unwrap();
        assert_eq!(send(&mut m, 4, json!({"session": S, "seq": 6}), &[]).unwrap(), Outcome::Committed(2));
        assert_eq!(ids(&m), ["A", "B", "D"]);
        assert_eq!(protocol::parse_record(m.objects["B"].bytes(), 0).unwrap().layer, 0);
    }

    #[test]
    fn an_upsert_replaces_all_pieces_of_its_owner() {
        let mut m = LinkModel::default();
        full_sync(&mut m);
        send(&mut m, 1, json!({"session": S, "seq": 3}), &[]).unwrap();
        send(&mut m, 2, json!({"session": S, "seq": 4}), &cube("C#5", 0, 0, [0.0; 3])).unwrap();
        send(&mut m, 4, json!({"session": S, "seq": 5}), &[]).unwrap();
        assert_eq!(ids(&m), ["A", "B", "C#5"]);
    }

    #[test]
    fn a_gap_or_unknown_session_asks_for_a_full_sync_and_changes_nothing() {
        let mut m = LinkModel::default();
        full_sync(&mut m);
        let e = send(&mut m, 1, json!({"session": S, "seq": 9}), &[]).unwrap_err();
        assert_eq!((e.status, e.code), (409, "resync"));
        // After a failure only a full begin is accepted, even with the right seq.
        assert_eq!(send(&mut m, 1, json!({"session": S, "seq": 3}), &[]).unwrap_err().code, "resync");
        assert_eq!(send(&mut m, 1, json!({"session": "other-session", "seq": 1}), &[]).unwrap_err().code, "resync");
        assert_eq!(ids(&m), ["A", "B", "C#0", "C#1"]);
        assert_eq!(m.revision, 1);
        // A full sync recovers (the same model again: no new revision).
        assert_eq!(full_sync(&mut m), 1);
        assert_eq!(send(&mut m, 1, json!({"session": S, "seq": 3}), &[]).unwrap(), Outcome::Open);
    }

    #[test]
    fn identical_commits_make_no_new_revision() {
        let mut m = LinkModel::default();
        assert_eq!(full_sync(&mut m), 1);
        let delta = |m: &mut LinkModel, seq: u64, meta: serde_json::Value, recs: &[u8], ids: &[&str]| {
            send(m, 1, json!({"session": S, "seq": seq}), &[]).unwrap();
            let mut meta = meta;
            meta["session"] = json!(S);
            meta["seq"] = json!(seq + 1);
            if recs.is_empty() {
                send(m, 1 + 2, json!({"session": S, "seq": seq + 1, "materials": meta.get("materials").cloned().unwrap_or(json!([]))}), &[]).unwrap();
            } else {
                send(m, 2, meta, recs).unwrap();
            }
            send(m, 3, json!({"session": S, "seq": seq + 2, "ids": ids}), &[]).unwrap();
            send(m, 4, json!({"session": S, "seq": seq + 3}), &[]).unwrap()
        };
        // The same B again (a Revit comment edited, a Rhino object renamed): nothing changes.
        assert_eq!(delta(&mut m, 3, json!({}), &cube("B", 7, 1, [5.0, 0.0, 0.0]), &[]), Outcome::Unchanged(1));
        // Both pieces of C again: unchanged. Only one of them: C#1 is gone, a change.
        let mut c = cube("C#0", 0, 0, [9.0, 0.0, 0.0]);
        c.extend(cube("C#1", 7, 1, [9.0, 3.0, 0.0]));
        assert_eq!(delta(&mut m, 7, json!({}), &c, &[]), Outcome::Unchanged(1));
        // A table entry restated as it is: unchanged; redefined (a colour): a change.
        assert_eq!(delta(&mut m, 11, json!({"materials": [mats()[0].clone()]}), &[], &[]), Outcome::Unchanged(1));
        let mut red = mats()[0].clone();
        red["color"] = json!([200, 0, 0]);
        assert_eq!(delta(&mut m, 15, json!({"materials": [red]}), &[], &[]), Outcome::Committed(2));
        // A new object, or a deleted one: a change.
        assert_eq!(delta(&mut m, 19, json!({}), &cube("D", 0, 0, [0.0; 3]), &[]), Outcome::Committed(3));
        assert_eq!(delta(&mut m, 23, json!({}), &[], &["D"]), Outcome::Committed(4));
        // Deleting what does not exist: nothing changes.
        assert_eq!(delta(&mut m, 27, json!({}), &[], &["nope"]), Outcome::Unchanged(4));
        // Moved by a millimetre: a change.
        assert_eq!(delta(&mut m, 31, json!({}), &cube("A", 0, 0, [0.001, 0.0, 0.0]), &[]), Outcome::Committed(5));
        // New true north in a delta begin: a change, with no geometry at all.
        send(&mut m, 1, json!({"session": S, "seq": 35, "trueNorth": [1.0, 0.0]}), &[]).unwrap();
        assert_eq!(send(&mut m, 4, json!({"session": S, "seq": 36}), &[]).unwrap(), Outcome::Committed(6));
        assert_eq!(m.info.true_north, Some([1.0, 0.0]));
        // Counts kept incrementally agree with a recount.
        assert_eq!(m.bytes, m.objects.values().map(|r| r.len() as u64).sum::<u64>());
        assert_eq!(m.triangles, 48);
    }

    #[test]
    fn a_second_program_cannot_take_an_active_link_without_asking() {
        let mut m = LinkModel::default();
        let begin = |session: &str, client: &str, take: bool| json!({"session": session, "seq": 0, "full": true, "source": "revit", "app": "Revit 2027", "document": "Tower.rvt", "client": client, "takeOver": take, "layers": tables(), "materials": mats()});
        send(&mut m, 1, begin("rhino-session", "rhino-client", false), &[]).unwrap();
        send(&mut m, 2, json!({"session": "rhino-session", "seq": 1}), &cube("A", 0, 0, [0.0; 3])).unwrap();
        send(&mut m, 4, json!({"session": "rhino-session", "seq": 2}), &[]).unwrap();
        // Revit tries: refused with "taken", and Rhino's session goes on untouched.
        let e = send(&mut m, 1, begin("revit-session", "revit-client", false), &[]).unwrap_err();
        assert_eq!((e.status, e.code), (409, "taken"));
        assert!(e.message.contains("Revit 2027") && e.message.contains("Tower.rvt"), "{}", e.message);
        assert_eq!(send(&mut m, 1, json!({"session": "rhino-session", "seq": 3}), &[]).unwrap(), Outcome::Open);
        assert_eq!(send(&mut m, 4, json!({"session": "rhino-session", "seq": 4}), &[]).unwrap(), Outcome::Unchanged(1));
        // A frame of a stranger does not break Rhino's session either.
        assert_eq!(send(&mut m, 4, json!({"session": "stranger-1", "seq": 9}), &[]).unwrap_err().code, "resync");
        assert_eq!(send(&mut m, 1, json!({"session": "rhino-session", "seq": 5}), &[]).unwrap(), Outcome::Open);
        send(&mut m, 4, json!({"session": "rhino-session", "seq": 6}), &[]).unwrap();
        // Rhino itself may always start again (a resync: same client, new session).
        assert_eq!(send(&mut m, 1, begin("rhino-session-2", "rhino-client", false), &[]).unwrap(), Outcome::Open);
        send(&mut m, 4, json!({"session": "rhino-session-2", "seq": 1}), &[]).unwrap();
        // Revit asks to take over: allowed.
        assert_eq!(send(&mut m, 1, begin("revit-session", "revit-client", true), &[]).unwrap(), Outcome::Open);
        send(&mut m, 4, json!({"session": "revit-session", "seq": 1}), &[]).unwrap();
        // An idle session (no frame for ACTIVE_WINDOW) can be replaced without asking by a third program.
        m.last_active = Some(Instant::now() - ACTIVE_WINDOW - Duration::from_secs(1));
        assert_eq!(send(&mut m, 1, begin("other-session", "other-client", false), &[]).unwrap(), Outcome::Open);
        // After bye the link is free at once.
        send(&mut m, 5, json!({"session": "other-session", "seq": 1}), &[]).unwrap();
        assert_eq!(send(&mut m, 1, begin("revit-session-2", "revit-client", false), &[]).unwrap(), Outcome::Open);
    }

    #[test]
    fn a_program_that_was_taken_over_does_not_take_the_link_back_when_the_new_one_is_idle() {
        // Re-review N2: Rhino is linked, Revit takes over, then sits idle for over 30 s.
        let mut m = LinkModel::default();
        let begin = |session: &str, client: &str, take: bool| json!({"session": session, "seq": 0, "full": true, "source": "test", "app": client, "document": "D", "client": client, "takeOver": take, "layers": tables(), "materials": mats()});
        send(&mut m, 1, begin("rhino-session-1", "rhino-client", false), &[]).unwrap();
        send(&mut m, 4, json!({"session": "rhino-session-1", "seq": 1}), &[]).unwrap();
        send(&mut m, 1, begin("revit-session-1", "revit-client", true), &[]).unwrap();
        send(&mut m, 4, json!({"session": "revit-session-1", "seq": 1}), &[]).unwrap();
        m.last_active = Some(Instant::now() - ACTIVE_WINDOW - Duration::from_secs(1));
        // Rhino's next delta is told "taken" (not "resync"), and so is a full sync without takeOver.
        assert_eq!(send(&mut m, 1, json!({"session": "rhino-session-1", "seq": 2}), &[]).unwrap_err().code, "taken");
        let e = send(&mut m, 1, begin("rhino-session-2", "rhino-client", false), &[]).unwrap_err();
        assert_eq!((e.status, e.code), (409, "taken"));
        assert!(e.message.contains("revit-client"), "{}", e.message);
        assert_eq!(m.client(), Some("revit-client"));
        // Asked explicitly, Rhino may take it back; then Revit is the displaced one.
        assert_eq!(send(&mut m, 1, begin("rhino-session-3", "rhino-client", true), &[]).unwrap(), Outcome::Open);
        send(&mut m, 4, json!({"session": "rhino-session-3", "seq": 1}), &[]).unwrap();
        m.last_active = Some(Instant::now() - ACTIVE_WINDOW - Duration::from_secs(1));
        assert_eq!(send(&mut m, 1, begin("revit-session-2", "revit-client", false), &[]).unwrap_err().code, "taken");
        // After the owner's bye, anyone may link again.
        send(&mut m, 5, json!({"session": "rhino-session-3", "seq": 2}), &[]).unwrap();
        assert_eq!(send(&mut m, 1, begin("revit-session-3", "revit-client", false), &[]).unwrap(), Outcome::Open);
    }

    #[test]
    fn a_failed_transaction_leaves_the_model_as_it_was() {
        let mut m = LinkModel::default();
        full_sync(&mut m);
        send(&mut m, 1, json!({"session": S, "seq": 3}), &[]).unwrap();
        // Layer 3 is not in any table: refused, transaction dropped.
        let e = send(&mut m, 2, json!({"session": S, "seq": 4}), &cube("Z", 3, 0, [0.0; 3])).unwrap_err();
        assert_eq!(e.status, 400);
        assert!(!m.in_transaction());
        assert_eq!(ids(&m), ["A", "B", "C#0", "C#1"]);
        // A full sync must define its tables again: the old ones do not count.
        send(&mut m, 1, json!({"session": "session-2", "seq": 0, "full": true, "source": "revit", "takeOver": true}), &[]).unwrap();
        assert!(send(&mut m, 2, json!({"session": "session-2", "seq": 1}), &cube("Z", 0, 0, [0.0; 3])).is_err());
        assert_eq!(m.revision, 1);
    }

    #[test]
    fn a_full_begin_must_start_at_zero_and_name_its_source() {
        let mut m = LinkModel::default();
        assert_eq!(send(&mut m, 1, json!({"session": S, "seq": 1, "full": true, "source": "rhino"}), &[]).unwrap_err().code, "resync");
        assert_eq!(send(&mut m, 1, json!({"session": S, "seq": 0, "full": true}), &[]).unwrap_err().code, "badFrame");
        assert!(m.snapshot().is_none());
    }

    #[test]
    fn delete_inside_a_transaction_wins_over_an_earlier_upsert() {
        let mut m = LinkModel::default();
        full_sync(&mut m);
        send(&mut m, 1, json!({"session": S, "seq": 3}), &[]).unwrap();
        send(&mut m, 2, json!({"session": S, "seq": 4}), &cube("E", 0, 0, [0.0; 3])).unwrap();
        send(&mut m, 3, json!({"session": S, "seq": 5, "ids": ["E", "A"]}), &[]).unwrap();
        send(&mut m, 4, json!({"session": S, "seq": 6}), &[]).unwrap();
        assert_eq!(ids(&m), ["B", "C#0", "C#1"]);
    }

    #[test]
    fn bye_ends_the_session_but_keeps_the_model() {
        let mut m = LinkModel::default();
        full_sync(&mut m);
        assert_eq!(send(&mut m, 5, json!({"session": S, "seq": 3}), &[]).unwrap(), Outcome::Closed);
        assert!(m.session().is_none());
        assert_eq!(m.counts().objects, 4);
        assert_eq!(send(&mut m, 1, json!({"session": S, "seq": 4}), &[]).unwrap_err().code, "resync");
    }

    #[test]
    fn snapshot_pieces_join_to_the_whole_file() {
        let mut m = LinkModel::default();
        full_sync(&mut m);
        let s = m.snapshot().unwrap();
        assert_eq!(s.name, "House (Rhino link).noorlink");
        let whole = s.read(0, usize::MAX);
        assert_eq!(whole.len() as u64, s.len);
        assert_eq!(&whole[0..8], b"NOORLINK");
        // Any piece size gives the same bytes.
        for piece in [1usize, 3, 7, 64, 1000] {
            let mut joined = Vec::new();
            let mut o = 0u64;
            while o < s.len {
                let p = s.read(o, piece);
                assert!(!p.is_empty() && p.len() <= piece);
                o += p.len() as u64;
                joined.extend(p);
            }
            assert_eq!(joined, whole, "piece {piece}");
        }
        assert!(s.read(s.len, 10).is_empty());
        // Header: JSON with the tables, then records in id order (deterministic bytes).
        let jl = u32::from_le_bytes(whole[12..16].try_into().unwrap()) as usize;
        let h: serde_json::Value = serde_json::from_slice(&whole[16..16 + jl]).unwrap();
        assert_eq!(h["format"], "noorlink");
        assert_eq!(h["layers"][1]["role"], "context");
        assert_eq!(h["materials"][1]["glass"], true);
        assert_eq!(h["objects"], 4);
        let first = 16 + protocol::pad4(jl);
        assert_eq!(protocol::parse_record(&whole, first).unwrap().id, "A");
        // The same content gives the same bytes again.
        let mut m2 = LinkModel::default();
        full_sync(&mut m2);
        assert_eq!(m2.snapshot().unwrap().read(0, usize::MAX), whole);
    }

    /// The snapshot of `full_sync` is committed as test/fixtures/link/house.noorlink; the TS reader
    /// (test/link.test.ts) and the plugins' C# encoder (plugins/tests) read the same bytes, so the
    /// three implementations cannot drift apart. NOOR_WRITE_FIXTURES=1 writes it again.
    #[test]
    fn snapshot_matches_the_shared_fixture() {
        let mut m = LinkModel::default();
        full_sync(&mut m);
        let bytes = m.snapshot().unwrap().read(0, usize::MAX);
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../test/fixtures/link/house.noorlink");
        if std::env::var("NOOR_WRITE_FIXTURES").as_deref() == Ok("1") {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, &bytes).unwrap();
        }
        let saved = std::fs::read(&path).expect("test/fixtures/link/house.noorlink (NOOR_WRITE_FIXTURES=1 cargo test -p shams link)");
        assert_eq!(saved, bytes);
    }

    #[test]
    fn records_from_a_mostly_dead_body_are_copied_out() {
        let mut m = LinkModel::default();
        full_sync(&mut m);
        let body_a = Arc::as_ptr(&m.objects["A"].body);
        assert_eq!(body_a, Arc::as_ptr(&m.objects["B"].body), "one body, no copies");
        // Replace three of the four: A survives alone and gets its own buffer.
        send(&mut m, 1, json!({"session": S, "seq": 3}), &[]).unwrap();
        let mut p = cube("B", 0, 0, [0.0; 3]);
        p.extend(cube("C", 0, 0, [0.0; 3]));
        send(&mut m, 2, json!({"session": S, "seq": 4}), &p).unwrap();
        send(&mut m, 4, json!({"session": S, "seq": 5}), &[]).unwrap();
        assert_ne!(Arc::as_ptr(&m.objects["A"].body), body_a);
        assert_eq!(m.objects["A"].body.len(), m.objects["A"].len());
    }

    #[test]
    fn snapshot_names_are_safe() {
        let n = |d: &str, s: &str| snapshot_name(&DocInfo { document: d.into(), source: s.into(), ..Default::default() });
        assert_eq!(n("D:\\Projects\\Villa.3dm", "rhino"), "Villa (Rhino link).noorlink");
        assert_eq!(n("Tower.rvt", "revit"), "Tower (Revit link).noorlink");
        assert_eq!(n("", "rhino"), "Model (Rhino link).noorlink");
        assert_eq!(n("a:b*c?.rvt", "revit"), "abc (Revit link).noorlink");
    }

    #[test]
    fn stale_transactions_expire() {
        let mut m = LinkModel::default();
        send(&mut m, 1, json!({"session": S, "seq": 0, "full": true, "source": "rhino"}), &[]).unwrap();
        m.expire(Instant::now() + TX_TTL + Duration::from_secs(1));
        assert!(!m.in_transaction());
        assert_eq!(send(&mut m, 4, json!({"session": S, "seq": 1}), &[]).unwrap_err().code, "resync");
    }
}
