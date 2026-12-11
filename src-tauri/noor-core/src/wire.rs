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
    /// The array's bytes as stored: little-endian, as NCB1 wants them (the
    /// build refuses big-endian targets below).
    fn as_bytes(&self) -> &[u8] {
        fn raw<T>(v: &[T]) -> &[u8] {
            // SAFETY: T is a plain number type (no padding, no invalid bit
            // patterns for u8); the slice covers exactly the vector's elements.
            unsafe { std::slice::from_raw_parts(v.as_ptr() as *const u8, std::mem::size_of_val(v)) }
        }
        match self {
            Data::F32(v) => raw(v),
            Data::F64(v) => raw(v),
            Data::U32(v) => raw(v),
            Data::I32(v) => raw(v),
            Data::U16(v) => raw(v),
            Data::U8(v) => v,
        }
    }
}

#[cfg(not(target_endian = "little"))]
compile_error!("NCB1 arrays are written as their in-memory bytes: little-endian targets only");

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
        self.into_container().try_into_bytes()
    }

    /// The container laid out but not written: the arrays stay where they
    /// are, so a result kept for reading in pieces is never held twice
    /// (2 GB work, step 3). Same bytes as `try_finish`.
    pub fn into_container(self) -> Container {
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
                let mut head = Vec::with_capacity(start);
                head.extend_from_slice(MAGIC);
                head.extend_from_slice(&(header_len_guess as u32).to_le_bytes());
                head.extend_from_slice(&header);
                head.resize(8 + header_len_guess, b' '); // JSON may be followed by spaces
                head.resize(start, 0);
                let mut segs = Vec::with_capacity(self.parts.len());
                let mut at = start;
                for (_, d) in self.parts {
                    let n = d.byte_len();
                    segs.push(Seg { offset: at, bytes: n, data: Some(d) });
                    at = align8(at + n);
                }
                return Container { head, segs, len: off };
            }
            header_len_guess = header.len() + 16;
        }
    }
}

/// One array of a laid-out container, at its absolute byte offset; `None`
/// once released.
struct Seg {
    offset: usize,
    bytes: usize,
    data: Option<Data>,
}

/// A laid-out NCB1 container whose arrays are still separate vectors. Its
/// bytes are those of `Writer::try_finish`: the head (magic, length, JSON
/// header, padding) then each array at its offset, zeros between.
pub struct Container {
    head: Vec<u8>,
    segs: Vec<Seg>,
    len: usize,
}

impl Container {
    /// Bytes that are already one buffer (small results, other commands).
    pub fn from_bytes(bytes: Vec<u8>) -> Self {
        let len = bytes.len();
        Container { head: bytes, segs: Vec::new(), len }
    }

    /// Total length in bytes.
    pub fn len(&self) -> usize {
        self.len
    }

    pub fn is_empty(&self) -> bool {
        self.len == 0
    }

    /// Up to `length` bytes from `offset` (fewer at the end). Fails for a
    /// range that touches a released array.
    pub fn read(&self, offset: usize, length: usize) -> Result<Vec<u8>, String> {
        let s = offset.min(self.len);
        let e = s.saturating_add(length).min(self.len);
        let mut out = crate::mem::try_capacity(e - s).map_err(|_| "out of memory".to_string())?;
        out.resize(e - s, 0);
        let mut copy = |from: usize, bytes: &[u8]| {
            let (a, b) = (from.max(s), (from + bytes.len()).min(e));
            if a < b {
                out[a - s..b - s].copy_from_slice(&bytes[a - from..b - from]);
            }
        };
        copy(0, &self.head);
        for seg in &self.segs {
            let end = seg.offset + seg.bytes;
            if seg.offset >= e || end <= s {
                continue;
            }
            match &seg.data {
                Some(d) => copy(seg.offset, d.as_bytes()),
                None => return Err("that part of the result was already read and freed".into()),
            }
        }
        Ok(out)
    }

    /// Frees every array that ends at or before `offset` (the reader moves
    /// forward: an array it has passed is not read again). Returns the bytes freed.
    pub fn release_before(&mut self, offset: usize) -> usize {
        let mut freed = 0;
        for seg in &mut self.segs {
            if seg.data.is_some() && seg.offset + seg.bytes <= offset {
                freed += seg.bytes;
                seg.data = None;
            }
        }
        freed
    }

    /// The whole container as one buffer; each array is dropped once copied.
    pub fn try_into_bytes(self) -> Result<Vec<u8>, crate::mem::OutOfMemory> {
        if self.segs.is_empty() {
            return Ok(self.head);
        }
        let mut out = crate::mem::try_capacity(self.len)?;
        out.extend_from_slice(&self.head);
        for seg in self.segs {
            out.resize(seg.offset, 0);
            if let Some(d) = seg.data {
                out.extend_from_slice(d.as_bytes());
                drop(d);
            }
        }
        out.resize(self.len, 0);
        Ok(out)
    }

