//! Rain: how far the sky has closed, how hard it falls and how wet everything outside is. The picture and the light follow these
//! three numbers (outside.frag, light.rs), and so do the drops on the window (glass.rs).
use super::clock::DT;
use super::math::*;

/// The seconds in which the sky closes, and in which it clears up again.
const CLOSE: f32 = 6.;
/// How far it has to be closed before the first drops fall.
const FIRST: f32 = 0.35;
/// The seconds that rain takes to soak everything, and that everything takes to dry.
const SOAK: f32 = 9.;
const DRY: f32 = 60.;

pub(super) struct Weather {
    closed: f32,
    wet: f32,
}

impl Weather {
    pub(super) const NEW: Weather = Weather { closed: 0., wet: 0. };

    /// One tick, in which it shall `rain` or not. Returns whether anything changed.
    pub(super) fn tick(&mut self, rain: bool) -> bool {
        let before = (self.closed, self.wet);
        self.closed = sat(self.closed + if rain { DT } else { -DT } / CLOSE);
        let falls = self.falls();
        self.wet = sat(self.wet + if falls > 0. { falls * DT / SOAK } else { -DT / DRY });
        before != (self.closed, self.wet)
    }

    /// The overcast sky's share of the day, from 0 to 1.
    pub(super) fn grey(&self) -> f32 {
        smooth(self.closed)
    }

    /// How hard it rains, from 0 to 1.
    pub(super) fn falls(&self) -> f32 {
        smooth(sat((self.closed - FIRST) / (1. - FIRST)))
    }

    pub(super) fn wet(&self) -> f32 {
        smooth(self.wet)
    }
}
