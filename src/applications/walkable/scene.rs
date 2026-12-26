//! What the walkable page has: one enclosed room of 10 by 8 metres as structural records
//! (src/modules/environment/structure.rs), in centimetres with Z up.
use super::math::Vec3;
use super::structure::{Part, BEVEL, BOX, FIT, SOLID, STAIRS, WALK, WALL};

// The room's one material, faces left out, and the lamps, which light up.
const M: i8 = 0;
const NO: i8 = -1;
const LAMP: i8 = 1;

const fn part(kind: u8, at: [i32; 3], size: [i32; 3], arg: [i16; 4], mat: [i8; 3], flags: u8) -> Part {
    Part { arg, ..Part::new(kind, at, size, mat, flags) }
}
const fn block(at: [i32; 3], size: [i32; 3], mat: [i8; 3], flags: u8) -> Part {
    part(BOX, at, size, [0; 4], mat, flags)
}

pub(super) const PARTS: [Part; 14] = [
    // Two crates and one on top, a low plinth and a pillar.
    block([-420, -330, 0], [100, 100, 100], [M, NO, M], SOLID | BEVEL | FIT),
    block([-300, -310, 0], [100, 100, 100], [M, NO, M], SOLID | BEVEL | FIT),
    block([-370, -320, 100], [100, 100, 100], [M; 3], SOLID | BEVEL | FIT),
    block([240, -250, 0], [160, 120, 25], [M, NO, M], SOLID),
    block([130, -20, 0], [50, 50, 320], [M, NO, NO], SOLID | BEVEL),
    // Stairs up to a platform along the far wall.
    part(STAIRS, [120, 220, 0], [220, 180, 120], [6, 0, 0, 0], [M, NO, M], WALK),
    block([340, 220, 0], [160, 180, 120], [M, NO, M], SOLID),
    // A wall with a doorway, on the left half.
    part(WALL, [-500, 60, 0], [500, 20, 320], [250, 130, 0, 220], [M; 3], SOLID),
    // The room: two pairs of walls, the floor and the ceiling.
    block([-500, 400, 0], [1000, 20, 320], [M, NO, NO], SOLID),
    block([-500, -420, 0], [1000, 20, 320], [M, NO, NO], SOLID),
    part(BOX, [-520, -400, 0], [20, 800, 320], [1, 1020, 0, 0], [M, NO, NO], SOLID),
    block([-500, -400, -20], [1000, 800, 20], [NO, NO, M], SOLID),
    block([-500, -400, 320], [1000, 800, 20], [NO, M, NO], SOLID),
    // The lamps, over both halves: walkable.frag has their light.
    part(BOX, [-90, -190, 312], [180, 40, 8], [1, 0, 400, 0], [LAMP, LAMP, NO], 0),
];
/// Room for all that the records make. More would stop `init`.
pub(super) const VERTICES: usize = 800;
pub(super) const SOLIDS: usize = 24;
pub(super) const SUPPORTS: usize = 1;

/// Where the player's feet start, in metres. They look along +Y.
pub(super) const SPAWN: Vec3 = [0., -3., 0.];
/// How far the camera sees, in metres.
pub(super) const FAR: f32 = 50.;
