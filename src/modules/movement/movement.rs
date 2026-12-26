//! A player who walks, falls and lands. Z is up, in metres, and every position is that of
//! the feet. What stops and carries them comes from src/modules/collision/collision.rs.
use super::clock::DT;
use super::collision::*;
use super::geometry::to_render;
use super::math::{cs, mn, mx, sn, sqr};

/// How fast a player walks, in m/s.
pub(super) const WALK: f32 = 4.5;

pub(super) struct Player {
    /// Feet position, Z-up.
    pub(super) pos: [f32; 3],
    pub(super) vz: f32,
    pub(super) airborne: bool,
    pub(super) yaw: f32,
    pub(super) pitch: f32,
}

impl Player {
    /// Turn the view.
    pub(super) fn turn(&mut self, dyaw: f32, dpitch: f32) {
        self.yaw += dyaw;
        self.pitch = mx(-1.5, mn(1.5, self.pitch - dpitch));
    }

    /// How far one tick goes at `speed` in m/s with what is held: right, left, forward and
    /// back in the low bits of `keys`, and the stick's deflection right and forward.
    pub(super) fn stride(&self, keys: u32, stick: [f32; 2], speed: f32) -> [f32; 2] {
        let held = |bit: u32| ((keys >> bit) & 1) as f32;
        let (strafe, fwd) = (held(0) - held(1) + stick[0], held(2) - held(3) + stick[1]);
        let l = strafe * strafe + fwd * fwd;
        let (sy, cy) = (sn(self.yaw), cs(self.yaw));
        let k = speed * DT / if l > 1. { sqr(l) } else { 1. };
        [(cy * strafe + sy * fwd) * k, (cy * fwd - sy * strafe) * k]
    }

    /// Camera position in render space, shared by the view and projectiles.
    pub(super) fn eye(&self) -> [f32; 3] {
        let [x, y, z] = self.pos;
        to_render([x, y, z + EYE_HEIGHT])
    }

    /// Whether the body overlaps the box from `lo` to `hi` (gameplay) in height
    /// and the feet are inside it horizontally.
    pub(super) fn within(&self, lo: [f32; 3], hi: [f32; 3]) -> bool {
        let p = self.pos;
        p[0] > lo[0] && p[0] < hi[0] && p[1] > lo[1] && p[1] < hi[1]
            && p[2] < hi[2] && p[2] + BODY_HEIGHT > lo[2]
    }

    /// Move by the horizontal displacement `d` over `dt` seconds. Solids
    /// alone confine the body: walls come from the same records as the mesh.
    pub(super) fn walk(&mut self, solids: &[Solid], supports: &[Support], d: [f32; 2], dt: f32) {
        let n = 1 + (sqr(d[0] * d[0] + d[1] * d[1]) / MAX_SUBSTEP) as usize;
        for _ in 0..n {
            for axis in 0..2 {
                slide(solids, supports, &mut self.pos, axis, d[axis] / n as f32);
            }
            // Follow reachable support up steps and down slopes, or start to fall.
            let (floor, _) = probe(solids, supports, self.pos, self.pos[2] + STEP_HEIGHT);
            if !self.airborne && floor >= self.pos[2] - STEP_HEIGHT {
                self.pos[2] = floor;
            } else {
                self.airborne = true;
            }
        }
        if self.airborne {
            // Land on the first surface crossed from above.
            self.vz -= GRAVITY * dt;
            let mut z = self.pos[2] + self.vz * dt;
            let (floor, ceiling) = probe(solids, supports, self.pos, self.pos[2]);
            if self.vz > 0. && z + BODY_HEIGHT > ceiling {
                z = ceiling - BODY_HEIGHT;
                self.vz = 0.;
            }
            if z <= floor {
                z = floor;
                self.vz = 0.;
                self.airborne = false;
            }
            self.pos[2] = z;
        }
    }

}

#[cfg(test)]
#[path = "tests/movement.rs"]
pub(super) mod tests;
