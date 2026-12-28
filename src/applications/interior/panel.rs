//! The panel in the right wall that hides the niche. Once it is set free it sinks into the wall and slides aside, and stays there.
//! light.rs has what falls into the niche.
use super::clock::DT;
use super::math::*;
use super::scene::PANEL;

/// The seconds before the panel stirs, in which it sinks into the wall, and in which it slides aside.
const WAIT: f32 = 0.35;
const SINK: f32 = 0.5;
const SLIDE: f32 = 1.9;

pub(super) struct Panel {
    /// The seconds since it was set free, or 0.
    since: f32,
}

impl Panel {
    pub(super) const NEW: Panel = Panel { since: 0. };

    /// One tick, in which it is `free` or not.
    pub(super) fn tick(&mut self, free: bool) {
        if free {
            self.since = mn(self.since + DT, WAIT + SINK + SLIDE);
        }
    }

    /// Whether it is all the way open.
    pub(super) fn open(&self) -> bool {
        self.since >= WAIT + SINK + SLIDE
    }

    /// `part` of the way through a tick: how far it is in the wall and to the side, in metres.
    pub(super) fn state(&self, part: f32) -> [f32; 2] {
        let since = self.since - if self.open() { 0. } else { DT * (1. - part) };
        [PANEL[0] * smooth(sat((since - WAIT) / SINK)), PANEL[1] * smooth(sat((since - WAIT - SINK) / SLIDE))]
    }
}
