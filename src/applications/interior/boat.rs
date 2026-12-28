//! The rowing boat at the pier. The puzzle's picture has it from the start. Outside the window it lies only once the puzzle
//! is whole, and page.rs lets it come while nobody looks. Two ropes hold it at the pier's piles, so it
//! stays in place and goes up and down with the waves.
use super::charts::vertex;
use super::geometry::Triangles;
use super::layout::*;
use super::math::*;
use super::outside::{cross, timber};
use super::scene::{along, unit};

/// Where its middle is, from the pier's start: to its right, and out along it. And how far its bow turns away from the pier, as a cosine and a sine.
const ACROSS: f32 = -5.7;
const OUT: f32 = 22.5;
const TURN: [f32; 2] = [0.819, -0.574];
/// How far from its middle the water lifts it: at the bow and the stern, and at its sides.
const REACH: [f32; 2] = [1.8, 0.55];

type Sea = [[f32; 4]; SWELLS];

/// A place beside the pier, to its right and out along it, in render axes: X and Z.
fn ashore(x: f32, out: f32) -> [f32; 2] {
    [PIER_X + x * PIER_COS + out * PIER_SIN, PIER_Z + x * PIER_SIN - out * PIER_COS]
}
/// Where the bow points, to the right and towards the house.
fn heading() -> [f32; 2] {
    let ([c, s], [x, z]) = (TURN, [PIER_SIN, -PIER_COS]);
    [c * x - s * z, s * x + c * z]
}

/// How high the sea stands at a place, as `wave` in outside.vert has it. Waves carry the water sideways, so what is there now comes from beside it.
pub(super) fn level(sea: &Sea, [x, z]: [f32; 2]) -> f32 {
    let (mut calm, mut high) = ([x, z], 0.);
    for _ in 0..6 {
        let q = [calm[0] + 11. * sn(calm[1] * 0.011 + 1.), calm[1] + 11. * sn(calm[0] * 0.014 + calm[1] * 0.005)];
        let mut off = [0.; 2];
        high = SEA_LEVEL;
        for [kx, kz, half, phase] in sea {
            let (a, k) = (kx * q[0] + kz * q[1] + phase, half * SEA_SHARP / sqr(kx * kx + kz * kz));
            high += half * sn(a);
            off = [off[0] + k * kx * cs(a), off[1] + k * kz * cs(a)];
        }
        calm = [x - off[0], z - off[1]];
    }
    high
}

/// How it floats on `sea`, for the shaders and in render axes: its middle at the waterline and whether it is there, where its bow points, and its way up.
pub(super) fn float(sea: &Sea, there: bool) -> [f32; BOAT_FLOATS] {
    let ([x, z], [a, b]) = (ashore(ACROSS, OUT), heading());
    let at = |ahead: f32, right: f32| level(sea, [x + a * ahead - b * right, z + b * ahead + a * right]);
    let ([bow, stern], [right, left]) = ([at(REACH[0], 0.), at(-REACH[0], 0.)], [at(0., REACH[1]), at(0., -REACH[1])]);
    let ahead = unit([a, 0.5 * (bow - stern) / REACH[0], b]);
    let beside = unit([-b, 0.5 * (right - left) / REACH[1], a]);
    let up = unit(cross(beside, ahead));
    let there = there as u32 as f32;
    [x, 0.25 * (bow + stern + right + left), z, there, ahead[0], ahead[1], ahead[2], 0., up[0], up[1], up[2], 0.]
}

// ---------------------------------------------------------------- its shape

// In its own metres: X to the right, Y to the bow and Z up from the waterline. `t` goes from the stern to the bow, and `s` from the keel up to the edge.

/// Half its width at the edge, how high that is, and how deep the keel.
fn station(t: f32) -> [f32; 3] {
    let (aft, fore) = (mx(0.45 - t, 0.) / 0.45, mx(t - 0.45, 0.) / 0.55);
    let sharp = fore * fore * (0.55 + 0.45 * fore);
    let up = (t - 0.4) / 0.6;
    [(BOAT_HALF - 0.26 * aft * aft) * (1. - sharp), 0.4 + 0.3 * up * up, -0.2 + 0.1 * aft * aft + 0.28 * sharp * sharp * sharp]
}
/// A place on the hull's right side, `skin` inside of it.
fn hull(t: f32, s: f32, skin: f32) -> Vec3 {
    let [wide, edge, keel] = station(t);
    let turn = 0.5 * PI * s;
    // The bow leans forward.
    let y = BOAT_LONG * (t - 0.5) - 0.3 * (1. - s) * smooth(sat((t - 0.7) / 0.3));
    [mx(wide - skin, 0.) * sn(turn), y, lerp(edge, keel + skin, cs(turn))]
}

const ALONG: usize = BOAT_LIDS;
const ROUND: usize = 8;

