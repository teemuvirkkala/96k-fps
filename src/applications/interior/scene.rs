//! What the interior page has: a room of 4 by 5 metres, 2.6 metres tall, with one window
//! behind two red curtains, and a dining table under the only lamp, with a glass star on it (star.rs). In metres with Z up.
//! The mesh, the collision and the traced light all come from what stands here.
use super::collision::Solid;
use super::layout::*;
use super::math::{cs, flo, sn, Vec3, PI};

/// The room, from low to high corner.
pub(super) const ROOM: [Vec3; 2] = [[-2., -2.5, 0.], [2., 2.5, 2.6]];
/// The window's opening, 2 by 1.8 metres and half a metre from the floor, through the wall
/// at the room's far end to the outside.
pub(super) const WINDOW: [Vec3; 2] = [[-1., 2.5, 0.5], [1., 2.8, 2.3]];
/// Where its three panes are: a single one in the outer sashes, then the two of the insulated glass in the inner
/// ones, from the outside in.
pub(super) const PANES: [f32; 3] = [2.745, 2.644, 2.624];

/// Where the player's feet start and which way they look, and how fast they walk: indoors.
pub(super) const SPAWN: Vec3 = [-1.2, -0.95, 0.];
pub(super) const SPAWN_YAW: f32 = 0.34;
pub(super) const SPAWN_PITCH: f32 = -0.1;
pub(super) const PACE: f32 = 2.2;
/// How far the camera sees.
pub(super) const FAR: f32 = 20.;

const TABLE: u8 = MAT_TABLE as u8;
const TABLE_UP: u8 = MAT_TABLE_UP as u8;
const TABLE_ACROSS: u8 = MAT_TABLE_ACROSS as u8;
const TRIM: u8 = MAT_TRIM as u8;
const BRASS: u8 = MAT_BRASS as u8;
const SPACER: u8 = MAT_SPACER as u8;

/// How much light each material sends back on average, by its number. The shader's textures
/// average to the same. The curtains' is what one side sends back.
pub(super) const ALBEDO: [Vec3; 12] = [
    [0.83, 0.82, 0.79],
    [0.86, 0.86, 0.84],
    [0.40, 0.25, 0.135],
    [0.15, 0.072, 0.034],
    [0.15, 0.072, 0.034],
    [0.15, 0.072, 0.034],
    [0.80, 0.80, 0.78],
    [0.25, 0.012, 0.014],
    [0.45, 0.33, 0.16],
    [0.82, 0.80, 0.74],
    [0.; 3],
    [0.03; 3],
];
/// What the cloth passes on to its other side, scattered, and what goes straight between
/// its threads.
pub(super) const THROUGH: Vec3 = [0.062, 0.0024, 0.0028];
pub(super) const STRAIGHT: Vec3 = [0.03, 0.004, 0.004];

/// A box with rounded edges.
pub(super) struct Block {
    pub(super) lo: Vec3,
    pub(super) hi: Vec3,
    pub(super) mat: u8,
    pub(super) round: f32,
    /// Metres between two of its points of light.
    pub(super) grain: f32,
}

const fn block(lo: Vec3, hi: Vec3, mat: u8, round: f32, grain: f32) -> Block {
    Block { lo, hi, mat, round, grain }
}

pub(super) const TOP: f32 = 0.75; // of the table
const LEG: f32 = 0.715; // under its top
const PAINT: f32 = 0.003;

