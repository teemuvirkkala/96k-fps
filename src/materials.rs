use crate::*;

// Map side in texels: 512 by default, 1024 when the player asks for sharper
// maps. The large-maps diagnostics build defaults to 1024.
pub(super) const DEFAULT_SIZE: usize = if cfg!(feature = "large-maps") { 1024 } else { 512 };
pub(super) const RECIPE_SIZE: f32 = 256.0; // Mortar, bevel and height units per tile.
pub(super) const NMAT: usize = 10;
pub(super) type Texel = [u8; 4];
// Albedo layers of the materials generated after the walls hold the wall
// NOISE planes meanwhile: their run overwrites every byte (#167).
pub(super) const MEMO_SLOTS: usize = 3;
const MEMO_LAYER: usize = 2;

pub(super) const END: u8 = 0;
pub(super) const NOISE: u8 = 1;
pub(super) const CELLS: u8 = 2;
pub(super) const BRICK: u8 = 3;
pub(super) const ADD: u8 = 4;
pub(super) const MUL: u8 = 5;
pub(super) const MIX: u8 = 6;
pub(super) const SB: u8 = 7;
pub(super) const COLOR: u8 = 8;
pub(super) const PAINT: u8 = 9;
pub(super) const SHADE: u8 = 10;
pub(super) const GLOSS: u8 = 11;
pub(super) const EMIT: u8 = 12;
pub(super) const NORMAL: u8 = 13;
pub(super) const METAL: u8 = 14;
pub(super) const STRIPE: u8 = 15;
pub(super) const DOTS: u8 = 16;
pub(super) const TO: u8 = 17;
const RELIEF: u8 = 18; // height register, border inset in recipe units

// As the C macros, which compute in double: SB scale in 1/8 steps, bias in
// 1/32 steps, and the gloss byte for perceptual roughness r.
pub(super) const fn S(x: f64) -> u8 {
    (x * 8.0) as i32 as u8
}
pub(super) const fn B(x: f64) -> u8 {
    (x * 32.0) as i32 as u8
}
pub(super) const fn G(r: f64) -> u8 {
    ((1.0 - r) / (0.92f32 as f64) * 255.0 + 0.5) as u8
}

// Tileable fractal value noise: base period f lattice cells, o octaves.
// The scalar form; run() uses noise_row, which gives the same bits.
#[cfg(test)]
pub(super) fn noise(x: f32, y: f32, mut f: i32, o: i32, seed: u32) -> f32 {
    let (mut sum, mut amp, mut tot) = (0.0, 1.0, 0.0);
    for i in 0..o {
        let (u, v) = (x * f as f32, y * f as f32);
        let (xi, yi) = (flo(u) as i32, flo(v) as i32);
        let (fx, fy) = (smooth(u - xi as f32), smooth(v - yi as f32));
        let (x0, y0, x1, y1) = (wrap(xi, f), wrap(yi, f), wrap(xi + 1, f), wrap(yi + 1, f));
        let s = seed.wrapping_add(i as u32);
        sum += amp
            * lerp(
                lerp(rnd(x0, y0, s), rnd(x1, y0, s), fx),
                lerp(rnd(x0, y1, s), rnd(x1, y1, s), fx),
                fy,
            );
        tot += amp;
        f *= 2;
        amp *= 0.5;
    }
    sum / tot
}

// noise() for every texel of one row, whose centres are xs at height y,
// written to out. Octave by octave, each lattice cell's four corners are
// hashed once for all the texels it covers, and its row once for the row.
// Every texel still sums the same octave values in the same order.
fn noise_row(out: &mut [f32], xs: &[f32], y: f32, mut f: i32, o: i32, seed: u32) {
    let (mut amp, mut tot) = (1.0, 0.0);
    out.fill(0.0);
    for i in 0..o {
        let v = y * f as f32;
        let yi = flo(v) as i32;
        let fy = smooth(v - yi as f32);
        let s = seed.wrapping_add(i as u32);
        let (row0, row1) = (rnd_row(wrap(yi, f), s), rnd_row(wrap(yi + 1, f), s));
        let (mut cell, mut corner) = (None, [0.0; 4]);
        for (sum, &x) in out.iter_mut().zip(xs) {
            let u = x * f as f32;
            let xi = flo(u) as i32;
            let fx = smooth(u - xi as f32);
            if cell != Some(xi) {
                let (x0, x1) = (wrap(xi, f), wrap(xi + 1, f));
                corner = [rnd_at(x0, row0), rnd_at(x1, row0), rnd_at(x0, row1), rnd_at(x1, row1)];
                cell = Some(xi);
            }
            let [a, b, c, d] = corner;
            *sum += amp * lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
        }
        tot += amp;
        f *= 2;
        amp *= 0.5;
    }
    for sum in out {
        *sum /= tot;
    }
}

// Tileable Worley noise on an n x n grid.
// mode 0: distance to nearest point, 1: F2 - F1 (cell edges), 2: cell id.
pub(super) fn cells(x: f32, y: f32, n: i32, mode: i32, seed: u32) -> f32 {
    let (u, v) = (x * n as f32, y * n as f32);
    let (mut f1, mut f2, mut id) = (9.0, 9.0, 0.0);
    let (cx, cy) = (flo(u) as i32, flo(v) as i32);
    for j in -1..2 {
        for i in -1..2 {
            let (gx, gy) = (wrap(cx + i, n), wrap(cy + j, n));
            let px = (cx + i) as f32 + rnd(gx, gy, seed);
            let py = (cy + j) as f32 + rnd(gx, gy, seed + 99);
            let d = sqr((px - u) * (px - u) + (py - v) * (py - v));
            if d < f1 {
                f2 = f1;
                f1 = d;
                id = rnd(gx, gy, seed + 7);
            } else if d < f2 {
                f2 = d;
            }
        }
    }
    if mode == 0 {
        f1
    } else if mode == 1 {
        f2 - f1
    } else {
        id
    }
}

// Bricks/tiles: c columns, r rows, mortar and bevel in recipe units,
// odd rows shifted by shift/256 of a brick. mode 0: shape, 1: brick id.
// p: the BRICK op's bytes after the destination register. The scalar form;
// run() uses brick_row, which gives the same bits.
#[cfg(test)]
pub(super) fn brick(x: f32, y: f32, p: &[u8; 7]) -> f32 {
    let (c, r) = (p[0] as i32, p[1] as i32);
    let (mut u, v) = (x * c as f32, y * r as f32);
    let row = flo(v);
    u += row * p[4] as f32 / 256.0;
    if p[5] != 0 {
        return rnd(wrap(flo(u) as i32, c), row as i32, 77);
    }
    let (fx, fy) = (fra(u), fra(v));
    let e = mn(
        mn(fx, 1.0 - fx) * RECIPE_SIZE / c as f32,
        mn(fy, 1.0 - fy) * RECIPE_SIZE / r as f32,
    );
    sat((e - p[2] as f32) / (p[3] as i32 + 1) as f32)
}

// brick() for every texel of one row at height y, written to out. The row's
// lattice row, offset and vertical edge distance are worked out once.
fn brick_row(out: &mut [f32], xs: &[f32], y: f32, p: &[u8; 7]) {
    let (c, r) = (p[0] as i32, p[1] as i32);
    let v = y * r as f32;
    let row = flo(v);
    let shift = row * p[4] as f32 / 256.0;
    if p[5] != 0 {
        let hashed = rnd_row(row as i32, 77);
        for (out, &x) in out.iter_mut().zip(xs) {
            *out = rnd_at(wrap(flo(x * c as f32 + shift) as i32, c), hashed);
        }
        return;
    }
    let fy = fra(v);
    let ey = mn(fy, 1.0 - fy) * RECIPE_SIZE / r as f32;
    let (inset, bevel) = (p[2] as f32, (p[3] as i32 + 1) as f32);
    for (out, &x) in out.iter_mut().zip(xs) {
        let fx = fra(x * c as f32 + shift);
        *out = clamp01((mn2(mn2(fx, 1.0 - fx) * RECIPE_SIZE / c as f32, ey) - inset) / bevel);
    }
}