pub(super) fn draw(out: &mut impl Triangles) {
    let mirror = |p: Vec3, side: f32| [side * p[0], p[1], p[2]];
    let at = |k: usize| k as f32 / ALONG as f32;
    for side in [-1., 1.] {
        // The planks from outside and from inside.
        for (skin, way, mat) in [(0., 1., MAT_HULL), (0.03, -1., MAT_BARE)] {
            for (i, j) in (0..ALONG * ROUND).map(|k| (k % ALONG, k / ALONG)) {
                out.quad(&[[0, 0], [1, 0], [1, 1], [0, 1]].map(|[a, b]| {
                    let (t, s) = (at(i + a), (j + b) as f32 / ROUND as f32);
                    let go = |dt: f32, ds: f32| along(hull(mn(t + dt, 1.), mn(s + ds, 1.), skin), hull(mx(t - dt, 0.), mx(s - ds, 0.), skin), -1.);
                    let n = cross(go(0.01, 0.), go(0., 0.02)).map(|x| way * x);
                    // At the very bow the two sides meet.
                    let n = if n[0] * n[0] + n[1] * n[1] + n[2] * n[2] < 1e-12 { [way, 0., 0.] } else { unit(n) };
                    vertex(mirror(hull(t, s, skin), side), mirror(n, side), [s, t], mat)
                }));
            }
        }
        // The rail on the edge, over both.
        for i in 0..ALONG {
            let [a, b] = [i, i + 1].map(|k| mirror(along(hull(at(k), 1., 0.012), [0., 0., 0.012], 1.), side));
            timber(a, b, 0.055, 0.04, MAT_BARE, out);
        }
    }
    // The stern's board, from outside and from inside.
    for (y, way, mat) in [(0., -1., MAT_HULL), (0.03, 1., MAT_BARE)] {
        for j in 0..ROUND {
            let [low, high] = [j, j + 1].map(|j| j as f32 / ROUND as f32);
            let corner = |s: f32, side: f32| {
                let [x, a, z] = hull(0., s, 0.);
                vertex([side * x, a + y, z], [0., way, 0.], [s, 0.], mat)
            };
            out.quad(&[corner(low, -1.), corner(low, 1.), corner(high, 1.), corner(high, -1.)]);
        }
    }
    // The keel and the stem, the floor boards, and three seats.
    let deep = |t: f32| along(hull(t, 0., 0.), [0., 0., -0.03], 1.);
    for i in 0..ALONG {
        timber(deep(at(i)), deep(at(i + 1)), 0.05, 0.09, MAT_HULL, out);
    }
    timber(deep(1.), along(hull(1., 1., 0.), [0., 0.01, 0.07], 1.), 0.05, 0.07, MAT_BARE, out);
    for i in 0..4 {
        let x = 0.17 * (i as f32 - 1.5);
        timber([x, -2.2, -0.035], [x, 1.3 - 0.3 * ab(x), -0.035], 0.15, 0.02, MAT_BARE, out);
    }
    for (y, wide) in [(-2.1, 0.55), (-0.75, 0.26), (0.65, 0.26)] {
        let half = station(y / BOAT_LONG + 0.5)[0] - 0.05;
        timber([-half, y, 0.24], [half, y, 0.24], wide, 0.035, MAT_BARE, out);
    }
    // Two oars lie on the seats, their blades at the bow.
    for side in [-1., 1.] {
        let [a, b, c] = [[side * 0.36, -1.7, 0.3], [side * 0.2, 1.05, 0.33], [side * 0.165, 1.65, 0.34]];
        timber(a, b, 0.05, 0.05, MAT_BARE, out);
        timber(b, c, 0.15, 0.025, MAT_BARE, out);
    }
    // The ropes from two piles to its stern and its bow: ribbons that outside.vert hangs up and widens. Each corner has the place at the pile, the one on the
    // boat, how far along it is, and on which side.
    const PARTS: usize = 14;
    for (pile, boat) in [(4., [0.3, -2.4, 0.42]), (5., [0., 2.42, 0.66])] {
        let [x, z] = ashore(-PIER_PILE - 0.2, pile * PIER_BENT);
        for i in 0..PARTS {
            let corner = |k: usize, side: f32| [x, PIER_DECK - 1.5, z, boat[0], boat[1], boat[2], k as f32 / PARTS as f32, side, MAT_ROPE as f32];
            for (k, side) in [(i, -1.), (i, 1.), (i + 1, 1.), (i, -1.), (i + 1, 1.), (i + 1, -1.)] {
                out.vertex(corner(k, side));
            }
        }
    }
    // The lid, just under the edge.
    for i in 0..ALONG {
        let [a, b] = [i, i + 1].map(|k| along(hull(at(k), 1., 0.), [0., 0., -0.02], 1.));
        out.quad(&[a, b, mirror(b, -1.), mirror(a, -1.)].map(|p| vertex(p, [0., 0., 1.], [0.; 2], MAT_BARE)));
    }
}
