//! Doors that lift. The shaders raise the triangles of their slabs, so a door moves
//! without a rebuild.
use super::clock::DT;
use super::collision::{Solid, PLAYER_RADIUS};
use super::math::{sat, smooth};
use super::movement::Player;

/// How far a door rises. Its triangles (layer 6) move without a rebuild.
pub(super) const LIFT_HEIGHT: f32 = 3.94;

pub(super) struct Door {
    pub(super) lift: f32, // progress from closed at 0 to open at 1
    pub(super) opening: bool,
    pub(super) shadow: f32, // its height in the shadow maps
}

impl Door {
    pub(super) const NEW: Door = Door { lift: 0., opening: false, shadow: 0. };
}

impl Player {
    /// Inside the slab's travel and up to 1 m beside it, up to its lintel.
    pub(super) fn under_door(&self, d: &Solid) -> bool {
        self.within([d[0] - 1., d[1] - PLAYER_RADIUS, d[2]], [d[3] + 1., d[4] + PLAYER_RADIUS, d[5]])
    }

    /// Within 2.4 m of either face and 40 cm of either side.
    pub(super) fn in_reach(&self, d: &Solid) -> bool {
        self.within([d[0] - 0.4, d[1] - 2.4, d[2]], [d[3] + 0.4, d[4] + 2.4, d[5]]) && !self.under_door(d)
    }
}

/// The slab's height in metres at `lift` of its travel.
pub(super) fn raised(lift: f32) -> f32 {
    smooth(lift) * LIFT_HEIGHT
}

impl Door {
    /// How far the slab is raised, in metres.
    pub(super) fn height(&self) -> f32 {
        raised(self.lift)
    }

    pub(super) fn interact(&mut self, player: &Player, door: &Solid) {
        if player.in_reach(door) {
            self.opening = !self.opening;
        }
    }

    /// One tick.
    pub(super) fn advance(&mut self, player: &Player, door: &Solid) {
        if player.under_door(door) {
            self.opening = true;
        }
        self.lift = sat(self.lift + if self.opening { DT * 1.5 } else { -DT * 1.5 });
    }
}
