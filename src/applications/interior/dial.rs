//! The glass star as a dial: turned on the table it works like that of a safe. Each colour that comes to rest towards the
//! window counts, and the right ones one after the other unlock it for good. story.rs says what that opens, and star.rs has the
//! glass itself.
use super::clock::TICKS;
use super::layout::*;
use super::math::*;

/// The star's points as it is turned to them, a quarter each: green, which starts at the window, blue, red and yellow.
/// Turned to the left as seen from above, the next one gets there. So many in the right order unlock it.
const LONG: usize = 4;
/// What `key` makes of the combination, which is written down nowhere: whoever reads this shall find it out in the room.
const LOCK: u32 = 0x22e2a0ef;
const QUARTER: f32 = 0.5 * PI;
/// How far it turns while the pointer goes half as far as the screen is wide or high, whichever is less, and for a
/// radian that the player would have looked around.
const GEAR: f32 = 4.5;
/// How much of the way to where it should be it goes in each tick: in the hand, and when it falls into place.
const FOLLOW: f32 = 0.25;
const SETTLE: f32 = 0.08;
/// A held star counts as at rest after so many ticks in which it turned by less than STEADY, not farther
/// than NEAR from a point.
const PAUSE: u32 = TICKS as u32 / 2;
const STEADY: f32 = 0.05;
const NEAR: f32 = 0.4;

pub(super) struct Dial {
    /// How far the star should be turned, how far it is and how far it was a tick ago.
    aim: f32,
    turn: f32,
    before: f32,
    /// Where it was held when it last turned, and the ticks since then.
    rest: f32,
    still: u32,
    /// The last points that counted, the newest at the end.
    entered: [usize; LONG],
    /// Whether the right ones ever were.
    pub(super) unlocked: bool,
}

impl Dial {
    pub(super) const NEW: Dial = Dial { aim: 0., turn: 0., before: 0., rest: 0., still: 0, entered: [0; LONG], unlocked: false };

    /// The hand goes to the right: the side of the star that looks at the player goes with it.
    pub(super) fn drag(&mut self, right: f32) {
        self.aim += right * GEAR;
    }

    pub(super) fn take(&mut self) {
        (self.rest, self.still) = (self.aim, 0);
    }

    /// The hand lets go, and the star falls into place with the nearest point at the window.
    pub(super) fn release(&mut self) {
        let quarter = self.quarter();
        self.aim = quarter * QUARTER;
        self.enter(quarter);
    }

    fn quarter(&self) -> f32 {
        flo(self.aim / QUARTER + 0.5)
    }

    fn enter(&mut self, quarter: f32) {
        let point = (quarter as i32).rem_euclid(4) as usize;
        let [_, a, b, c] = self.entered;
        if c == point {
            return;
        }
        self.entered = [a, b, c, point];
        self.unlocked |= key(self.entered) == LOCK;
    }

    pub(super) fn tick(&mut self, held: bool) {
        self.before = self.turn;
        if held {
            self.still += 1;
            if ab(self.aim - self.rest) > STEADY {
                self.take();
            }
            let quarter = self.quarter();
            if self.still == PAUSE && ab(self.aim - quarter * QUARTER) < NEAR {
                self.enter(quarter);
            }
        }
        self.turn = lerp(self.turn, self.aim, if held { FOLLOW } else { SETTLE });
        if ab(self.turn - self.aim) < 1e-3 {
            self.turn = self.aim;
        }
    }

    /// `part` of the way through a tick: the cosine and sine of the star's turn.
    pub(super) fn state(&self, part: f32) -> [f32; 2] {
        let turn = lerp(self.before, self.turn, part);
        let (c, s) = (cs(turn), sn(turn));
        let k = 1. / sqr(c * c + s * s);
        [c * k, s * k]
    }
}

fn key(points: [usize; LONG]) -> u32 {
    points.iter().fold(0x5afed1a1, |key, &point| hash(key.wrapping_add(point as u32)))
}

/// How the star and the panel are before anybody touches them, as ptr(PTR_DIAL) has them.
pub(super) const CLOSED: [f32; DIAL_FLOATS] = [1., 0., 0., 0.];
