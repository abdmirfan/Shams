//! Bounding volume hierarchy over triangles, built exactly like
//! three-mesh-bvh 0.10 (MIT, Garrett Johnson; see THIRD_PARTY_NOTICES.md),
//! so the node buffers are byte-for-byte the ones the TypeScript side
//! builds and can be handed to `MeshBVH.deserialize` unchanged.
//!
//! Why a port and not a crate (Embree, `bvh`, `parry3d`): the TypeScript
//! engine is the reference, and an identical tree plus identical ray
//! arithmetic (ray.rs) makes the Rust results bit-for-bit equal to it, not
//! merely close. The comparison is written down in docs/native-core.md.
//!
//! Node layout (32 bytes = 8 u32 words per node, depth-first, the left
//! child directly after its parent):
//!   words 0..6  f32 bounds: min x, y, z, max x, y, z
//!   word 6      leaf: first primitive slot; inner: right child offset in
//!               nodes, relative to this node
//!   word 7      leaf: count (low 16 bits) | 0xFFFF << 16; inner: split axis
//!
//! Arithmetic follows the JavaScript source step by step: values held in
//! Float32Arrays there are rounded to f32 here at the same points, and
//! everything else is f64.
//!
//! Multi-threaded: above `PARALLEL_MIN` primitives the two children of a
//! node are built on different threads into separate buffers and
//! concatenated, which gives the same bytes as the sequential depth-first
//! build (offsets are relative).

use crate::jsnum;
use crate::mem::{self, OutOfMemory};
use crate::progress::Progress;
use std::sync::atomic::{AtomicBool, Ordering};

pub const UINT32_PER_NODE: usize = 8;
const LEAF_FLAG: u32 = 0xFFFF;
const FLOAT32_EPSILON: f64 = 5.960464477539063e-8; // 2^-24
const BIN_COUNT: usize = 8;
const SWEEP_COUNT: usize = 8;
const PRIMITIVE_INTERSECT_COST: f64 = 1.25;
const TRAVERSAL_COST: f64 = 1.0;
/// Subtrees with at least this many primitives are built in parallel.
const PARALLEL_MIN: usize = 32 * 1024;
/// Subtrees with at least this many primitives check the cancel flag first
/// (review S1): smaller ones take a few milliseconds at most.
const CANCEL_MIN: usize = 32 * 1024;

/// Why `try_build` stopped.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BuildError {
    Cancelled,
    OutOfMemory,
    /// A leaf would hold more than 65,535 triangles (they cannot be split:
    /// all centres in one place). three-mesh-bvh stores the count in 16 bits
    /// and silently loses the rest; the app refuses instead (TS bvhcheck.ts).
    LeafOverflow,
}

/// Most triangles one leaf can hold (16-bit count, three-mesh-bvh layout).
pub const MAX_LEAF: usize = 0xFFFF;

