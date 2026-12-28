//! How a camera would take the view: how much light it lets in from the room and from outside, and how far away it is sharp.
//! Both follow what the player looks at, a little late, as an eye does. Nothing but the picture depends on them.
use super::drape::Drape;
use super::math::*;
use super::scene::*;

/// Rays through the picture that tell what it shows, across and up.
const RAYS: [usize; 2] = [9, 5];
/// How much less of the room's light a view of nothing but the outdoors leaves, and how much more of the outdoors one of nothing but the room lets in.
const DARKER: f32 = 0.74;
const BRIGHTER: f32 = 0.35;
/// And how much more under a sky that is all `grey`.
const GREYER: f32 = 0.75;
/// Seconds in which most of a change is done: for the light, and for what is sharp.
const SLOW: f32 = 0.35;
const QUICK: f32 = 0.12;

pub(super) struct Eye {
    /// The exposure of the room and of what is outside, then what is sharp, as 1 over its metres: 0 far off.
    pub(super) lens: [f32; 4],
    /// The seconds of the last look.
    last: f64,
}

/// How far from `o` along `d` the room ends, or its table. `open`: whether one sees into the niche.
fn reach(o: Vec3, d: Vec3, open: bool) -> f32 {
    let [low, high] = [[-ROOM[1][0], -ROOM[1][1], 0.], ROOM[1]];
    // A wall that the ray runs along is never met.
    let end = (0..3).map(|i| if ab(d[i]) < 1e-4 { 1e9 } else { ((if d[i] > 0. { high[i] } else { low[i] }) - o[i]) / d[i] }).fold(1e9, mn);
    let ([lo, hi], [x, y, z]) = (NICHE, along(o, d, end));
    if open && x > lo[0] - 1e-3 && y > lo[1] && y < hi[1] && z > lo[2] && z < hi[2] {
        return (hi[0] - o[0]) / d[0];
    }
    let (table, k) = (&BLOCKS[0].hi, (BLOCKS[0].hi[2] - o[2]) / mn(d[2], -1e-4));
    let [x, y, _] = along(o, d, k);
    if d[2] < 0. && ab(x) < table[0] && ab(y) < table[1] { mn(k, end) } else { end }
}

impl Eye {
    pub(super) const NEW: Eye = Eye { lens: [0.; 4], last: 0. };

    /// Look from `o`, a point of the room, with the view-projection `v`. `night`: its share of the light, in which outdoors is no brighter than the room. `grey`: that of an overcast sky. `open`: whether the niche is.
    pub(super) fn look(&mut self, o: Vec3, v: &[f32], drape: &Drape, [night, grey]: [f32; 2], open: bool, seconds: f64) {
        // The camera's right, up and forward, as outside.vert has them, in the room's axes.
        let row = |i: usize| [v[i], -v[8 + i], v[4 + i]];
        let (right, up, ahead) = (row(0), row(1), row(3));
        let (across, high) = (1. / dot(right, right), 1. / dot(up, up));
        // Whether the ray through a place of the picture leaves through the window, and how far it goes.
        let meets = |x: f32, y: f32| {
            let d = unit(along(along(ahead, right, x * across), up, y * high));
            let [low, top] = WINDOW;
            if d[1] > 1e-3 {
                let [px, _, pz] = along(o, d, (PANES[0] - o[1]) / d[1]);
                let hung = along(o, d, (HANG - o[1]) / d[1]);
                let veiled = o[1] < HANG && (0..2).any(|which| drape.spot(which, hung, 0.).is_some());
                if px > low[0] && px < top[0] && pz > low[2] && pz < top[2] && !veiled {
                    return (true, 1e9);
                }
                if veiled {
                    return (false, (HANG - o[1]) / d[1]);
                }
            }
            (false, reach(o, d, open))
        };
        let (mut bare, mut all) = (0., 0.);
        for i in 0..RAYS[0] * RAYS[1] {
            let [x, y] = [(i % RAYS[0], RAYS[0]), (i / RAYS[0], RAYS[1])].map(|(k, n)| (2 * k + 1) as f32 / n as f32 - 1.);
            // The middle counts most.
            let weight = 1. - 0.35 * (x * x + y * y);
            all += weight;
            bare += if meets(x, y).0 { weight } else { 0. };
        }
        let share = smooth(bare / all) * (1. - night);
        let far = mx(meets(0., 0.).1, 0.35);
        let to = [1. - DARKER * share, (1. + BRIGHTER * (1. - share) * (1. - night)) * (1. + GREYER * grey * (1. - night)), if far > 1e8 { 0. } else { 1. / far }];
        let passed = (seconds - self.last) as f32;
        self.last = seconds;
        // The first look, and one after a pause, starts from there.
        let new = self.lens[0] == 0. || !(0. ..1.).contains(&passed);
        for (i, (at, to)) in self.lens.iter_mut().zip(to).enumerate() {
            let left = 1. / (1. + passed / if i < 2 { SLOW } else { QUICK });
            *at = if new { to } else { lerp(to, *at, left) };
        }
    }
}