// sat and mn inlined into the hot loops, with the same results.
#[inline(always)]
fn clamp01(x: f32) -> f32 {
    if x < 0.0 { 0.0 } else if x > 1.0 { 1.0 } else { x }
}
#[inline(always)]
fn mn2(a: f32, b: f32) -> f32 {
    if a < b { a } else { b }
}

pub(super) const PARAM_COUNT: [u8; 19] = [0, 4, 4, 7, 3, 3, 4, 4, 7, 8, 1, 1, 1, 2, 1, 3, 2, 3, 2];

// Signed distance into a shape, with a two-unit bevel.
fn band(d: f32) -> f32 {
    sat(0.5 * d)
}

fn ridge(distance: f32, centre: f32, half_width: f32) -> f32 {
    band(half_width - ab(distance - centre))
}

// Each mask carries its height and tone strengths. Combine heights before
// adding to the field, and apply the resulting tone only once.
fn inset(h: &mut f32, recess: [f32; 3], raised: [f32; 3]) -> f32 {
    let [base, depth, dark] = recess;
    let [top, rise, light] = raised;
    *h += rise * top - depth * base;
    1. - dark * base + light * top
}

// Sculpt the seven faces in the existing wall layers before differentiating
// the height field. Coordinates are in recipe units (128 per metre).
fn relief(m: usize, border: f32, x: f32, y: f32, h: &mut f32, colour: &mut [f32; 3]) {
    let width = if m == 9 { 256. } else { 128. };
    let height = if m == 1 { 128. } else { 256. };
    let u = fra(x / width) * width;
    let v = fra(y / height) * height;
    let dx = mn(u, width - u);
    let dy = mn(v, height - v);
    let edge = mn(dx, dy);
    let inside = sat((edge - CENTRE as f32) / (CENTRE_BEVEL + 1) as f32);
    let tone;
    if m == 9 {
        // Diagonal stiffeners meet the inside of the perimeter frame.
        let brace = inside * ridge(dx, dy, 9.);
        *h += 0.42 * brace;
        tone = 1. - 0.28 * (inside - brace);
    } else if m == 8 {
        if x < 128. {
            // Five vertical ribs on the tall plate.
            let rib = inside * ridge(fra(u / 16.) * 16., 8., 4.);
            *h = lerp(*h, 1.2, rib);
            tone = 1. + 0.18 * rib;
        } else {
            // A vertical pull across a recessed pocket on the hatch.
            let a = ab(u - 92.);
            let b = ab(v - 128.);
            let pocket = band(mn(9. - a, 25. - b));
            let handle = band(mn(4. - a, 21. - b));
            tone = inset(h, [pocket, 0.48, 0.72], [handle, 0.95, 0.89]);
        }
    } else if y >= 128. {
        // Deep recess on the left, shallow painted plate on the right.
        let (depth, dark) = if x < 128. { (0.7, 0.26) } else { (0.32, 0.) };
        tone = inset(h, [inside, depth, dark], [0.; 3]);
    } else if x < 128. {
        // Four bolt heads seated in dark circular sockets around the vent.
        let a = dx - border;
        let b = dy - border;
        let radius = sqr(a * a + b * b);
        let socket = band(7. - radius);
        let bolt = band(4.5 - radius);
        tone = inset(h, [socket, 0.25, 0.7], [bolt, 0.65, 0.92]);
    } else {
        // A second raised frame separated from the centre by a channel.
        let frame = ridge(edge, border, 5.);
        *h += 0.36 * frame;
        tone = 1. - 0.32 * ridge(edge, border + 6., 4.);
    }
    for channel in colour {
        *channel *= tone;
    }
}

// Consecutive layers of one size in memory that the module grows at run time,
// so the 512 maps cost no more than the fixed arrays did and the 1024 maps
// cost memory only when chosen.
pub(super) struct Layers<T> {
    p: *mut T,
    n: usize,
}

impl<T> Layers<T> {
    pub(super) const EMPTY: Self = Self { p: core::ptr::null_mut(), n: 0 };
    pub(super) fn ptr(&self) -> *mut u8 {
        self.p.cast()
    }
    // Carves `count` layers of n elements from *base and advances it.
    fn carve(base: &mut usize, n: usize, count: usize) -> Self {
        let p = *base as *mut T;
        *base += n * count * core::mem::size_of::<T>();
        Self { p, n }
    }
}

impl<T> core::ops::Index<usize> for Layers<T> {
    type Output = [T];
    fn index(&self, k: usize) -> &[T] {
        // SAFETY: carve() reserved the layers; callers index known layers.
        unsafe { core::slice::from_raw_parts(self.p.add(k * self.n), self.n) }
    }
}

impl<T> core::ops::IndexMut<usize> for Layers<T> {
    fn index_mut(&mut self, k: usize) -> &mut [T] {
        // SAFETY: as index(); no two layers overlap.
        unsafe { core::slice::from_raw_parts_mut(self.p.add(k * self.n), self.n) }
    }
}

// Zeroed memory for the maps: fresh wasm pages, or a leaked buffer in host tests.
// None when the memory cannot grow.
#[cfg(not(test))]
pub(super) fn grow(bytes: usize) -> Option<usize> {
    let old = core::arch::wasm32::memory_grow(0, bytes.div_ceil(65536));
    (old != usize::MAX).then(|| old * 65536)
}
#[cfg(test)]
pub(super) fn grow(bytes: usize) -> Option<usize> {
    Some(Box::leak(vec![0u64; bytes.div_ceil(8)].into_boxed_slice()).as_mut_ptr() as usize)
}

// Calls f(i, x, y) for every texel in memory order, where xs holds the
// texel centres of a row and row(py) the centre of each of the rows.
fn each(xs: &[f32], rows: usize, row: impl Fn(usize) -> f32, mut f: impl FnMut(usize, f32, f32)) {
    let ts = xs.len();
    for py in 0..rows {
        let y = row(py);
        for (px, &x) in xs.iter().enumerate() {
            f(py * ts + px, x, y);
        }
    }
}

impl Materials {
    // Reserves the maps for a side of ts texels: all NMAT layers, as init
    // needs, or one output slot that every layer shares, as generate_layer
    // needs (#169). A repeated call with the same side and slots reuses them;
    // false if the memory cannot grow.
    pub(super) fn allocate(&mut self, ts: usize) -> bool {
        self.reserve(ts, NMAT)
    }

    pub(super) fn reserve(&mut self, ts: usize, slots: usize) -> bool {
        self.reserve_rows(ts, ts, slots)
    }

