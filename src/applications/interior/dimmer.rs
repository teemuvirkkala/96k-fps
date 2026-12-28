//! What comes and goes smoothly when it is wished for: the night, and the lamp's light. One is not the other (story.rs).
use super::clock::DT;
use super::math::*;

/// The seconds it takes, either way.
const TIME: f32 = 0.35;

pub(super) struct Dimmer(f32);

impl Dimmer {
    pub(super) const NEW: Dimmer = Dimmer(0.);

    /// One tick, in which it shall be `on` or not. Returns whether anything changed.
    pub(super) fn tick(&mut self, on: bool) -> bool {
        let before = self.0;
        self.0 = sat(self.0 + if on { DT } else { -DT } / TIME);
        before != self.0
    }

    /// How much of it is there, from 0 to 1.
    pub(super) fn share(&self) -> f32 {
        smooth(self.0)
    }
}
