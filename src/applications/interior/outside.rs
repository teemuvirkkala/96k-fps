//! What is outside the window: the swell of the sea, and a timber pier with lamps
//! along it. The page draws it through the glass (outside.js). The shore is in shore.rs, the clear sky in air.rs, and the
//! clouds are in the page's shaders alone. Nothing outside throws light into the room but `sky` in scene.rs.
use super::charts::{turned, vertex};
use super::geometry::{Triangles, Vertex};
use super::layout::*;
use super::math::{cs, mx, rnd, sn, sqr, Vec3, PI};
use super::scene::{along, dot, unit};

// ---------------------------------------------------------------- the sea

/// A wave: metres from crest to crest, half its height, and where it comes from, as an
/// angle from straight out to sea.
struct Swell {
    long: f32,
    half: f32,
    from: f32,
}
const fn swell(long: f32, half: f32, from: f32) -> Swell {
    Swell { long, half, from }
}

/// The first is the swell itself. The next three fall in and out of step with it, so that the
/// waves pass in groups of low and of high ones. The last four are the wind's own. All
/// of them together are 2.5 m, so no wave is higher than 5 m from trough to crest.
const SEA: [Swell; SWELLS] = [
    swell(66., 1.3, -0.12),
    swell(84., 0.45, 0.3),
    swell(49., 0.27, -0.5),
    swell(35., 0.18, 0.55),
    swell(23., 0.11, -0.7),
    swell(15.5, 0.08, 0.2),
    swell(10.5, 0.06, 0.85),
    swell(7.3, 0.05, -0.3),
];

/// The waves after `seconds`, as outside.glsl reads them: how the phase grows per metre to
/// the right and towards the house, half the height, and the phase.
pub(super) fn sea(seconds: f64, out: &mut [[f32; 4]; SWELLS]) {
    for (i, (wave, row)) in SEA.iter().zip(out).enumerate() {
        let k = 2. * PI / wave.long;
        // In deep water long waves run faster than short ones.
        let turns = (sqr(9.81 * k) / (2. * PI)) as f64 * seconds;
        let phase = (turns - turns as i64 as f64) as f32 * 2. * PI;
        *row = [k * sn(wave.from), k * cs(wave.from), wave.half, i as f32 * 2.4 - phase];
    }
}

// ---------------------------------------------------------------- the pier

/// What stands on the pier, in its own metres: X across it, Y out to sea and Z up from
/// its deck.
struct Ashore<'a, T>(&'a mut T);

impl<T: Triangles> Triangles for Ashore<'_, T> {
    fn vertex(&mut self, v: Vertex) {
        let turn = |x: f32, z: f32| [x * PIER_COS - z * PIER_SIN, x * PIER_SIN + z * PIER_COS];
        let ([x, z], [nx, nz]) = (turn(v[0], v[2]), turn(v[3], v[5]));
        self.0.vertex([PIER_X + x, PIER_DECK + v[1], PIER_Z + z, nx, v[4], nz, v[6], v[7], v[8]]);
    }
}

pub(super) fn cross(a: Vec3, b: Vec3) -> Vec3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// A timber from `a` to `b`, `wide` and `high`, and nowhere rounded.
pub(super) fn timber(a: Vec3, b: Vec3, wide: f32, high: f32, mat: usize, out: &mut impl Triangles) {
    let way = unit(along(b, a, -1.));
    let side = unit(cross(way, if way[2] > 0.9 { [0., 1., 0.] } else { [0., 0., 1.] }));
    let up = cross(side, way);
    let corner = |end: Vec3, i: f32, j: f32| along(along(end, side, i * 0.5 * wide), up, j * 0.5 * high);
    let mut face = |n: Vec3, c: [Vec3; 4]| out.quad(&c.map(|p| vertex(p, n, [0.; 2], mat)));
    // Nobody ever sees a board of the deck from below.
    let sides = if mat == MAT_DECK { 3 } else { 4 };
    for (i, j) in [(1., 0.), (-1., 0.), (0., 1.), (0., -1.)].into_iter().take(sides) {
        // The two edges of the side that looks along i, j.
        let (e, f) = ([i - j, j - i], [i + j, j + i]);
        face(along(side.map(|x| x * i), up, j), [corner(a, e[0], e[1]), corner(b, e[0], e[1]), corner(b, f[0], f[1]), corner(a, f[0], f[1])]);
    }
    for (end, n) in [(a, way.map(|x| -x)), (b, way)] {
        face(n, [corner(end, -1., -1.), corner(end, 1., -1.), corner(end, 1., 1.), corner(end, -1., 1.)]);
    }
}

