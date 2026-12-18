//! Import data types (src/import/types.ts) and the name rules that go with
//! them: default layer role (types.ts defaultRole) and glass detection
//! (glass.ts isGlassMaterial).

use serde::Serialize;
use serde_json::{Map, Value};

/// Colour and finish of a source material (types.ts SourceMaterial).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct SourceMaterial {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub color: u32,
    pub opacity: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub roughness: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub metalness: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub glass: Option<bool>,
}

/// parts.ts DEFAULT_SOURCE_MATERIAL.
pub fn default_material() -> SourceMaterial {
    SourceMaterial { name: None, color: 0xdcdcd8, opacity: 1.0, roughness: None, metalness: None, glass: None }
}

/// One drawable range of a layer from one source object (types.ts ObjectRange).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ObjectRange {
    pub id: String,
    pub name: String,
    pub start: u32,
    pub count: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    pub start: u32,
    pub count: u32,
    pub material_index: u32,
}

/// One merged layer (types.ts LayerData) plus its picking BVH.
#[derive(Clone, Debug, Default)]
pub struct Layer {
    pub name: String,
    pub position: Vec<f32>,
    pub normal: Vec<f32>,
    pub index: Vec<u32>,
    pub groups: Vec<Group>,
    pub materials: Vec<SourceMaterial>,
    pub objects: Vec<ObjectRange>,
    pub edges: Option<Vec<f32>>,
    pub pieces: bool,
    /// three-mesh-bvh root buffer words (indirect) and the indirect buffer.
    pub bvh: Option<(Vec<u32>, Vec<u32>)>,
    /// `normal` holds one normal per triangle of the vertex arrays (vertices
    /// 3t..3t+2 share normal t) instead of one per vertex: every triangle of the
    /// layer had three equal normals, so nothing is lost. Split and BVH never
    /// read normals, so they run on 12 instead of 36 bytes per triangle (M2.8);
    /// `expand_normals` restores the per-vertex array before the result leaves.
    pub flat_normals: bool,
    /// Pieces from splitting a one-object layer, as (first index, index count)
    /// arrays: their ids are "part<i>" and they have no names, so they are
    /// not held as `objects` (a loose-triangle soup has one per triangle,
    /// and two Strings each cost about 70 bytes; M2.8).
    pub parts: Option<(Vec<u32>, Vec<u32>)>,
}

impl Layer {
    /// One normal per vertex again, in place: the array grows (in place when
    /// big) and is filled from the end, so nothing is copied twice.
    pub fn expand_normals(&mut self) -> Result<(), crate::mem::OutOfMemory> {
        if !self.flat_normals {
            return Ok(());
        }
        let n = self.normal.len() / 3;
        self.normal.try_reserve_exact(9 * n - self.normal.len()).map_err(|_| crate::mem::OutOfMemory)?;
        self.normal.resize(9 * n, 0.0);
        let nor = &mut self.normal;
        // Triangle t goes to 9t..9t+9 >= 3t+3 (t >= 1): the normals of lower triangles are still unread there.
        for t in (0..n).rev() {
            let v = [nor[3 * t], nor[3 * t + 1], nor[3 * t + 2]];
            for k in 0..3 {
                nor[9 * t + 3 * k..9 * t + 3 * k + 3].copy_from_slice(&v);
            }
        }
        self.flat_normals = false;
        Ok(())
    }
}

/// Import error the UI can translate (types.ts ImportError codes), or
/// `fallback`: the native reader does not handle this file the same way as
/// the TypeScript one, so the caller must use the TS path.
#[derive(Clone, Debug)]
pub struct ImportFail {
    pub code: &'static str,
    pub params: Map<String, Value>,
    pub message: String,
}

impl ImportFail {
    pub fn new(code: &'static str) -> Self {
        ImportFail { code, params: Map::new(), message: code.to_string() }
    }
    pub fn with(mut self, k: &str, v: impl Into<Value>) -> Self {
        self.params.insert(k.to_string(), v.into());
        self
    }
    /// Not enough memory for this model (review B1); `import` adds the size.
    pub fn out_of_memory() -> Self {
        ImportFail::new("tooBigMemory")
    }
    /// More than 65,535 faces in one place: the picking BVH cannot hold them (bvh.rs MAX_LEAF).
    pub fn stacked_faces() -> Self {
        ImportFail::new("stackedFaces")
    }
    pub fn aborted() -> Self {
        ImportFail::new("aborted")
    }
    pub fn fallback(why: &str) -> Self {
        ImportFail { code: "fallback", params: Map::new(), message: why.to_string() }
    }
    /// JSON error text for the IPC layer: {"code", "params", "message"}.
    pub fn to_json(&self) -> String {
        serde_json::json!({ "code": self.code, "params": self.params, "message": self.message }).to_string()
    }
}

