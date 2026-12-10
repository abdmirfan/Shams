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

/// One array of a container, owned until `finish` writes it.
enum Data {
    F32(Vec<f32>),
    F64(Vec<f64>),
    U32(Vec<u32>),
    I32(Vec<i32>),
    U16(Vec<u16>),
    U8(Vec<u8>),
}

impl Data {
    fn tag(&self) -> &'static str {
        match self {
            Data::F32(_) => "f32",
            Data::F64(_) => "f64",
            Data::U32(_) => "u32",
            Data::I32(_) => "i32",
            Data::U16(_) => "u16",
            Data::U8(_) => "u8",
        }
    }
    fn len(&self) -> usize {
        match self {
            Data::F32(v) => v.len(),
            Data::F64(v) => v.len(),
            Data::U32(v) => v.len(),
            Data::I32(v) => v.len(),
            Data::U16(v) => v.len(),
            Data::U8(v) => v.len(),
        }
    }
    fn byte_len(&self) -> usize {
        self.len() * elem_size(self.tag()).unwrap_or(1)
    }
    /// Appends the little-endian bytes (capacity is reserved by the caller).
    fn write(&self, out: &mut Vec<u8>) {
        macro_rules! le {
            ($v:expr) => {
                for x in $v.iter() {
                    out.extend_from_slice(&x.to_le_bytes());
                }
            };
        }
        match self {
            Data::F32(v) => le!(v),
            Data::F64(v) => le!(v),
            Data::U32(v) => le!(v),
            Data::I32(v) => le!(v),
            Data::U16(v) => le!(v),
            Data::U8(v) => out.extend_from_slice(v),
        }
    }
}

/// Builds a container. Arrays are kept (owned, not as byte copies) until
/// `finish`, which writes each straight into the output and drops it, so the
/// peak is the output plus the arrays not yet written (review N4).
#[derive(Default)]
pub struct Writer {
    meta: Value,
    parts: Vec<(String, Data)>,
}

macro_rules! put_fn {
    ($name:ident, $owned:ident, $t:ty, $variant:ident) => {
        /// Adds a copy of `v`.
        pub fn $name(&mut self, name: &str, v: &[$t]) -> &mut Self {
            self.parts.push((name.to_string(), Data::$variant(v.to_vec())));
            self
        }
        /// Adds `v` without copying it.
        pub fn $owned(&mut self, name: &str, v: Vec<$t>) -> &mut Self {
            self.parts.push((name.to_string(), Data::$variant(v)));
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
    put_fn!(f32s, f32s_owned, f32, F32);
    put_fn!(f64s, f64s_owned, f64, F64);
    put_fn!(u32s, u32s_owned, u32, U32);
    put_fn!(i32s, i32s_owned, i32, I32);
    put_fn!(u16s, u16s_owned, u16, U16);
    put_fn!(u8s, u8s_owned, u8, U8);

    /// Bytes `finish` will produce (for budgets).
    pub fn byte_len_estimate(&self) -> usize {
        self.parts.iter().map(|(_, d)| align8(d.byte_len())).sum::<usize>() + 64 + self.parts.len() * 80
    }

    /// The container. Aborts like any allocation if memory runs out: use
    /// `try_finish` for outputs that grow with the model.
    pub fn finish(self) -> Vec<u8> {
        match self.try_finish() {
            Ok(v) => v,
            Err(_) => std::alloc::handle_alloc_error(std::alloc::Layout::new::<u8>()),
        }
    }

    /// The container, or `OutOfMemory` when the output cannot be reserved.
    pub fn try_finish(self) -> Result<Vec<u8>, crate::mem::OutOfMemory> {
        // Offsets depend on the header length, which depends on the offsets'
        // digits: iterate until stable (twice at most in practice).
        let mut header_len_guess = 64 + self.parts.len() * 80;
        loop {
            let start = align8(8 + header_len_guess);
            let mut off = start;
            let mut arrays = Vec::with_capacity(self.parts.len());
            for (name, d) in &self.parts {
                arrays.push(ArrayInfo { name: name.clone(), ty: d.tag().to_string(), offset: off, length: d.len() });
                off = align8(off + d.byte_len());
            }
            let header = serde_json::to_vec(&Header { meta: self.meta.clone(), arrays }).expect("header json");
            if header.len() <= header_len_guess {
                let mut out = crate::mem::try_capacity(off)?;
                out.extend_from_slice(MAGIC);
                out.extend_from_slice(&(header_len_guess as u32).to_le_bytes());
                out.extend_from_slice(&header);
                out.resize(8 + header_len_guess, b' '); // JSON may be followed by spaces
                out.resize(start, 0);
                for (_, d) in self.parts {
                    d.write(&mut out);
                    drop(d);
                    let a = align8(out.len());
                    out.resize(a, 0);
                }
                return Ok(out);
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
            // Fallible: a large array must not abort the app when memory is short (re-review S-4).
            let mut out = crate::mem::try_capacity(a.length).map_err(|_| format!("out of memory reading array {name}"))?;
            out.extend(b.chunks_exact(S).map(|c| <$t>::from_le_bytes(c.try_into().unwrap())));
            Ok(Some(out))
        }
    };
}

macro_rules! view_fn {
    ($name:ident, $copy:ident, $t:ty, $tag:literal) => {
        /// The named array without a copy when the buffer allows it (little-endian
        /// machine, element-aligned offset: the writer pads every array to 8
        /// bytes); otherwise a fallible copy. Re-review S-4: the shading context
        /// held the request, a copy and the packed BVH at once.
        pub fn $name(&self, name: &str) -> Result<Option<std::borrow::Cow<'a, [$t]>>, String> {
            let Some(a) = self.arrays.iter().find(|a| a.name == name) else { return Ok(None) };
            if a.ty != $tag {
                return Err(format!("array {name}: type {} expected {}", a.ty, $tag));
            }
            const S: usize = std::mem::size_of::<$t>();
            let b: &'a [u8] = &self.bytes[a.offset..a.offset + a.length * S];
            #[cfg(target_endian = "little")]
            {
                // SAFETY: $t is a plain number type for which every bit pattern is valid;
                // align_to only returns a non-empty middle at a correctly aligned address.
                let (head, mid, tail) = unsafe { b.align_to::<$t>() };
                if head.is_empty() && tail.is_empty() && mid.len() == a.length {
                    return Ok(Some(std::borrow::Cow::Borrowed(mid)));
                }
            }
            Ok(self.$copy(name)?.map(std::borrow::Cow::Owned))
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
    view_fn!(f32_view, f32s, f32, "f32");
    view_fn!(u32_view, u32s, u32, "u32");
    pub fn u8s(&self, name: &str) -> Result<Option<Vec<u8>>, String> {
        let Some(a) = self.arrays.iter().find(|a| a.name == name) else { return Ok(None) };
        if a.ty != "u8" {
            return Err(format!("array {name}: type {} expected u8", a.ty));
        }
        Ok(Some(crate::mem::try_copy(&self.bytes[a.offset..a.offset + a.length]).map_err(|_| format!("out of memory reading array {name}"))?))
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
