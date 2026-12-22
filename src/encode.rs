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
use crate::*;

const BAND: usize = 64; // Rows encoded at a time, plus one on each side for NORMAL.
// Channels of each map's halves: 0-3 are the albedo's, 4-7 the normals'.
const CARRY: i32 = 100; // Limit of blocks()' carry, 16 times a level: edges must not smear.
const COLOUR: usize = 8; // red, green and blue of the albedo
const MAPS: [(usize, usize); 3] = [(3, COLOUR), (4, 5), (6, 7)];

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
    // Layer m at ts² as blocks at self.blocks: the three maps of MAPS, each
    // from its largest mip to 1 x 1. Returns their bytes, 0 when memory
    // cannot grow. The texels are those of generate(): banded_layers_match.
    pub(super) fn encode(&mut self, ts: usize, m: usize, etc2: bool) -> usize {
        let (map, half) = (chain(ts), ts * ts / 4);
        let len = 2 * map + chain(ts / 2);
        if self.ts != ts || self.rows != BAND + 2 {
            let Some(base) = grow(len + half * 8).filter(|_| self.reserve_rows(ts, BAND + 2, 1)) else {
                return 0;
            };
            self.blocks = base as *mut u8;
        }
        // The blocks, then mip 1 of both maps, which the smaller mips overwrite.
        let mut out = [0, map, 2 * map].map(|at| self.blocks.wrapping_add(at));
        let mips = [0, half].map(|at| self.blocks.wrapping_add(len).cast::<Texel>().wrapping_add(at));
        // SAFETY: the sizes above; a band's texels start after its first row.
        unsafe {
            for y in (0..ts).step_by(BAND) {
                self.top = (y + ts - 1) % ts;
                self.run(m, material_program(m));
                let from = [&self.albedo, &self.normals].map(|l| l.ptr().cast::<Texel>().add(ts).cast_const());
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
        len
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::materials::tests::fresh;

    const LAYERS: [usize; 9] = [0, 1, 2, 3, 4, 5, 7, 8, 9];

    // Decoders written from the format specifications (Khronos Data Format
    // 1.3), with every table entry, not from the encoder.
    const EAC_ALL: [[i32; 8]; 16] = [
        [-3, -6, -9, -15, 2, 5, 8, 14], [-3, -7, -10, -13, 2, 6, 9, 12],
        [-2, -5, -8, -13, 1, 4, 7, 12], [-2, -4, -6, -13, 1, 3, 5, 12],
        [-3, -6, -8, -12, 2, 5, 7, 11], [-3, -7, -9, -11, 2, 6, 8, 10],
        [-4, -7, -8, -11, 3, 6, 7, 10], [-3, -5, -8, -11, 2, 4, 7, 10],
        [-2, -6, -8, -10, 1, 5, 7, 9], [-2, -5, -8, -10, 1, 4, 7, 9],
        [-2, -4, -8, -10, 1, 3, 7, 9], [-2, -5, -7, -10, 1, 4, 6, 9],
        [-3, -4, -7, -10, 2, 3, 6, 9], [-1, -2, -3, -10, 0, 1, 2, 9],
        [-4, -6, -8, -9, 3, 5, 7, 8], [-3, -5, -7, -9, 2, 4, 6, 8],
    ];

    // One half as 16 texels, row by row, in 0..255. r11: EAC with 11 bits.
    fn channel(half: &[u8], etc2: bool, r11: bool) -> [f64; 16] {
        let b: [u8; 8] = half.try_into().unwrap();
        core::array::from_fn(|i| {
            if etc2 {
                let w = u64::from_be_bytes(b);
                let texel = i % 4 * 4 + i / 4; // column by column, first in the high bits
                let step = EAC_ALL[(w >> 48 & 15) as usize][(w >> (45 - 3 * texel) & 7) as usize];
                let (base, mul) = ((w >> 56) as i32, (w >> 52 & 15) as i32);
                if r11 {
                    let v = base * 8 + 4 + step * if mul == 0 { 1 } else { mul * 8 };
                    v.clamp(0, 2047) as f64 * 255. / 2047.
                } else {
                    (base + step * mul).clamp(0, 255) as f64
                }
            } else {
                let w = u64::from_le_bytes(b);
                let (p, q) = ((w & 255) as f64, (w >> 8 & 255) as f64);
                let k = (w >> (16 + 3 * i) & 7) as f64;
                match k as u8 {
                    0 => p,
                    1 => q,
                    _ if p > q => ((8. - k) * p + (k - 1.) * q) / 7.,
                    6 => 0.,
                    7 => 255.,
                    _ => ((6. - k) * p + (k - 1.) * q) / 5.,
                }
            }
        })
    }

    fn colour(half: &[u8], etc2: bool) -> [[f64; 3]; 16] {
        let b: [u8; 8] = half.try_into().unwrap();
        core::array::from_fn(|i| {
            let (x, y) = (i % 4, i / 4);
            if !etc2 {
                let w = u64::from_le_bytes(b);
                let end = |c: u64| [(c >> 11) as f64 * 255. / 31., (c >> 5 & 63) as f64 * 255. / 63., (c & 31) as f64 * 255. / 31.];
                let (p, q) = (end(w & 0xffff), end(w >> 16 & 0xffff));
                let t = [0., 1., 1. / 3., 2. / 3.][(w >> (32 + 2 * i) & 3) as usize];
                return core::array::from_fn(|j| p[j] + (q[j] - p[j]) * t);
            }
            let w = u64::from_be_bytes(b);
            let second = if w >> 32 & 1 == 1 { y >= 2 } else { x >= 2 };
            let steps = [[2, 8], [5, 17], [9, 29], [13, 42], [18, 60], [24, 80], [33, 106], [47, 183]]
                [(w >> if second { 34 } else { 37 } & 7) as usize];
            let texel = x * 4 + y;
            let step = steps[(w >> texel & 1) as usize] * if w >> (16 + texel) & 1 == 1 { -1 } else { 1 };
            core::array::from_fn(|j| {
                let c = (w >> (56 - 8 * j) & 255) as i32;
                let base = if w >> 33 & 1 == 1 {
                    let d = (c & 7) - if c & 4 != 0 { 8 } else { 0 };
                    let v = (c >> 3) + d;
                    // Out of range would select ETC2's T, H or planar mode.
                    assert!((0..32).contains(&v), "not an ETC1 block");
                    let v = if second { v } else { c >> 3 };
                    v << 3 | v >> 2
                } else {
                    (if second { c & 15 } else { c >> 4 }) * 17
                };
                (base + step).clamp(0, 255) as f64
            })
        })
    }

    // RMS error over colour, gloss, normal, metalness and emission of a map's
    // blocks against the texels they stand for, then the largest shift of a
    // channel's average.
    fn rms(blocks: &[u8], etc2: bool, map: usize, side: usize, texel: impl Fn(usize) -> [Texel; 2]) -> ([f64; 2], f64) {
        let (mut sum, mut shift, wide) = ([0.; 2], [0.; 4], side.div_ceil(4));
        for (k, block) in blocks.chunks(16).enumerate() {
            let first = channel(&block[..8], etc2, map > 0);
            let second = if map > 0 { channel(&block[8..], etc2, true).map(|v| [v; 3]) } else { colour(&block[8..], etc2) };
            for i in 0..16 {
                let (x, y) = (k % wide * 4 + i % 4, k / wide * 4 + i / 4);
                let [a, n] = texel(y % side * side + x % side);
                let (p, q) = [(a[3], [a[0], a[1], a[2]]), (n[0], [n[1]; 3]), (n[2], [n[3]; 3])][map];
                sum[0] += (first[i] - p as f64).powi(2);
                shift[3] += first[i] - p as f64;
                (0..3).for_each(|j| shift[j] += second[i][j] - q[j] as f64);
                sum[1] += (0..3).map(|j| (second[i][j] - q[j] as f64).powi(2)).sum::<f64>() / 3.;
            }
        }
        let n = blocks.len() as f64;
        (sum.map(|s| (s / n).sqrt()), shift.iter().fold(0., |a: f64, s| a.max((s / n).abs())))
    }

    // Halves maps as Materials::encode must, in f64: colour as linear light.
    fn half(maps: &[[Texel; 2]], side: usize) -> Vec<[Texel; 2]> {
        let at = |x: usize, y: usize, k: usize, j: usize| maps[y * side + x][k][j] as f64;
        (0..side * side / 4).map(|i| {
            let (x, y) = (i % (side / 2) * 2, i / (side / 2) * 2);
            core::array::from_fn(|k| core::array::from_fn(|j| {
                let four = [at(x, y, k, j), at(x + 1, y, k, j), at(x, y + 1, k, j), at(x + 1, y + 1, k, j)];
                let v = if k == 0 && j < 3 {
                    (four.iter().map(|v| v * v).sum::<f64>() / 4.).sqrt()
                } else {
                    four.iter().sum::<f64>() / 4.
                };
                (v + 0.5) as u8
            }))
        }).collect()
    }

    fn output(m: &Materials, n: usize) -> Vec<u8> {
        // SAFETY: encode() wrote n bytes there.
        unsafe { core::slice::from_raw_parts(m.blocks, n) }.to_vec()
    }

    // The largest RMS error allowed per layer in mips of 128² and up, in
    // 1/255: gloss, colour, normals, and metalness with emission. Layer 7 jumps
    // from a dark housing to saturated LEDs, too far for ETC1 and for four
    // colours on a line. Every channel must keep its average, in the last
    // mips, of a few blocks, less closely.
    const LIMITS: [[f64; 4]; 9] = [
        [2.8, 3.9, 2.8, 3.1], [1.6, 4.2, 2.4, 1.5], [3.2, 2.7, 1.6, 0.4], [1.8, 2.6, 0.3, 0.4], [0.1, 2.5, 0.4, 1.4],
        [1.1, 3.7, 1.5, 2.0], [0.1, 11.5, 0.2, 1.9], [1.6, 3.6, 2.0, 1.5], [1.3, 3.5, 1.1, 1.3],
    ];

    #[test]
    fn decoded_layers_stay_near_the_maps() {
        let ts = 512;
        let mut full = fresh(ts);
        full.generate();
        for etc2 in [true, false] {
            let mut m = fresh(256);
            for (l, limits) in LAYERS.into_iter().zip(LIMITS) {
                let n = m.encode(ts, l, etc2);
                let out = output(&m, n);
                assert_eq!(n, 2 * chain(ts) + chain(ts / 2));
                let mut maps: Vec<[Texel; 2]> = (0..ts * ts).map(|i| [full.albedo[l][i], full.normals[l][i]]).collect();
                let (mut side, mut at) = (ts, [0, chain(ts), 2 * chain(ts)]);
                while side > 0 {
                    for map in 0..3 {
                        if map == 2 && side == ts {
                            continue;
                        }
                        let bytes = 16 * side.div_ceil(4).pow(2);
                        let ([first, second], shift) = rms(&out[at[map]..][..bytes], etc2, map, side, |i| maps[i]);
                        at[map] += bytes;
                        let limit = [[limits[0], limits[1]], [limits[2]; 2], [limits[3]; 2]][map];
                        let near = match side {
                            // A flat area must keep its hue: see SHIFTS and the carry in blocks().
                            128.. => first <= limit[0] && second <= limit[1] && shift < 1.,
                            16.. => shift < 2.5,
                            _ => shift < 10.,
                        };
                        assert!(near, "etc2 {etc2}, layer {l}, map {map} at {side}: {first:.2} {second:.2} {shift:.2}");
                    }
                    maps = half(&maps, side);
                    side /= 2;
                }
                assert_eq!(at, [chain(ts), 2 * chain(ts), n]);
            }
        }
    }

    // The bands join into the texels of generate(), NORMAL's wrap across the
    // tile's top and bottom edges included.
    #[test]
    fn banded_layers_match() {
        for ts in [256, 512] {
            let (mut full, mut one) = (fresh(ts), fresh(256));
            full.generate();
            for l in LAYERS {
                assert!(one.reserve_rows(ts, BAND + 2, 1));
                for y in (0..ts).step_by(BAND) {
                    one.top = (y + ts - 1) % ts;
                    one.run(l, material_program(l));
                    let (band, inner) = (y * ts..(y + BAND) * ts, ts..(BAND + 1) * ts);
                    assert!(one.albedo[0][inner.clone()] == full.albedo[l][band.clone()], "albedo {l} at {ts}, row {y}");
                    assert!(one.normals[0][inner] == full.normals[l][band], "normals {l} at {ts}, row {y}");
                }
            }
        }
    }

    // Neither the order, repeats, other sides nor generate_layer in between
    // change a layer's blocks, and the memory is reserved once per side.
    #[test]
    fn blocks_do_not_depend_on_history() {
        let mut m = fresh(256);
        let encode = |m: &mut Materials, ts, l, etc2| {
            let n = m.encode(ts, l, etc2);
            output(m, n)
        };
        let first = encode(&mut m, 256, 1, true);
        let at = m.blocks;
        encode(&mut m, 256, 7, false);
        assert!(encode(&mut m, 256, 1, true) == first);
        assert_eq!(m.blocks, at);
        encode(&mut m, 512, 8, true);
        assert!(m.reserve(256, 1));
        m.single(9);
        assert!(encode(&mut m, 256, 1, true) == first);
        // And back to whole planes: the band leaves no offset behind.
        let mut full = fresh(256);
        full.generate();
        assert!(m.reserve(256, 1));
        m.single(9);
        assert!(m.albedo[0] == full.albedo[9] && m.normals[0] == full.normals[9]);
    }

    // Flat blocks are exact, or as near as the colour's bits allow, and
    // blocks of noise and hard edges stay valid.
    #[test]
    fn extreme_blocks() {
        for v in 0..=255 {
            for (half, etc2) in [(eac(&[v; 16]).to_be_bytes(), true), (bc4(&[v; 16]).to_le_bytes(), false)] {
                assert_eq!(channel(&half, etc2, false), [v as f64; 16]);
            }
            assert!(channel(&eac(&[v; 16]).to_be_bytes(), true, true).iter().all(|d| (d - v as f64).abs() < 0.6), "{v}");
            for (half, etc2) in [(etc(&[[v; 16]; 3]).0.to_be_bytes(), true), (bc1(&[[v; 16]; 3]).0.to_le_bytes(), false)] {
                assert!(colour(&half, etc2).iter().flatten().all(|d| (d - v as f64).abs() < 6.), "{v}");
            }
        }
        for seed in 0..4000 {
            let edge = seed % 2 == 0;
            let c: [[i32; 16]; 3] = core::array::from_fn(|j| core::array::from_fn(|i| {
                let r = rnd(i as i32, j as i32, seed);
                if edge { 255 * (r > 0.5) as i32 } else { (r * 256.) as i32 }
            }));
            for (half, etc2) in [(etc(&c).0.to_be_bytes(), true), (bc1(&c).0.to_le_bytes(), false)] {
                // Never worse than twice a grey block (about 128 at edges).
                let e: f64 = colour(&half, etc2).iter().enumerate()
                    .map(|(i, t)| (0..3).map(|j| (t[j] - c[j][i] as f64).powi(2)).sum::<f64>()).sum();
                assert!((e / 48.).sqrt() < 140., "seed {seed}: {}", (e / 48.).sqrt());
            }
            for (half, etc2) in [(eac(&c[0]).to_be_bytes(), true), (bc4(&c[0]).to_le_bytes(), false)] {
                assert!(channel(&half, etc2, false).iter().zip(c[0]).all(|(d, v)| (d - v as f64).abs() <= 40.), "seed {seed}");
            }
        }
    }
}
