//! Connected pieces of a one-object layer with normal repair and party-wall
//! pairing: the port of src/import/roles.ts (Welder, weldScale,
//! connectedComponents, shellPieces, orderByComponent) and split.ts
//! (splitIntoPieces). Same passes, same hash functions, same tie-breaks,
//! so the pieces, their numbering and the flipped triangles are identical.

use super::types::ImportFail;
use crate::jsnum;
use crate::mem::{grow, try_capacity, try_vec, OutOfMemory};
use crate::progress::Progress;

/// roles.ts RADIAL_LIMIT: an edge shared by more faces than this is not
/// paired radially (its faces stay apart there; review S1: sorting all the
/// faces of one edge is quadratic, and a file of 1M copies of one triangle
/// ran for minutes).
pub const RADIAL_LIMIT: usize = 64;

/// Cancel check every CHUNK steps of a loop over triangles or edges.
#[inline]
fn stop(i: usize, progress: Option<&Progress>) -> Result<(), ImportFail> {
    if i.is_multiple_of(CHUNK) && progress.is_some_and(|p| p.cancelled()) {
        return Err(ImportFail::aborted());
    }
    Ok(())
}

/// roles.ts Welder: points welded on a quantised grid, chained hash table.
pub struct Welder {
    head: Vec<i32>,
    next: Vec<i32>,
    qx: Vec<i32>,
    qy: Vec<i32>,
    qz: Vec<i32>,
    mask: i32,
    inv: f64,
    pub count: usize,
}

impl Welder {
    /// `first`: points expected at least (the tables start there and grow as
    /// points come). Ids are given in order of first sight, so table sizes
    /// change the speed, never the ids. Sized for the most points (every
    /// corner of a 40M-triangle soup) the tables took 4 GB before the first
    /// point; started at 4096 they rehashed ~15 times and split ran 30 %
    /// slower (M2.8 review S1). The chained table keeps at most one point per
    /// two slots: 4 B per point more than full, but the welder is gone before
    /// the split's peak (shell_pieces), and chains stay short.
    pub fn new(first: usize, inv: f64) -> Result<Self, OutOfMemory> {
        let first = first.max(1);
        let mut size: usize = 16;
        while size < 2 * first {
            size <<= 1;
        }
        Ok(Welder { head: try_vec(size, -1)?, next: try_capacity(first)?, qx: try_capacity(first)?, qy: try_capacity(first)?, qz: try_capacity(first)?, mask: (size - 1) as i32, inv, count: 0 })
    }
    #[inline]
    fn slot(&self, x: i32, y: i32, z: i32) -> usize {
        ((jsnum::imul(x, 73856093) ^ jsnum::imul(y, 19349663) ^ jsnum::imul(z, 83492791)) & self.mask) as usize
    }
    #[inline]
    fn quant(&self, v: f64) -> i32 {
        jsnum::to_int32(jsnum::round(v * self.inv))
    }
    /// Doubles the hash table and chains every point again.
    fn rehash(&mut self) -> Result<(), OutOfMemory> {
        let size = self.head.len() * 2;
        // The old table goes first, so the two never coexist.
        drop(std::mem::take(&mut self.head));
        self.head = try_vec(size, -1)?;
        self.mask = (size - 1) as i32;
        for id in 0..self.count {
            let s = self.slot(self.qx[id], self.qy[id], self.qz[id]);
            self.next[id] = self.head[s];
            self.head[s] = id as i32;
        }
        Ok(())
    }
    pub fn weld(&mut self, x: f64, y: f64, z: f64) -> Result<usize, OutOfMemory> {
        let (qx, qy, qz) = (self.quant(x), self.quant(y), self.quant(z));
        let mut s = self.slot(qx, qy, qz);
        let mut i = self.head[s];
        while i >= 0 {
            let iu = i as usize;
            if self.qx[iu] == qx && self.qy[iu] == qy && self.qz[iu] == qz {
                return Ok(iu);
            }
            i = self.next[iu];
        }
        let id = self.count;
        if 2 * (id + 1) > self.head.len() {
            self.rehash()?;
            s = self.slot(qx, qy, qz);
        }
        for v in [&mut self.next, &mut self.qx, &mut self.qy, &mut self.qz] {
            grow(v, 1)?;
        }
        self.count += 1;
        self.qx.push(qx);
        self.qy.push(qy);
        self.qz.push(qz);
        self.next.push(self.head[s]);
        self.head[s] = id as i32;
        Ok(id)
    }
}

