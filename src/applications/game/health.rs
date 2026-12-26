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
#[path = "tests/health.rs"]
mod tests;
