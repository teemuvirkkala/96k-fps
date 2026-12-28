//! The mirror ball in the niche, and its four lamps in the colours of the star. It comes down through the niche's ceiling, and then they shine on it. Its
//! spots on the room are worked out where they land (interior.frag).
use super::charts::{ball, turned};
use super::clock::DT;
use super::geometry::Triangles;
use super::layout::*;
use super::math::*;

/// The seconds in which it comes down, and in which the lamps then light up. It goes the same way.
const LOWER: f32 = 1.8;
const LIGHT: f32 = 0.6;
/// The seconds that it takes to turn once.
const ROUND: f32 = 26.;

pub(super) struct Disco {
    /// How far it is on its way, in seconds, and how far it has turned, from 0 to 1.
    out: f32,
    turn: f32,
}

impl Disco {
    pub(super) const NEW: Disco = Disco { out: 0., turn: 0. };

    /// One tick, in which it shall be `on` or not. Returns whether anything changed.
    pub(super) fn tick(&mut self, on: bool) -> bool {
        let before = self.out;
        self.out = mx(0., mn(LOWER + LIGHT, self.out + if on { DT } else { -DT }));
        let moves = before + self.out > 0.;
        if moves {
            self.turn = fra(self.turn + DT / ROUND);
        }
        moves
    }

    /// How bright its lamps are, from 0 to 1, how far it has turned, and how many metres it is still above its place.
    pub(super) fn state(&self) -> [f32; 3] {
        [smooth(sat((self.out - LOWER) / LIGHT)), self.turn, BALL_UP * (1. - smooth(sat(self.out / LOWER)))]
    }
}

/// The ball at its place, on its rod, the hole in the niche's ceiling that it comes through, and the lamps around that.
pub(super) fn draw(out: &mut impl Triangles) {
    const TOP: f32 = NICHE_Z + NICHE_TALL;
    let up = |z: f32, r: f32| ([BALL_X, BALL_Y, z], r);
    ball([BALL_X, BALL_Y, BALL_Z], BALL_R, MAT_BALL, out);
    turned(&[up(BALL_Z + BALL_R - 0.002, 0.0025), up(TOP + 0.01, 0.0025)], 2, 10, MAT_BALL, out);
    turned(&[up(TOP - 0.0012, 0.), up(TOP - 0.0011, BALL_R + 0.005)], 2, 32, MAT_CABLE, out);
    turned(&[up(TOP - 0.001, BALL_R + 0.004), up(TOP - 0.004, BALL_R + 0.006), up(TOP - 0.004, BALL_R + 0.01), up(TOP, BALL_R + 0.012)], 2, 32, MAT_BRASS, out);
    // Four domes of glass, half of each in the ceiling. interior.frag tells their colours by where they are.
    for (x, y) in [(-1., -1.), (-1., 1.), (1., -1.), (1., 1.)] {
        ball([BALL_X + 0.075 * x, BALL_Y + 0.11 * y, TOP], 0.014, MAT_SPOT, out);
    }
}