/// roles.ts weldScale: a millionth of the model's size (at least 1e-9), inverted.
pub fn weld_scale(position: &[f32]) -> f64 {
    let (mut min, mut max) = (f64::INFINITY, f64::NEG_INFINITY);
    for &v in position {
        let v = v as f64;
        if v < min {
            min = v;
        }
        if v > max {
            max = v;
        }
    }
    let size = if (max - min).is_finite() { max - min } else { 1.0 };
    1.0 / (size * 1e-6).max(1e-9)
}

pub struct Components {
    pub of_triangle: Vec<u32>,
    pub count: usize,
    pub flip: Option<Vec<u8>>,
    pub flip_count: usize,
}

const CHUNK: usize = 1 << 18;

/// roles.ts connectedComponents (with `shells`, the import default, or without).
/// Stops with `aborted` when `progress` is cancelled and `tooBigMemory` when
/// a table cannot be reserved.
pub fn connected_components(position: &[f32], index: &[u32], shells: bool, progress: Option<&Progress>) -> Result<Components, ImportFail> {
    let n_tri = index.len() / 3;
    // Points expected at least: a closed welded mesh has about one point per
    // two triangles; never more than the positions or corners there are.
    let cap = index.len().min(position.len() / 3).max(1);
    let mut welder = Welder::new((n_tri / 2).max(cap / 6).min(cap), weld_scale(position))?;
    let mut cv = try_vec(n_tri * 3, 0i32)?;
    for c in 0..n_tri * 3 {
        stop(c, progress)?;
        let v = index[c] as usize * 3;
        cv[c] = welder.weld(position[v] as f64, position[v + 1] as f64, position[v + 2] as f64)? as i32;
        if let Some(p) = progress {
            if c % (3 * CHUNK) == 0 {
                p.set_done((0.3 * (c as f64 / (3 * n_tri) as f64) * 1000.0) as u64);
            }
        }
    }
    // Only the number of welded points is needed from here on.
    let n_vert = welder.count;
    drop(welder);
    let mut of_triangle = try_vec(n_tri, 0u32)?;
    let mut count = 0usize;
    if shells {
        let (piece, flip, flip_count) = shell_pieces(position, index, &cv, n_tri, n_vert, progress)?;
        let mut label = try_vec(n_tri, -1i32)?;
        for t in 0..n_tri {
            let r = piece[t] as usize;
            if label[r] < 0 {
                label[r] = count as i32;
                count += 1;
            }
            of_triangle[t] = label[r] as u32;
        }
        return Ok(Components { of_triangle, count, flip, flip_count });
    }
    let mut parent: Vec<i32> = try_vec(n_vert, 0)?;
    for (i, p) in parent.iter_mut().enumerate() {
        *p = i as i32;
    }
    fn find(parent: &mut [i32], mut a: i32) -> i32 {
        while parent[a as usize] != a {
            parent[a as usize] = parent[parent[a as usize] as usize];
            a = parent[a as usize];
        }
        a
    }
    for t in 0..n_tri {
        stop(t, progress)?;
        let a = find(&mut parent, cv[3 * t]);
        let b = find(&mut parent, cv[3 * t + 1]);
        let c = find(&mut parent, cv[3 * t + 2]);
        if a != b {
            parent[b as usize] = a;
        }
        let a2 = find(&mut parent, a);
        if a2 != c {
            parent[c as usize] = a2;
        }
    }
    let mut label = try_vec(n_vert, -1i32)?;
    for t in 0..n_tri {
        let r = find(&mut parent, cv[3 * t]) as usize;
        if label[r] < 0 {
            label[r] = count as i32;
            count += 1;
        }
        of_triangle[t] = label[r] as u32;
    }
    Ok(Components { of_triangle, count, flip: None, flip_count: 0 })
}

#[inline]
fn uf_find(parent: &mut [i32], mut a: i32) -> i32 {
    while parent[a as usize] != a {
        parent[a as usize] = parent[parent[a as usize] as usize];
        a = parent[a as usize];
    }
    a
}

