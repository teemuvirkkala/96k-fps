use super::*;
use crate::materials::{tests::fresh, *};
use crate::math::rnd;

const LAYERS: [usize; 10] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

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
const LIMITS: [[f64; 4]; 10] = [
    [2.8, 3.9, 2.8, 3.1], [1.6, 4.2, 2.4, 1.5], [3.2, 2.7, 1.6, 0.4], [1.8, 2.6, 0.3, 0.4], [0.1, 2.5, 0.4, 1.4],
    [1.1, 3.7, 1.5, 2.0], [1.6, 10.0, 5.0, 0.4], [0.1, 11.5, 0.2, 1.9], [1.6, 3.6, 2.0, 1.5], [1.3, 3.5, 1.1, 1.3],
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

const BLURRED: &[u8] = &[
    NOISE, 0, 4, 2, 11, WARP, 0, 0, 90, NOISE, 1, 16, 3, 12, BLUR, 1, 1, 3, BRICK, 2, 3, 5, 4, 1, 0, 0, MUL, 1, 1, 2, BLUR, 3, 1, 1,
    COLOR, 1, 9, 60, 90, 255, 200, 180, SHADE, 3, GLOSS, 1, METAL, 3, NORMAL, 3, 90, END,
];

// The bands join into the texels of generate(), the wrap of NORMAL and BLUR
// across the tile's top and bottom edges included.
#[test]
fn banded_layers_match() {
    for ts in [256, 512] {
        let (mut full, mut one) = (fresh(ts), fresh(256));
        full.generate();
        // Space for the widest margin, which programs that read less leave unused.
        assert!(one.reserve_rows(ts, BAND + 2 * margin(ts, 4), 1));
        for (l, program) in LAYERS.map(|l| (l, material_program(l))).into_iter().chain([(0, BLURRED)]) {
            // Reuse the deck slot after comparing it, for two blurs over a warp.
            if program == BLURRED {
                full.run(l, program);
            }
            for y in (0..ts).step_by(BAND) {
                let first = one.band(y, l, program) * ts;
                let (band, inner) = (y * ts..(y + BAND) * ts, first..first + BAND * ts);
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
