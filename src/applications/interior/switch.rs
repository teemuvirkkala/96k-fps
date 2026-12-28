//! The light switch: a white rocker in a plate. Down is day with the lamp off, up is night with the lamp on. It is
//! flipped as the curtains are drawn: the hand takes hold of it and moves up or down. The niche (panel.rs) has four more like it.
use super::charts::{turned, vertex};
use super::clock::DT;
use super::geometry::Triangles;
use super::layout::*;
use super::math::*;
use super::scene::*;

/// How far the hand moves until the rocker snaps over, on the wall. More than a tap that slips.
const THROW: f32 = 0.05;
/// How far the rocker gives way before that, of its way to the middle.
const GIVE: f32 = 0.6;
/// How far it leans out of the wall, in radians: up has its top pressed in. And how fast it gets there: the share left after a tick.
const LEAN: f32 = 0.12;
const LEFT: f32 = 0.75;
/// The seconds from day to night, and back.
const DUSK: f32 = 0.35;

pub(super) struct Rocker {
    pub(super) up: bool,
    /// Where it is, from -1 for down to 1 for up.
    tilt: f32,
    /// How far the hand has pulled towards the other side, and the height that it pulls from.
    pull: f32,
    from: f32,
}

impl Rocker {
    pub(super) const NEW: Rocker = Rocker { up: false, tilt: 0., pull: 0., from: 0. };
    pub(super) const DOWN: Rocker = Rocker { tilt: -1., ..Self::NEW };

    /// The hand takes hold at height `z`.
    pub(super) fn take(&mut self, z: f32) {
        (self.from, self.pull) = (z, 0.);
    }

    /// The hand is at height `z` now. Past THROW the rocker snaps over, and the way back starts there.
    pub(super) fn lead(&mut self, z: f32) {
        let far = if self.up { self.from - z } else { z - self.from };
        if far >= THROW {
            self.up = !self.up;
        }
        // Pushing it farther the way it already lies does not make the way back longer.
        if far >= THROW || far < 0. {
            self.take(z);
        } else {
            self.pull = far / THROW;
        }
    }

    pub(super) fn let_go(&mut self) {
        self.pull = 0.;
    }

    /// One tick. Returns whether it moved.
    pub(super) fn tick(&mut self) -> bool {
        let (to, before) = (self.side() * (1. - GIVE * self.pull), self.tilt);
        self.tilt = if ab(to - self.tilt) < 1e-3 { to } else { to + (self.tilt - to) * LEFT };
        before != self.tilt
    }

    fn side(&self) -> f32 {
        if self.up { 1. } else { -1. }
    }

    /// For the shader: how far it leans, in radians.
    pub(super) fn lean(&self) -> f32 {
        LEAN * self.tilt
    }
}

pub(super) struct Switch {
    /// Up: the lamp is on, and it is night.
    pub(super) rocker: Rocker,
    /// How far the night has come, from 0 to 1.
    dusk: f32,
}

impl Switch {
    pub(super) const NEW: Switch = Switch { rocker: Rocker::NEW, dusk: 0. };

    /// Down, by day.
    pub(super) fn rest(&mut self) {
        *self = Switch { rocker: Rocker::DOWN, dusk: 0. };
    }

    /// One tick. Returns whether the rocker or the time of day moved.
    pub(super) fn tick(&mut self) -> bool {
        let before = self.dusk;
        self.dusk = sat(self.dusk + self.rocker.side() * DT / DUSK);
        self.rocker.tick() | (before != self.dusk)
    }

    /// The night's share of the light, from 0 to 1.
    pub(super) fn night(&self) -> f32 {
        smooth(self.dusk)
    }

    /// For the shader: the sine and the cosine of the rocker's lean, and where it turns, up and towards the room.
    pub(super) fn lean(&self) -> [f32; 4] {
        [sn(self.rocker.lean()), cs(self.rocker.lean()), SWITCH[2], -SWITCH[1]]
    }
}

/// Where a hand that reaches from `eye` along `d` finds the light switch.
pub(super) fn beside(eye: Vec3, d: Vec3) -> Option<Vec3> {
    let k = (SWITCH[1] - eye[1]) / d[1];
    let p = along(eye, d, k);
    let there = k > 0. && ab(p[0] - SWITCH[0]) < PLATE[0] + BESIDE && ab(p[2] - SWITCH[2]) < PLATE[1] + BESIDE;
    if there { Some(p) } else { None }
}