/// The table comes first, then what is at the window, then what is too thin to throw light
/// back or cast a shadow: the rays leave that out.
pub(super) const TABLE_BLOCKS: usize = 9;
pub(super) const TRACED: usize = TABLE_BLOCKS + 22;
pub(super) const BLOCKS: [Block; TRACED + 15] = [
    block([-0.45, -0.9, LEG], [0.45, 0.9, TOP], TABLE, 0.006, 0.02),
    block([-0.41, -0.86, 0.], [-0.345, -0.795, LEG], TABLE_UP, 0.005, 0.025),
    block([0.345, -0.86, 0.], [0.41, -0.795, LEG], TABLE_UP, 0.005, 0.025),
    block([-0.41, 0.795, 0.], [-0.345, 0.86, LEG], TABLE_UP, 0.005, 0.025),
    block([0.345, 0.795, 0.], [0.41, 0.86, LEG], TABLE_UP, 0.005, 0.025),
    block([-0.4, -0.795, 0.625], [-0.378, 0.795, LEG], TABLE, 0.002, 0.04),
    block([0.378, -0.795, 0.625], [0.4, 0.795, LEG], TABLE, 0.002, 0.04),
    block([-0.345, -0.85, 0.625], [0.345, -0.828, LEG], TABLE_ACROSS, 0.002, 0.04),
    block([-0.345, 0.828, 0.625], [0.345, 0.85, LEG], TABLE_ACROSS, 0.002, 0.04),
    // The window's board and frame, and its two inner sashes.
    block([-1.06, 2.452, 0.465], [1.06, 2.499, 0.502], TRIM, 0.006, 0.025),
    block([-1., 2.62, 0.5], [-0.95, 2.78, 2.3], TRIM, PAINT, 0.025),
    block([0.95, 2.62, 0.5], [1., 2.78, 2.3], TRIM, PAINT, 0.025),
    block([-0.95, 2.62, 0.5], [0.95, 2.78, 0.55], TRIM, PAINT, 0.025),
    block([-0.95, 2.62, 2.25], [0.95, 2.78, 2.3], TRIM, PAINT, 0.025),
    block([-0.02, 2.63, 0.55], [0.02, 2.77, 2.25], TRIM, PAINT, 0.025),
    block([-0.946, 2.6, 0.554], [-0.886, 2.67, 2.246], TRIM, PAINT, 0.025),
    block([-0.064, 2.6, 0.554], [-0.003, 2.67, 2.246], TRIM, PAINT, 0.025),
    block([-0.9, 2.602, 0.554], [-0.05, 2.67, 0.624], TRIM, PAINT, 0.025),
    block([-0.9, 2.602, 2.186], [-0.05, 2.67, 2.246], TRIM, PAINT, 0.025),
    block([0.003, 2.6, 0.554], [0.064, 2.67, 2.246], TRIM, PAINT, 0.025),
    block([0.886, 2.6, 0.554], [0.946, 2.67, 2.246], TRIM, PAINT, 0.025),
    block([0.05, 2.602, 0.554], [0.9, 2.67, 0.624], TRIM, PAINT, 0.025),
    block([0.05, 2.602, 2.186], [0.9, 2.67, 2.246], TRIM, PAINT, 0.025),
    // The two outer sashes, a little slimmer. The last of them is the last of the window's.
    block([-0.946, 2.715, 0.554], [-0.894, 2.765, 2.246], TRIM, PAINT, 0.04),
    block([-0.056, 2.715, 0.554], [-0.003, 2.765, 2.246], TRIM, PAINT, 0.04),
    block([-0.9, 2.717, 0.554], [-0.05, 2.765, 0.616], TRIM, PAINT, 0.04),
    block([-0.9, 2.717, 2.194], [-0.05, 2.765, 2.246], TRIM, PAINT, 0.04),
    block([0.003, 2.715, 0.554], [0.056, 2.765, 2.246], TRIM, PAINT, 0.04),
    block([0.894, 2.715, 0.554], [0.946, 2.765, 2.246], TRIM, PAINT, 0.04),
    block([0.05, 2.717, 0.554], [0.9, 2.765, 0.616], TRIM, PAINT, 0.04),
    block([0.05, 2.717, 2.194], [0.9, 2.765, 2.246], TRIM, PAINT, 0.04),
    // The bars that keep the two panes of the insulated glass apart, in the left sash and in the right one.
    block([-0.89, 2.626, 0.62], [-0.879, 2.642, 2.19], SPACER, 0.001, 0.12),
    block([-0.071, 2.626, 0.62], [-0.06, 2.642, 2.19], SPACER, 0.001, 0.12),
    block([-0.88, 2.626, 0.62], [-0.07, 2.642, 0.631], SPACER, 0.001, 0.12),
    block([-0.88, 2.626, 2.179], [-0.07, 2.642, 2.19], SPACER, 0.001, 0.12),
    block([0.06, 2.626, 0.62], [0.071, 2.642, 2.19], SPACER, 0.001, 0.12),
    block([0.879, 2.626, 0.62], [0.89, 2.642, 2.19], SPACER, 0.001, 0.12),
    block([0.07, 2.626, 0.62], [0.88, 2.642, 0.631], SPACER, 0.001, 0.12),
    block([0.07, 2.626, 2.179], [0.88, 2.642, 2.19], SPACER, 0.001, 0.12),
    // Skirting boards, and the handle.
    block([-2., -2.5, 0.], [-1.986, 2.5, 0.08], TRIM, 0.005, 0.03),
    block([1.986, -2.5, 0.], [2., 2.5, 0.08], TRIM, 0.005, 0.03),
    block([-1.986, -2.5, 0.], [1.986, -2.486, 0.08], TRIM, 0.005, 0.03),
    block([-1.986, 2.486, 0.], [1.986, 2.5, 0.08], TRIM, 0.005, 0.03),
    block([0.018, 2.592, 1.27], [0.046, 2.6, 1.35], BRASS, 0.003, 0.03),
    block([0.026, 2.565, 1.3], [0.038, 2.594, 1.312], BRASS, 0.002, 0.03),
    block([0.024, 2.555, 1.2], [0.04, 2.567, 1.318], BRASS, 0.005, 0.03),
];