/// The corners of `[low end, corner]` edge records, in the same block: the
/// low ends are dropped in place and the block shrinks to half (a big block
/// gives the pages back where it is; review S1 kept the records together).
fn first_corners(ee: Vec<[u32; 2]>) -> Vec<u32> {
    let mut ee = std::mem::ManuallyDrop::new(ee);
    let (len, cap, ptr) = (ee.len(), ee.capacity(), ee.as_mut_ptr());
    // SAFETY: [u32; 2] is two u32 with the same alignment, so the block is a
    // valid Vec<u32> of twice the length and capacity (same layout to free).
    let mut v = unsafe { Vec::from_raw_parts(ptr as *mut u32, 2 * len, 2 * cap) };
    for i in 0..len {
        v[i] = v[2 * i + 1];
    }
    v.truncate(len);
    v.shrink_to_fit();
    v
}

fn iota(n: usize) -> Result<Vec<i32>, OutOfMemory> {
    let mut v = try_vec(n, 0i32)?;
    for (i, x) in v.iter_mut().enumerate() {
        *x = i as i32;
    }
    Ok(v)
}

/// The welded ends (low, high) of the edge from corner `c` to the next corner of its triangle.
#[inline]
fn edge_ends(cv: &[i32], c: usize) -> (i32, i32) {
    let (t, k) = (c / 3, c % 3);
    let (a, b) = (cv[c], cv[3 * t + if k == 2 { 0 } else { k + 1 }]);
    if a < b {
        (a, b)
    } else {
        (b, a)
    }
}

