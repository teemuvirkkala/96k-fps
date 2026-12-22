//! The player's health and the suit's shield (#273, ADR-0089). Only ticks move
//! them, so a pause stops the shield's wait too. A new game is all zeros, which
//! keeps the static state out of the file.
use crate::clock::TICKS;
use crate::layout::*;

const FULL: u32 = 100;
/// Hit points a pickup restores.
const PICKUP: u32 = 50;
/// Ticks from the last hit taken until the shield is ready.
const WAIT: u32 = 8 * TICKS as u32;
/// Ticks from 0 HP until the level starts again.
const DYING: u32 = 2 * TICKS as u32;

pub(super) struct Health {
    lost: u32, // hit points
    wait: u32, // ticks until the shield is ready
    down: u32, // ticks until the restart, 0 while the player lives
}

impl Health {
    pub(super) const NEW: Health = Health { lost: 0, wait: 0, down: 0 };

    pub(super) fn left(&self) -> u32 {
        FULL - self.lost
    }

    pub(super) fn dead(&self) -> bool {
        self.lost == FULL
    }

    /// The shield's charge, from 0 at a hit to 1 when it is ready.
    pub(super) fn shield(&self) -> f32 {
        1. - self.wait as f32 / WAIT as f32
    }

    /// Progress from 0 HP to the restart, `part` of a tick after the last one.
    pub(super) fn sinking(&self, part: f32) -> f32 {
        if self.dead() { 1. - (self.down as f32 - part) / DYING as f32 } else { 0. }
    }

    /// One tick, before anything can hit: a shield that is ready on this tick
    /// takes this tick's hit. Returns the event, and whether to start again.
    pub(super) fn tick(&mut self) -> (usize, bool) {
        if self.dead() {
            self.down -= 1;
            return (0, self.down == 0);
        }
        let ready = self.wait == 1;
        self.wait = self.wait.saturating_sub(1);
        (if ready { SHIELD_READY } else { 0 }, false)
    }

    /// Take a hit: a ready shield absorbs it whole. Returns the event.
    pub(super) fn hit(&mut self, damage: u32) -> usize {
        if self.dead() {
            return 0;
        }
        let shielded = self.wait == 0;
        self.wait = WAIT;
        if shielded {
            return SHIELD_BROKEN;
        }
        self.lost = self.lost.saturating_add(damage).min(FULL);
        self.down = DYING;
        HEALTH_LOST
    }

    /// Use a pickup. One is left alone at full health.
    pub(super) fn restore(&mut self) -> bool {
        let used = self.lost > 0 && !self.dead();
        if used {
            self.lost = self.lost.saturating_sub(PICKUP);
        }
        used
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wait(h: &mut Health, ticks: u32) -> usize {
        (0..ticks).map(|_| h.tick().0).sum()
    }

    #[test]
    fn a_ready_shield_absorbs_one_hit_of_any_size() {
        for damage in [1, 25, 1000] {
            let mut h = Health::NEW;
            assert_eq!((h.hit(damage), h.left(), h.shield()), (SHIELD_BROKEN, 100, 0.));
            assert_eq!((h.hit(25), h.left()), (HEALTH_LOST, 75));
        }
    }

    #[test]
    fn the_shield_is_ready_on_the_tick_that_ends_the_wait() {
        let after = |ticks| {
            let mut h = Health::NEW;
            h.hit(1);
            let events = wait(&mut h, ticks);
            (events, h.hit(25), h.left())
        };
        assert_eq!(after(WAIT - 1), (0, HEALTH_LOST, 75), "one tick early");
        assert_eq!(after(WAIT), (SHIELD_READY, SHIELD_BROKEN, 100));
        assert_eq!(after(3 * WAIT), (SHIELD_READY, SHIELD_BROKEN, 100), "ready is told once");
    }

    #[test]
    fn a_pickup_restores_fifty_and_leaves_the_shield_alone() {
        let mut h = Health::NEW;
        assert!(!h.restore(), "nothing to restore");
        h.hit(1);
        assert!(!h.restore(), "nor with only the shield gone");
        h.hit(75);
        wait(&mut h, 100);
        let shield = h.shield();
        assert!(h.restore());
        assert_eq!((h.left(), h.shield()), (75, shield));
        assert!(h.restore());
        assert_eq!(h.left(), 100, "never above full");
        assert!(!h.restore());
    }

    #[test]
    fn at_zero_nothing_helps_until_the_restart() {
        let mut h = Health::NEW;
        h.hit(1);
        assert_eq!((h.hit(1000), h.left()), (HEALTH_LOST, 0));
        assert_eq!((h.hit(1), h.restore()), (0, false));
        assert_eq!(h.sinking(0.), 0.);
        for _ in 1..DYING {
            assert_eq!(h.tick(), (0, false));
        }
        assert!(h.sinking(0.) > 0.99 && h.sinking(1.) == 1.);
        assert_eq!(h.tick(), (0, true));
    }
}
