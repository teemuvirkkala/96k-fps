//! What the interior page has: a room of 4 by 5 metres, 2.6 metres tall, with one window
//! behind two red curtains, and a dining table under the only lamp, with a glass star
//! on it (star.rs) that opens a niche in the right wall (panel.rs), and the lamp's switch on the wall opposite the window (switch.rs). In metres with Z up.
//! The mesh, the collision and the traced light all come from what stands here. How the
//! curtains move is in cloth.rs.
use super::collision::Solid;
use super::layout::*;
use super::math::{cs, flo, sn, Vec3};

/// The room, from low to high corner.
pub(super) const ROOM: [Vec3; 2] = [[-2., -2.5, 0.], [2., 2.5, 2.6]];
/// The window's opening, 2 by 1.8 metres and half a metre from the floor, through the wall
/// at the room's far end to the outside.
pub(super) const WINDOW: [Vec3; 2] = [[-1., 2.5, 0.5], [1., 2.8, 2.3]];
/// The niche in the right wall, behind a panel that looks like the wall until it opens.
pub(super) const NICHE: [Vec3; 2] = [[NICHE_X, NICHE_Y, NICHE_Z], [NICHE_X + NICHE_DEEP, NICHE_Y + NICHE_WIDE, NICHE_Z + NICHE_TALL]];
/// How far the panel sinks into the wall, and how far it then slides towards the window: a little of its edge stays
/// in sight. And how thick it is.
pub(super) const PANEL: [f32; 2] = [0.024, NICHE_WIDE - 0.004];
pub(super) const PANEL_THICK: f32 = 0.02;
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
/// Farther than anything.
pub(super) const NEVER: f32 = 1e9;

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

/// The plate of a switch in the niche.
const fn plate(which: usize) -> Block {
    let [x, y, z] = SECRETS[which];
    block([x, y - PLATE[0], z - PLATE[1]], [NICHE[1][0], y + PLATE[0], z + PLATE[1]], TRIM, 0.003, 0.02)
}

pub(super) const TOP: f32 = 0.75; // of the table
const LEG: f32 = 0.715; // under its top
const PAINT: f32 = 0.003;

/// The table comes first, then what is at the window, then what is too thin to throw light
/// back or cast a shadow: the rays leave that out.
pub(super) const TABLE_BLOCKS: usize = 9;
pub(super) const TRACED: usize = TABLE_BLOCKS + 22;
pub(super) const BLOCKS: [Block; TRACED + 20] = [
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
    // Skirting boards, the window's handle, and the plates of the light switches.
    block([-2., -2.5, 0.], [-1.986, 2.5, 0.08], TRIM, 0.005, 0.03),
    block([1.986, -2.5, 0.], [2., 2.5, 0.08], TRIM, 0.005, 0.03),
    block([-1.986, -2.5, 0.], [1.986, -2.486, 0.08], TRIM, 0.005, 0.03),
    block([-1.986, 2.486, 0.], [1.986, 2.5, 0.08], TRIM, 0.005, 0.03),
    block([0.018, 2.592, 1.27], [0.046, 2.6, 1.35], BRASS, 0.003, 0.03),
    block([0.026, 2.565, 1.3], [0.038, 2.594, 1.312], BRASS, 0.002, 0.03),
    block([0.024, 2.555, 1.2], [0.04, 2.567, 1.318], BRASS, 0.005, 0.03),
    block([SWITCH[0] - PLATE[0], ROOM[0][1], SWITCH[2] - PLATE[1]], [SWITCH[0] + PLATE[0], SWITCH[1], SWITCH[2] + PLATE[1]], TRIM, 0.003, 0.02),
    plate(0),
    plate(1),
    plate(2),
    plate(3),
];

/// What stops the player: the walls, the table and, just before the window, the curtains' plane.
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
/// The left and the right one, from edge to edge, as they hang at first. Between them the
/// window is bare. The outer edges stay where they are.
pub(super) const DRAWN: [[f32; 2]; 2] = [[-1.3, -0.46], [0.36, 1.3]];
/// How many folds each has, and how wide it is without them. Drawn all the way they meet in
/// the middle, each this far from it.
pub(super) const FOLDS: usize = 8;
pub(super) const CLOTH_WIDE: f32 = 1.55;
pub(super) const SEAM: f32 = 0.008;
/// How near the player must be to take hold of one, of the star or of a switch, and to keep it. Both are
/// measured along the floor, or a table's top would be out of reach for whoever stands beside it.
pub(super) const REACH: f32 = 1.;
pub(super) const HOLD: f32 = 1.5;

