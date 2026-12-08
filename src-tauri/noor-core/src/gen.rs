//! Synthetic models for benchmarks and tests: the same models as
//! test/perf/generators.ts (blockCity, hospital), number for number
//! (mulberry32 and the box writer are ported exactly), so Rust and TS
//! timings are on identical geometry.

pub struct Soup {
    pub position: Vec<f32>,
    pub index: Vec<u32>,
}

const FACES: [u32; 36] = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];

struct BoxWriter {
    soup: Soup,
    boxes: usize,
}

impl BoxWriter {
    fn new(capacity: usize) -> Self {
        BoxWriter { soup: Soup { position: Vec::with_capacity(capacity * 24), index: Vec::with_capacity(capacity * 36) }, boxes: 0 }
    }
    fn bx(&mut self, x0: f64, y0: f64, z0: f64, x1: f64, y1: f64, z1: f64) {
        let v0 = (self.boxes * 8) as u32;
        self.boxes += 1;
        let xs = [x0, x1, x1, x0];
        let ys = [y0, y0, y1, y1];
        let p = &mut self.soup.position;
        for z in [z0, z1] {
            for k in 0..4 {
                p.extend_from_slice(&[xs[k] as f32, ys[k] as f32, z as f32]);
            }
        }
        // TS writes the 4 bottom corners then the 4 top ones at p + 12 + 3k: same order as here.
        for f in FACES {
            self.soup.index.push(v0 + f);
        }
    }
}

/// mulberry32, as in generators.ts.
struct Rng(i32);
impl Rng {
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b79f5u32 as i32);
        let s = self.0;
        let mut t = (s ^ ((s as u32) >> 15) as i32).wrapping_mul(1 | s);
        t = (t.wrapping_add((t ^ ((t as u32) >> 7) as i32).wrapping_mul(61 | t))) ^ t;
        ((t ^ ((t as u32) >> 14) as i32) as u32) as f64 / 4294967296.0
    }
}

/// generators.ts blockCity.
pub fn block_city(triangles: usize, seed: i32) -> Soup {
    let houses = triangles.div_ceil(12);
    let mut w = BoxWriter::new(houses);
    let mut r = Rng(seed);
    let (per_row, rows_per_block, house_w, house_d, street) = (10usize, 2usize, 8.0, 12.0, 14.0);
    let blocks_x = ((houses as f64 / (per_row * rows_per_block) as f64).sqrt()).ceil() as usize;
    let mut i = 0usize;
    while w.boxes < houses {
        let (bx, by) = (i % blocks_x, i / blocks_x);
        let ox = bx as f64 * (per_row as f64 * house_w + street);
        let oy = by as f64 * (rows_per_block as f64 * house_d + street);
        for row in 0..rows_per_block {
            if w.boxes >= houses { break; }
            for k in 0..per_row {
                if w.boxes >= houses { break; }
                let h = 6.0 + (r.next() * 4.0).floor() * 3.0;
                w.bx(ox + k as f64 * house_w, oy + row as f64 * house_d, 0.0, ox + (k + 1) as f64 * house_w, oy + (row + 1) as f64 * house_d, h);
            }
        }
        i += 1;
    }
    w.soup
}

/// generators.ts hospital.
pub fn hospital(triangles: usize, seed: i32) -> Soup {
    let boxes = triangles.div_ceil(12);
    let mut w = BoxWriter::new(boxes);
    let mut r = Rng(seed);
    let (floors, wing_l, wing_w, floor_h) = (8usize, 120.0, 18.0, 4.0);
    let clutter = 400usize;
    let per_wing = floors * (1 + clutter);
    let wings = boxes.div_ceil(per_wing);
    let across = (wings as f64).sqrt().ceil() as usize;
    'outer: for wi in 0..wings {
        if w.boxes >= boxes { break; }
        let ox = (wi % across) as f64 * (wing_l + 30.0);
        let oy = (wi / across) as f64 * (wing_w + 30.0);
        for f in 0..floors {
            if w.boxes >= boxes { break 'outer; }
            w.bx(ox, oy, f as f64 * floor_h, ox + wing_l, oy + wing_w, (f + 1) as f64 * floor_h);
            for _ in 0..clutter {
                if w.boxes >= boxes { break; }
                let x = ox + 1.0 + r.next() * (wing_l - 3.0);
                let y = oy + 1.0 + r.next() * (wing_w - 3.0);
                let z = f as f64 * floor_h + 0.3;
                w.bx(x, y, z, x + 0.6 + r.next(), y + 0.6 + r.next(), z + 0.5 + r.next() * 1.5);
            }
        }
    }
    w.soup
}
