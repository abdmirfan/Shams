//! STL reader: the port of formats.ts isBinaryStl / readStl. Binary files go
//! the way three.js r187 STLLoader.parseBinary reads them; ASCII files use
//! our own scanner (double-precision recentring, one layer per solid).

use super::collector::{Collector, Part};
use super::types::{default_material, stem, ImportFail};
use super::Report;
use crate::jsnum;

/// formats.ts isBinaryStl.
pub fn is_binary_stl(bytes: &[u8]) -> bool {
    if bytes.len() < 84 {
        return false;
    }
    let n = u32::from_le_bytes([bytes[80], bytes[81], bytes[82], bytes[83]]) as u64;
    if 84 + n * 50 == bytes.len() as u64 {
        return true;
    }
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(512)]);
    let head = jsnum::trim_start(head.strip_prefix('\u{FEFF}').unwrap_or(&head));
    // !/^solid[\s\S]*facet/
    !(head.starts_with("solid") && head[5..].contains("facet"))
}

/// STLLoader's own isBinary (it decides which parser runs).
fn loader_is_binary(bytes: &[u8]) -> bool {
    let n = u32::from_le_bytes([bytes[80], bytes[81], bytes[82], bytes[83]]) as u64;
    if 80 + 4 + n * 50 == bytes.len() as u64 {
        return true;
    }
    !(0..5).any(|off| bytes.get(off..off + 5) == Some(b"solid"))
}

#[inline]
fn is_word(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// readStl. Returns the pre-offset.
pub fn read_stl(bytes: &[u8], file_name: &str, collector: &mut Collector, report: &mut Report) -> Result<[f64; 3], ImportFail> {
    if is_binary_stl(bytes) {
        // The loader must agree, and the file must hold every facet (else DataView throws in TS).
        if !loader_is_binary(bytes) {
            return Err(ImportFail::fallback("STL: binary by size rules but the loader would read it as text"));
        }
        let faces = u32::from_le_bytes([bytes[80], bytes[81], bytes[82], bytes[83]]) as usize;
        if 84 + faces * 50 > bytes.len() {
            return Err(ImportFail::fallback("STL: binary file shorter than its facet count"));
        }
        let f = |o: usize| f32::from_le_bytes([bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]]);
        let mut pos = crate::mem::try_capacity(faces * 9)?;
        let mut nor = crate::mem::try_capacity(faces * 9)?;
        for face in 0..faces {
            let s = 84 + face * 50;
            let n = [f(s), f(s + 4), f(s + 8)];
            for i in 1..=3 {
                let v = s + i * 12;
                pos.extend([f(v), f(v + 4), f(v + 8)]);
                nor.extend(n);
            }
        }
        if !pos.is_empty() {
            report.objects += 1;
            collector.add(Part { layer: stem(file_name), object_id: "o0".into(), name: None, position: pos, normal: Some(nor), index: None, matrix: None, material: default_material(), skipped: 0, skipped_box: None });
        }
        return Ok([0.0; 3]);
    }
    let text = String::from_utf8_lossy(bytes);
    let text: &str = text.strip_prefix('\u{FEFF}').unwrap_or(&text);
    let b = text.as_bytes();
    struct Solid {
        name: String,
        v: Vec<f64>,
    }
    let mut solids: Vec<Solid> = Vec::new();
    let mut cur: Option<usize> = None;
    // /\b(endsolid|solid|vertex)\b[ \t]*([^\r\n]*)/g
    let mut i = 0usize;
    while i < b.len() {
        let c = b[i];
        if !(c == b'e' || c == b's' || c == b'v') || (i > 0 && is_word(b[i - 1])) {
            i += 1;
            continue;
        }
        let kw: &[u8] = if b[i..].starts_with(b"endsolid") {
            b"endsolid"
        } else if b[i..].starts_with(b"solid") {
            b"solid"
        } else if b[i..].starts_with(b"vertex") {
            b"vertex"
        } else {
            i += 1;
            continue;
        };
        let mut j = i + kw.len();
        if j < b.len() && is_word(b[j]) {
            i += 1;
            continue;
        }
        while j < b.len() && (b[j] == b' ' || b[j] == b'\t') {
            j += 1;
        }
        let s = j;
        while j < b.len() && b[j] != b'\r' && b[j] != b'\n' {
            j += 1;
        }
        let rest = &text[s..j];
        match kw {
            b"solid" => {
                let n = jsnum::trim(rest);
                solids.push(Solid { name: if n.is_empty() { stem(file_name) } else { n.to_string() }, v: Vec::new() });
                cur = Some(solids.len() - 1);
            }
            b"vertex" => {
                let ci = match cur {
                    Some(ci) => ci,
                    None => {
                        solids.push(Solid { name: stem(file_name), v: Vec::new() });
                        cur = Some(solids.len() - 1);
                        solids.len() - 1
                    }
                };
                // m[2].trim().split(/\s+/) then +p[0], +p[1], +p[2] (missing -> NaN, "" -> 0).
                let t = jsnum::trim(rest);
                let mut it = t.split(jsnum::is_js_space).filter(|x| !x.is_empty());
                let first = if t.is_empty() { Some("") } else { it.next() };
                let p = [first, it.next(), it.next()];
                crate::mem::grow(&mut solids[ci].v, 3)?;
                solids[ci].v.extend(p.iter().map(|x| x.map(jsnum::to_number).unwrap_or(f64::NAN)));
            }
            _ => cur = None,
        }
        i = j.max(i + 1);
    }
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for s in &solids {
        for (i, &x) in s.v.iter().enumerate() {
            let k = i % 3;
            // Only finite values count (review S3; formats.ts readStl).
            if !x.is_finite() {
                continue;
            }
            if x < lo[k] {
                lo[k] = x;
            }
            if x > hi[k] {
                hi[k] = x;
            }
        }
    }
    let mut pre = [0f64; 3];
    for k in 0..3 {
        if lo[k] <= hi[k] {
            pre[k] = jsnum::round((lo[k] + hi[k]) / 2.0);
        }
    }
    for (i, s) in solids.into_iter().enumerate() {
        let n = s.v.len() - s.v.len() % 9;
        if n == 0 {
            continue;
        }
        let mut pos: Vec<f32> = crate::mem::try_capacity(n)?;
        pos.extend((0..n).map(|j| (s.v[j] - pre[j % 3]) as f32));
        report.objects += 1;
        collector.add(Part { layer: s.name.clone(), object_id: format!("o{i}"), name: Some(s.name), position: pos, normal: None, index: None, matrix: None, material: default_material(), skipped: 0, skipped_box: None });
    }
    Ok(pre)
}