/// roles.ts shellPieces. Returns (root triangle of each triangle's piece, flips, flip count).
fn shell_pieces(position: &[f32], index: &[u32], cv: &[i32], n_tri: usize, n_vert: usize, progress: Option<&Progress>) -> Result<(Vec<i32>, Option<Vec<u8>>, usize), ImportFail> {
    let max_edges = n_tri * 3;
    // The edge table grows as edges come, at most half full as roles.ts sizes
    // it for every corner: edge ids go in order of first sight, so the sizes
    // change the speed, never the ids (M2.8). It starts at one edge per
    // triangle (a closed mesh has 1.5), which saves the early rehashes
    // without reserving a soup's three (review S1).
    let first = n_tri.clamp(1, max_edges.max(1));
    let mut size: usize = 16;
    while size < first * 2 {
        size <<= 1;
    }
    let mut mask = (size - 1) as i32;
    let mut slot = try_vec(size, -1i32)?;
    // Per edge: its low end and the corner it was first seen at (its ends
    // are that corner's welded point and the next one's, its first triangle
    // the corner's), side by side so a probe reads one place (review S1);
    // then the second triangle and the valence: 13 bytes instead of 17
    // (M2.8). Most probes are told apart by the low end without reading the
    // corners.
    let mut ee: Vec<[u32; 2]> = try_capacity(first)?;
    let mut valence: Vec<u8> = try_capacity(first)?;
    let mut t1: Vec<i32> = try_capacity(first)?;
    let mut corner_edge = try_vec(max_edges, -1i32)?;
    let mut n_edges = 0usize;
    let probe = |slot: &[i32], ee: &[[u32; 2]], mask: i32, lo: i32, hi: i32| -> usize {
        let mut h = ((jsnum::imul(lo, 73856093) ^ jsnum::imul(hi, 19349663)) & mask) as usize;
        while slot[h] >= 0 && {
            let [a, c] = ee[slot[h] as usize];
            a != lo as u32 || edge_ends(cv, c as usize).1 != hi
        } {
            h = (h + 1) & mask as usize;
        }
        h
    };
    for t in 0..n_tri {
        stop(t, progress)?;
        for k in 0..3 {
            let a = cv[3 * t + k];
            let b = cv[3 * t + if k == 2 { 0 } else { k + 1 }];
            if a == b {
                continue;
            }
            let (lo, hi) = if a < b { (a, b) } else { (b, a) };
            let mut h = probe(&slot, &ee, mask, lo, hi);
            let mut e = slot[h];
            if e < 0 {
                if 2 * (n_edges + 1) > slot.len() {
                    let size = slot.len() * 2;
                    // The old table goes first, so the two never coexist.
                    drop(std::mem::take(&mut slot));
                    slot = try_vec(size, -1i32)?;
                    mask = (size - 1) as i32;
                    for (k, &[_, c]) in ee.iter().enumerate() {
                        let (x, y) = edge_ends(cv, c as usize);
                        let h2 = probe(&slot, &ee, mask, x, y);
                        slot[h2] = k as i32;
                    }
                    h = probe(&slot, &ee, mask, lo, hi);
                }
                grow(&mut ee, 1)?;
                grow(&mut t1, 1)?;
                grow(&mut valence, 1)?;
                e = n_edges as i32;
                slot[h] = e;
                n_edges += 1;
                ee.push([lo as u32, (3 * t + k) as u32]);
                t1.push(0);
                valence.push(0);
            } else if valence[e as usize] == 1 {
                t1[e as usize] = t as i32;
            }
            if valence[e as usize] < 3 {
                valence[e as usize] += 1;
            }
            corner_edge[3 * t + k] = e;
        }
        if let Some(p) = progress {
            if t % CHUNK == 0 {
                p.set_done(((0.3 + 0.3 * (t as f64 / n_tri as f64)) * 1000.0) as u64);
            }
        }
    }
    drop(slot);
    let mut parent: Vec<i32> = iota(n_tri)?;
    let union = |parent: &mut Vec<i32>, a: i32, b: i32| {
        let ra = uf_find(parent, a);
        let rb = uf_find(parent, b);
        if ra != rb {
            parent[rb as usize] = ra;
        }
    };
    // Parity union-find of fragments.
    let mut fp: Vec<i32> = iota(n_tri)?;
    let mut fpar = try_vec(n_tri, 0u8)?;
    // froot returns (root, parity to root) with path compression keeping parities.
    let froot = |fp: &mut Vec<i32>, fpar: &mut Vec<u8>, x: i32| -> (i32, u8) {
        let mut r = x;
        let mut p = 0u8;
        while fp[r as usize] != r {
            p ^= fpar[r as usize];
            r = fp[r as usize];
        }
        let root_par = p;
        let mut c = x;
        let mut cp = p;
        while fp[c as usize] != r && fp[c as usize] != c {
            let nx = fp[c as usize];
            let np = cp ^ fpar[c as usize];
            fp[c as usize] = r;
            fpar[c as usize] = cp;
            c = nx;
            cp = np;
        }
        (r, root_par)
    };
    let forward_at = |t: i32, e: i32| -> bool {
        let t = t as usize;
        for k in 0..3 {
            if corner_edge[3 * t + k] == e {
                return cv[3 * t + k] as u32 == ee[e as usize][0];
            }
        }
        true
    };
    for e in 0..n_edges {
        stop(e, progress)?;
        if valence[e] != 2 {
            continue;
        }
        let t0e = (ee[e][1] / 3) as i32;
        union(&mut parent, t0e, t1[e]);
        let rel = if forward_at(t0e, e as i32) == forward_at(t1[e], e as i32) { 1u8 } else { 0u8 };
        let (ra, pa) = froot(&mut fp, &mut fpar, t0e);
        let (rb, pb) = froot(&mut fp, &mut fpar, t1[e]);
        if ra != rb {
            fp[rb as usize] = ra;
            fpar[rb as usize] = pa ^ pb ^ rel;
        }
    }
    if let Some(p) = progress {
        p.set_done(650);
    }
    // Only edges with one triangle (t0) are looked at again.
    drop(t1);
    let mut frag = try_vec(n_tri, 0i32)?;
    let mut tpar = try_vec(n_tri, 0u8)?;
    for t in 0..n_tri {
        stop(t, progress)?;
        let (r, p) = froot(&mut fp, &mut fpar, t as i32);
        frag[t] = r;
        tpar[t] = p;
    }
    drop(fp);
    drop(fpar);

    // CSR of the triangles of every edge used three or more times.
    let mut start = try_vec(n_edges + 1, 0i32)?;
    for c in 0..max_edges {
        let e = corner_edge[c];
        if e >= 0 && valence[e as usize] == 3 {
            start[e as usize + 1] += 1;
        }
    }
    for e in 0..n_edges {
        start[e + 1] += start[e];
    }
    let nt = start[n_edges] as usize;
    let mut tris = try_vec(nt, 0i32)?;
    let mut ang_all = try_vec(nt, 0f64)?;
    let mut side_all = try_vec(nt, 0i8)?;
    if nt > 0 {
        let mut fill: Vec<i32> = crate::mem::try_copy(&start[..n_edges])?;
        for c in 0..max_edges {
            let e = corner_edge[c];
            if e >= 0 && valence[e as usize] == 3 {
                tris[fill[e as usize] as usize] = (c / 3) as i32;
                fill[e as usize] += 1;
            }
        }
        drop(std::mem::take(&mut corner_edge));
        for e in 0..n_edges {
            stop(e, progress)?;
            if valence[e] == 3 {
                let (lo, hi) = edge_ends(cv, ee[e][1] as usize);
                radial(e, &start, &tris, cv, index, position, lo, hi, &mut ang_all, &mut side_all);
            }
        }
    }
    // Corners and edge ends are not needed past the radial pairing (M2.8: a third of the peak).
    drop(corner_edge);
    let ec = first_corners(ee);

    // Fragment flips chosen edge by edge (breadth first), fewest flips first.
    let mut frag_flip = try_vec(n_tri, -1i8)?;
    let eff_flip = |frag_flip: &[i8], t: usize| -> u8 { tpar[t] ^ if frag_flip[frag[t] as usize] > 0 { 1 } else { 0 } };
    let mut ang: Vec<f64> = vec![0.0; 16];
    let mut side: Vec<i8> = vec![0; 16];
    let mut order: Vec<i32> = vec![0; 16];
    // pairAt: radial pairing at a multi-face edge; unions when do_union.
    let mut pair_at = |e: usize, do_union: bool, frag_flip: &[i8], parent: &mut Vec<i32>| -> bool {
        let s0 = start[e] as usize;
        let n = start[e + 1] as usize - s0;
        if n > RADIAL_LIMIT {
            return false;
        }
        if n > ang.len() {
            ang = vec![0.0; n];
            side = vec![0; n];
            order = vec![0; n];
        }
        for i in 0..n {
            let sd = side_all[s0 + i];
            if sd == 0 {
                return false;
            }
            ang[i] = ang_all[s0 + i];
            side[i] = if eff_flip(frag_flip, tris[s0 + i] as usize) != 0 { -sd } else { sd };
        }
        for flip in [1i8, -1] {
            if flip == -1 {
                for i in 0..n {
                    side[i] = -side[i];
                }
            }
            let before = |a: usize, b: usize, ang: &[f64], side: &[i8]| -> bool {
                if (ang[a] - ang[b]).abs() > 1e-6 {
                    ang[a] < ang[b]
                } else {
                    side[a] < side[b]
                }
            };
            for i in 0..n {
                let mut j = i;
                while j > 0 && before(i, order[j - 1] as usize, &ang, &side) {
                    order[j] = order[j - 1];
                    j -= 1;
                }
                order[j] = i as i32;
            }
            let mut pairs = 0;
            for j in 0..n {
                if side[order[j] as usize] == 1 && side[order[(j + 1) % n] as usize] == -1 {
                    pairs += 1;
                }
            }
            if pairs * 2 != n {
                continue;
            }
            if do_union {
                for j in 0..n {
                    let a = order[j] as usize;
                    let b = order[(j + 1) % n] as usize;
                    if side[a] == 1 && side[b] == -1 {
                        union(parent, tris[s0 + a], tris[s0 + b]);
                    }
                }
            }
            return true;
        }
        false
    };
    if nt > 0 {
        let mut f_start = try_vec(n_tri + 1, 0i32)?;
        for e in 0..n_edges {
            if valence[e] == 3 {
                for i in start[e]..start[e + 1] {
                    f_start[frag[tris[i as usize] as usize] as usize + 1] += 1;
                }
            }
        }
        for f in 0..n_tri {
            f_start[f + 1] += f_start[f];
        }
        let mut f_edges = try_vec(f_start[n_tri] as usize, 0i32)?;
        let mut f_fill: Vec<i32> = crate::mem::try_copy(&f_start[..n_tri])?;
        for e in 0..n_edges {
            if valence[e] == 3 {
                for i in start[e]..start[e + 1] {
                    let f = frag[tris[i as usize] as usize] as usize;
                    f_edges[f_fill[f] as usize] = e as i32;
                    f_fill[f] += 1;
                }
            }
        }
        drop(f_fill);
        let mut queue: Vec<i32> = Vec::new();
        let mut unknown: Vec<i32> = Vec::new();
        let mut masks: Vec<Option<Vec<u32>>> = vec![None; 9];
        // An edge whose fragments are all decided stays so: it is scanned once (review S1).
        let mut edge_done = try_vec(n_edges, false)?;
        let set_frag = |frag_flip: &mut [i8], queue: &mut Vec<i32>, f: usize, v: i8| -> Result<(), OutOfMemory> {
            frag_flip[f] = v;
            let (a, b) = (f_start[f] as usize, f_start[f + 1] as usize);
            crate::mem::grow(queue, b - a)?;
            queue.extend_from_slice(&f_edges[a..b]);
            Ok(())
        };
        let mut steps = 0usize;
        for e0 in 0..n_edges {
            if valence[e0] != 3 {
                continue;
            }
            let f0 = frag[tris[start[e0] as usize] as usize] as usize;
            if frag_flip[f0] >= 0 {
                continue;
            }
            set_frag(&mut frag_flip, &mut queue, f0, 0)?;
            while let Some(e) = queue.pop() {
                let e = e as usize;
                steps += 1;
                stop(steps, progress)?;
                if edge_done[e] {
                    continue;
                }
                edge_done[e] = true;
                if (start[e + 1] - start[e]) as usize > RADIAL_LIMIT {
                    // No radial pairing here (pair_at is false for every choice): undecided fragments keep their winding.
                    for i in start[e]..start[e + 1] {
                        let f = frag[tris[i as usize] as usize] as usize;
                        if frag_flip[f] < 0 {
                            set_frag(&mut frag_flip, &mut queue, f, 0)?;
                        }
                    }
                    continue;
                }
                unknown.clear();
                for i in start[e]..start[e + 1] {
                    let f = frag[tris[i as usize] as usize];
                    if frag_flip[f as usize] < 0 && !unknown.contains(&f) {
                        unknown.push(f);
                    }
                }
                if unknown.is_empty() {
                    continue;
                }
                let k = unknown.len();
                let mut chosen = 0u32;
                if k <= 8 {
                    if masks[k].is_none() {
                        let mut m: Vec<u32> = (0..1u32 << k).collect();
                        m.sort_by(|a, b| a.count_ones().cmp(&b.count_ones()).then(a.cmp(b)));
                        masks[k] = Some(m);
                    }
                    for &m in masks[k].as_ref().unwrap() {
                        for j in 0..k {
                            frag_flip[unknown[j] as usize] = ((m >> j) & 1) as i8;
                        }
                        if pair_at(e, false, &frag_flip, &mut parent) {
                            chosen = m;
                            break;
                        }
                    }
                }
                for j in 0..k {
                    set_frag(&mut frag_flip, &mut queue, unknown[j] as usize, ((chosen >> j) & 1) as i8)?;
                }
            }
        }
        if let Some(p) = progress {
            p.set_done(800);
        }
        for e in 0..n_edges {
            stop(e, progress)?;
            if valence[e] == 3 {
                pair_at(e, true, &frag_flip, &mut parent);
            }
        }
    }
    // Open pieces.
    let mut open = try_vec(n_tri, 0u8)?;
    for e in 0..n_edges {
        if valence[e] == 1 {
            let r = uf_find(&mut parent, (ec[e] / 3) as i32);
            open[r as usize] = 1;
        }
    }
    for t in 0..n_tri {
        stop(t, progress)?;
        if cv[3 * t] == cv[3 * t + 1] || cv[3 * t + 1] == cv[3 * t + 2] || cv[3 * t + 2] == cv[3 * t] {
            let r = uf_find(&mut parent, t as i32);
            open[r as usize] = 1;
        }
    }
    let mut roots: Vec<i32> = Vec::new();
    for e in 0..n_edges {
        stop(e, progress)?;
        if valence[e] != 3 {
            continue;
        }
        roots.clear();
        for i in start[e]..start[e + 1] {
            roots.push(uf_find(&mut parent, tris[i as usize]));
        }
        roots.sort_unstable();
        let mut i = 0;
        while i < roots.len() {
            let mut j = i;
            while j < roots.len() && roots[j] == roots[i] {
                j += 1;
            }
            if j - i != 2 {
                open[roots[i] as usize] = 1;
            }
            i = j;
        }
    }
    // Closed shells face outwards (signed volume per piece, relative to its root triangle's first corner).
    let mut vol = try_vec(n_tri, 0f64)?;
    for t in 0..n_tri {
        stop(t, progress)?;
        let r = uf_find(&mut parent, t as i32) as usize;
        if open[r] != 0 {
            continue;
        }
        let o = index[3 * r] as usize * 3;
        let (ox, oy, oz) = (position[o] as f64, position[o + 1] as f64, position[o + 2] as f64);
        let (a, b, c) = (index[3 * t] as usize * 3, index[3 * t + 1] as usize * 3, index[3 * t + 2] as usize * 3);
        let (ax, ay, az) = (position[a] as f64 - ox, position[a + 1] as f64 - oy, position[a + 2] as f64 - oz);
        let (bx, by, bz) = (position[b] as f64 - ox, position[b + 1] as f64 - oy, position[b + 2] as f64 - oz);
        let (cx, cy, cz) = (position[c] as f64 - ox, position[c + 1] as f64 - oy, position[c + 2] as f64 - oz);
        let v = ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
        vol[r] += if eff_flip(&frag_flip, t) != 0 { -v } else { v };
    }
    let mut flip: Option<Vec<u8>> = None;
    let mut flip_count = 0usize;
    for t in 0..n_tri {
        let r = uf_find(&mut parent, t as i32) as usize;
        if open[r] != 0 {
            continue;
        }
        let f = eff_flip(&frag_flip, t) ^ if vol[r] < 0.0 { 1 } else { 0 };
        if f != 0 {
            if flip.is_none() {
                flip = Some(try_vec(n_tri, 0u8)?);
            }
            if let Some(fl) = flip.as_mut() {
                fl[t] = 1;
            }
            flip_count += 1;
        }
    }
    drop(vol);
    // Open pieces glued to every piece they touch at a vertex.
    let mut open_at = try_vec(n_vert, -1i32)?;
    for t in 0..n_tri {
        stop(t, progress)?;
        let r = uf_find(&mut parent, t as i32) as usize;
        if open[r] == 0 {
            continue;
        }
        for k in 0..3 {
            let v = cv[3 * t + k] as usize;
            if open_at[v] < 0 {
                open_at[v] = t as i32;
            }
        }
    }
    for t in 0..n_tri {
        stop(t, progress)?;
        for k in 0..3 {
            let o = open_at[cv[3 * t + k] as usize];
            if o >= 0 {
                union(&mut parent, o, t as i32);
            }
        }
    }
    let mut out = try_vec(n_tri, 0i32)?;
    for t in 0..n_tri {
        out[t] = uf_find(&mut parent, t as i32);
    }
    Ok((out, flip, flip_count))
}

