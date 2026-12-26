//! Compressed material maps for 2048² (#200, ADR-0066): one layer and its mip
//! chain as GPU blocks of 4 x 4 texels and 16 bytes, one byte per texel.
//!
//! Every block is two halves of 8 bytes. A half holds one channel (EAC, or
//! BC4) or three (ETC1 colour, valid ETC2, or BC1), so both families share
//! one layout:
//!
//!   map      first half  second half  ETC2 name                  BC name
//!   albedo   gloss       colour       SRGB8_ALPHA8_ETC2_EAC      BC3 (DXT5)
//!   normals  x           y            RG11_EAC                   BC5 (RGTC2)
//!   surface  metalness   emission     RG11_EAC                   BC5 (RGTC2)
//!
//! The surface map has half the side: it starts at the other maps' mip 1.
//!
//! The layer is generated in bands, so a 2048² layer needs no 2048² plane.
use super::materials::{grow, material_program, reach, used, Materials, Texel, BLUR, MATERIALS, RECIPE_SIZE};
use super::math::{sqrtf, Vec3};

const BAND: usize = 64; // Rows encoded at a time, plus a margin on each side.
// The most that a shipped program blurs.
const REACH: usize = reach(MATERIALS);
// Channels of each map's halves: 0-3 are the albedo's, 4-7 the normals'.
const CARRY: i32 = 100; // Limit of blocks()' carry, 16 times a level: edges must not smear.
const COLOUR: usize = 8; // red, green and blue of the albedo
const MAPS: [(usize, usize); 3] = [(3, COLOUR), (4, 5), (6, 7)];

// Rows on each side of a band of ts texels that a program reads but leaves
// wrong: those within its blurs, and one for NORMAL.
fn margin(ts: usize, reach: usize) -> usize {
    reach * ts / RECIPE_SIZE as usize + 1
}

// Block bytes of a map of this side with all its mips.
fn chain(mut side: usize) -> usize {
    let mut n = 0;
    while side > 0 {
        n += 16 * side.div_ceil(4) * side.div_ceil(4);
        side /= 2;
    }
    n
}

// EAC modifiers from smallest to largest. Any table fits any range; on
// the material layers these four give an RMS error of 0.6 in 255, all 16 give
// 0.5 and take four times as long. The first is exact for a constant block.
const EAC: [(u64, [i32; 8]); 4] = [
    (13, [-10, -3, -2, -1, 0, 1, 2, 9]),
    (15, [-9, -7, -5, -3, 2, 4, 6, 8]),
    (3, [-13, -6, -4, -2, 1, 3, 5, 12]),
    (0, [-15, -9, -6, -3, 2, 5, 8, 14]),
];
// The index of each of those modifiers in a block.
const EAC_INDEX: [u64; 8] = [3, 2, 1, 0, 4, 5, 6, 7];

// One channel as ETC2 alpha. EAC R11 reads the same bits as a value within
// half a step of 255 of it, so the normals use this half too.
fn eac(c: &[i32; 16]) -> u64 {
    let (lo, hi) = range(c);
    let (mut best, mut out) = (i32::MAX, 0);
    for (table, steps) in &EAC {
        let span = steps[7] - steps[0];
        let mul = ((hi - lo + span / 2) / span).max(1);
        let base = ((lo + hi - (steps[0] + steps[7]) * mul + 1) / 2).clamp(0, 255);
        let values = steps.map(|step| (base + step * mul).clamp(0, 255));
        let (mut error, mut bits) = (0, 0);
        for i in 0..16 {
            // Blocks store their texels column by column.
            let v = c[i % 4 * 4 + i / 4];
            let mut k = 0;
            while k < 7 && 2 * v > values[k] + values[k + 1] {
                k += 1;
            }
            error += (values[k] - v) * (values[k] - v);
            bits = bits << 3 | EAC_INDEX[k];
        }
        if error < best {
            (best, out) = (error, (base as u64) << 56 | (mul as u64) << 52 | table << 48 | bits);
        }
        if error == 0 {
            break;
        }
    }
    out
}

fn range(c: &[i32; 16]) -> (i32, i32) {
    c.iter().fold((255, 0), |(lo, hi), &v| (lo.min(v), hi.max(v)))
}