impl From<crate::mem::OutOfMemory> for ImportFail {
    fn from(_: crate::mem::OutOfMemory) -> Self {
        ImportFail::out_of_memory()
    }
}

/// ASCII-case-insensitive substring test with JavaScript `/i` semantics
/// (without the `u` flag only ASCII letters fold; other characters match exactly).
pub fn contains_ci(hay: &str, needle: &str) -> bool {
    let h = hay.to_ascii_lowercase();
    h.contains(&needle.to_ascii_lowercase())
}

fn any_ci(hay: &str, words: &[&str]) -> bool {
    let h = hay.to_ascii_lowercase();
    words.iter().any(|w| h.contains(&w.to_ascii_lowercase()))
}

/// types.ts CONTEXT_WORDS.
const CONTEXT_WORDS: &[&str] = &["context", "surround", "site", "existing", "neighbo", "terrain", "tree", "vegetation", "planting", "محيط", "موقع", "أشجار", "اشجار", "سياق"];

/// types.ts defaultRole.
pub fn default_role(layer: &str) -> &'static str {
    if any_ci(layer, CONTEXT_WORDS) {
        "context"
    } else {
        "analysis"
    }
}

/// glass.ts GLASS_WORDS / GLASS_STRONG / OPAQUE_PART.
const GLASS_WORDS: &[&str] = &["glass", "glazing", "glazed", "window", "vitr", "زجاج", "شباك", "نافذة"];
const GLASS_STRONG: &[&str] = &["glass", "glazing", "glazed", "vitr", "زجاج"];
const OPAQUE_PART: &[&str] = &["frame", "sill", "mullion", "transom", "lintel", "jamb", "reveal", "handle", "إطار", "عتبة"];
pub const GLASS_OPACITY: f64 = 0.9;
/// glass.ts NOT_GLASS_WORDS: a see-through water or room/space volume is not glass (review IMP-10).
const NOT_GLASS_WORDS: &[&str] = &["water", "pool", "pond", "fountain", "space", "room", "zone", "ماء", "مياه", "مسبح", "بركة", "نافورة", "فضاء", "غرفة"];

fn glass_name(n: &str) -> bool {
    any_ci(n, GLASS_WORDS) && (any_ci(n, GLASS_STRONG) || !any_ci(n, OPAQUE_PART))
}

/// glass.ts isGlassMaterial.
pub fn is_glass_material(m: &SourceMaterial, layer: Option<&str>, object_name: Option<&str>) -> bool {
    if let Some(g) = m.glass {
        return g;
    }
    let not_glass = |n: Option<&str>| n.is_some_and(|n| any_ci(n, NOT_GLASS_WORDS));
    if m.opacity < GLASS_OPACITY && !not_glass(m.name.as_deref()) && !not_glass(object_name) {
        return true;
    }
    if let Some(n) = &m.name {
        if glass_name(n) {
            return true;
        }
    }
    layer.is_some_and(glass_name)
}

/// scene.ts stem: file name without its last extension, or "default".
pub fn stem(file_name: &str) -> String {
    let s = match file_name.rfind('.') {
        Some(i) if i + 1 < file_name.len() => &file_name[..i],
        _ => file_name,
    };
    if s.is_empty() {
        "default".into()
    } else {
        s.into()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn names() {
        assert_eq!(default_role("Site context"), "context");
        assert_eq!(default_role("SİTE"), "analysis"); // dotted I does not fold to ASCII in JS /i
        assert_eq!(default_role("Walls"), "analysis");
        let mut m = default_material();
        m.name = Some("Window frame".into());
        assert!(!is_glass_material(&m, None, None));
        m.name = Some("Window glass frame".into());
        assert!(is_glass_material(&m, None, None));
        // See-through water and room volumes are not glass by opacity; a glass name still is (review IMP-10).
        m.name = Some("Water".into());
        m.opacity = 0.6;
        assert!(!is_glass_material(&m, None, Some("Pool")));
        m.name = Some("IfcSurfaceStyleRendering-61".into());
        assert!(!is_glass_material(&m, None, Some("IfcSpace_A101_514")));
        assert!(is_glass_material(&m, None, Some("Wall_3")));
        m.name = Some("Room glass".into());
        assert!(is_glass_material(&m, None, Some("Room 1")));
        assert_eq!(stem("a.b.obj"), "a.b");
        assert_eq!(stem(".obj"), "default");
        assert_eq!(stem("noext"), "noext");
    }
}
