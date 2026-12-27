use super::math::{ab, cs, flo, fra, lerp, mn, rnd, rnd_at, rnd_row, smooth, sn, sqr, wrap, PI};
#[cfg(test)]
use super::math::sat;
use super::simd;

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
pub(super) const RECT: u8 = 18;
pub(super) const WARP: u8 = 19; // moves the coordinates that the pattern after it reads
pub(super) const BLUR: u8 = 20;
pub(super) const DISC: u8 = 21;

// Bytes for the tests' programs, as tools/operators.mjs converts them: SB scale in
// 1/8 steps, bias in 1/32 steps, and the gloss byte for perceptual roughness r.
#[cfg(test)]
pub(super) const fn S(x: f64) -> u8 {
    (x * 8.0) as i32 as u8
}
#[cfg(test)]
pub(super) const fn B(x: f64) -> u8 {
    (x * 32.0) as i32 as u8
}
#[cfg(test)]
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

pub(super) const PARAM_COUNT: [u8; 22] = [0, 4, 4, 7, 3, 3, 4, 4, 7, 8, 1, 1, 1, 2, 1, 3, 2, 3, 6, 3, 3, 5];

// One bit per operator in a run of programs, for USED.
const fn operators(programs: &[u8]) -> u32 {
    let (mut mask, mut pc) = (0, 0);
    while pc < programs.len() {
        mask |= 1 << programs[pc];
        pc += PARAM_COUNT[programs[pc] as usize] as usize + 1;
    }
    mask
}

// The operators that run() keeps: those of the shipped materials, so one that
// no material uses costs the page nothing (#268). Builds that run programs
// from outside keep all of them.
const USED: u32 = if cfg!(any(test, feature = "preview-api", feature = "bench")) { !0 } else { operators(MATERIALS) };

// How far the BLURs of one program read together, in recipe units: the most
// of a run of programs. Bands need that many more rows (encode.rs).
pub(super) const fn reach(programs: &[u8]) -> usize {
    let (mut most, mut sum, mut pc) = (0, 0, 0);
    while pc < programs.len() {
        match programs[pc] {
            END => sum = 0,
            BLUR => sum += programs[pc + 3] as usize,
            _ => {}
        }
        if sum > most {
            most = sum;
        }
        pc += PARAM_COUNT[programs[pc] as usize] as usize + 1;
    }
    most
}

pub(super) const fn used(op: u8) -> bool {
    USED & 1 << op != 0
}

// The scalar form of shape_row().
#[cfg(test)]
pub(super) fn shape(x: f32, y: f32, p: &[u8; 7], disc: bool) -> f32 {
    let away = |v: f32, centre: u8| ab(fra(v - centre as f32 / RECIPE_SIZE + 0.5) - 0.5) * RECIPE_SIZE;
    let (dx, dy) = (away(x, p[0]), away(y, p[1]));
    if disc {
        return sat((p[2] as f32 / 2.0 - sqr(dx * dx + dy * dy)) / (p[3] as i32 + 1) as f32);
    }
    sat(mn(p[2] as f32 / 2.0 - dx, p[3] as f32 / 2.0 - dy) / (p[4] as i32 + 1) as f32)
}

// A rectangle, or a disc, for every texel of one row at height y: 1 inside,
// falling to 0 at the outline over bevel + 1. p: the op's bytes after the
// destination register, in recipe units: the centre, the size, the bevel.
fn shape_row(out: &mut [f32], xs: &[f32], y: f32, p: &[u8; 7], disc: bool) {
    // From the centre, the short way around the tile.
    let away = |v: f32, centre: u8| ab(fra(v - centre as f32 / RECIPE_SIZE + 0.5) - 0.5) * RECIPE_SIZE;
    let (height, bevel) = if disc { (p[2], p[3]) } else { (p[3], p[4]) };
    let (half, dy) = (p[2] as f32 / 2.0, away(y, p[1]));
    let ey = height as f32 / 2.0 - dy;
    // Most rows miss it.
    if ey <= 0.0 {
        out.fill(0.0);
        return;
    }
    for (out, &x) in out.iter_mut().zip(xs) {
        let dx = away(x, p[0]);
        let e = if disc { half - sqr(dx * dx + dy * dy) } else { mn2(half - dx, ey) };
        *out = clamp01(e / (bevel as i32 + 1) as f32);
    }
}

