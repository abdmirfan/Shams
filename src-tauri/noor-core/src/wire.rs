//! "NCB1" container: typed arrays plus a JSON header in one byte buffer.
//! Used for IPC bodies (both directions) and for the CLI's files, so the
//! WebView reads results as typed-array views on one ArrayBuffer without
//! copying (TS reader: src/native/wire.ts).
//!
//! Layout (little-endian):
//!   0..4    b"NCB1"
//!   4..8    u32 header length H
//!   8..8+H  UTF-8 JSON {"meta": {...}, "arrays": [{"name", "type", "offset", "length"}]}
//!   then the arrays, each at an 8-byte aligned absolute `offset`, `length` elements.
//! Types: "f32" "f64" "u32" "i32" "u16" "u8".

use serde::{Deserialize, Serialize};
use serde_json::Value;

const MAGIC: &[u8; 4] = b"NCB1";

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ArrayInfo {
    pub name: String,
    #[serde(rename = "type")]
    pub ty: String,
    pub offset: usize,
    pub length: usize,
}

#[derive(Serialize, Deserialize, Debug, Default)]
struct Header {
    meta: Value,
    arrays: Vec<ArrayInfo>,
}

fn elem_size(ty: &str) -> Option<usize> {
    Some(match ty {
        "f64" => 8,
        "f32" | "u32" | "i32" => 4,
        "u16" => 2,
        "u8" => 1,
        _ => return None,
    })
}

/// Builds a container. Arrays are kept as bytes until `finish`.
#[derive(Default)]
pub struct Writer {
    meta: Value,
    parts: Vec<(String, &'static str, Vec<u8>, usize)>,
}

macro_rules! put_fn {
    ($name:ident, $t:ty, $tag:literal) => {
        pub fn $name(&mut self, name: &str, v: &[$t]) -> &mut Self {
            let mut b = Vec::with_capacity(v.len() * std::mem::size_of::<$t>());
            for x in v {
                b.extend_from_slice(&x.to_le_bytes());
            }
            self.parts.push((name.to_string(), $tag, b, v.len()));
            self
        }
    };
}

impl Writer {
    pub fn new(meta: Value) -> Self {
        Writer { meta, parts: Vec::new() }
    }
    pub fn set_meta(&mut self, meta: Value) {
        self.meta = meta;
    }
    put_fn!(f32s, f32, "f32");
    put_fn!(f64s, f64, "f64");
    put_fn!(u32s, u32, "u32");
    put_fn!(i32s, i32, "i32");
    put_fn!(u16s, u16, "u16");
    pub fn u8s(&mut self, name: &str, v: &[u8]) -> &mut Self {
        self.parts.push((name.to_string(), "u8", v.to_vec(), v.len()));
        self
    }

    pub fn finish(self) -> Vec<u8> {
        // Offsets depend on the header length, which depends on the offsets'
        // digits: iterate until stable (twice at most in practice).
        let mut header_len_guess = 64 + self.parts.len() * 80;
        loop {
            let start = align8(8 + header_len_guess);
            let mut off = start;
            let mut arrays = Vec::with_capacity(self.parts.len());
            for (name, ty, bytes, len) in &self.parts {
                arrays.push(ArrayInfo { name: name.clone(), ty: ty.to_string(), offset: off, length: *len });
                off = align8(off + bytes.len());
            }
            let header = serde_json::to_vec(&Header { meta: self.meta.clone(), arrays }).expect("header json");
            if header.len() <= header_len_guess {
                let mut out = Vec::with_capacity(off);
                out.extend_from_slice(MAGIC);
                out.extend_from_slice(&(header_len_guess as u32).to_le_bytes());
                out.extend_from_slice(&header);
                out.resize(8 + header_len_guess, b' '); // JSON may be followed by spaces
                out.resize(start, 0);
                for (_, _, bytes, _) in &self.parts {
                    out.extend_from_slice(bytes);
                    let a = align8(out.len());
                    out.resize(a, 0);
                }
                return out;
            }
            header_len_guess = header.len() + 16;
        }
    }
}

fn align8(n: usize) -> usize {
    (n + 7) & !7
}

/// A parsed container (borrows the bytes).
pub struct Reader<'a> {
    bytes: &'a [u8],
    pub meta: Value,
    arrays: Vec<ArrayInfo>,
}