// ---------------------------------------------------------------- the light switch

/// The middle of its plate's face, on the wall behind the player's start. They face away from the window
/// to use it.
pub(super) const SWITCH: Vec3 = [-1.2, ROOM[0][1] + PLATE_DEEP, 1.15];
/// Half the plate's width and height, and how far beside it a hand still finds the rocker.
pub(super) const PLATE: [f32; 2] = [0.043, 0.062];
pub(super) const BESIDE: f32 = 0.06;
/// The same for the four on the back of the niche, from the left as one looks at them.
pub(super) const SECRETS: [Vec3; 4] = [secret(0), secret(1), secret(2), secret(3)];
const fn secret(which: usize) -> Vec3 {
    [NICHE_X + NICHE_DEEP - PLATE_DEEP, NICHE_Y + NICHE_WIDE * (1. - (which as f32 + 0.5) / 4.), NICHE_Z + 0.5 * NICHE_TALL]
}

// ---------------------------------------------------------------- the lamp

/// The dome's middle and radius: it is the upper half of a sphere. And the bulb's.
pub(super) const DOME: Vec3 = [0., 0., 1.63];
pub(super) const DOME_R: f32 = 0.2;
pub(super) const LIGHT: Vec3 = [0., 0., 1.685];
pub(super) const LIGHT_R: f32 = 0.042;
/// How strongly it shines in every direction. It is on by night only, so nothing compares it with the sun.
pub(super) const GLOW: Vec3 = [0.40, 0.275, 0.150];

// ---------------------------------------------------------------- outside

/// Towards the sun, and its light behind the glass on what faces it.
pub(super) const SUN_AT: Vec3 = [0.328, 0.8197, 0.4695];
pub(super) const SUN: Vec3 = [25., 22.6, 19.];
/// How wide it is: the radius of its disc a metre away, with some haze around it.
pub(super) const SUN_R: f32 = 0.006;

/// The camera's exposure and white balance for each light of the room: by day, by night, when there is only the lamp, and on a day without sun.
pub(super) const EXPOSURE: [Vec3; LIGHTS] = [[6.3, 7.7, 9.9], [30., 40., 68.], [16., 17.6, 19.5]];

/// How bright a flash of lightning is in the room at its brightest, where a grey day is EXPOSURE's 17.6, and how bright a spot of the mirror ball. Both are before the camera.
pub(super) const FLASH: f32 = 26.;
pub(super) const SPOTS: f32 = 11.;

/// What the clouds look like on average, and how much of the sky they cover: straight up, and as much more at the
/// horizon, where one sees their sides. In the light of DAY in air.rs, as `outside` in interior.frag has them.
const CLOUD: Vec3 = [0.95, 0.97, 1.];
const COVER: [f32; 2] = [0.25, 0.3];

/// The light from a direction outside by day, where the sky would be `clear`: the sky with its clouds, and the sea below it.
/// At night the moon gives far too little to see beside the lamp.
pub(super) fn sky(clear: Vec3, d: Vec3) -> Vec3 {
    if d[2] < 0. {
        return [1.1, 1.35, 1.4];
    }
    let cover = COVER[0] + COVER[1] * (1. - d[2]);
    [0, 1, 2].map(|i| (clear[i] + (CLOUD[i] - clear[i]) * cover) * SUN[i] / super::air::DAY[i])
}

/// The same while it rains: a grey pall that is brightest straight up, as the CIE has it, over a grey sea. Its colour is that of
/// GREY in sky.glsl.
pub(super) fn overcast(d: Vec3) -> Vec3 {
    let k = if d[2] < 0. { 0.3 } else { (1. + 2. * d[2]) / 3. };
    [1.42 * k, 1.5 * k, 1.58 * k]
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
