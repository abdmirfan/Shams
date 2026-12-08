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
pub mod split;
pub mod stl;
pub mod types;
pub mod units;

use crate::bvh::{self, BuildOptions, Triangles};
use crate::progress::Progress;
use crate::wire::{Reader, Writer};
use collector::Collector;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use types::{default_role, ImportFail, Layer};

/// types.ts MAX_FILE_BYTES.
pub const MAX_FILE_BYTES: u64 = 1_610_612_736;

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

/// hash.ts combinedSha256 (names sorted as JS sorts strings: by UTF-16 code units).
pub fn combined_sha256(main_name: &str, main_sha: &str, companions: &[(String, Vec<u8>)]) -> Option<String> {
    if companions.is_empty() {
        return None;
    }
    let mut names: Vec<&(String, Vec<u8>)> = companions.iter().collect();
    names.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
    let mut text = format!("{main_name}\t{main_sha}\n");
    for (n, b) in names {
        text.push_str(&format!("{n}\t{}\n", sha256_hex(b)));
    }
    Some(sha256_hex(text.as_bytes()))
}

/// TextDecoder("utf-8").decode: lossy, BOM dropped.
fn decode(bytes: &[u8]) -> String {
    let s = String::from_utf8_lossy(bytes).into_owned();
    match s.strip_prefix('\u{FEFF}') {
        Some(t) => t.to_string(),
        None => s,
    }
}