    // As reserve, for planes of `rows` rows. Fewer than ts make a band, which
    // encode.rs moves down the tile with self.top.
    pub(super) fn reserve_rows(&mut self, ts: usize, rows: usize, slots: usize) -> bool {
        self.top = 0;
        if self.ts == ts && self.rows == rows && self.slots == slots {
            return true;
        }
        let tp = ts * rows;
        let height = if cfg!(feature = "diagnostics") { slots * 4 } else { 0 };
        // One slot keeps the wall NOISE planes after its albedo (memo_layer).
        let albedo = if slots == 1 { 1 + MEMO_SLOTS } else { slots };
        let Some(mut base) = grow(tp * (albedo * 4 + slots * 4 + 8 * 4 + 12 + height)) else {
            return false;
        };
        self.memo = [None; MEMO_SLOTS];
        self.albedo = Layers::carve(&mut base, tp, albedo);
        self.normals = Layers::carve(&mut base, tp, slots);
        self.reg = Layers::carve(&mut base, tp, 8);
        self.col = Layers::carve(&mut base, tp, 1);
        #[cfg(feature = "diagnostics")]
        {
            self.height = Layers::carve(&mut base, tp, slots);
        }
        self.ts = ts;
        self.rows = rows;
        self.slots = slots;
        true
    }

    // Logical layer m alone into the single output slot, as generate() makes
    // it. run() writes every byte of the slot (each recipe ends with NORMAL)
    // and every register before reading it, so neither earlier layers nor
    // register contents reach the result: single_layers_match_generate
    // checks this over junk. The three wall layers run one program: whichever
    // comes first at this side computes the NOISE planes, the others copy them.
    pub(super) fn single(&mut self, m: usize) {
        self.memo_on = m >= 8 || m == 1;
        self.run(m, crate::material_program(m));
        self.memo_on = false;
    }

    // The albedo layer that holds wall NOISE plane 0: in full maps a layer
    // generated after the walls, which overwrites it, else its own planes.
    fn memo_layer(&self) -> usize {
        if self.slots == 1 { 1 } else { MEMO_LAYER }
    }

    // Clears the registers, then runs bytes, so a preview starts from a clean state.
    #[cfg(any(test, feature = "preview-api"))]
    pub(super) fn run_fresh(&mut self, m: usize, bytes: &[u8]) {
        for k in 0..8 {
            self.reg[k].fill(0.);
        }
        self.run(m, bytes);
    }

    // Runs the material program in bytes, which ends with END.
    //
    // Each instruction decodes its operands once and runs its own loop over
    // the texels (#167). Coordinate operations walk rows; register operations
    // walk the planes in order. Registers may alias (ADD,3,3,4 or MUL,2,2,2):
    // every loop reads a texel's operands before it writes that texel, through
    // raw pointers rather than overlapping slices.
    //
    // The planes hold self.rows rows of the tile from row self.top on. In a
    // band NORMAL has no neighbours for the first and last row: they are only
    // there for the rows between them, and the means cover the band alone.
    pub(super) fn run(&mut self, m: usize, bytes: &[u8]) {
        let mut pc = 0;
        let (ts, rows, top) = (self.ts, self.rows, self.top);
        let tp = ts * rows;
        let row = |py: usize| (((top + py) % ts) as f32 + 0.5) / ts as f32;
        self.col[0].fill([0.5; 3]);
        self.mean[m] = [0.; 6];
        let (albedo, first) = (self.albedo.ptr(), self.memo_layer());
        // The layer's output slot: m itself, or 0 with one slot (generate_layer).
        let o = m % self.slots;
        let (alb, nrm, mean) = (&mut self.albedo[o], &mut self.normals[o], &mut self.mean[m]);
        for i in 0..tp {
            alb[i][3] = 0;
            nrm[i][2] = 0;
            nrm[i][3] = 0;
        }
        let col = &mut self.col[0];
        // Texel centres along a row, the same for every row and instruction.
        let mut xs = [0f32; 2048];
        for px in 0..ts {
            xs[px] = (px as f32 + 0.5) / ts as f32;
        }
        let xs = &xs[..ts];
        let plane = |k: usize| self.reg.p.wrapping_add(k * tp);
        let memo = |k: usize| albedo.wrapping_add((first + k) * tp * 4);
        while bytes[pc] != END {
            let op = bytes[pc];
            // The op's bytes, read past its end as zeros.
            let mut a = [0u8; 8];
            for k in 0..8 {
                a[k] = *bytes.get(pc + 1 + k).unwrap_or(&0);
            }
            // Only the 2 by 2 panel masks change. Keep the grime gradient,
            // edge widths and slot pitch in the original 2 m texture space.
            if m >= 8 && op == BRICK && a[1] == 2 && a[2] == 2 {
                a[1] = if m == 8 { 2 } else { 1 };
                a[2] = 1;
            }
            let r = |k: usize| plane(a[k] as usize & 7); // register operand
            let (d, r1, r2, r3) = (r(0), r(1), r(2), r(3));
            // SAFETY: allocate() reserved 8 planes of tp texels; r() masks the
            // register to 0..8 and every index below is under tp. Each loop
            // reads texel i of its sources before writing texel i of d.
            let at = |q: *mut f32, i: usize| unsafe { *q.add(i) };
            let set = |i: usize, v: f32| unsafe { *d.add(i) = v };
            let p = &[a[1], a[2], a[3], a[4], a[5], a[6], a[7]];
            match op {
                // A wall NOISE plane computed for an earlier wall layer.
                NOISE if self.memo_on && self.memo.contains(&Some([a[1], a[2], a[3]])) => {
                    let k = self.memo.iter().position(|&key| key == Some([a[1], a[2], a[3]])).unwrap();
                    // SAFETY: the memo layer holds tp texels of 4 bytes; d is a distinct register plane.
                    unsafe { core::ptr::copy_nonoverlapping(memo(k), d.cast(), tp * 4) }
                }
                NOISE => {
                    for py in 0..rows {
                        let y = row(py);
                        // SAFETY: as at(); row py of d, which no other reference holds.
                        let out = unsafe { core::slice::from_raw_parts_mut(d.add(py * ts), ts) };
                        noise_row(out, xs, y, a[1] as i32, a[2] as i32, a[3] as u32);
                    }
                    if let Some(k) = self.memo.iter().position(Option::is_none).filter(|_| self.memo_on) {
                        self.memo[k] = Some([a[1], a[2], a[3]]);
                        // SAFETY: as above, before any later instruction scales d.
                        unsafe { core::ptr::copy_nonoverlapping(d.cast(), memo(k), tp * 4) }
                    }
                }
                CELLS => each(xs, rows, row, |i, x, y| set(i, cells(x, y, a[1] as i32, a[2] as i32, a[3] as u32))),
                // Keep the vent mask on square plates only.
                BRICK if m >= 8 && p[5] != 0 && p[1] == 1 => (0..tp).for_each(|i| set(i, 0.)),
                BRICK => {
                    for py in 0..rows {
                        let y = row(py);
                        // SAFETY: as at(); row py of d, which no other reference holds.
                        let out = unsafe { core::slice::from_raw_parts_mut(d.add(py * ts), ts) };
                        brick_row(out, xs, y, p);
                    }
                }
                // simd:: kernels (#168, opt-in) do the four-lane blocks and
                // return how many texels they did; the page build's stubs return 0.
                ADD => (simd::add(d, r1, r2, tp)..tp).for_each(|i| set(i, at(r1, i) + at(r2, i))),
                MUL => (simd::mul(d, r1, r2, tp)..tp).for_each(|i| set(i, at(r1, i) * at(r2, i))),
                MIX => (simd::mix(d, r1, r2, r3, tp)..tp).for_each(|i| set(i, lerp(at(r1, i), at(r2, i), at(r3, i)))),
                SB => {
                    let (scale, bias) = (a[2] as i8 as f32, a[3] as i8 as f32 / 32.0);
                    (simd::sb(d, r1, scale, bias, tp)..tp).for_each(|i| set(i, clamp01(at(r1, i) * scale / 8.0 + bias)))
                }
                // Towards the constant a[2] / 255 where the mask r1 is 1.
                TO => {
                    let to = a[2] as f32 / 255.0;
                    (simd::to(d, r1, to, tp)..tp).for_each(|i| set(i, lerp(at(d, i), to, clamp01(at(r1, i)))))
                }
                COLOR | PAINT => {
                    let k = if op == PAINT { 2 } else { 1 };
                    let mask = if op == PAINT { r1 } else { core::ptr::null_mut() };
                    for i in simd::paint(col.as_mut_ptr().cast(), d, mask, &a, k, tp)..tp {
                        let c = &mut col[i];
                        let t = clamp01(at(d, i));
                        let mask = if op == PAINT { clamp01(at(r1, i)) } else { 1.0 };
                        for j in 0..3 {
                            c[j] = lerp(
                                c[j],
                                lerp(a[k + j] as f32, a[k + j + 3] as f32, t) / 255.0,
                                mask,
                            );
                        }
                    }
                }
                SHADE => {
                    for i in simd::shade(col.as_mut_ptr().cast(), d, tp)..tp {
                        for j in 0..3 {
                            col[i][j] *= at(d, i);
                        }
                    }
                }
                GLOSS => (simd::bytes(alb.as_mut_ptr().cast::<u8>().wrapping_add(3), d, tp)..tp).for_each(|i| alb[i][3] = (clamp01(at(d, i)) * 255.0) as u8),
                EMIT => (simd::bytes(nrm.as_mut_ptr().cast::<u8>().wrapping_add(3), d, tp)..tp).for_each(|i| nrm[i][3] = (clamp01(at(d, i)) * 255.0) as u8),
                METAL => (simd::bytes(nrm.as_mut_ptr().cast::<u8>().wrapping_add(2), d, tp)..tp).for_each(|i| nrm[i][2] = (clamp01(at(d, i)) * 255.0) as u8),
                RELIEF => each(xs, rows, row, |i, x, y| {
                    // SAFETY: as at(); relief changes texel i only.
                    let h = unsafe { &mut *d.add(i) };
                    relief(m, a[1] as f32, x * RECIPE_SIZE, y * RECIPE_SIZE, h, &mut col[i])
                }),
                NORMAL => {
                    // A texel step shrinks as resolution rises. Keep the same slope per tile.
                    let k = a[1] as f32 / 8.0 * ts as f32 / RECIPE_SIZE;
                    for py in 0..rows {
                        let (up, down) = ((py + 1) % rows * ts, (py + rows - 1) % rows * ts);
                        for px in 0..ts {
                            let i = py * ts + px;
                            #[cfg(feature = "diagnostics")]
                            {
                                // Later instructions may overwrite this register.
                                self.height[o][i] = at(d, i);
                            }
                            // Wrap across the left and right edges without dividing.
                            let right = if px + 1 == ts { 0 } else { px + 1 };
                            let left = if px == 0 { ts - 1 } else { px - 1 };
                            let dx = at(d, py * ts + right) - at(d, py * ts + left);
                            let dy = at(d, up + px) - at(d, down + px);
                            let (nx, ny) = (-dx * k, -dy * k);
                            let l = 1.0 / sqr(nx * nx + ny * ny + 1.0);
                            nrm[i][0] = ((nx * l * 0.5 + 0.5) * 255.0) as u8;
                            nrm[i][1] = ((ny * l * 0.5 + 0.5) * 255.0) as u8;
                        }
                    }
                }
                // Parallel lines kx * x + ky * y = integer: 0 on a line, 1 halfway between.
                STRIPE => each(xs, rows, row, |i, x, y| {
                    let t = fra(x * a[1] as i8 as f32 + y * a[2] as i8 as f32);
                    set(i, 2.0 * mn(t, 1.0 - t))
                }),
                // n x n grid of dots: 0 at a dot's centre, 1 halfway to the next.
                DOTS => each(xs, rows, row, |i, x, y| {
                    let u = fra(x * a[1] as f32) - 0.5;
                    let v = fra(y * a[1] as f32) - 0.5;
                    set(i, 2.0 * sqr(u * u + v * v))
                }),
                _ => {}
            }
            pc += PARAM_COUNT[op as usize] as usize + 1;
        }
        // Dividing by a power of two and multiplying by its reciprocal round
        // alike, so the maps of the game multiply. Other sizes divide.
        let (n, inv) = (tp as f32, 1.0 / tp as f32);
        let share = |x: f32| if tp.is_power_of_two() { x * inv } else { x / n };
        // The diffuse share of each metal byte, as 1 - metal / 510 for every texel.
        let mut diffuse = [0f32; 256];
        for (k, f) in diffuse.iter_mut().enumerate() {
            *f = 1.0 - k as f32 / 510.0;
        }
        for i in 0..tp {
            let (metal, emit) = (diffuse[nrm[i][2] as usize], nrm[i][3] as f32);
            for j in 0..3 {
                let v = clamp01(col[i][j]);
                let l = share(v * v); // v squared: close enough to sRGB decoding
                alb[i][j] = (v * 255.0) as u8;
                mean[j] += l * metal; // metal reflects half of it diffusely here
                mean[3 + j] += l * emit * (4.0 / 255.0); // as room.frag: colour x emission x 4
            }
        }
    }
}