/// roles.ts radial(): angle of each face around a multi-face edge and the side its solid lies on.
#[allow(clippy::too_many_arguments)]
fn radial(e: usize, start: &[i32], tris: &[i32], cv: &[i32], index: &[u32], position: &[f32], lo: i32, hi: i32, ang_all: &mut [f64], side_all: &mut [i8]) {
    let (mut ux, mut uy, mut uz) = (0f64, 0f64, 0f64);
    let (mut b1x, mut b1y, mut b1z) = (0f64, 0f64, 0f64);
    let (mut b2x, mut b2y, mut b2z) = (0f64, 0f64, 0f64);
    let p = |i: usize| position[i] as f64;
    let mut j = 0usize;
    for i in start[e] as usize..start[e + 1] as usize {
        let t = tris[i] as usize;
        let mut k = 0usize;
        while k < 3 && cv[3 * t + k] != lo {
            k += 1;
        }
        if k == 3 {
            side_all[i] = 0;
            j += 1;
            continue;
        }
        let kn = if k == 2 { 0 } else { k + 1 };
        let kp = if k == 0 { 2 } else { k - 1 };
        let forward = cv[3 * t + kn] != lo && cv[3 * t + kn] == hi;
        let pp = index[3 * t + k] as usize * 3;
        let q = index[3 * t + if forward { kn } else { kp }] as usize * 3;
        let r = index[3 * t + if forward { kp } else { kn }] as usize * 3;
        let (qx, qy, qz) = (p(q) - p(pp), p(q + 1) - p(pp + 1), p(q + 2) - p(pp + 2));
        let (wx0, wy0, wz0) = (p(r) - p(pp), p(r + 1) - p(pp + 1), p(r + 2) - p(pp + 2));
        if j == 0 {
            let l = jsnum::hypot3(qx, qy, qz);
            let l = if l == 0.0 || l.is_nan() { 1.0 } else { l };
            ux = qx / l;
            uy = qy / l;
            uz = qz / l;
        }
        let d = wx0 * ux + wy0 * uy + wz0 * uz;
        let (wx, wy, wz) = (wx0 - d * ux, wy0 - d * uy, wz0 - d * uz);
        if j == 0 {
            let l = jsnum::hypot3(wx, wy, wz);
            let l = if l == 0.0 || l.is_nan() { 1.0 } else { l };
            b1x = wx / l;
            b1y = wy / l;
            b1z = wz / l;
            b2x = uy * b1z - uz * b1y;
            b2y = uz * b1x - ux * b1z;
            b2z = ux * b1y - uy * b1x;
        }
        ang_all[i] = (wx * b2x + wy * b2y + wz * b2z).atan2(wx * b1x + wy * b1y + wz * b1z);
        let (mut nx, mut ny, mut nz) = (qy * wz0 - qz * wy0, qz * wx0 - qx * wz0, qx * wy0 - qy * wx0);
        if !forward {
            nx = -nx;
            ny = -ny;
            nz = -nz;
        }
        let tx = uy * wz - uz * wy;
        let ty = uz * wx - ux * wz;
        let tz = ux * wy - uy * wx;
        side_all[i] = if nx * tx + ny * ty + nz * tz > 0.0 { -1 } else { 1 };
        j += 1;
    }
}