/// How far piece `i` is from what it was cut or set to, from -1 to 1. `k`: in which way.
fn off(i: usize, k: i32) -> f32 {
    2. * rnd(i as i32, k, 77) - 1.
}

/// A railing from `a` to `b` on the deck: posts two metres apart, two boards and a rail. The posts lean, each its own way, and
/// a board goes from every other post to the next but one. `loose`: the board whose far nails have rusted away.
fn railing(a: Vec3, b: Vec3, seed: usize, loose: usize, out: &mut impl Triangles) {
    let way = along(b, a, -1.);
    let posts = (sqr(dot(way, way)) / 2. + 0.5) as usize;
    // How far post `i` leans, for each metre of its height.
    let lean = |i: usize| {
        let far = if off(seed + i, 1) > 0.8 { 0.055 } else { 0.022 };
        [far * off(seed + i, 2), far * off(seed + i, 3), 1.]
    };
    let foot = |i: usize| along(a, way, i as f32 / posts as f32);
    for i in 0..posts + 1 {
        let wide = 0.1 + 0.008 * off(seed + i, 4);
        timber(along(foot(i), lean(i), -0.3), along(foot(i), lean(i), 1.02 - 0.012 * (1. + off(seed + i, 5))), wide, wide, MAT_PILE, out);
    }
    for (row, (z, wide, high)) in [(0.4, 0.04, 0.12), (0.74, 0.04, 0.12), (1.045, 0.16, 0.05)].into_iter().enumerate() {
        let mut from = 0;
        while from < posts {
            let to = (from + 2 - (from + row + 1) % 2).min(posts);
            let piece = 1000 * (row + 1) + seed + from;
            let slack = if row < 2 { 0.014 } else { 0.004 };
            let down = if piece == 2000 + seed + loose { 0.27 } else { 0. };
            timber(along(foot(from), lean(from), z + slack * off(piece, 6)), along(foot(to), lean(to), z + slack * off(piece, 7) - down), wide, high, MAT_TIMBER, out);
            from = to;
        }
    }
}

/// The boards of the deck from `y` on, as far as `half` to both sides. Each is cut and nailed a little differently, and some have warped.
fn boards(from: usize, to: usize, half: f32, out: &mut impl Triangles) {
    for i in from..to {
        let y = (i as f32 + 0.5) * PIER_BOARD;
        let end = |side: f32, k: i32| {
            let warped = if off(i, k + 2) > 0.86 { 0.02 } else { 0. };
            [side * (half + 0.018 * off(i, k)), y + 0.004 * off(i, k + 1), warped - 0.028 + 0.004 * off(i, k + 3)]
        };
        timber(end(-1., 10), end(1., 20), PIER_BOARD - 0.014 + 0.006 * off(i, 30), 0.045, MAT_DECK, out);
    }
}

const HALF: f32 = PIER_HALF;
const LONG: f32 = PIER_LONG;
/// Half the platform at the end, and where its middle is.
const HEAD: f32 = PIER_HEAD;
const MID: f32 = LONG + HEAD;