/// What stops the player: the walls, the table and the curtains.
pub(super) const SOLIDS: [Solid; 6] = [
    [-2.5, -3., 0., -2., 3., 2.6],
    [2., -3., 0., 2.5, 3., 2.6],
    [-2.5, -3., 0., 2.5, -2.5, 2.6],
    [-2.5, 2.44, 0., 2.5, 3., 2.6],
    [-3., -3., -1., 3., 3., 0.],
    [-0.45, -0.9, 0., 0.45, 0.9, TOP],
];

// ---------------------------------------------------------------- the curtains

/// The plane they hang in, how far the folds go from it, and their hem and head.
pub(super) const HANG: f32 = 2.38;
pub(super) const DEEP: f32 = 0.06;
pub(super) const HEM: f32 = 0.015;
pub(super) const HEAD: f32 = 2.405;
/// The left and the right one, from edge to edge. Between them the window is bare.
pub(super) const DRAWN: [[f32; 2]; 2] = [[-1.3, -0.46], [0.36, 1.3]];
/// How many folds each has.
pub(super) const FOLDS: [f32; 2] = [7., 8.];

/// How far the cloth is from its plane, `u` of the way across curtain `which` at height `z`.
fn fold(which: usize, u: f32, z: f32) -> f32 {
    let w = which as f32;
    let low = (HEAD - z) / HEAD; // 0 at the head, 1 at the hem
    let turn = 2. * PI * (u * FOLDS[which] + 0.16 * sn(u * 9. + 2.1 * w) + 0.07 * low * sn(u * 17. + 5. * z + w));
    let size = 0.026 + 0.013 * low + 0.007 * sn(u * 23. + 1.7 * w) * low;
    size * (sn(turn) + 0.24 * sn(2. * turn + 0.9 + w))
}

/// The cloth at (u, v), v from hem to head, and which way its front looks: into the room.
pub(super) fn curtain(which: usize, u: f32, v: f32) -> (Vec3, Vec3) {
    let [x0, x1] = DRAWN[which];
    let z = HEM + (HEAD - HEM) * v;
    const E: f32 = 0.002;
    let wide = x1 - x0;
    let dx = (fold(which, u + E, z) - fold(which, u - E, z)) / (2. * E * wide);
    let dz = (fold(which, u, z + 0.02) - fold(which, u, z - 0.02)) / 0.04;
    ([x0 + wide * u, HANG + fold(which, u, z), z], unit([dx, -1., dz]))
}

/// How far a point is behind the cloth, seen from the room. Only over the curtain itself.
pub(super) fn behind(which: usize, p: Vec3) -> f32 {
    let [x0, x1] = DRAWN[which];
    p[1] - HANG - fold(which, (p[0] - x0) / (x1 - x0), p[2])
}

// ---------------------------------------------------------------- the lamp

/// The dome's middle and radius: it is the upper half of a sphere. And the bulb's.
pub(super) const DOME: Vec3 = [0., 0., 1.63];
pub(super) const DOME_R: f32 = 0.2;
pub(super) const LIGHT: Vec3 = [0., 0., 1.685];
pub(super) const LIGHT_R: f32 = 0.042;
/// How strongly it shines in every direction, against SUN and the sky.
pub(super) const GLOW: Vec3 = [0.40, 0.275, 0.150];

// ---------------------------------------------------------------- outside

/// Towards the sun, and its light behind the glass on what faces it.
pub(super) const SUN_AT: Vec3 = [0.328, 0.8197, 0.4695];
pub(super) const SUN: Vec3 = [25., 22.6, 19.];
/// How wide it is: the radius of its disc a metre away, with some haze around it.
pub(super) const SUN_R: f32 = 0.006;

/// The light from a direction outside: a hazy sky, and the sea below it.
pub(super) fn sky(d: Vec3) -> Vec3 {
    if d[2] < 0. {
        return [1.1, 1.35, 1.4];
    }
    let t = 1. - d[2];
    let t = t * t * t;
    [3.2 + 3.9 * t, 4.2 + 3.1 * t, 5.8 + 1.7 * t]
}

pub(super) fn dot(a: Vec3, b: Vec3) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
pub(super) fn along(o: Vec3, d: Vec3, t: f32) -> Vec3 {
    [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t]
}
pub(super) fn unit(v: Vec3) -> Vec3 {
    let k = 1. / super::math::sqr(dot(v, v));
    v.map(|x| x * k)
}
/// A direction from its turn and its height above the horizon.
pub(super) fn toward(turn: f32, rise: f32) -> Vec3 {
    [cs(turn) * cs(rise), sn(turn) * cs(rise), sn(rise)]
}
pub(super) fn fract(x: f32) -> f32 {
    x - flo(x)
}