/// roles.ts orderByComponent: (order new -> old triangle, starts, counts in index units).
pub fn order_by_component(of_triangle: &[u32], count: usize) -> Result<(Vec<u32>, Vec<u32>, Vec<u32>), OutOfMemory> {
    let mut counts = try_vec(count, 0u32)?;
    for &c in of_triangle {
        counts[c as usize] += 1;
    }
    let mut starts = try_vec(count, 0u32)?;
    let mut acc = 0u32;
    for c in 0..count {
        starts[c] = acc * 3;
        acc += counts[c];
    }
    let mut fill = try_vec(count, 0u32)?;
    let mut order = try_vec(of_triangle.len(), 0u32)?;
    for (t, &c) in of_triangle.iter().enumerate() {
        let c = c as usize;
        order[(starts[c] / 3 + fill[c]) as usize] = t as u32;
        fill[c] += 1;
    }
    for c in counts.iter_mut() {
        *c *= 3;
    }
    Ok((order, starts, counts))
}

pub struct Reordered {
    pub index: Vec<u32>,
    pub groups: Vec<super::types::Group>,
    /// Start and count of every piece, index units, as Layer.parts keeps
    /// them (no (start, count) pairs to unzip again: review N6 of M2.8).
    pub starts: Vec<u32>,
    pub counts: Vec<u32>,
    pub flipped: usize,
}