/// The same for those in the niche, and which of them. The hand has to go in through the opening.
pub(super) fn inside(eye: Vec3, d: Vec3) -> Option<(usize, Vec3)> {
    let at = |x: f32| along(eye, d, (x - eye[0]) / d[0]);
    let ([_, y, z], p) = (at(NICHE_X), at(SECRETS[0][0]));
    let [lo, hi] = NICHE;
    if d[0] <= 0. || y < lo[1] || y > hi[1] || z < lo[2] || z > hi[2] {
        return None;
    }
    let which = SECRETS.iter().position(|s| ab(p[1] - s[1]) < PLATE[0] + 0.02 && ab(p[2] - s[2]) < PLATE[1] + BESIDE)?;
    Some((which, p))
}

/// A rocker as if it did not lean, for interior.vert to tilt, and the gap around it. The plate is a block of
/// scene.rs, and `middle` that of its face. `at`: where the atlas has the light on the wall there, which the rocker takes. `niche`: it looks
/// to the left and not towards the window.
pub(super) fn draw(at: [f32; 2], middle: Vec3, niche: bool, out: &mut impl Triangles) {
    // From right, out of the wall and up to the room's axes.
    let way = |[a, o, b]: Vec3| if niche { [-o, a, b] } else { [a, o, b] };
    let place = |p: Vec3| along(middle, way(p), 1.);
    // Its face with a chamfer around it, and its sides.
    let (w, h, c, deep) = (0.027, 0.046, 0.003, 0.011);
    let mut face = |n: Vec3, p: [Vec3; 4]| out.quad(&p.map(|p| vertex(place(p), way(unit(n)), at, MAT_ROCKER)));
    face([0., 1., 0.], [[w - c, deep, c - h], [c - w, deep, c - h], [c - w, deep, h - c], [w - c, deep, h - c]]);
    for s in [-1., 1.] {
        let turn = |p: [Vec3; 4]| if s > 0. { p } else { [p[1], p[0], p[3], p[2]] };
        face([s, 1., 0.], turn([[s * w, deep - c, c - h], [s * (w - c), deep, c - h], [s * (w - c), deep, h - c], [s * w, deep - c, h - c]]));
        face([0., 1., s], turn([[c - w, deep, s * (h - c)], [w - c, deep, s * (h - c)], [w - c, deep - c, s * h], [c - w, deep - c, s * h]]));
        face([s, 0., 0.], turn([[s * w, -0.01, c - h], [s * w, deep - c, c - h], [s * w, deep - c, h - c], [s * w, -0.01, h - c]]));
        face([0., 0., s], turn([[c - w, deep - c, s * h], [w - c, deep - c, s * h], [w - c, -0.01, s * h], [c - w, -0.01, s * h]]));
    }
    // Its four corners: the chamfer's, and the side below it.
    for (s, t) in [(1., 1.), (1., -1.), (-1., 1.), (-1., -1.)] {
        let turn = |p: [Vec3; 4]| if s * t > 0. { p } else { [p[1], p[0], p[3], p[2]] };
        let [flat, side, end] = [[w - c, deep, h - c], [w, deep - c, h - c], [w - c, deep - c, h]].map(|[a, o, b]| [s * a, o, t * b]);
        let low = |p: Vec3| [p[0], -0.01, p[2]];
        face([s, 1., t], turn([side, flat, end, end]));
        face([s, 0., t], turn([low(side), side, end, low(end)]));
    }
    // The gap around it.
    let (w, h) = (w + 0.0022, h + 0.0022);
    out.quad(&[[w, -h], [-w, -h], [-w, h], [w, h]].map(|[a, b]| vertex(place([a, 0.0004, b]), way([0., 1., 0.]), [0.; 2], MAT_CABLE)));
    // A brass inlay near the top: a rocker without a place in the atlas is brass.
    let mut inlay = [(deep - 0.001, 0.0042), (deep + 0.0004, 0.004), (deep + 0.0006, 0.)].map(|(o, r)| (place([0., o, 0.031]), r));
    if niche {
        // It has to follow its axis upwards.
        inlay.reverse();
    }
    turned(&inlay, !niche as usize, 16, MAT_ROCKER, out);
}