macro_rules! get_fn {
    ($name:ident, $t:ty, $tag:literal) => {
        /// Copy of the named array (missing -> None, wrong type -> Err).
        pub fn $name(&self, name: &str) -> Result<Option<Vec<$t>>, String> {
            let Some(a) = self.arrays.iter().find(|a| a.name == name) else { return Ok(None) };
            if a.ty != $tag {
                return Err(format!("array {name}: type {} expected {}", a.ty, $tag));
            }
            const S: usize = std::mem::size_of::<$t>();
            let b = &self.bytes[a.offset..a.offset + a.length * S];
            Ok(Some(b.chunks_exact(S).map(|c| <$t>::from_le_bytes(c.try_into().unwrap())).collect()))
        }
    };
}

impl<'a> Reader<'a> {
    pub fn parse(bytes: &'a [u8]) -> Result<Self, String> {
        if bytes.len() < 8 || &bytes[0..4] != MAGIC {
            return Err("not an NCB1 buffer".into());
        }
        let h = u32::from_le_bytes(bytes[4..8].try_into().unwrap()) as usize;
        if 8 + h > bytes.len() {
            return Err("NCB1 header truncated".into());
        }
        let header: Header = serde_json::from_slice(trim_spaces(&bytes[8..8 + h])).map_err(|e| format!("NCB1 header: {e}"))?;
        for a in &header.arrays {
            let s = elem_size(&a.ty).ok_or_else(|| format!("array {}: unknown type {}", a.name, a.ty))?;
            let end = a.length.checked_mul(s).and_then(|n| n.checked_add(a.offset)).ok_or("NCB1 array size overflow")?;
            if end > bytes.len() {
                return Err(format!("array {} runs past the end of the buffer", a.name));
            }
        }
        Ok(Reader { bytes, meta: header.meta, arrays: header.arrays })
    }
    pub fn arrays(&self) -> &[ArrayInfo] {
        &self.arrays
    }
    pub fn has(&self, name: &str) -> bool {
        self.arrays.iter().any(|a| a.name == name)
    }
    get_fn!(f32s, f32, "f32");
    get_fn!(f64s, f64, "f64");
    get_fn!(u32s, u32, "u32");
    get_fn!(i32s, i32, "i32");
    get_fn!(u16s, u16, "u16");
    pub fn u8s(&self, name: &str) -> Result<Option<Vec<u8>>, String> {
        let Some(a) = self.arrays.iter().find(|a| a.name == name) else { return Ok(None) };
        if a.ty != "u8" {
            return Err(format!("array {name}: type {} expected u8", a.ty));
        }
        Ok(Some(self.bytes[a.offset..a.offset + a.length].to_vec()))
    }
    /// The named u8 array without a copy.
    pub fn u8_slice(&self, name: &str) -> Result<Option<&'a [u8]>, String> {
        let Some(a) = self.arrays.iter().find(|a| a.name == name) else { return Ok(None) };
        if a.ty != "u8" {
            return Err(format!("array {name}: type {} expected u8", a.ty));
        }
        Ok(Some(&self.bytes[a.offset..a.offset + a.length]))
    }
    /// Required array helpers.
    pub fn need_f32(&self, name: &str) -> Result<Vec<f32>, String> {
        self.f32s(name)?.ok_or_else(|| format!("missing array {name}"))
    }
    pub fn need_u32(&self, name: &str) -> Result<Vec<u32>, String> {
        self.u32s(name)?.ok_or_else(|| format!("missing array {name}"))
    }
}

fn trim_spaces(b: &[u8]) -> &[u8] {
    let mut e = b.len();
    while e > 0 && (b[e - 1] == b' ' || b[e - 1] == 0) {
        e -= 1;
    }
    &b[..e]
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn round_trip() {
        let mut w = Writer::new(serde_json::json!({"k": 1}));
        w.f32s("a", &[1.0, 2.5]).u32s("b", &[7, 8, 9]).u8s("c", &[1, 2, 3]).f64s("d", &[0.1]);
        let bytes = w.finish();
        let r = Reader::parse(&bytes).unwrap();
        assert_eq!(r.meta["k"], 1);
        assert_eq!(r.f32s("a").unwrap().unwrap(), vec![1.0, 2.5]);
        assert_eq!(r.u32s("b").unwrap().unwrap(), vec![7, 8, 9]);
        assert_eq!(r.u8s("c").unwrap().unwrap(), vec![1, 2, 3]);
        assert_eq!(r.f64s("d").unwrap().unwrap(), vec![0.1]);
        for a in r.arrays() {
            assert_eq!(a.offset % 8, 0);
        }
    }
}