// One channel as BC4: eight even steps from the largest to the smallest.
fn bc4(c: &[i32; 16]) -> u64 {
    let (lo, hi) = range(c);
    let mut bits = 0;
    if hi > lo {
        for i in (0..16).rev() {
            let step = ((hi - c[i]) * 14 + hi - lo) / (2 * (hi - lo));
            // Codes 0 and 1 are the ends, 2 to 7 the steps between them.
            bits = bits << 3 | [0, 2, 3, 4, 5, 6, 7, 1][step as usize];
        }
    }
    bits << 16 | (lo as u64) << 8 | hi as u64
}

const ETC: [[i32; 2]; 8] = [[2, 8], [5, 17], [9, 29], [13, 42], [18, 60], [24, 80], [33, 106], [47, 183]];

// Colour as ETC1: two halves of 2 x 4 texels, each a base colour and a
// brightness step per texel. Bases have 5 bits a channel, and flat paint would
// round to the same wrong hue all over. So bases are also tried three levels
// darker or brighter, which round otherwise, while the steps undo the shift.
// Returns the block and the sum of its 16 decoded texels, as bc1 does.
const SHIFTS: [i32; 3] = [0, -3, 3];

fn etc(c: &[[i32; 16]; 3]) -> (u64, [i32; 3]) {
    let (mut best, mut out) = (i32::MAX, (0, [0; 3]));
    for flip in 0..2 {
        // Texel i belongs to half (its column or row) / 2.
        let half = |i: usize| if flip == 0 { i % 4 / 2 } else { i / 8 };
        let mut sum = [[0; 3]; 2];
        for i in 0..16 {
            for j in 0..3 {
                sum[half(i)][j] += c[j][i];
            }
        }
        for shift in SHIFTS {
            // 5 bits per channel when the second base is close to the first, else 4.
            let quant = |h: usize, j: usize, n: i32| ((sum[h][j] + 8 * shift).clamp(0, 2040) * n + 1020) / 2040;
            let near = (0..3).all(|j| (-4..4).contains(&(quant(1, j, 31) - quant(0, j, 31))));
            let mut bits = (near as u64) << 33 | flip << 32;
            let (mut error, mut total) = (0, [0; 3]);
            for h in 0..2 {
                let mut grey = 0;
                for j in 0..3 {
                    let at = 56 - 8 * j;
                    let base;
                    if near {
                        let q = quant(h, j, 31);
                        base = q << 3 | q >> 2;
                        bits |= if h == 0 { (q as u64) << 3 } else { (q - quant(0, j, 31)) as u64 & 7 } << at;
                    } else {
                        let q = quant(h, j, 15);
                        base = q * 17;
                        bits |= (q as u64) << (4 - 4 * h) << at;
                    }
                    grey += base;
                    total[j] += 8 * base;
                    // The squared error of the base alone, less the block's
                    // sum of squares, which every candidate shares.
                    error += base * (8 * base - 2 * sum[h][j]);
                }
                // A step k moves all three channels, so it changes that error
                // by 3k² - 2k * light, without the clamp to 0..255.
                let (mut least, mut pick, mut moved) = (i32::MAX, 0, 0);
                for (t, [small, large]) in ETC.iter().enumerate() {
                    let (mut e, mut b, mut m) = (0, (t as u64) << (37 - 3 * h), 0);
                    for i in (0..16).filter(|&i| half(i) == h) {
                        let light = c[0][i] + c[1][i] + c[2][i] - grey;
                        let far = 2 * light.abs() > 3 * (small + large);
                        let k = if far { large } else { small };
                        e += k * (3 * k - 2 * light.abs());
                        m += if light < 0 { -k } else { *k };
                        b |= (((light < 0) as u64) << 16 | far as u64) << (i % 4 * 4 + i / 4);
                    }
                    // Tables grow: once one is too coarse, so are the rest.
                    if e >= least {
                        break;
                    }
                    (least, pick, moved) = (e, b, m);
                }
                error += least;
                bits |= pick;
                total = total.map(|v| v + moved);
            }
            if error < best {
                (best, out) = (error, (bits, total));
            }
        }
    }
    out
}