// Wall panel edges in recipe units (128 per 1 m panel, 2 texels each at
// 512). The seam groove is flat for SEAM units from the panel edge, then a
// bevel of SEAM_BEVEL + 1 units rises to the panel face: a 3 cm dark floor
// between two 1.6 cm bevels. Only the floor is darkened, so the bevels keep
// the paint and catch the light. A narrower floor flickers under motion at
// 3 m; a 1-unit bevel is under 3 pixels wide at 1.5 m. Paint chips off the
// outer lip from the top of that bevel, fading out over LIP + 1 units, so
// they follow the raised edge when the seam changes. CENTRE and
// CENTRE_BEVEL do the same for the raised centre.
pub(super) const SEAM: u8 = 2;
pub(super) const SEAM_BEVEL: u8 = 1;
pub(super) const LIP: u8 = 4;
pub(super) const CENTRE: u8 = 21;
pub(super) const CENTRE_BEVEL: u8 = 2;

// Material programs. Register use is noted in the comments.
#[rustfmt::skip]
pub(super) static MATERIALS: &[u8] = &[
  // 0 deck: 1 m floor plates with a raised tread, worn to bare metal on top
  BRICK, 0, 2, 2, 3, 2, 0, 0,           // r0 plate shape
  BRICK, 1, 2, 2, 2, 5, 0, 1,           // r1 plate id
  DOTS, 2, 24,
  SB, 6, 2, S(-2.5), B(1.25),           // r6 near a bump
  SB, 2, 2, S(-4.0), B(1.4), MUL, 2, 2, 0,   // r2 tread bumps inside the plates
  SB, 4, 2, S(0.25), B(0.0), ADD, 4, 4, 0,    // r4 height
  COLOR, 1, 39, 55, 61, 72, 89, 97,
  // Grime: broad and fine noise, kept to the seams and the bumps' feet.
  NOISE, 3, 4, 3, 61, SB, 3, 3, S(2.0), B(-0.5),
  NOISE, 5, 32, 2, 62, SB, 5, 5, S(0.375), B(0.0), ADD, 3, 3, 5,  // r3 dirt
  BRICK, 5, 2, 2, 1, 40, 0, 0, SB, 5, 5, S(-1.0), B(1.0), ADD, 5, 5, 6,  // r5 near a seam or bump
  ADD, 5, 5, 3, SB, 5, 5, S(2.5), B(-3.25),
  PAINT, 3, 5, 46, 45, 43, 70, 67, 62,
  PAINT, 2, 2, 130, 132, 136, 130, 132, 136,  // bare metal on the bumps
  SB, 7, 0, S(0.5), B(0.5), SHADE, 7,     // dark seams
  // Gloss: paint, smoother where feet wear the plate faces, bare steel on
  // the bumps, matte grime, and here and there a fresh patch of oil.
  NOISE, 6, 2, 3, 63, SB, 6, 6, S(3.0), B(-0.75), MUL, 6, 6, 0,  // r6 traffic wear
  SB, 7, 0, S(0.0), B(0.4375),             // r7 paint, roughness .60
  TO, 7, 6, G(0.35), TO, 7, 2, G(0.22), TO, 7, 5, G(0.85),
  NOISE, 6, 4, 4, 64, SB, 6, 6, S(6.0), B(-3.75), TO, 7, 6, G(0.10),  // oil
  GLOSS, 7,
  METAL, 2,
  NORMAL, 4, 24, END,

  // 1 wall panels: painted 1 m panels with a raised centre, some with vents
  BRICK, 0, 2, 2, SEAM, SEAM_BEVEL, 0, 0,  // r0 panel seams
  BRICK, 1, 2, 2, 3, 4, 0, 1,           // r1 panel id
  BRICK, 2, 2, 2, CENTRE, CENTRE_BEVEL, 0, 0,  // r2 raised centre
  STRIPE, 3, 0, 48,
  SB, 3, 3, S(-8.0), B(3.9),              // r3 slots
  SB, 4, 1, S(5.0), B(-4.0), SB, 4, 4, S(4.0), B(0.0), MUL, 4, 4, 2,  // r4 vents: id over 0.8, one in four
  MUL, 5, 3, 4,                         // r5 vent openings
  SB, 6, 0, S(0.4), B(0.0), SB, 7, 2, S(0.4), B(0.0), ADD, 6, 6, 7,
  SB, 7, 0, S(0.0), B(0.0), MIX, 6, 6, 7, 5,   // r6 height, sunk at the openings
  // Chips: paint flaked off to steel along the raised lips of the panel and
  // of its centre (not around vents), most often right at the lip.
  BRICK, 3, 2, 2, SEAM + SEAM_BEVEL + 1, LIP, 0, 0, SB, 3, 3, S(-1.0), B(1.0), MUL, 3, 3, 0,  // r3 outer lip
  BRICK, 7, 2, 2, CENTRE + CENTRE_BEVEL + 1, 4, 0, 0, SB, 7, 7, S(-1.0), B(1.0), MUL, 7, 7, 2,  // r7 centre lip
  SB, 4, 4, S(-1.0), B(1.0), MUL, 7, 7, 4, ADD, 3, 3, 7,
  NOISE, 7, 16, 5, 73, SB, 7, 7, S(4.0), B(-1.75), ADD, 3, 3, 7,
  SB, 1, 3, S(2.0), B(-2.75), SB, 1, 1, S(4.0), B(-1.5),                // r1 chips
  COLOR, 1, 67, 94, 99, 117, 137, 137,
  SB, 5, 5, S(3.0), B(-1.0), PAINT, 5, 5, 20, 22, 24, 20, 22, 24,
  NOISE, 3, 4, 3, 71, SB, 3, 3, S(2.0), B(-0.5),
  NOISE, 4, 32, 2, 72, SB, 4, 4, S(0.375), B(0.0), ADD, 3, 3, 4,  // r3 dirt
  BRICK, 4, 2, 2, 2, 10, 0, 0, SB, 4, 4, S(-0.75), B(0.75),  // r4 near a seam
  BRICK, 5, 1, 2, 0, 0, 0, 1, SB, 5, 5, S(-2.625), B(2.28125), ADD, 4, 4, 5,  // more in row 1 (low walls)
  ADD, 3, 3, 4, SB, 3, 3, S(2.5), B(-3.625), SB, 3, 3, S(-0.375), B(1.0), SHADE, 3,  // grime
  PAINT, 7, 1, 96, 100, 106, 150, 154, 160,  // steel in the chips, toned by r7 (noise)
  SB, 7, 0, S(4.0), B(0.5), SHADE, 7,  // dark seam floor, not the bevel
  SB, 7, 3, S(0.75), B(-0.3125), TO, 7, 1, G(0.22), GLOSS, 7,  // roughness: paint .60, grime .85, steel .22
  METAL, 1,
  RELIEF, 6, 12,
  NORMAL, 6, 20, END,

  // 2 dark metal: ribs, frames, fixtures; plates with rivets along the seams
  BRICK, 0, 1, 2, 3, 2, 0, 0,           // r0 plates
  BRICK, 1, 1, 2, 14, 1, 0, 0,          // r1 away from the seams
  DOTS, 2, 16,
  SB, 2, 2, S(-5.0), B(1.5),
  SB, 3, 1, S(-1.0), B(1.0), MUL, 2, 2, 3, MUL, 2, 2, 0,  // r2 rivets
  NOISE, 4, 32, 3, 81,                  // r4 grain
  SB, 5, 2, S(0.5), B(0.0), ADD, 5, 5, 0,  // r5 height
  COLOR, 4, 26, 39, 46, 56, 72, 77,
  SB, 6, 0, S(0.6), B(0.4), SHADE, 6,
  SB, 6, 4, S(0.8), B(0.2), GLOSS, 6,
  SB, 6, 0, S(0.0), B(0.85), METAL, 6,
  NORMAL, 5, 26, END,

  // 3 pipe: steel with a joint every 2 m; v runs round from the top
  STRIPE, 0, 1, 0,
  SB, 1, 0, S(-12.0), B(1.0),               // r1 joints
  NOISE, 2, 16, 4, 91,
  COLOR, 2, 100, 87, 81, 158, 134, 113,
  PAINT, 1, 1, 70, 72, 74, 70, 72, 74,
  // Gloss: worn steel polished in streaks, rough joints, dust on top.
  // The tile repeats every 2 m on every pipe, so no oil here.
  STRIPE, 4, 0, 1,                      // r4 0 on top, 1 underneath
  NOISE, 5, 8, 3, 92, SB, 5, 5, S(4.0), B(-1.5),
  SB, 6, 4, S(-4.0), B(1.25), MUL, 6, 6, 5,  // r6 dust
  SB, 3, 0, S(0.0), B(0.59375),            // r3 worn steel, roughness .45
  SB, 5, 2, S(2.0), B(-0.5), TO, 3, 5, G(0.22),
  TO, 3, 1, G(0.60), TO, 3, 6, G(0.85), GLOSS, 3,
  SB, 3, 0, S(0.0), B(0.9), METAL, 3,
  NORMAL, 1, 10, END,

  // 4 light panel: bright diffuser in a dark frame; the shader tints the
  // diffuser with its fixture's colour
  BRICK, 0, 1, 1, 14, 18, 0, 0,
  COLOR, 0, 40, 42, 46, 255, 255, 255,
  EMIT, 0, SB, 1, 0, S(0.0), B(0.5), GLOSS, 1,
  NORMAL, 0, 12, END,

  // 5 cargo container: corrugated panel in weathered, muted orange in a metal frame
  BRICK, 0, 1, 1, 26, 2, 0, 0,         // r0 inside of the frame
  STRIPE, 1, 10, 0,                     // r1 corrugation
  NOISE, 2, 8, 5, 101,                  // r2 wear
  SB, 3, 0, S(-4.0), B(2.5),              // r3 paint cut, independent of the bevel
  SB, 4, 1, S(0.6), B(0.0), MUL, 4, 4, 0,
  SB, 5, 0, S(-1.0), B(1.0), ADD, 4, 4, 5,  // r4 height
  // Chips: steel on the corrugation crests, rusty where the paint is dirty.
  SB, 6, 1, S(2.0), B(-1.0), MUL, 6, 6, 0,  // r6 crests
  NOISE, 7, 16, 4, 102, SB, 7, 7, S(4.0), B(-1.875), ADD, 6, 6, 7,
  SB, 6, 6, S(2.0), B(-2.75), SB, 6, 6, S(4.0), B(-1.5),  // r6 chips
  SB, 7, 2, S(6.0), B(-3.25), MUL, 7, 7, 6,  // r7 rust
  COLOR, 2, 118, 74, 46, 146, 96, 62,
  PAINT, 2, 3, 60, 62, 66, 84, 86, 90,
  SB, 5, 2, S(-1.2), B(1.5), SHADE, 5,
  PAINT, 2, 6, 100, 104, 110, 150, 154, 160,
  PAINT, 2, 7, 104, 50, 26, 70, 36, 20,
  SB, 5, 3, S(0.3), B(0.3), TO, 5, 6, G(0.22), TO, 5, 7, G(0.95), GLOSS, 5,
  ADD, 3, 3, 6, SB, 7, 7, S(-1.0), B(1.0), MUL, 3, 3, 7, METAL, 3,
  NORMAL, 4, 30, END,

  // 7 light strip: LED segments in a dark housing, across the whole v range
  STRIPE, 0, 0, 1,                      // r0 0 at the edges, 1 in the middle
  SB, 1, 0, S(6.0), B(-2.4),
  STRIPE, 2, 16, 0, SB, 2, 2, S(8.0), B(-0.4), MUL, 1, 1, 2,  // r1 lit segments
  COLOR, 1, 30, 32, 36, 57, 255, 205,
  SB, 3, 1, S(0.5), B(0.0), EMIT, 3,
  SB, 3, 0, S(2.0), B(0.0), NORMAL, 3, 16,
  SB, 4, 1, S(0.0), B(0.6), GLOSS, 4, END,
];