    /// Writes the container to `w` without building it in memory first.
    pub fn write_to(self, w: &mut impl std::io::Write) -> std::io::Result<()> {
        w.write_all(&self.head)?;
        let mut at = self.head.len();
        const ZEROS: [u8; 8] = [0; 8];
        for seg in self.segs {
            w.write_all(&ZEROS[..seg.offset - at])?;
            let d = seg.data.ok_or_else(|| std::io::Error::other("array already released"))?;
            w.write_all(d.as_bytes())?;
            at = seg.offset + seg.bytes;
        }
        w.write_all(&ZEROS[..self.len - at])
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

    fn sample() -> Writer {
        let mut w = Writer::new(serde_json::json!({"k": "x".repeat(300)}));
        w.f32s_owned("a", (0..1001).map(|i| i as f32 * 0.37 - 5.0).collect());
        w.u8s("odd", &[1, 2, 3]);
        w.u32s_owned("b", (0..777u32).map(|i| i.wrapping_mul(2654435761u32.wrapping_mul(i))).collect());
        w.u16s("h", &[65535, 1, 2]);
        w.f64s("d", &[0.1, -2.5e300]);
        w.i32s("e", &[]);
        w.i32s("n", &[-1, i32::MIN]);
        w
    }

    /// The container's bytes, element by element with to_le_bytes (the
    /// format's definition, independent of the in-memory copy).
    fn reference(bytes: &[u8]) -> Vec<u8> {
        let r = Reader::parse(bytes).unwrap();
        let h = u32::from_le_bytes(bytes[4..8].try_into().unwrap()) as usize;
        let mut out = bytes[..8 + h].to_vec();
        for a in r.arrays() {
            out.resize(a.offset, 0);
            match a.ty.as_str() {
                "f32" => r.f32s(&a.name).unwrap().unwrap().iter().for_each(|x| out.extend_from_slice(&x.to_le_bytes())),
                "f64" => r.f64s(&a.name).unwrap().unwrap().iter().for_each(|x| out.extend_from_slice(&x.to_le_bytes())),
                "u32" => r.u32s(&a.name).unwrap().unwrap().iter().for_each(|x| out.extend_from_slice(&x.to_le_bytes())),
                "i32" => r.i32s(&a.name).unwrap().unwrap().iter().for_each(|x| out.extend_from_slice(&x.to_le_bytes())),
                "u16" => r.u16s(&a.name).unwrap().unwrap().iter().for_each(|x| out.extend_from_slice(&x.to_le_bytes())),
                _ => out.extend_from_slice(&r.u8s(&a.name).unwrap().unwrap()),
            }
        }
        out.resize(bytes.len(), 0);
        out
    }

    #[test]
    fn container_reads_match_the_finished_bytes() {
        let whole = sample().try_finish().unwrap();
        assert_eq!(whole, reference(&whole));
        let r = Reader::parse(&whole).unwrap();
        assert_eq!(r.f32s("a").unwrap().unwrap()[1000], 1000.0 * 0.37 - 5.0);
        assert_eq!(r.i32s("n").unwrap().unwrap(), vec![-1, i32::MIN]);
        for piece in [1, 3, 7, 8, 13, 64, 1000, 4096, whole.len()] {
            let c = sample().into_container();
            assert_eq!(c.len(), whole.len());
            let mut got = Vec::new();
            let mut o = 0;
            while o < c.len() {
                got.extend(c.read(o, piece).unwrap());
                o += piece;
            }
            assert_eq!(got, whole, "piece {piece}");
            assert!(c.read(c.len() + 5, 10).unwrap().is_empty());
        }
        let mut file = Vec::new();
        sample().into_container().write_to(&mut file).unwrap();
        assert_eq!(file, whole);
        assert_eq!(Container::from_bytes(whole.clone()).read(5, 20).unwrap(), whole[5..25]);
    }

    #[test]
    fn released_arrays_are_refused_and_the_rest_still_read() {
        let whole = sample().try_finish().unwrap();
        let r = Reader::parse(&whole).unwrap();
        let a = r.arrays().iter().find(|x| x.name == "a").unwrap().clone();
        let b = r.arrays().iter().find(|x| x.name == "b").unwrap().clone();
        let mut c = sample().into_container();
        assert_eq!(c.release_before(a.offset + 4 * a.length - 1), 0, "an array partly ahead is kept");
        assert_eq!(c.release_before(b.offset), 4 * 1001 + 3);
        assert!(c.read(a.offset, 8).is_err());
        assert_eq!(c.read(b.offset, 64).unwrap(), whole[b.offset..b.offset + 64]);
        assert_eq!(c.read(0, 8).unwrap(), whole[..8], "the head is never released");
        let tail = b.offset;
        assert_eq!(c.read(tail, whole.len()).unwrap(), whole[tail..]);
    }
}