pub(super) fn pier(out: &mut impl Triangles) {
    let out = &mut Ashore(out);
    // The deck of the way and of the platform, and what is dark between its boards.
    let last = (LONG / PIER_BOARD + 0.5) as usize;
    boards(0, last, HALF, out);
    boards(last, last + (2. * HEAD / PIER_BOARD + 0.5) as usize, HEAD, out);
    timber([0., 0., -0.07], [0., LONG, -0.07], 2. * HALF - 0.1, 0.04, MAT_DECK, out);
    timber([0., LONG, -0.07], [0., LONG + 2. * HEAD - 0.05, -0.07], 2. * HEAD - 0.1, 0.04, MAT_DECK, out);
    for x in [-HALF + 0.12, -HALF * 0.35, HALF * 0.35, HALF - 0.12] {
        timber([x, 0., -0.25], [x, LONG + 0.4, -0.25], 0.16, 0.3, MAT_TIMBER, out);
    }
    for i in 0..6 {
        let x = (i as f32 * 0.4 - 1.) * (HEAD - 0.12);
        timber([x, LONG + 0.05, -0.25], [x, LONG + 2. * HEAD - 0.05, -0.25], 0.16, 0.3, MAT_TIMBER, out);
    }
    // Piles in pairs, tied and braced. The platform has two rows of three more. They were trees: none is as thick or as straight as the next,
    // and where the waves reach, what grows on them makes them thicker.
    let mut n = 0;
    let mut pile = |x: f32, y: f32, top: f32| {
        n += 1;
        let (r, lean) = (0.18 + 0.022 * off(n, 40), [0.018 * off(n, 41), 0.018 * off(n, 42)]);
        let at = |z: f32, wide: f32| ([x + lean[0] * (z + 0.4), y + lean[1] * (z + 0.4), z], r * wide);
        let grown = 1.12 + 0.07 * off(n, 43);
        turned(&[at(-13., 1.1), at(-6.9 + 0.3 * off(n, 44), grown), at(-5.2, grown + 0.05 * off(n, 45)), at(-3.7 + 0.3 * off(n, 46), 1.), at(top - 0.03, 0.94), at(top, 0.72), at(top, 0.)], 2, 12, MAT_PILE, out);
    };
    let bents = (LONG / PIER_BENT) as usize;
    for i in 1..bents + 1 {
        for x in [-PIER_PILE, PIER_PILE] {
            pile(x, i as f32 * PIER_BENT, -0.4);
        }
    }
    for y in [LONG + 0.5, MID, LONG + 2. * HEAD - 0.5] {
        for x in [-HEAD + 0.5, 0., HEAD - 0.5] {
            // Those at the edge stand out over the deck, for the ropes.
            pile(x, y, if x != 0. && y != MID { 0.75 } else { -0.4 });
        }
    }
    for i in 1..bents + 1 {
        let y = i as f32 * PIER_BENT;
        timber([-HALF - 0.1 - 0.09 * off(i, 50), y, -0.52], [HALF + 0.1 + 0.09 * off(i, 51), y, -0.52], 0.26, 0.26, MAT_TIMBER, out);
        for s in [-1., 1.] {
            timber([-s * PIER_PILE, y + s * 0.2, -0.8], [s * PIER_PILE, y + s * 0.2, -4.2], 0.07, 0.2, MAT_TIMBER, out);
        }
    }
    for y in [LONG + 0.5, MID, LONG + 2. * HEAD - 0.5] {
        timber([-HEAD, y, -0.52], [HEAD, y, -0.52], 0.26, 0.26, MAT_TIMBER, out);
    }
    // Railings along both sides, and around the platform.
    for (side, s) in [-1., 1.].into_iter().enumerate() {
        let (x, w, end) = (s * (HALF - 0.08), s * (HEAD - 0.08), LONG + 2. * HEAD - 0.08);
        railing([x, 0.3, 0.], [x, LONG + 0.08, 0.], 100 * side, 8, out);
        railing([x, LONG + 0.08, 0.], [w, LONG + 0.08, 0.], 100 * side + 50, 99, out);
        railing([w, LONG + 0.08, 0.], [w, end, 0.], 100 * side + 60, 99, out);
    }
    railing([-HEAD + 0.08, LONG + 2. * HEAD - 0.08, 0.], [HEAD - 0.08, LONG + 2. * HEAD - 0.08, 0.], 270, 99, out);
    // Lamps, on one side and then on the other. The wind has pushed them all a little, and one of them more.
    for i in 0..4 {
        let (s, y) = (if i % 2 == 0 { -1. } else { 1. }, 10. + 18. * i as f32);
        let x = s * (HALF - 0.08);
        let lean = [0.012 * off(i, 60), mx(0.03 * off(i, 61), if i == 1 { 0.05 } else { -1. })];
        let at = |dx: f32, z: f32| [x + dx + lean[0] * z, y + lean[1] * z, z];
        turned(&[(at(0., 0.), 0.1), (at(0., 0.03), 0.1), (at(0., 0.04), 0.07), (at(0., 0.9), 0.05), (at(0., 3.5), 0.035)], 2, 10, MAT_IRON, out);
        timber(at(0., 3.47), at(-s * 0.75, 3.6 - 0.05 * (1. + off(i, 62))), 0.04, 0.04, MAT_IRON, out);
        let hang = |z: f32, r: f32| (at(-s * 0.7, z - 0.03 * (1. + off(i, 62))), r);
        turned(&[hang(3.32, 0.2), hang(3.42, 0.16), hang(3.5, 0.05), hang(3.62, 0.03)], 2, 14, MAT_IRON, out);
        turned(&[hang(3.2, 0.), hang(3.23, 0.07), hang(3.33, 0.09)], 2, 10, MAT_LANTERN, out);
    }
}
