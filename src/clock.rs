//! The game's one clock. Every timestamped export moves it to its own time
//! before it acts, so events need no queue and nothing depends on when frames
//! are drawn. World state advances in whole ticks. Weapons read exact times.
//! Whole microseconds keep both the same however long the page has been open.

pub(super) const TICKS: i64 = 120; // per second
/// One tick in seconds, the only step the world takes.
pub(super) const DT: f32 = 1. / TICKS as f32;
const SECOND: i64 = 1_000_000;
/// The longest catch-up after a hitch. The rest never happens, for any system.
const CATCH_UP: i64 = SECOND / 4;

pub(super) struct Clock {
    started: bool, // the first call starts the game at 0
    pub(super) paused: bool,
    page: i64,            // the page's time at the last call
    game: i64,            // the time played
    pub(super) tick: i64, // ticks the world has taken
}

impl Clock {
    /// All zeros, which keeps the static state out of the file.
    pub(super) const NEW: Clock = Clock { started: false, paused: false, page: 0, game: 0, tick: 0 };

    /// Move to `at`, in milliseconds of the page's clock. A frame's timestamp
    /// can be older than an event handled before it; time never runs back.
    pub(super) fn pass(&mut self, at: f64) {
        let at = (at * 1000. + 0.5) as i64;
        if self.started && at <= self.page {
            return;
        }
        if self.started && !self.paused {
            self.game += (at - self.page).min(CATCH_UP);
        }
        self.started = true;
        self.page = at;
    }

    /// Whether the world is behind the clock. Then its next tick is counted.
    pub(super) fn due(&mut self) -> bool {
        let due = (self.tick + 1) * SECOND <= self.game * TICKS;
        self.tick += due as i64;
        due
    }

    /// Start again from 0 at the present tick. What passed since it counts.
    pub(super) fn restart(&mut self) {
        self.game -= self.tick * SECOND / TICKS;
        self.tick = 0;
    }

    /// The time played, in milliseconds.
    pub(super) fn ms(&self) -> f64 {
        self.game as f64 / 1000.
    }

    /// The part of the next tick that has passed, from 0 to 1.
    pub(super) fn part(&self) -> f32 {
        (self.game * TICKS - self.tick * SECOND) as f32 / SECOND as f32
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ticks(c: &mut Clock) -> i64 {
        let mut n = 0;
        while c.due() {
            n += 1;
        }
        n
    }

    #[test]
    fn ticks_depend_on_the_time_not_on_the_calls() {
        for start in [0., 18_000_000.] {
            for step in [1., 7., 16.7, 33.3, 50., 250.] {
                let mut c = Clock::NEW;
                let (mut n, mut at) = (0, 0.);
                while at < 3000. {
                    c.pass(start + at);
                    n += ticks(&mut c);
                    assert!((0. ..1.).contains(&c.part()));
                    at += step;
                }
                c.pass(start + 3000.);
                n += ticks(&mut c);
                assert_eq!((n, c.tick, c.ms(), c.part()), (360, 360, 3000., 0.), "{start} {step}");
            }
        }
    }

    #[test]
    fn pauses_and_hitches_drop_time() {
        let mut c = Clock::NEW;
        c.pass(500.);
        assert_eq!(c.ms(), 0., "the first call starts the clock");
        c.pass(600.);
        c.pass(590.);
        assert_eq!(c.ms(), 100., "an older timestamp changes nothing");
        c.paused = true;
        c.pass(9000.);
        c.paused = false;
        c.pass(9010.);
        assert_eq!(c.ms(), 110.);
        c.pass(10010.);
        assert_eq!(c.ms(), 360.);
        c.pass(10020.);
        assert_eq!(c.ms(), 370., "the rest is not caught up later");
    }
}