// Colour as BC1 with four colours on a line through the block's mean.
fn bc1(c: &[[i32; 16]; 3]) -> (u64, [i32; 3]) {
    // Texels from the mean, in 1/16.
    let mean = [0, 1, 2].map(|j| c[j].iter().sum::<i32>());
    let texels: [Vec3; 16] = core::array::from_fn(|i| [0, 1, 2].map(|j| (c[j][i] * 16 - mean[j]) as f32));
    let dot = |a: Vec3, b: Vec3| a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    // The main axis, by power iteration from the grey one.
    let mut axis = [1f32; 3];
    for _ in 0..4 {
        let mut next = [0f32; 3];
        for d in texels {
            let t = dot(d, axis);
            for j in 0..3 {
                next[j] += d[j] * t;
            }
        }
        let l = next.iter().fold(1e-3, |l: f32, v| l.max(v.abs()));
        axis = next.map(|v| v / l);
    }
    let l = dot(axis, axis) + 1e-3;
    let (mut lo, mut hi) = (0f32, 0f32);
    for d in texels {
        let t = dot(d, axis) / l;
        (lo, hi) = (lo.min(t), hi.max(t));
    }
    let end = |t: f32| {
        let q = |j: usize, n: f32| (((mean[j] as f32 + axis[j] * t) * n / 4080. + 0.5) as i32).clamp(0, n as i32);
        [q(0, 31.), q(1, 63.), q(2, 31.)]
    };
    let pack = |e: [i32; 3]| (e[0] << 11 | e[1] << 5 | e[2]) as u64;
    let (mut a, mut b) = (end(hi), end(lo));
    if pack(a) < pack(b) {
        (a, b) = (b, a);
    }
    let wide = |e: [i32; 3]| [e[0] << 3 | e[0] >> 2, e[1] << 2 | e[1] >> 4, e[2] << 3 | e[2] >> 2];
    // BC3 always reads four colours: the ends and two thirds between.
    let (p, q) = (wide(a), wide(b));
    let colours = [3, 0, 2, 1].map(|w| [0, 1, 2].map(|j| (p[j] * w + q[j] * (3 - w)) / 3));
    let (mut bits, mut total) = (0, [0; 3]);
    for i in (0..16).rev() {
        let (mut near, mut index, mut texel) = (i32::MAX, 0, [0; 3]);
        for (k, v) in colours.into_iter().enumerate() {
            let e = (0..3).map(|j| v[j] - c[j][i]).map(|d| d * d).sum();
            if e < near {
                (near, index, texel) = (e, k as u64, v);
            }
        }
        bits = bits << 2 | index;
        total = [0, 1, 2].map(|j| total[j] + texel[j]);
    }
    (bits << 32 | pack(b) << 16 | pack(a), total)
}

// Halves a map of w x h texels: colour as linear light (v squared, as in
// Materials::run), other channels as they are.
// SAFETY: from holds w * h texels and to a quarter of that. They may start at
// the same address, since each texel is written after its four were read.
unsafe fn halve(from: *const Texel, to: *mut Texel, w: usize, h: usize, colour: bool) {
    for i in 0..w / 2 * (h / 2) {
        let (x, y) = (i % (w / 2) * 2, i / (w / 2) * 2);
        let mut t = [0; 4];
        for (j, v) in t.iter_mut().enumerate() {
            let at = |k: usize| unsafe { (*from.add((y + k / 2) * w + x + k % 2))[j] as u32 };
            *v = if colour && j < 3 {
                (sqrtf((0..4).map(|k| at(k) * at(k)).sum::<u32>() as f32) * 0.5 + 0.5) as u8
            } else {
                ((0..4).map(at).sum::<u32>() + 2 >> 2) as u8
            };
        }
        unsafe { *to.add(i) = t }
    }
}

