//! The textures: oak boards for the floor and the table, and a tile with the plaster's relief and
//! the curtains' weave. interior.frag tints them and lays them out.
use super::layout::{WOOD_LANES, WOOD_LONG};
use super::math::*;
use super::scene::fract;

/// Boards side by side, each BOARD metres of the shader's wide and 2 metres long.
pub(super) const LANES: usize = WOOD_LANES;
/// The size at which the plaster's slopes are as steep as the shader takes them.
const TILE: f32 = WOOD_LONG as f32 / 2.;

/// Smooth noise from 0 to 1 that repeats every `px` by `py` cells.
fn noise(x: f32, y: f32, px: i32, py: i32, seed: u32) -> f32 {
    let (i, j) = (flo(x), flo(y));
    let (a, b) = (smooth(x - i), smooth(y - j));
    let (i, j) = (i as i32, j as i32);
    let at = |i: i32, j: i32| rnd(wrap(i, px), wrap(j, py), seed);
    lerp(lerp(at(i, j), at(i + 1, j), a), lerp(at(i, j + 1), at(i + 1, j + 1), a), b)
}
/// The same without an end.
fn rough(x: f32, y: f32, seed: u32) -> f32 {
    noise(x, y, 1 << 20, 1 << 20, seed)
}
fn step(a: f32, b: f32, x: f32) -> f32 {
    smooth(sat((x - a) / (b - a)))
}

/// Oak cut along the trunk: the square root of its colour, and how high the surface is. x goes along
/// the grain, `long` texels in all, and y over the boards.
fn oak(x: usize, y: usize, long: usize) -> [f32; 4] {
    let high = 2 * long / LANES;
    let lane = y / high;
    let (s, t) = (x as f32 * (2. / long as f32), (y % high) as f32 * (0.14 / high as f32));
    let seed = 100 + 10 * lane as u32;
    let own = |k: i32| rnd(k, lane as i32, 7);
    // How far this place was from the middle of the trunk, which was neither straight nor round.
    let sway = 0.03 * (rough(s * 1.1, 0.5, seed) - 0.5) + 0.004 * (rough(s * 5., t * 20., seed + 1) - 0.5);
    let deep = 0.012 + 0.1 * own(1) + (s - 1.) * 0.05 * (own(2) - 0.5) + 0.05 * (rough(s * 0.9, 9.5, seed) - 0.5);
    let side = t - 0.19 * own(3) + 0.025 + sway;
    let r = sqr(side * side + deep * deep) / 0.0052 + 0.5 * rough(s * 4., t * 70., seed + 2);
    let year = flo(r);
    let part = r - year;
    // Late in a year the wood is dense and dark. Its pores are open early on.
    let late = step(0.25, 0.9, part) * (1. - step(0.93, 1., part)) * (0.45 + 0.55 * rnd(year as i32, lane as i32, 8));
    let fibre = 0.6 * rough(s * 14., t * 1500., seed + 3) + 0.4 * rough(s * 50., t * 700., seed + 4);
    let pore = step(0.6, 0.8, rough(s * 90., t * 1300., seed + 5)) * (1. - 0.75 * late);
    let cloud = rough(s * 2.2, t * 24., seed + 6);
    let fleck = step(0.8, 0.95, rough(s * 34., t * 160., seed + 7)) * (1. - late);
    let dark = sat(0.12 + 0.42 * late + 0.34 * (fibre - 0.4) + 0.42 * pore + 0.3 * (cloud - 0.5) - 0.14 * fleck);
    let colour = |light: f32, deep: f32| sqr(lerp(light, deep, dark));
    [colour(0.56, 0.20), colour(0.37, 0.105), colour(0.215, 0.045), sat(0.86 - 0.62 * pore - 0.2 * late + 0.14 * (fibre - 0.5))]
}

/// Paint rolled onto plaster, half a metre of it: its height.
fn plaster(x: f32, y: f32) -> f32 {
    let n = |cells: i32, seed: u32| noise(fract(x) * cells as f32, fract(y) * cells as f32, cells, cells, seed);
    let bumps = n(90, 31);
    0.5 * n(7, 30) + 0.34 * bumps * bumps + 0.16 * n(170, 32) + 0.5 * n(24, 33)
}

/// A plain weave, `side` texels of it: how thick the cloth is, and how bright its threads are.
fn weave(x: usize, y: usize, side: usize) -> [f32; 2] {
    const THREADS: usize = 64;
    let thread = side / THREADS;
    let (i, j) = ((x / thread) as i32, (y / thread) as i32);
    let mid = |k: usize| ((k % thread) as f32 + 0.5) / thread as f32 * 2. - 1.;
    let (a, b) = (mid(x), mid(y));
    let over = (i + j) & 1 == 0;
    // Each thread is thicker in some places than in others.
    let slub = |along: usize, k: i32, seed: u32| noise(along as f32 * (12.5 / side as f32), k as f32 + 0.5, 12, THREADS as i32, seed);
    let (up, across) = (slub(y, i, 41), slub(x, j, 42));
    let round = |a: f32| sqr(mx(0., 1. - a * a));
    let bulge = |b: f32| 0.55 + 0.45 * (1. - b * b);
    let (warp, weft) = (round(a) * bulge(b) * (0.7 + 0.5 * up), round(b) * bulge(a) * (0.7 + 0.5 * across));
    let thick = 0.5 * (round(a) * (0.6 + 0.7 * up) + round(b) * (0.6 + 0.7 * across));
    [sat(thick), sat(if over { warp } else { weft })]
}

fn byte(x: f32) -> u8 {
    (sat(x) * 255. + 0.5) as u8
}

/// Row `y` of the boards, as long as `row`. The fibres are too fine for a texture smaller than
/// WOOD_LONG, whose texels are means of its.
pub(super) fn boards(y: usize, row: &mut [[u8; 4]]) {
    let n = (WOOD_LONG / row.len()).max(1);
    let long = n * row.len();
    for (x, texel) in row.iter_mut().enumerate() {
        let mut sum = [0.; 4];
        for i in 0..n * n {
            let part = oak(n * x + i % n, n * y + i / n, long);
            for (s, p) in sum.iter_mut().zip(part) {
                *s += p;
            }
        }
        *texel = sum.map(|s| byte(s / (n * n) as f32));
    }
}

/// Row `y` of the tile, as long as `row`: the slopes of the plaster around 128, then the weave.
pub(super) fn tile(y: usize, row: &mut [[u8; 4]]) {
    let side = row.len();
    let n = side as f32;
    for (x, texel) in row.iter_mut().enumerate() {
        let (u, v) = (x as f32 / n, y as f32 / n);
        let here = plaster(u, v);
        let [dx, dy] = [plaster(u + 1. / n, v) - here, plaster(u, v + 1. / n) - here].map(|d| byte(0.5 + d * 3. * (n / TILE)));
        let [thick, bright] = weave(x, y, side).map(byte);
        *texel = [dx, dy, thick, bright];
    }
}