impl From<OutOfMemory> for BuildError {
    fn from(_: OutOfMemory) -> Self {
        BuildError::OutOfMemory
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Strategy {
    /// Split at the centre of the longest axis of the primitive centres (three-mesh-bvh CENTER).
    Center,
    /// Surface area heuristic, 8 bins per axis, sweep below 8 primitives (three-mesh-bvh SAH).
    Sah,
}

#[derive(Clone, Copy, Debug)]
pub struct BuildOptions {
    pub strategy: Strategy,
    /// three-mesh-bvh `targetLeafSize` (default 10; the shading context uses 8).
    pub target_leaf_size: usize,
    /// three-mesh-bvh `maxDepth` (default 40).
    pub max_depth: u32,
    /// Build with threads (same result either way).
    pub parallel: bool,
}

impl Default for BuildOptions {
    fn default() -> Self {
        BuildOptions { strategy: Strategy::Center, target_leaf_size: 10, max_depth: 40, parallel: true }
    }
}

/// A built tree: one root buffer plus the primitive order.
#[derive(Clone, Debug, Default)]
pub struct Bvh {
    /// Node words (see module doc).
    pub nodes: Vec<u32>,
    /// Triangle in each primitive slot. For an `indirect` three-mesh-bvh this
    /// is the indirect buffer; for a non-indirect one the geometry index was
    /// reordered so that slot s holds the original triangle `order[s]`.
    pub order: Vec<u32>,
}

impl Bvh {
    pub fn node_count(&self) -> usize {
        self.nodes.len() / UINT32_PER_NODE
    }
    #[inline]
    pub fn is_leaf(&self, n: usize) -> bool {
        self.nodes[n + 7] >> 16 == LEAF_FLAG
    }
    /// Index buffer reordered as three-mesh-bvh leaves it in non-indirect mode.
    pub fn reordered_index(&self, index: &[u32]) -> Vec<u32> {
        let mut out = Vec::with_capacity(self.order.len() * 3);
        for &t in &self.order {
            let o = 3 * t as usize;
            out.extend_from_slice(&index[o..o + 3]);
        }
        out
    }
    /// Little-endian bytes of the root buffer (what `MeshBVH.serialize().roots[0]` holds).
    pub fn root_bytes(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(self.nodes.len() * 4);
        for w in &self.nodes {
            out.extend_from_slice(&w.to_le_bytes());
        }
        out
    }
}

/// Triangle corners: `pos` xyz interleaved, `index` three per triangle
/// (None = non-indexed: triangle t uses vertices 3t, 3t+1, 3t+2).
#[derive(Clone, Copy)]
pub struct Triangles<'a> {
    pub pos: &'a [f32],
    pub index: Option<&'a [u32]>,
}

impl<'a> Triangles<'a> {
    pub fn count(&self) -> usize {
        match self.index {
            Some(ix) => ix.len() / 3,
            None => self.pos.len() / 9,
        }
    }
    #[inline]
    pub fn corner(&self, t: usize, k: usize) -> usize {
        match self.index {
            Some(ix) => ix[3 * t + k] as usize,
            None => 3 * t + k,
        }
    }
    /// Checks every index is inside the position array (no panics later).
    pub fn validate(&self) -> Result<(), String> {
        let nv = self.pos.len() / 3;
        if let Some(ix) = self.index {
            if ix.len() % 3 != 0 {
                return Err(format!("index length {} is not a multiple of 3", ix.len()));
            }
            if let Some(bad) = ix.iter().find(|&&i| i as usize >= nv) {
                return Err(format!("index {bad} out of range ({nv} vertices)"));
            }
        }
        Ok(())
    }
}

/// Centre + half-size primitive bounds as three-mesh-bvh's
/// `MeshBVH.computePrimitiveBounds` stores them (Float32Array).
fn primitive_bounds(tris: &Triangles, out: &mut [f32], first: usize) {
    for (i, b) in out.chunks_exact_mut(6).enumerate() {
        let t = first + i;
        let (ai, bi, ci) = (tris.corner(t, 0), tris.corner(t, 1), tris.corner(t, 2));
        for el in 0..3 {
            let a = tris.pos[3 * ai + el];
            let bb = tris.pos[3 * bi + el];
            let c = tris.pos[3 * ci + el];
            let mut min = a;
            if bb < min {
                min = bb;
            }
            if c < min {
                min = c;
            }
            let mut max = a;
            if bb > max {
                max = bb;
            }
            if c > max {
                max = c;
            }
            // MeshBVH.computePrimitiveBounds (it overrides BVH's version): centre = min + half,
            // half grown by float32 epsilon scaled by |min| + half.
            let (l, r) = (min as f64, max as f64);
            let half = (r - l) / 2.0;
            b[2 * el] = (l + half) as f32;
            b[2 * el + 1] = (half + (l.abs() + half) * FLOAT32_EPSILON) as f32;
        }
    }
}

/// Node bounds and centroid bounds of a range (three-mesh-bvh getBounds).
fn get_bounds(pb: &[f32]) -> ([f32; 6], [f32; 6]) {
    let (mut minx, mut miny, mut minz) = (f64::INFINITY, f64::INFINITY, f64::INFINITY);
    let (mut maxx, mut maxy, mut maxz) = (f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    let (mut cminx, mut cminy, mut cminz) = (f64::INFINITY, f64::INFINITY, f64::INFINITY);
    let (mut cmaxx, mut cmaxy, mut cmaxz) = (f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for b in pb.chunks_exact(6) {
        let (cx, hx) = (b[0] as f64, b[1] as f64);
        let (lx, rx) = (cx - hx, cx + hx);
        if lx < minx { minx = lx; }
        if rx > maxx { maxx = rx; }
        if cx < cminx { cminx = cx; }
        if cx > cmaxx { cmaxx = cx; }
        let (cy, hy) = (b[2] as f64, b[3] as f64);
        let (ly, ry) = (cy - hy, cy + hy);
        if ly < miny { miny = ly; }
        if ry > maxy { maxy = ry; }
        if cy < cminy { cminy = cy; }
        if cy > cmaxy { cmaxy = cy; }
        let (cz, hz) = (b[4] as f64, b[5] as f64);
        let (lz, rz) = (cz - hz, cz + hz);
        if lz < minz { minz = lz; }
        if rz > maxz { maxz = rz; }
        if cz < cminz { cminz = cz; }
        if cz > cmaxz { cmaxz = cz; }
    }
    (
        [minx as f32, miny as f32, minz as f32, maxx as f32, maxy as f32, maxz as f32],
        [cminx as f32, cminy as f32, cminz as f32, cmaxx as f32, cmaxy as f32, cmaxz as f32],
    )
}

fn longest_edge(b: &[f32; 6]) -> i32 {
    let mut idx = -1;
    let mut dist = f64::NEG_INFINITY;
    for i in 0..3 {
        let d = b[i + 3] as f64 - b[i] as f64;
        if d > dist {
            dist = d;
            idx = i as i32;
        }
    }
    idx
}

#[inline]
fn surface_area(b: &[f32]) -> f64 {
    let d0 = b[3] as f64 - b[0] as f64;
    let d1 = b[4] as f64 - b[1] as f64;
    let d2 = b[5] as f64 - b[2] as f64;
    2.0 * (d0 * d1 + d1 * d2 + d2 * d0)
}

/// Grows f32 `bounds` (min xyz, max xyz) by primitive bounds `p` (centre/half format).
#[inline]
fn expand_by(p: &[f32], bounds: &mut [f32]) {
    for d in 0..3 {
        let c = p[2 * d] as f64;
        let h = p[2 * d + 1] as f64;
        let (mn, mx) = (c - h, c + h);
        if mn < bounds[d] as f64 {
            bounds[d] = mn as f32;
        }
        if mx > bounds[d + 3] as f64 {
            bounds[d + 3] = mx as f32;
        }
    }
}

/// three-mesh-bvh getOptimalSplit. Returns (axis or -1, position).
fn optimal_split(node: &[f32; 6], cent: &[f32; 6], pb: &[f32], strategy: Strategy) -> (i32, f64) {
    let count = pb.len() / 6;
    let mut axis = -1;
    let mut pos = 0.0f64;
    match strategy {
        Strategy::Center => {
            axis = longest_edge(cent);
            if axis != -1 {
                let a = axis as usize;
                pos = (cent[a] as f64 + cent[a + 3] as f64) / 2.0;
            }
        }
        Strategy::Sah => {
            let root_area = surface_area(node);
            let mut best_cost = PRIMITIVE_INTERSECT_COST * count as f64;
            let mut left_bounds = [0f32; 6];
            let mut right_bounds = [0f32; 6];
            for a in 0..3 {
                let axis_left = cent[a] as f64;
                let axis_right = cent[a + 3] as f64;
                let axis_length = axis_right - axis_left;
                let bin_width = axis_length / BIN_COUNT as f64;
                if count < SWEEP_COUNT {
                    // Order the primitives by centre along the axis (insertion sort, stable).
                    let mut order = [0usize; SWEEP_COUNT];
                    for i in 0..count {
                        let c = i * 6;
                        let center = pb[c + 2 * a];
                        let mut j = i;
                        while j > 0 && pb[order[j - 1] + 2 * a] > center {
                            order[j] = order[j - 1];
                            j -= 1;
                        }
                        order[j] = c;
                    }
                    for d in 0..3 {
                        left_bounds[d] = f32::INFINITY;
                        left_bounds[d + 3] = f32::NEG_INFINITY;
                        right_bounds[d] = f32::INFINITY;
                        right_bounds[d + 3] = f32::NEG_INFINITY;
                    }
                    let mut sweep_right = [0f32; SWEEP_COUNT * 6];
                    for i in (0..count).rev() {
                        expand_by(&pb[order[i]..order[i] + 6], &mut right_bounds);
                        sweep_right[i * 6..i * 6 + 6].copy_from_slice(&right_bounds);
                    }
                    for i in 0..count.saturating_sub(1) {
                        expand_by(&pb[order[i]..order[i] + 6], &mut left_bounds);
                        let candidate = pb[order[i + 1] + 2 * a];
                        if pb[order[i] + 2 * a] == candidate {
                            continue;
                        }
                        let left_count = i + 1;
                        let right_count = count - left_count;
                        let left_prob = surface_area(&left_bounds) / root_area;
                        let right_prob = surface_area(&sweep_right[left_count * 6..left_count * 6 + 6]) / root_area;
                        let cost = TRAVERSAL_COST + PRIMITIVE_INTERSECT_COST * (left_prob * left_count as f64 + right_prob * right_count as f64);
                        if cost < best_cost {
                            axis = a as i32;
                            best_cost = cost;
                            pos = candidate as f64;
                        }
                    }
                } else {
                    let mut bin_counts = [0i32; BIN_COUNT];
                    let mut bin_bounds = [0f32; BIN_COUNT * 6];
                    for i in 0..BIN_COUNT {
                        for d in 0..3 {
                            bin_bounds[i * 6 + d] = f32::INFINITY;
                            bin_bounds[i * 6 + d + 3] = f32::NEG_INFINITY;
                        }
                    }
                    for p in pb.chunks_exact(6) {
                        let tri_center = p[2 * a] as f64;
                        let rel = tri_center - axis_left;
                        let mut bin = jsnum::to_int32(rel / bin_width);
                        if bin >= BIN_COUNT as i32 {
                            bin = BIN_COUNT as i32 - 1;
                        }
                        // relativeCenter >= 0 always (axisLeft is the smallest centre); guard anyway.
                        let bin = bin.max(0) as usize;
                        bin_counts[bin] += 1;
                        expand_by(p, &mut bin_bounds[bin * 6..bin * 6 + 6]);
                    }
                    let mut bin_right = [0f32; BIN_COUNT * 6];
                    let last = (BIN_COUNT - 1) * 6;
                    bin_right[last..last + 6].copy_from_slice(&bin_bounds[last..last + 6]);
                    for i in (0..BIN_COUNT - 1).rev() {
                        let o = i * 6;
                        let next = o + 6;
                        for d in 0..3 {
                            bin_right[o + d] = js_min(bin_bounds[o + d], bin_right[next + d]);
                            bin_right[o + d + 3] = js_max(bin_bounds[o + d + 3], bin_right[next + d + 3]);
                        }
                    }
                    let mut left_count = 0i64;
                    for i in 0..BIN_COUNT - 1 {
                        let o = i * 6;
                        let bc = bin_counts[i];
                        if bc != 0 {
                            for d in 0..3 {
                                if left_count == 0 {
                                    left_bounds[d] = bin_bounds[o + d];
                                    left_bounds[d + 3] = bin_bounds[o + d + 3];
                                } else {
                                    left_bounds[d] = js_min(left_bounds[d], bin_bounds[o + d]);
                                    left_bounds[d + 3] = js_max(left_bounds[d + 3], bin_bounds[o + d + 3]);
                                }
                            }
                        }
                        left_count += bc as i64;
                        let mut left_prob = 0.0;
                        let mut right_prob = 0.0;
                        if left_count != 0 {
                            left_prob = surface_area(&left_bounds) / root_area;
                        }
                        let right_count = count as i64 - left_count;
                        if right_count != 0 {
                            right_prob = surface_area(&bin_right[o + 6..o + 12]) / root_area;
                        }
                        let cost = TRAVERSAL_COST + PRIMITIVE_INTERSECT_COST * (left_prob * left_count as f64 + right_prob * right_count as f64);
                        if cost < best_cost {
                            axis = a as i32;
                            best_cost = cost;
                            pos = axis_left + bin_width + i as f64 * bin_width;
                        }
                    }
                }
            }
        }
    }
    (axis, pos)
}

/// `Math.min` / `Math.max` on f32 values (NaN propagates, like JS).
#[inline]
fn js_min(a: f32, b: f32) -> f32 {
    if a.is_nan() || b.is_nan() {
        f32::NAN
    } else if a < b || (a == b && a.is_sign_negative()) {
        a
    } else {
        b
    }
}
#[inline]
fn js_max(a: f32, b: f32) -> f32 {
    if a.is_nan() || b.is_nan() {
        f32::NAN
    } else if a > b || (a == b && a.is_sign_positive()) {
        a
    } else {
        b
    }
}

/// Hoare partition of the slots (and their bounds) around `pos` on `axis`;
/// returns the first slot on the right side (relative to the slice).
fn partition(order: &mut [u32], pb: &mut [f32], axis: usize, pos: f64) -> usize {
    let count = order.len();
    if count == 0 {
        return 0;
    }
    let mut left: isize = 0;
    let mut right: isize = count as isize - 1;
    let ao = axis * 2;
    loop {
        while left <= right && (pb[left as usize * 6 + ao] as f64) < pos {
            left += 1;
        }
        while left <= right && (pb[right as usize * 6 + ao] as f64) >= pos {
            right -= 1;
        }
        if left < right {
            let (l, r) = (left as usize, right as usize);
            order.swap(l, r);
            for i in 0..6 {
                pb.swap(l * 6 + i, r * 6 + i);
            }
            left += 1;
            right -= 1;
        } else {
            return left as usize;
        }
    }
}

struct Ctx<'p> {
    opts: BuildOptions,
    progress: Option<&'p Progress>,
    /// Set when a subtree stopped early (cancelled or out of memory); the tree is then thrown away.
    stopped: AtomicBool,
    oom: AtomicBool,
    /// A leaf over MAX_LEAF was written (its count truncated, as three-mesh-bvh does).
    overflow: AtomicBool,
}

impl Ctx<'_> {
    fn stop(&self) -> bool {
        if self.stopped.load(Ordering::Relaxed) {
            return true;
        }
        if self.progress.is_some_and(|p| p.cancelled()) {
            self.stopped.store(true, Ordering::Relaxed);
            return true;
        }
        false
    }
    fn out_of_memory(&self) {
        self.oom.store(true, Ordering::Relaxed);
        self.stopped.store(true, Ordering::Relaxed);
    }
}

/// Builds the subtree over `order`/`pb` (slots `base..base+len`) into `out`.
fn split_node(ctx: &Ctx, order: &mut [u32], pb: &mut [f32], base: usize, depth: u32, out: &mut Vec<u32>) {
    let count = order.len();
    let (node_b, cent_b) = get_bounds(pb);
    let node_index = out.len();
    out.extend_from_slice(&[0u32; UINT32_PER_NODE]);
    for i in 0..6 {
        out[node_index + i] = node_b[i].to_bits();
    }
    let write_leaf = |out: &mut Vec<u32>| {
        if count > MAX_LEAF {
            ctx.overflow.store(true, Ordering::Relaxed);
        }
        out[node_index + 6] = base as u32;
        out[node_index + 7] = (LEAF_FLAG << 16) | (count as u32 & 0xFFFF);
    };
    if count <= ctx.opts.target_leaf_size || depth >= ctx.opts.max_depth {
        write_leaf(out);
        return;
    }
    if count >= CANCEL_MIN && ctx.stop() {
        // Cancelled (or another subtree ran out of memory): the caller drops the tree.
        write_leaf(out);
        return;
    }
    let (axis, pos) = optimal_split(&node_b, &cent_b, pb, ctx.opts.strategy);
    let split = if axis == -1 { usize::MAX } else { partition(order, pb, axis as usize, pos) };
    if axis == -1 || split == 0 || split == count {
        write_leaf(out);
        return;
    }
    out[node_index + 7] = axis as u32;
    let (ol, or) = order.split_at_mut(split);
    let (pl, pr) = pb.split_at_mut(split * 6);
    if ctx.opts.parallel && count >= PARALLEL_MIN {
        let sub = |o: &mut [u32], p: &mut [f32], b: usize, n: usize| {
            let Ok(mut v) = mem::try_capacity(first_reserve(n, ctx.opts)) else {
                ctx.out_of_memory();
                return Vec::new();
            };
            split_node(ctx, o, p, b, depth + 1, &mut v);
            v
        };
        let (left, right) = rayon::join(|| sub(ol, pl, base, split), || sub(or, pr, base + split, count - split));
        if ctx.stopped.load(Ordering::Relaxed) {
            write_leaf(out);
            return;
        }
        if node_index == 0 {
            // `out` holds only this node (a parallel subtree always starts its own
            // vector): the left subtree's vector becomes the output, grown in place
            // and moved up by one node, so the peak is left + 2 x right instead of
            // 2 x (left + right) (M2.8 review N5). Same bytes as appending both.
            let l = left.len();
            let mut left = left;
            if left.try_reserve_exact(UINT32_PER_NODE + right.len()).is_err() {
                ctx.out_of_memory();
                write_leaf(out);
                return;
            }
            left.resize(l + UINT32_PER_NODE, 0);
            left.copy_within(0..l, UINT32_PER_NODE);
            left[..UINT32_PER_NODE].copy_from_slice(&out[..UINT32_PER_NODE]);
            left[6] = (1 + l / UINT32_PER_NODE) as u32;
            left.extend_from_slice(&right);
            drop(right);
            *out = left;
            return;
        }
        if out.try_reserve_exact(left.len() + right.len()).is_err() {
            ctx.out_of_memory();
            write_leaf(out);
            return;
        }
        out[node_index + 6] = (1 + left.len() / UINT32_PER_NODE) as u32;
        out.extend_from_slice(&left);
        out.extend_from_slice(&right);
    } else {
        split_node(ctx, ol, pl, base, depth + 1, out);
        out[node_index + 6] = ((out.len() - node_index) / UINT32_PER_NODE) as u32;
        split_node(ctx, or, pr, base + split, depth + 1, out);
    }
}

fn estimate_nodes(count: usize, leaf: usize) -> usize {
    (2 * count / leaf.max(1) + 1) * UINT32_PER_NODE
}

/// What a subtree's node buffer reserves up front: the whole estimate when it
/// is built in one go, one node when it splits into parallel halves, whose
/// buffers are joined into it at the end. Reserving the estimate at every
/// parallel level held one estimate per level at once (M2.8: 29 bytes per
/// triangle at 5M for trees of 5.6).
fn first_reserve(count: usize, opts: BuildOptions) -> usize {
    if opts.parallel && count >= PARALLEL_MIN {
        UINT32_PER_NODE
    } else {
        estimate_nodes(count, opts.target_leaf_size)
    }
}

/// Builds a BVH over all triangles (one root: no geometry groups), byte for
/// byte as three-mesh-bvh does, including a leaf over MAX_LEAF with its count
/// truncated (the oracle tests). Aborts like any allocation when memory runs
/// out: the app uses `try_build`.
pub fn build(tris: &Triangles, opts: BuildOptions) -> Bvh {
    match build_tree(tris, opts, None) {
        Ok((b, _)) => b,
        Err(_) => std::alloc::handle_alloc_error(std::alloc::Layout::new::<u32>()),
    }
}

/// `build` that stops when `progress` is cancelled (checked before every
/// subtree of `CANCEL_MIN` primitives or more), reports a failed allocation
/// instead of aborting, and refuses a tree with a leaf over MAX_LEAF
/// (never drops triangles silently). Otherwise the tree is `build`'s.
pub fn try_build(tris: &Triangles, opts: BuildOptions, progress: Option<&Progress>) -> Result<Bvh, BuildError> {
    match build_tree(tris, opts, progress)? {
        (_, true) => Err(BuildError::LeafOverflow),
        (b, false) => Ok(b),
    }
}

/// The tree, and whether a leaf overflowed.
fn build_tree(tris: &Triangles, opts: BuildOptions, progress: Option<&Progress>) -> Result<(Bvh, bool), BuildError> {
    let n = tris.count();
    if n > u32::MAX as usize {
        return Err(BuildError::OutOfMemory);
    }
    let mut order: Vec<u32> = mem::try_capacity(n)?;
    order.extend(0..n as u32);
    if n == 0 {
        // three-mesh-bvh writes one leaf with infinite bounds and count 0.
        let mut nodes = vec![0u32; UINT32_PER_NODE];
        for i in 0..3 {
            nodes[i] = f32::INFINITY.to_bits();
            nodes[i + 3] = f32::NEG_INFINITY.to_bits();
        }
        nodes[7] = LEAF_FLAG << 16;
        return Ok((Bvh { nodes, order }, false));
    }
    let mut pb = mem::try_vec(6 * n, 0f32)?;
    if opts.parallel && n >= PARALLEL_MIN {
        use rayon::prelude::*;
        pb.par_chunks_mut(6 * 4096).enumerate().for_each(|(i, c)| primitive_bounds(tris, c, i * 4096));
    } else {
        primitive_bounds(tris, &mut pb, 0);
    }
    if progress.is_some_and(|p| p.cancelled()) {
        return Err(BuildError::Cancelled);
    }
    let ctx = Ctx { opts, progress, stopped: AtomicBool::new(false), oom: AtomicBool::new(false), overflow: AtomicBool::new(false) };
    let mut nodes = mem::try_capacity(first_reserve(n, opts))?;
    split_node(&ctx, &mut order, &mut pb, 0, 0, &mut nodes);
    if ctx.oom.load(Ordering::Relaxed) {
        return Err(BuildError::OutOfMemory);
    }
    if ctx.stopped.load(Ordering::Relaxed) || progress.is_some_and(|p| p.cancelled()) {
        return Err(BuildError::Cancelled);
    }
    drop(pb);
    nodes.shrink_to_fit();
    Ok((Bvh { nodes, order }, ctx.overflow.load(Ordering::Relaxed)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn grid_soup(n: usize) -> (Vec<f32>, Vec<u32>) {
        let mut pos = Vec::new();
        let mut idx = Vec::new();
        for i in 0..n {
            let x = (i % 37) as f32 * 1.3;
            let y = (i / 37) as f32 * 0.7;
            let z = ((i * 7919) % 13) as f32 * 0.25;
            let b = (pos.len() / 3) as u32;
            pos.extend_from_slice(&[x, y, z, x + 1.0, y, z + 0.5, x, y + 1.0, z]);
            idx.extend_from_slice(&[b, b + 1, b + 2]);
        }
        (pos, idx)
    }

    #[test]
    fn parallel_equals_sequential() {
        let (pos, idx) = grid_soup(150_000);
        let tris = Triangles { pos: &pos, index: Some(&idx) };
        for strategy in [Strategy::Center, Strategy::Sah] {
            let a = build(&tris, BuildOptions { strategy, parallel: false, ..Default::default() });
            let b = build(&tris, BuildOptions { strategy, parallel: true, ..Default::default() });
            assert_eq!(a.nodes, b.nodes);
            assert_eq!(a.order, b.order);
        }
    }

    #[test]
    fn cancel_stops_the_build() {
        let (pos, idx) = grid_soup(100_000);
        let tris = Triangles { pos: &pos, index: Some(&idx) };
        let p = Progress::new();
        p.cancel();
        assert_eq!(try_build(&tris, BuildOptions::default(), Some(&p)).unwrap_err(), BuildError::Cancelled);
        let q = Progress::new();
        let a = try_build(&tris, BuildOptions::default(), Some(&q)).unwrap();
        let b = build(&tris, BuildOptions::default());
        assert_eq!(a.nodes, b.nodes);
    }

    #[test]
    fn leaf_overflow_is_refused() {
        let one = [0f32, 0., 0., 1., 0., 0., 0., 1., 0.];
        for (n, overflow) in [(MAX_LEAF, false), (MAX_LEAF + 1, true)] {
            let pos: Vec<f32> = one.iter().copied().cycle().take(9 * n).collect();
            let tris = Triangles { pos: &pos, index: None };
            let r = try_build(&tris, BuildOptions::default(), None);
            assert_eq!(r.is_err(), overflow);
            if overflow {
                assert_eq!(r.unwrap_err(), BuildError::LeafOverflow);
                // `build` keeps three-mesh-bvh's bytes: the count truncated to 16 bits.
                assert_eq!(build(&tris, BuildOptions::default()).nodes[7] & 0xFFFF, 0);
            }
        }
    }

    #[test]
    fn leaves_cover_every_triangle_once() {
        let (pos, idx) = grid_soup(5000);
        let tris = Triangles { pos: &pos, index: Some(&idx) };
        let b = build(&tris, BuildOptions { strategy: Strategy::Sah, target_leaf_size: 8, ..Default::default() });
        let mut seen = vec![0u8; 5000];
        let mut n = 0;
        while n < b.nodes.len() {
            if b.is_leaf(n) {
                let first = b.nodes[n + 6] as usize;
                let cnt = (b.nodes[n + 7] & 0xFFFF) as usize;
                for s in first..first + cnt {
                    seen[b.order[s] as usize] += 1;
                }
            }
            n += UINT32_PER_NODE;
        }
        assert!(seen.iter().all(|&c| c == 1));
    }
}
