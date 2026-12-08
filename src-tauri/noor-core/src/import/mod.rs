//! Model import (milestone 4): OBJ (+MTL) and STL readers, the part
//! collector (merge per layer, degenerate faces, normals, edges, unit and
//! axis guess) and the connected-piece split with normal repair.

use crate::progress::Progress;
use crate::wire::Reader;

/// Import job (ops.rs "import").
pub fn run(_r: &Reader, _progress: &Progress) -> Result<Vec<u8>, String> {
    Err("import: not built yet".into())
}