// Averages each of n values, `step` apart, with `radius` more on both sides,
// around the ends. The sum runs along in integers, so it is the same wherever
// it starts: f32 would round differently in every band.
// SAFETY: p holds those values, at most 2048 and more than radius.
unsafe fn blur(p: *mut f32, n: usize, step: usize, radius: usize) {
    const ONE: f32 = 1048576.0;
    let mut line = [0; 2048];
    for (i, v) in line[..n].iter_mut().enumerate() {
        *v = (unsafe { *p.add(i * step) } * ONE) as i32;
    }
    let (mut first, mut next) = (n - radius, radius + 1);
    let mut sum: i64 = line[first..n].iter().chain(&line[..next]).map(|&v| v as i64).sum();
    let share = (2 * radius + 1) as f32 * ONE;
    for i in 0..n {
        unsafe { *p.add(i * step) = sum as f32 / share };
        sum += (line[next % n] - line[first % n]) as i64;
        (first, next) = (first + 1, next + 1);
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

// What a WARP leaves for the next pattern: the planes that move x and y, and how far.
type Warp = Option<(*const f32, *const f32, f32)>;

// A coordinate moved by v around 0.5, on the tile again. So a pattern needs no
// care for the edges, and an amount of 0 gives x itself.
fn moved(x: f32, v: f32, amount: f32) -> f32 {
    let x = fra(x + (v - 0.5) * amount);
    // A tiny negative rounds up to 1.
    if x < 1.0 { x } else { 0.0 }
}

// Calls f(i, x, y) for every texel in memory order, where xs holds the
// texel centres of a row and row(py) the centre of each of the rows. A warp
// moves them, and f may write texel i of its planes: they are read before.
// SAFETY: the planes of the warp hold `rows` rows of xs.len() texels.
unsafe fn each(xs: &[f32], rows: usize, row: impl Fn(usize) -> f32, warp: Warp, mut f: impl FnMut(usize, f32, f32)) {
    let ts = xs.len();
    for py in 0..rows {
        let y = row(py);
        for (px, &x) in xs.iter().enumerate() {
            let i = py * ts + px;
            let (x, y) = match warp {
                Some((u, v, amount)) => unsafe { (moved(x, *u.add(i), amount), moved(y, *v.add(i), amount)) },
                None => (x, y),
            };
            f(i, x, y);
        }
    }
}

// Fills plane d row by row: f writes the texels at xs of the row at y. A warp
// gives every texel a y of its own, so f then gets them one by one.
// SAFETY: as each(), and d is such a plane too.
unsafe fn lines(d: *mut f32, xs: &[f32], rows: usize, row: impl Fn(usize) -> f32, warp: Warp, f: impl Fn(&mut [f32], &[f32], f32)) {
    if warp.is_some() {
        return unsafe {
            each(xs, rows, row, warp, |i, x, y| {
                let mut out = [0.0];
                f(&mut out, &[x], y);
                *d.add(i) = out[0];
            })
        };
    }
    for py in 0..rows {
        f(unsafe { core::slice::from_raw_parts_mut(d.add(py * xs.len()), xs.len()) }, xs, row(py));
    }
}

pub(super) struct Materials {
    pub(super) ts: usize, // side of the maps below, 0 before init
    pub(super) rows: usize, // rows of each plane: ts, or fewer for a band (encode.rs)
    pub(super) top: usize, // the tile row that a band starts at, else 0
    slots: usize, // output layers reserved: NMAT, or 1 for generate_layer
    #[cfg(feature = "diagnostics")]
    pub(super) height: Layers<f32>,
    pub(super) albedo: Layers<Texel>,  // sRGB colour + gloss
    pub(super) normals: Layers<Texel>, // normal x and y + metalness + emission
    pub(super) reg: Layers<f32>,
    pub(super) col: Layers<[f32; 3]>,
    // Per material, linear: average diffuse colour, average emitted light.
    pub(super) mean: [[f32; 6]; NMAT],
    // NOISE planes kept for the next wall layer, by parameters, while
    // generate() makes three wall layers from the same noise (#167). Empty otherwise.
    memo: [Option<[u8; 3]>; MEMO_SLOTS],
    memo_on: bool,
    pub(super) blocks: *mut u8, // encode_layer's output (PTR_BLOCKS)
    pub(super) detail: [Texel; 256 * 256],
}

impl Materials {
    /// All zeros, which keeps the static state out of the file.
    pub(super) const NEW: Self = Self {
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
    };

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
    // checks this over junk. The three wall programs share their noise: whichever
    // comes first at this side computes the NOISE planes, the others copy them.
    /// Layer `layer` alone at `size`² into the one output slot, for the private instance of
    /// a worker (#169). The bytes equal that layer after `generate`, whatever was made
    /// before. Returns the byte length of each output (4 * size²), 0 when memory cannot
    /// grow, or -1 for a side other than 256, 512 or 1024 or a layer outside 0..=9.
    pub(super) fn generate_layer(&mut self, size: i32, layer: i32) -> i32 {
        if !matches!(size, 256 | 512 | 1024) || !matches!(layer, 0..=9) {
            return -1;
        }
        if !self.reserve(size as usize, 1) {
            return 0;
        }
        self.single(layer as usize);
        4 * size * size
    }

    pub(super) fn single(&mut self, m: usize) {
        self.memo_on = m >= 8 || m == 1;
        self.run(m, material_program(m));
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
    // band NORMAL has no neighbours for the first and last row, and BLUR for more:
    // they are only there for the rows between them (margin() in encode.rs), and
    // the means cover the band alone.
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
        let mut warp: Warp = None;
        while bytes[pc] != END {
            let op = bytes[pc];
            // The op's bytes, read past its end as zeros.
            let mut a = [0u8; 8];
            for k in 0..8 {
                a[k] = *bytes.get(pc + 1 + k).unwrap_or(&0);
            }
            let r = |k: usize| plane(a[k] as usize & 7); // register operand
            let (d, r1, r2, r3) = (r(0), r(1), r(2), r(3));
            // SAFETY: allocate() reserved 8 planes of tp texels; r() masks the
            // register to 0..8 and every index below is under tp. Each loop
            // reads texel i of its sources before writing texel i of d.
            let at = |q: *mut f32, i: usize| unsafe { *q.add(i) };
            let set = |i: usize, v: f32| unsafe { *d.add(i) = v };
            let p = &[a[1], a[2], a[3], a[4], a[5], a[6], a[7]];
            let bent = warp.take();
            let share = self.memo_on && bent.is_none();
            // used() is constant: an arm that no material needs compiles away.
            match op {
                // A wall NOISE plane computed for an earlier wall layer.
                WARP if used(WARP) => warp = Some((d, r1, a[2] as i8 as f32 / 256.0)),
                // A wall NOISE plane computed for an earlier wall layer.
                NOISE if used(NOISE) && share && self.memo.contains(&Some([a[1], a[2], a[3]])) => {
                    let k = self.memo.iter().position(|&key| key == Some([a[1], a[2], a[3]])).unwrap();
                    // SAFETY: the memo layer holds tp texels of 4 bytes; d is a distinct register plane.
                    unsafe { core::ptr::copy_nonoverlapping(memo(k), d.cast(), tp * 4) }
                }
                NOISE if used(NOISE) => {
                    // SAFETY: as at(), here and for the patterns below.
                    unsafe { lines(d, xs, rows, row, bent, |out, xs, y| noise_row(out, xs, y, a[1] as i32, a[2] as i32, a[3] as u32)) }
                    if let Some(k) = self.memo.iter().position(Option::is_none).filter(|_| share) {
                        self.memo[k] = Some([a[1], a[2], a[3]]);
                        // SAFETY: as above, before any later instruction scales d.
                        unsafe { core::ptr::copy_nonoverlapping(d.cast(), memo(k), tp * 4) }
                    }
                }
                CELLS if used(CELLS) => unsafe {
                    each(xs, rows, row, bent, |i, x, y| set(i, cells(x, y, a[1] as i32, a[2] as i32, a[3] as u32)))
                },
                BRICK if used(BRICK) => unsafe { lines(d, xs, rows, row, bent, |out, xs, y| brick_row(out, xs, y, p)) },
                RECT | DISC if used(RECT) || used(DISC) => unsafe {
                    lines(d, xs, rows, row, bent, |out, xs, y| shape_row(out, xs, y, p, op == DISC))
                },
                BLUR if used(BLUR) => {
                    let radius = a[2] as usize * ts / RECIPE_SIZE as usize;
                    // SAFETY: as at(); the source may be d itself. Rows, then columns.
                    unsafe {
                        core::ptr::copy(r1, d, tp);
                        if radius > 0 {
                            (0..rows).for_each(|py| blur(d.add(py * ts), ts, 1, radius));
                            (0..ts).for_each(|px| blur(d.add(px), rows, ts, radius));
                        }
                    }
                }
                // simd:: kernels (#168, opt-in) do the four-lane blocks and
                // return how many texels they did; the page build's stubs return 0.
                ADD if used(ADD) => (simd::add(d, r1, r2, tp)..tp).for_each(|i| set(i, at(r1, i) + at(r2, i))),
                MUL if used(MUL) => (simd::mul(d, r1, r2, tp)..tp).for_each(|i| set(i, at(r1, i) * at(r2, i))),
                MIX if used(MIX) => (simd::mix(d, r1, r2, r3, tp)..tp).for_each(|i| set(i, lerp(at(r1, i), at(r2, i), at(r3, i)))),
                SB if used(SB) => {
                    let (scale, bias) = (a[2] as i8 as f32, a[3] as i8 as f32 / 32.0);
                    (simd::sb(d, r1, scale, bias, tp)..tp).for_each(|i| set(i, clamp01(at(r1, i) * scale / 8.0 + bias)))
                }
                // Towards the constant a[2] / 255 where the mask r1 is 1.
                TO if used(TO) => {
                    let to = a[2] as f32 / 255.0;
                    (simd::to(d, r1, to, tp)..tp).for_each(|i| set(i, lerp(at(d, i), to, clamp01(at(r1, i)))))
                }
                COLOR | PAINT if used(COLOR) || used(PAINT) => {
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
                SHADE if used(SHADE) => {
                    for i in simd::shade(col.as_mut_ptr().cast(), d, tp)..tp {
                        for j in 0..3 {
                            col[i][j] *= at(d, i);
                        }
                    }
                }
                GLOSS if used(GLOSS) => (simd::bytes(alb.as_mut_ptr().cast::<u8>().wrapping_add(3), d, tp)..tp).for_each(|i| alb[i][3] = (clamp01(at(d, i)) * 255.0) as u8),
                EMIT if used(EMIT) => (simd::bytes(nrm.as_mut_ptr().cast::<u8>().wrapping_add(3), d, tp)..tp).for_each(|i| nrm[i][3] = (clamp01(at(d, i)) * 255.0) as u8),
                METAL if used(METAL) => (simd::bytes(nrm.as_mut_ptr().cast::<u8>().wrapping_add(2), d, tp)..tp).for_each(|i| nrm[i][2] = (clamp01(at(d, i)) * 255.0) as u8),
                NORMAL if used(NORMAL) => {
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
                STRIPE if used(STRIPE) => unsafe {
                    each(xs, rows, row, bent, |i, x, y| {
                        let t = fra(x * a[1] as i8 as f32 + y * a[2] as i8 as f32);
                        set(i, 2.0 * mn(t, 1.0 - t))
                    })
                },
                // n x n grid of dots: 0 at a dot's centre, 1 halfway to the next.
                DOTS if used(DOTS) => unsafe {
                    each(xs, rows, row, bent, |i, x, y| {
                        let u = fra(x * a[1] as f32) - 0.5;
                        let v = fra(y * a[1] as f32) - 0.5;
                        set(i, 2.0 * sqr(u * u + v * v))
                    })
                },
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

// Material programs, compiled from assets/materials by tools/compile-materials.mjs.
pub(super) static MATERIALS: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/materials.bin"));

fn material_end(mut pc: usize) -> usize {
    while MATERIALS[pc] != END {
        pc += PARAM_COUNT[MATERIALS[pc] as usize] as usize + 1;
    }
    pc
}

// The program of logical layer m in MATERIALS, END included.
pub(super) fn material_program(m: usize) -> &'static [u8] {
    let mut p = 0;
    for k in 0..NMAT {
        let end = material_end(p);
        if k == m {
            return &MATERIALS[p..=end];
        }
        p = end + 1;
    }
    &[END]
}

impl Materials {
    // Runs layer m's program. The three wall layers share their NOISE
    // planes, from the first (8) to the last (1).
    pub(super) fn layer(&mut self, m: usize) {
        self.memo_on = m >= 8 || m == 1;
        if m == 8 {
            self.memo = [None; MEMO_SLOTS];
        }
        self.run(m, material_program(m));
        self.memo_on = false;
    }

    // Every populated layer, then the detail tile. The walls come first: two
    // tall plates (8), one full plate (9) and the panels (1).
    pub(super) fn generate(&mut self) {
        for i in 0..=NMAT {
            self.step(i);
        }
    }

    /// Step `i` of `generate`, for a page that draws between them: a layer each, which it
    /// returns, and at NMAT the tile, which is none.
    pub(super) fn step(&mut self, i: usize) -> i32 {
        if i < NMAT {
            let m = [0, 8, 9, 1, 2, 3, 4, 5, 6, 7][i];
            self.layer(m);
            return m as i32;
        }
        // The page of that experiment asks for the tile later, or draws it (#385).
        #[cfg(not(feature = "gpu-detail"))]
        self.make_detail();
        -1
    }
}

// Shared detail tile. Reuse a material register as a scratch height field.
// Wrap strokes and differences across both edges so mipmaps tile cleanly.
pub(super) fn pixel(x: i32, y: i32) -> usize {
    ((x & 255) + (y & 255) * 256) as usize
}

impl Materials {
    #[cfg_attr(feature = "gpu-detail", allow(dead_code))]
    pub(super) fn make_detail(&mut self) {
        self.detail_tile(false);
    }

    // The heights in register 0, and then as bytes the slopes along x and y and the height.
    // heights: stop at the first, for a page that draws the rest (#385).
    #[cfg_attr(not(feature = "gpu-detail"), inline(always))]
    pub(super) fn detail_tile(&mut self, heights: bool) {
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
        if heights {
            return;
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
        let mut warp = None;
        while bytes[pc] != END {
            let op = bytes[pc];
            // The op's bytes, read past its end as zeros.
            let mut a = [0u8; 8];
            for k in 0..8 {
                a[k] = *bytes.get(pc + 1 + k).unwrap_or(&0);
            }
            let r = |k: usize| a[k] as usize & 7; // register operand
            let (d, r1, r2, r3) = (r(0), r(1), r(2), r(3));
            let p = &[a[1], a[2], a[3], a[4], a[5], a[6], a[7]];
            let bent = warp.take();
            if op == WARP {
                warp = Some((d, r1, a[2] as i8 as f32 / 256.0));
            }
            if op == BLUR {
                // The window of each texel added up by itself, first along x.
                let radius = a[2] as usize * ts / 256;
                let source = reg[r1].to_vec();
                reg[d].copy_from_slice(&source);
                for (dx, dy) in if radius > 0 { vec![(1, 0), (0, 1)] } else { vec![] } {
                    let from: Vec<i64> = reg[d].iter().map(|v| (v * 1048576.0) as i32 as i64).collect();
                    for i in 0..tp {
                        let at = |k: usize| from[(i / ts + dy * k) % ts * ts + (i % ts + dx * k) % ts];
                        let sum: i64 = (ts - radius..=ts + radius).map(at).sum();
                        reg[d][i] = sum as f32 / ((2 * radius + 1) as f32 * 1048576.0);
                    }
                }
            }
            for i in 0..tp {
                let (px, py) = (i % ts, i / ts);
                let (mut x, mut y) = ((px as f32 + 0.5) / ts as f32, (py as f32 + 0.5) / ts as f32);
                if let Some((u, v, amount)) = bent {
                    (x, y) = (moved(x, reg[u][i], amount), moved(y, reg[v][i], amount));
                }
                let c = &mut self.col[0][i];
                match op {
                    NOISE => reg[d][i] = noise(x, y, a[1] as i32, a[2] as i32, a[3] as u32),
                    CELLS => reg[d][i] = cells(x, y, a[1] as i32, a[2] as i32, a[3] as u32),
                    BRICK => reg[d][i] = brick(x, y, p),
                    RECT | DISC => reg[d][i] = shape(x, y, p, op == DISC),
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
#[path = "tests/materials.rs"]
pub(crate) mod tests;