// Shared detail tile. Reuse a material register as a scratch height field.
// Wrap strokes and differences across both edges so mipmaps tile cleanly.
pub(super) fn pixel(x: i32, y: i32) -> usize {
    ((x & 255) + (y & 255) * 256) as usize
}

impl Materials {
    pub(super) fn make_detail(&mut self) {
        let h = &mut self.reg[0];
        for i in 0..65536 {
            h[i] = 0.45 + 0.1 * rnd(i as i32, 0, 1);
        }
        for i in 0..640 {
            // Short, isolated pits and longer scored lines of varying depth.
            let (mut x, mut y) = (256.0 * rnd(i, 1, 1), 256.0 * rnd(i, 2, 1));
            let (a, depth) = (2.0 * PI * rnd(i, 3, 1), 0.12 + 0.3 * rnd(i, 4, 1));
            let len = if i < 48 {
                8 + (48.0 * rnd(i, 5, 1)) as i32
            } else {
                1
            };
            for _ in 0..len {
                let p = pixel(flo(x) as i32, flo(y) as i32);
                h[p] = mn(h[p], 0.5 - depth);
                x += cs(a);
                y += sn(a);
            }
        }
        for i in 0..65536 {
            let (x, y) = ((i % 256) as i32, (i / 256) as i32);
            self.detail[i] = [
                (255.0 * (0.5 + h[pixel(x - 1, y)] - h[pixel(x + 1, y)])) as u8,
                (255.0 * (0.5 + h[pixel(x, y - 1)] - h[pixel(x, y + 1)])) as u8,
                (255.0 * h[i]) as u8,
                255,
            ];
        }
    }
}

