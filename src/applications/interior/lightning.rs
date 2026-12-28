//! Lightning far out at sea: how long until it strikes, how bright it is and where it stands. The light of the room and all that is outside
//! follow that (page.js, outside.frag).
use super::clock::DT;
use super::math::*;
use super::scene::*;

/// The seconds from a wish to its strike.
const LATE: f32 = 20.;
/// The seconds that a strike lasts, and no other begins. It flashes twice in that time: more than three a second can bring on a seizure.
const LASTS: f32 = 1.2;
/// When the second flash comes, and how bright it is against the first.
const AGAIN: f32 = 0.32;
const FAINTER: f32 = 0.7;
/// How many can be on their way. More would not fit into the seconds before the first one.
const MOST: usize = 16;

pub(super) struct Lightning {
    /// How many wishes it has taken in, and the seconds left for each that is on its way, or 0.
    known: u32,
    fuses: [f32; MOST],
    /// The seconds left of the strike on show, or 0.
    left: f32,
    /// How many there were, which gives each a shape of its own.
    strikes: u32,
    /// How far to the right it stands, as the sine of the angle from straight out to sea.
    right: f32,
}

impl Lightning {
    pub(super) const NEW: Lightning = Lightning { known: 0, fuses: [0.; MOST], left: 0., strikes: 0, right: 0. };

    /// One tick, in which there were `wished` wishes so far. It strikes where someone at `eye` sees it through the window, at an X of the panes that is `bare`, if there
    /// is one: no curtain hangs before it. Returns whether anything changed.
    pub(super) fn tick(&mut self, wished: u32, eye: Vec3, bare: impl Fn(f32) -> bool) -> bool {
        while self.known < wished {
            self.known += 1;
            if let Some(fuse) = self.fuses.iter_mut().find(|fuse| **fuse == 0.) {
                *fuse = LATE;
            }
        }
        let before = self.left;
        self.left = mx(self.left - DT, 0.);
        for fuse in self.fuses.iter_mut().filter(|fuse| **fuse > 0.) {
            *fuse = mx(*fuse - DT, 0.);
            if *fuse == 0. && self.left > 0. {
                // It waits for the one before it.
                *fuse = DT;
            } else if *fuse == 0. {
                self.left = LASTS;
                self.strikes += 1;
                // Through one sash and then the other, clear of their frames, and each time through another place of it.
                let places = || (self.strikes..self.strikes + 24).map(|i| (0.13 + 0.7 * fra(i as f32 * 0.618)) * if i % 2 == 0 { 1. } else { -1. });
                let place = places().find(|&x| bare(x)).or(places().next()).unwrap_or(0.);
                let [x, y] = [place - eye[0], PANES[0] - eye[1]];
                self.right = x / sqr(x * x + y * y);
            }
        }
        before != self.left
    }

    /// How bright it is, from 0 to 1, how far to the right it stands, and which one it is.
    pub(super) fn state(&self) -> [f32; 3] {
        // Each flash is there at once and fades as 1 / (1 + x)^4.
        let fades = |since: f32, slow: f32| if since < 0. { 0. } else { let k = 1. / (1. + since / slow); k * k * k * k };
        let since = LASTS - self.left;
        let level = mx(fades(since, 0.3), FAINTER * fades(since - AGAIN, 0.5)) * smooth(sat(self.left / 0.4));
        [level, self.right, self.strikes as f32]
    }
}