// Writes the blocks of w x h texels at *out and advances it. from holds the
// albedo and the normals; map selects their channels, see MAPS.
// SAFETY: both hold w * h texels and *out has room for the blocks.
unsafe fn blocks(from: [*const Texel; 2], (a, b): (usize, usize), w: usize, h: usize, etc2: bool, out: &mut *mut u8) {
    // Colour, summed over 16 texels, that the blocks so far fell short of. The
    // next block makes up for it: flat paint would otherwise take on a hue of
    // its own, since all its blocks round alike.
    let mut carry = [0; 3];
    for by in 0..h.div_ceil(4) {
        for bx in 0..w.div_ceil(4) {
            // Channel j of the block, row by row. The last two mips wrap: w
            // and h are powers of two.
            let channel = |j: usize| {
                core::array::from_fn(|i| {
                    let (x, y) = (bx * 4 + i % 4 & w - 1, by * 4 + i / 4 & h - 1);
                    unsafe { (*from[j / 4].add(y * w + x))[j % 4] as i32 }
                })
            };
            for j in [a, b] {
                let half = if j == COLOUR {
                    let texels: [[i32; 16]; 3] = [0, 1, 2].map(channel);
                    let rgb = [0, 1, 2].map(|j| texels[j].map(|v| (v + carry[j] / 16).clamp(0, 255)));
                    let (bits, total) = if etc2 { etc(&rgb) } else { bc1(&rgb) };
                    carry = [0, 1, 2].map(|j| (carry[j] + texels[j].iter().sum::<i32>() - total[j]).clamp(-CARRY, CARRY));
                    bits
                } else if etc2 {
                    eac(&channel(j))
                } else {
                    bc4(&channel(j))
                };
                let half = if etc2 { half.to_be_bytes() } else { half.to_le_bytes() };
                unsafe {
                    out.cast::<[u8; 8]>().write(half);
                    *out = out.add(8);
                }
            }
        }
    }
}

impl Materials {
    // Runs a program for BAND rows of the tile from row y on, in the space of a
    // larger band. Returns how many rows come before them.
    fn band(&mut self, y: usize, m: usize, bytes: &[u8]) -> usize {
        let margin = margin(self.ts, if used(BLUR) { reach(bytes) } else { 0 });
        self.rows = BAND + 2 * margin;
        self.top = (y + self.ts - margin) % self.ts;
        self.run(m, bytes);
        margin
    }

    /// Layer `layer` at `size`² with its mips, compressed for the GPU (ADR-0066), also for a
    /// worker's private instance: ETC2 and EAC blocks when `etc` is set, else BC3 and BC5.
    /// The albedo, normal and metalness maps follow each other at `blocks`. Returns their
    /// byte length, 0 when memory cannot grow, or -1 for a side other than 256, 512, 1024
    /// or 2048 or a layer that `generate_layer` refuses.
    pub(super) fn encode_layer(&mut self, size: i32, layer: i32, etc: bool) -> i32 {
        if !matches!(size, 256 | 512 | 1024 | 2048) || !matches!(layer, 0..=5 | 7..=9) {
            return -1;
        }
        self.encode(size as usize, layer as usize, etc) as i32
    }

    // Layer m at ts² as blocks at self.blocks: the three maps of MAPS, each
    // from its largest mip to 1 x 1. Returns their bytes, 0 when memory
    // cannot grow. The texels are those of generate(): banded_layers_match.
    pub(super) fn encode(&mut self, ts: usize, m: usize, etc2: bool) -> usize {
        let (map, half) = (chain(ts), ts * ts / 4);
        let len = 2 * map + chain(ts / 2);
        // Space for the widest margin, so that no layer reserves again.
        let rows = BAND + 2 * margin(ts, REACH);
        if self.ts != ts || self.rows != rows {
            let Some(base) = grow(len + half * 8).filter(|_| self.reserve_rows(ts, rows, 1)) else {
                return 0;
            };
            self.blocks = base as *mut u8;
        }
        // The blocks, then mip 1 of both maps, which the smaller mips overwrite.
        let mut out = [0, map, 2 * map].map(|at| self.blocks.wrapping_add(at));
        let mips = [0, half].map(|at| self.blocks.wrapping_add(len).cast::<Texel>().wrapping_add(at));
        // SAFETY: the sizes above; a band's texels start after its margin.
        unsafe {
            for y in (0..ts).step_by(BAND) {
                let first = self.band(y, m, material_program(m)) * ts;
                let from = [&self.albedo, &self.normals].map(|l| l.ptr().cast::<Texel>().add(first).cast_const());
                for k in 0..2 {
                    blocks(from, MAPS[k], ts, BAND, etc2, &mut out[k]);
                    halve(from[k], mips[k].add(y * ts / 4), ts, BAND, k == 0);
                }
            }
            let mut side = ts / 2;
            while side > 0 {
                for k in 0..3 {
                    blocks(mips.map(|p| p.cast_const()), MAPS[k], side, side, etc2, &mut out[k]);
                }
                for k in 0..2 {
                    halve(mips[k], mips[k], side, side, k == 0);
                }
                side /= 2;
            }
        }
        self.rows = rows; // as reserved
        len
    }
}

#[cfg(test)]
#[path = "tests/encode.rs"]
mod tests;