/// split.ts splitIntoPieces. None when it is one piece and nothing was flipped.
pub fn split_into_pieces(position: &[f32], index: &[u32], groups: &[super::types::Group], progress: Option<&Progress>) -> Result<Option<Reordered>, ImportFail> {
    let n_tri = index.len() / 3;
    if n_tri < 2 {
        return Ok(None);
    }
    let comp = connected_components(position, index, true, progress)?;
    if comp.count <= 1 && comp.flip_count == 0 {
        return Ok(None);
    }
    let (order, starts, counts) = order_by_component(&comp.of_triangle, comp.count)?;
    drop(comp.of_triangle);
    let mut out = try_vec(n_tri * 3, 0u32)?;
    let mut flipped = 0usize;
    for (k, &t) in order.iter().enumerate() {
        let o = t as usize * 3;
        if comp.flip.as_ref().is_some_and(|f| f[t as usize] != 0) {
            out[3 * k] = index[o];
            out[3 * k + 1] = index[o + 2];
            out[3 * k + 2] = index[o + 1];
            flipped += 1;
        } else {
            out[3 * k..3 * k + 3].copy_from_slice(&index[o..o + 3]);
        }
    }
    let mut new_groups = groups.to_vec();
    if groups.len() > 1 {
        let mut mat = try_vec(n_tri, 0i32)?;
        for g in groups {
            let (s, e) = ((g.start / 3) as usize, ((g.start + g.count) / 3) as usize);
            for m in &mut mat[s.min(n_tri)..e.min(n_tri)] {
                *m = g.material_index as i32;
            }
        }
        new_groups = Vec::new();
        let mut run_start = 0usize;
        for k in 1..=n_tri {
            if k == n_tri || mat[order[k] as usize] != mat[order[run_start] as usize] {
                new_groups.push(super::types::Group { start: (run_start * 3) as u32, count: ((k - run_start) * 3) as u32, material_index: mat[order[run_start] as usize] as u32 });
                run_start = k;
            }
        }
    }
    drop(order);
    let (starts, counts) = if comp.count > 1 { (starts, counts) } else { (vec![0], vec![(n_tri * 3) as u32]) };
    Ok(Some(Reordered { index: out, groups: new_groups, starts, counts, flipped }))
}