#[cfg(test)]
impl Materials {
    // The interpreter before #167, kept to check the specialised loops
    // against: one dispatch per texel and instruction.
    pub(super) fn run_reference(&mut self, m: usize, bytes: &[u8]) {
        let mut pc = 0;
        let (ts, tp) = (self.ts, self.ts * self.ts);
        self.col[0].fill([0.5; 3]);
        self.mean[m] = [0.; 6];
        let (alb, nrm, mean) = (&mut self.albedo[m], &mut self.normals[m], &mut self.mean[m]);
        for i in 0..tp {
            alb[i][3] = 0;
            nrm[i][2] = 0;
            nrm[i][3] = 0;
        }
        let reg = &mut self.reg;
        while bytes[pc] != END {
            let op = bytes[pc];
            // The op's bytes, read past its end as zeros.
            let mut a = [0u8; 8];
            for k in 0..8 {
                a[k] = *bytes.get(pc + 1 + k).unwrap_or(&0);
            }
            // Only the 2 by 2 panel masks change. Keep the grime gradient,
            // edge widths and slot pitch in the original 2 m texture space.
            if m >= 8 && op == BRICK && a[1] == 2 && a[2] == 2 {
                a[1] = if m == 8 { 2 } else { 1 };
                a[2] = 1;
            }
            let r = |k: usize| a[k] as usize & 7; // register operand
            let (d, r1, r2, r3) = (r(0), r(1), r(2), r(3));
            let p = &[a[1], a[2], a[3], a[4], a[5], a[6], a[7]];
            for i in 0..tp {
                let (px, py) = (i % ts, i / ts);
                let (x, y) = ((px as f32 + 0.5) / ts as f32, (py as f32 + 0.5) / ts as f32);
                let c = &mut self.col[0][i];
                match op {
                    NOISE => reg[d][i] = noise(x, y, a[1] as i32, a[2] as i32, a[3] as u32),
                    CELLS => reg[d][i] = cells(x, y, a[1] as i32, a[2] as i32, a[3] as u32),
                    // Keep the vent mask on square plates only.
                    BRICK if m >= 8 && p[5] != 0 && p[1] == 1 => reg[d][i] = 0.,
                    BRICK => reg[d][i] = brick(x, y, p),
                    ADD => reg[d][i] = reg[r1][i] + reg[r2][i],
                    MUL => reg[d][i] = reg[r1][i] * reg[r2][i],
                    MIX => reg[d][i] = lerp(reg[r1][i], reg[r2][i], reg[r3][i]),
                    SB => {
                        reg[d][i] =
                            sat(reg[r1][i] * a[2] as i8 as f32 / 8.0 + a[3] as i8 as f32 / 32.0)
                    }
                    // Towards the constant a[2] / 255 where the mask r1 is 1.
                    TO => reg[d][i] = lerp(reg[d][i], a[2] as f32 / 255.0, sat(reg[r1][i])),
                    COLOR | PAINT => {
                        let k = if op == PAINT { 2 } else { 1 };
                        let t = sat(reg[d][i]);
                        let mask = if op == PAINT { sat(reg[r1][i]) } else { 1.0 };
                        for j in 0..3 {
                            c[j] = lerp(
                                c[j],
                                lerp(a[k + j] as f32, a[k + j + 3] as f32, t) / 255.0,
                                mask,
                            );
                        }
                    }
                    SHADE => {
                        for j in 0..3 {
                            c[j] *= reg[d][i];
                        }
                    }
                    GLOSS => alb[i][3] = (sat(reg[d][i]) * 255.0) as u8,
                    EMIT => nrm[i][3] = (sat(reg[d][i]) * 255.0) as u8,
                    METAL => nrm[i][2] = (sat(reg[d][i]) * 255.0) as u8,
                    RELIEF => {
                        relief(m, a[1] as f32, x * RECIPE_SIZE, y * RECIPE_SIZE, &mut reg[d][i], c)
                    }
                    NORMAL => {
                        // A texel step shrinks as resolution rises. Keep the same slope per tile.
                        let k = a[1] as f32 / 8.0 * ts as f32 / RECIPE_SIZE;
                        let h = &reg[d];
                        #[cfg(feature = "diagnostics")]
                        {
                            // Later instructions may overwrite this register.
                            self.height[m][i] = h[i];
                        }
                        let dx = h[py * ts + (px + 1) % ts] - h[py * ts + (px + ts - 1) % ts];
                        let dy = h[(py + 1) % ts * ts + px] - h[(py + ts - 1) % ts * ts + px];
                        let (nx, ny) = (-dx * k, -dy * k);
                        let l = 1.0 / sqr(nx * nx + ny * ny + 1.0);
                        nrm[i][0] = ((nx * l * 0.5 + 0.5) * 255.0) as u8;
                        nrm[i][1] = ((ny * l * 0.5 + 0.5) * 255.0) as u8;
                    }
                    // Parallel lines kx * x + ky * y = integer: 0 on a line, 1 halfway between.
                    STRIPE => {
                        let t = fra(x * a[1] as i8 as f32 + y * a[2] as i8 as f32);
                        reg[d][i] = 2.0 * mn(t, 1.0 - t);
                    }
                    // n x n grid of dots: 0 at a dot's centre, 1 halfway to the next.
                    DOTS => {
                        let u = fra(x * a[1] as f32) - 0.5;
                        let v = fra(y * a[1] as f32) - 0.5;
                        reg[d][i] = 2.0 * sqr(u * u + v * v);
                    }
                    _ => {}
                }
            }
            pc += PARAM_COUNT[op as usize] as usize + 1;
        }
        for i in 0..tp {
            for j in 0..3 {
                let v = sat(self.col[0][i][j]);
                let l = v * v / tp as f32; // v squared: close enough to sRGB decoding
                alb[i][j] = (v * 255.0) as u8;
                mean[j] += l * (1.0 - nrm[i][2] as f32 / 510.0); // metal reflects half of it diffusely here
                mean[3 + j] += l * nrm[i][3] as f32 * (4.0 / 255.0); // as room.frag: colour x emission x 4
            }
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    // Consume exactly one program. Never rely on the runtime's zero padding
    // or register masking when checking authored data.
    fn scan(mut bytes: &[u8], wall: bool) -> Option<&[u8]> {
        loop {
            let (&op, rest) = bytes.split_first()?;
            let n = *PARAM_COUNT.get(op as usize)? as usize;
            let (a, tail) = rest.split_at_checked(n)?;
            let registers = match op {
                END => return Some(tail),
                MIX => 4,
                ADD | MUL => 3,
                SB | PAINT | TO => 2,
                NOISE if a[1] > 0 && (1..=30).contains(&a[2])
                    && (a[1] as i64) << a[2] <= i32::MAX as i64 => 1,
                CELLS if a[1] > 0 && a[2] <= 2 => 1,
                BRICK if a[1] > 0 && a[2] > 0 && a[6] <= 1 => 1,
                STRIPE if a[1] != 0 || a[2] != 0 => 1,
                DOTS if a[1] > 0 => 1,
                RELIEF if wall && (7..=54).contains(&a[1])
                    && tail.starts_with(&[NORMAL, a[0]]) => 1,
                COLOR | SHADE | GLOSS | EMIT | NORMAL | METAL => 1,
                _ => return None,
            };
            if a[..registers].iter().any(|&r| r >= 8) {
                return None;
            }
            bytes = tail;
        }
    }

    pub(crate) fn fresh(ts: usize) -> Box<Materials> {
        let mut m = Box::new(Materials {
            ts: 0,
            rows: 0,
            top: 0,
            slots: 0,
            #[cfg(feature = "diagnostics")]
            height: Layers::EMPTY,
            albedo: Layers::EMPTY,
            normals: Layers::EMPTY,
            reg: Layers::EMPTY,
            col: Layers::EMPTY,
            mean: [[0.0; 6]; NMAT],
            memo: [None; MEMO_SLOTS],
            memo_on: false,
            blocks: core::ptr::null_mut(),
            detail: [[0; 4]; 256 * 256],
        });
        assert!(m.allocate(ts));
        m
    }

    // Everything a layer leaves behind: packed maps, means, scratch registers
    // and colour, and diagnostic heights, as bits.
    fn outputs(s: &Materials, m: usize) -> Vec<u32> {
        let mut v: Vec<u32> = s.albedo[m].iter().chain(&s.normals[m]).map(|t| u32::from_le_bytes(*t)).collect();
        v.extend(s.mean[m].iter().map(|x| x.to_bits()));
        for k in 0..8 {
            v.extend(s.reg[k].iter().map(|x| x.to_bits()));
        }
        v.extend(s.col[0].iter().flatten().map(|x| x.to_bits()));
        #[cfg(feature = "diagnostics")]
        v.extend(s.height[m].iter().map(|x| x.to_bits()));
        v
    }

    // Runs programs through run and run_reference on separate maps from the
    // same state, repeating the sequence as a new game does.
    fn differ(ts: usize, programs: &[(usize, &[u8])]) {
        let (mut a, mut b) = (fresh(ts), fresh(ts));
        for pass in 0..2 {
            for &(m, bytes) in programs {
                a.run(m, bytes);
                b.run_reference(m, bytes);
                assert!(outputs(&a, m) == outputs(&b, m), "layer {m} at {ts}, pass {pass}: {bytes:?}");
            }
        }
    }

    // Every layer as init generates it, with the wall NOISE planes shared,
    // against the reference, then all maps once the sequence is done: the
    // shared planes borrow the albedo of later layers.
    #[test]
    fn specialised_loops_match_reference() {
        for ts in [256, 512] {
            let (mut a, mut b) = (fresh(ts), fresh(ts));
            for pass in 0..2 {
                for m in [0, 8, 9, 1, 2, 3, 4, 5, 7] {
                    a.layer(m);
                    b.run_reference(m, crate::material_program(m));
                    assert!(outputs(&a, m) == outputs(&b, m), "layer {m} at {ts}, pass {pass}");
                }
                for m in 0..NMAT {
                    assert!(a.albedo[m] == b.albedo[m] && a.normals[m] == b.normals[m], "layer {m} at {ts}, pass {pass}");
                }
                assert_eq!(a.memo, [Some([16, 5, 73]), Some([4, 3, 71]), Some([32, 2, 72])]);
                assert!(!a.memo_on);
            }
        }
    }

    // generate_layer (#169): each layer alone in one slot equals that layer
    // after generate(), in any order, repeated, after a different side and
    // over registers and an output slot left full of other values.
    #[test]
    fn single_layers_match_generate() {
        let mut full = fresh(256);
        full.generate();
        let mut one = fresh(256);
        assert!(one.reserve(512, 1) && one.reserve(256, 1), "a size change reserves again");
        let order = [7, 1, 9, 9, 0, 5, 8, 3, 2, 4, 1, 7];
        for (step, &m) in order.iter().enumerate() {
            if step % 3 == 2 {
                for k in 0..8 {
                    one.reg[k].fill(f32::from_bits(0x7fc0_0000 + step as u32));
                }
                one.col[0].fill([-3.0; 3]);
                one.albedo[0].fill([0xa5; 4]);
                one.normals[0].fill([0x5a; 4]);
            }
            one.single(m);
            assert!(one.albedo[0] == full.albedo[m] && one.normals[0] == full.normals[m], "layer {m}, step {step}");
            assert_eq!(one.mean[m].map(f32::to_bits), full.mean[m].map(f32::to_bits), "layer {m} mean");
        }
        assert_eq!(one.slots, 1);
        assert!(!one.memo_on);
        // The first wall layer at a side fills the shared planes, the others reuse them.
        assert_eq!(one.memo, full.memo);
        assert!(one.reserve(512, 1) && one.memo == [None; MEMO_SLOTS], "a new side drops the planes");
    }

    #[test]
    fn row_noise_matches_scalar_noise() {
        let xs: Vec<f32> = (0..96).map(|px| (px as f32 + 0.5) / 96.0).collect();
        let mut out = [0.0; 96];
        for (f, o, seed) in [(1, 1, 0), (3, 4, 71), (4, 3, 72), (16, 5, 73), (32, 2, 62), (128, 8, 255), (255, 1, 9)] {
            for py in [0, 1, 47, 95] {
                let y = (py as f32 + 0.5) / 96.0;
                noise_row(&mut out, &xs, y, f, o, seed);
                for (px, &x) in xs.iter().enumerate() {
                    assert_eq!(out[px].to_bits(), noise(x, y, f, o, seed).to_bits(), "f {f} o {o} seed {seed} at {px}, {py}");
                }
            }
        }
    }

    #[test]
    fn row_bricks_match_scalar_bricks() {
        let xs: Vec<f32> = (0..96).map(|px| (px as f32 + 0.5) / 96.0).collect();
        let mut out = [0.0; 96];
        for p in [[2, 2, 3, 2, 0, 0, 0], [2, 2, 2, 5, 0, 1, 0], [1, 2, 14, 1, 0, 0, 0], [3, 5, 0, 255, 128, 0, 0],
                  [4, 1, 9, 0, 200, 1, 0], [1, 1, 26, 2, 0, 0, 0], [7, 3, 255, 4, 77, 0, 0]] {
            for py in [0, 1, 47, 95] {
                let y = (py as f32 + 0.5) / 96.0;
                brick_row(&mut out, &xs, y, &p);
                for (px, &x) in xs.iter().enumerate() {
                    assert_eq!(out[px].to_bits(), brick(x, y, &p).to_bits(), "{p:?} at {px}, {py}");
                }
            }
        }
    }

    // In-place and repeated operands, normals that wrap across both edges of
    // odd sizes, and random programs of every instruction.
    #[test]
    fn aliased_operands_match_reference() {
        let fixed: &[&[u8]] = &[
            &[NOISE, 3, 5, 3, 1, NOISE, 4, 7, 2, 2, ADD, 3, 3, 4, MUL, 2, 3, 3, MUL, 2, 2, 2,
              MIX, 4, 4, 4, 2, SB, 4, 4, S(-2.0), B(1.5), TO, 3, 3, G(0.3), NORMAL, 3, 40, END],
            &[STRIPE, 0, 3, 250, DOTS, 1, 5, PAINT, 1, 1, 9, 8, 7, 200, 100, 0, SHADE, 0,
              COLOR, 0, 1, 2, 3, 4, 5, 6, GLOSS, 0, EMIT, 1, METAL, 0, NORMAL, 0, 255, END],
            // Chains of SB into the same register after NOISE, BRICK and SB.
            &[NOISE, 3, 4, 3, 71, SB, 3, 3, S(2.0), B(-0.5), SB, 3, 3, S(-1.0), B(1.0), SB, 3, 3, S(3.0), B(0.25),
              BRICK, 4, 2, 2, 2, 10, 0, 0, SB, 4, 4, S(-0.75), B(0.75), SB, 5, 4, S(2.0), B(0.0), SB, 5, 5, S(1.0), B(0.5),
              BRICK, 6, 2, 1, 0, 0, 0, 1, SB, 6, 6, S(-2.625), B(2.28125), SB, 7, 3, S(1.0), B(0.0), SB, 3, 7, S(1.0), B(0.0),
              NOISE, 2, 8, 2, 5, SB, 2, 10, S(4.0), B(0.0), MUL, 2, 2, 3, NORMAL, 2, 30, END],
            &[BRICK, 0, 2, 2, 3, 2, 0, 0, BRICK, 1, 2, 2, 2, 5, 0, 1, CELLS, 2, 5, 1, 4,
              CELLS, 2, 3, 2, 5, RELIEF, 0, 12, NORMAL, 0, 20, END],
        ];
        let mut rng = 0x2545_f491u32;
        let mut next = move || {
            rng ^= rng << 13;
            rng ^= rng >> 17;
            rng ^= rng << 5;
            rng
        };
        let mut random = Vec::new();
        for _ in 0..24 {
            let mut p = Vec::new();
            for _ in 0..12 {
                let op = 1 + next() % 18;
                let mut a: Vec<u8> = (0..PARAM_COUNT[op as usize]).map(|_| next() as u8).collect();
                // Parameters the authored-data scan accepts and the runtime can run.
                match op as u8 {
                    NOISE => (a[1], a[2]) = (1 + a[1] % 64, 1 + a[2] % 6),
                    CELLS => (a[1], a[2]) = (1 + a[1] % 16, a[2] % 3),
                    BRICK => (a[1], a[2], a[6]) = (1 + a[1] % 4, 1 + a[2] % 4, a[6] % 2),
                    DOTS => a[1] = 1 + a[1] % 32,
                    STRIPE if a[1] == 0 && a[2] == 0 => a[1] = 1,
                    RELIEF => a[1] = 7 + a[1] % 48,
                    _ => {}
                }
                p.push(op as u8);
                p.extend(a);
            }
            p.push(END);
            random.push(p);
        }
        for ts in [37, 64] {
            for m in [0, 1, 8, 9] {
                let programs: Vec<_> = fixed.iter().copied().chain(random.iter().map(|p| &p[..])).map(|p| (m, p)).collect();
                differ(ts, &programs);
            }
        }
    }

    #[test]
    fn material_programs() {
        let mut bytes = MATERIALS;
        for layer in [0, 1, 2, 3, 4, 5, 7] {
            let rest = scan(bytes, layer == 1).unwrap();
            if layer == 1 {
                assert!(bytes[..bytes.len() - rest.len()].ends_with(&[RELIEF, 6, 12, NORMAL, 6, 20, END]));
            }
            bytes = rest;
        }
        assert!(bytes.is_empty());
    }

    #[test]
    fn moved_border() {
        let variant = [RELIEF, 6, 16, NORMAL, 6, 20, END];
        assert_eq!(scan(&variant, true), Some(&[][..]));
        assert!(scan(&variant, false).is_none());
        for len in 0..variant.len() {
            assert!(scan(&variant[..len], true).is_none());
        }
        for (x, rise, tone) in [(16., 0.65 - 0.25, 1. - 0.7 + 0.92), (144., 0.36, 1.)] {
            let mut height = 0.;
            let mut colour = [1.; 3];
            relief(1, variant[2] as f32, x, 16., &mut height, &mut colour);
            assert_eq!(height, rise);
            assert_eq!(colour, [tone; 3]);
        }
    }

    #[test]
    fn invalid_operands() {
        for bytes in [
            &[255, END][..],
            &[ADD, 0, 1, 8, END],
            &[BRICK, 0, 0, 1, 0, 0, 0, 0, END],
            &[NOISE, 0, 1, 255, 0, END],
            &[RELIEF, 6, 55, NORMAL, 6, 20, END],
            &[RELIEF, 6, 12, NORMAL, 5, 20, END],
        ] {
            assert!(scan(bytes, true).is_none());
        }
    }
}