/// Everything the import produces before encoding.
pub struct Imported {
    pub report: Map<String, Value>,
    pub layers: Vec<Layer>,
    /// Seconds per stage (hash, parse, merge, split, bvh), for the perf tests.
    pub timings: Vec<(&'static str, f64)>,
}

/// parse.ts parseModel + finishParse + split.ts prepareLayers, for OBJ and STL.
pub fn import(name: &str, bytes: &[u8], companions: &[(String, Vec<u8>)], options: Value, progress: &Progress) -> Result<Imported, ImportFail> {
    if bytes.is_empty() {
        return Err(ImportFail::new("empty"));
    }
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(ImportFail::new("tooBig").with("gb", "1.5"));
    }
    let ext = name.rsplit('.').next().unwrap_or("").to_lowercase();
    let format = match ext.as_str() {
        "obj" => "obj",
        "stl" => "stl",
        _ => return Err(ImportFail::fallback("format not handled by the native importer")),
    };
    let default_up = if format == "obj" { "y" } else { "z" };
    let mut timings = Vec::new();
    let mut t0 = std::time::Instant::now();
    let mut lap = |label: &'static str| {
        timings.push((label, t0.elapsed().as_secs_f64()));
        t0 = std::time::Instant::now();
    };
    progress.stage("read", 0);
    let sha = sha256_hex(bytes);
    let combined = combined_sha256(name, &sha, companions);
    let mut report = Report::default();
    let mut collector = Collector::new();
    lap("hash");
    progress.stage("parse", 0);
    let pre = if format == "obj" {
        let text = decode(bytes);
        if crate::jsnum::trim(&text).is_empty() {
            return Err(ImportFail::new("empty"));
        }
        let comp: Vec<(String, String)> = companions.iter().map(|(n, b)| (n.clone(), decode(b))).collect();
        let mtl = obj::find_mtl(&text, &comp);
        obj::read_obj(&text, &mut collector, &mut report, mtl, progress)?
    } else {
        stl::read_stl(bytes, name, &mut collector, &mut report)?
    };
    if progress.cancelled() {
        return Err(ImportFail::new("aborted"));
    }
    lap("parse");
    let out = collector.finish(progress);
    lap("merge");
    if out.triangles == 0 {
        if report.skipped_no_mesh > 0 {
            return Err(ImportFail::new("noMesh").with("n", report.skipped_no_mesh));
        }
        return Err(ImportFail::new("noGeometry").with("other", report.skipped_other));
    }
    let (up, ambiguous) = units::detect_up_axis(out.axis_area, default_up);
    if ambiguous {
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
            return Err(ImportFail::new("aborted"));
        }
        let n = l.index.len() / 3;
        if l.objects.len() <= 1 && n > 1 {
            progress.stage("split", 1000);
            if let Some(r) = split::split_into_pieces(&l.position, &l.index, &l.groups, Some(progress)) {
                l.index = r.index;
                l.groups = r.groups;
                if r.ranges.len() > 1 {
                    l.objects = r.ranges.iter().enumerate().map(|(i, &(s, c))| types::ObjectRange { id: format!("part{i}"), name: String::new(), start: s, count: c }).collect();
                }
                flipped += r.flipped;
            }
        }
        l.pieces = true;
    }
    lap("split");
    let total: usize = layers.iter().map(|l| l.index.len() / 3).sum();
    progress.stage("bvh", total as u64);
    let mut done = 0u64;
    for l in layers.iter_mut() {
        if progress.cancelled() {
            return Err(ImportFail::new("aborted"));
        }
        let b = crate::pool().install(|| bvh::build(&Triangles { pos: &l.position, index: Some(&l.index) }, BuildOptions::default()));
        l.bvh = Some((b.nodes, b.order));
        done += (l.index.len() / 3) as u64;
        progress.set_done(done);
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
    if flipped > 0 {
        r.insert("normalsFixed".into(), json!(flipped));
    }
    r.insert("options".into(), if options.is_object() { options } else { json!({}) });
    r.insert("edgesOff".into(), json!(out.edges_off));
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

/// Encodes an import result as NCB1 (see the module comment).
pub fn encode(mut imp: Imported, seconds: f64) -> Vec<u8> {
    let mut w = Writer::new(Value::Null);
    let mut layers = Vec::new();
    let timings = std::mem::take(&mut imp.timings);
    for (i, l) in imp.layers.into_iter().enumerate() {
        let p = format!("l{i}.");
        w.f32s(&format!("{p}position"), &l.position);
        w.f32s(&format!("{p}normal"), &l.normal);
        w.u32s(&format!("{p}index"), &l.index);
        if let Some(e) = &l.edges {
            w.f32s(&format!("{p}edges"), e);
        }
        if let Some((nodes, order)) = &l.bvh {
            w.u32s(&format!("{p}bvh"), nodes);
            w.u32s(&format!("{p}order"), order);
        }
        let mut lm = Map::new();
        lm.insert("name".into(), json!(l.name));
        lm.insert("groups".into(), json!(l.groups.iter().map(|g| json!({"start": g.start, "count": g.count, "materialIndex": g.material_index})).collect::<Vec<_>>()));
        lm.insert("materials".into(), Value::Array(l.materials.iter().map(material_json).collect()));
        // Split pieces (id "part<i>", no name) go as two arrays; source objects as JSON.
        let parts = l.objects.len() > 1 && l.objects.iter().enumerate().all(|(k, o)| o.name.is_empty() && o.id == format!("part{k}"));
        if parts {
            let s: Vec<u32> = l.objects.iter().map(|o| o.start).collect();
            let c: Vec<u32> = l.objects.iter().map(|o| o.count).collect();
            w.u32s(&format!("{p}partStart"), &s);
            w.u32s(&format!("{p}partCount"), &c);
            lm.insert("parts".into(), json!(l.objects.len()));
        } else {
            lm.insert("objects".into(), json!(l.objects.iter().map(|o| json!({"id": o.id, "name": o.name, "start": o.start, "count": o.count})).collect::<Vec<_>>()));
        }
        lm.insert("edges".into(), json!(l.edges.is_some()));
        lm.insert("pieces".into(), json!(l.pieces));
        layers.push(Value::Object(lm));
    }
    w.set_meta(json!({ "report": Value::Object(imp.report), "layers": layers, "seconds": seconds, "timings": timings.iter().map(|(k, v)| json!([k, v])).collect::<Vec<_>>() }));
    w.finish()
}

/// Import job (ops.rs "import").
pub fn run(r: &Reader, progress: &Progress) -> Result<Vec<u8>, String> {
    let name = r.meta.get("name").and_then(|v| v.as_str()).ok_or("import: meta.name missing")?.to_string();
    let bytes = r.u8_slice("file")?.ok_or("import: array file missing")?;
    let names: Vec<String> = r.meta.get("companions").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
    let mut companions = Vec::new();
    for (i, n) in names.into_iter().enumerate() {
        let b = r.u8_slice(&format!("companion{i}"))?.ok_or_else(|| format!("import: array companion{i} missing"))?;
        companions.push((n, b.to_vec()));
    }
    let options = r.meta.get("options").cloned().unwrap_or(json!({}));
    let t0 = std::time::Instant::now();
    match import(&name, bytes, &companions, options, progress) {
        Ok(imp) => Ok(encode(imp, t0.elapsed().as_secs_f64())),
        Err(e) => Err(e.to_json()),
    }
}
