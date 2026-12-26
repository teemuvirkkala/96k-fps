//! Height-aware player movement. Gameplay is Z-up in metres: X and Y are
//! horizontal and Z is the height of the feet. The renderer and the level
//! builders still use Y-up coordinates, and `to_render` and `solid` are the only
//! conversions between the two: gameplay (x, y, z) is render (x, z, -y).
use crate::*;

include!("limits.rs");

/// A box that blocks the body and supports it on its top:
/// low corner then high corner, `[x0, y0, z0, x1, y1, z1]`.
pub(super) type Solid = [f32; 6];
/// A walkable surface without thickness over the footprint `[x0, y0, x1, y1]`.
/// Its height runs linearly from `z_lo` at the low edge of `axis` (0 for X,
/// 1 for Y) to `z_hi` at the high edge, and stays level beyond them:
/// `[x0, y0, x1, y1, z_lo, z_hi, axis]`. A floor has equal heights, a ramp or
/// smoothed stairs do not. Each surface must have positive extent.
pub(super) type Support = [f32; 7];

/// Gameplay point or direction to the Y-up renderer.
pub(super) fn to_render(p: [f32; 3]) -> [f32; 3] {
    [p[0], p[2], -p[1]]
}

/// A Y-up render box, as passed to `cuboid`, to a gameplay solid.
pub(super) fn solid(x: f32, y: f32, z: f32, X: f32, Y: f32, Z: f32) -> Solid {
    [x, -Z, y, X, -z, Y]
}

fn overlaps(p: &[f32; 3], x0: f32, y0: f32, x1: f32, y1: f32) -> bool {
    const R: f32 = PLAYER_RADIUS;
    p[0] > x0 - R && p[0] < x1 + R && p[1] > y0 - R && p[1] < y1 + R
}

/// Over the footprint at `p`: the highest support at or below `reach`, and the
/// lowest underside above it. Surfaces above `reach` count as ceilings, so a
/// bridge overhead is never chosen as support.
pub(super) fn probe(solids: &[Solid], supports: &[Support], p: [f32; 3], reach: f32) -> (f32, f32) {
    let (mut floor, mut ceiling) = (-1e9, 1e9);
    for s in solids {
        if overlaps(&p, s[0], s[1], s[3], s[4]) {
            if s[5] <= reach {
                floor = mx(floor, s[5]);
            } else {
                ceiling = mn(ceiling, s[2]);
            }
        }
    }
    for s in supports {
        if overlaps(&p, s[0], s[1], s[2], s[3]) {
            let a = s[6] as usize;
            let h = |t: f32| s[4] + (s[5] - s[4]) * sat((t - s[a]) / (s[a + 2] - s[a]));
            let centre = h(p[a]);
            if centre <= reach {
                floor = mx(floor, centre);
            } else {
                ceiling = mn(ceiling, mn(h(p[a] - PLAYER_RADIUS), h(p[a] + PLAYER_RADIUS)));
            }
        }
    }
    (floor, ceiling)
}

pub(super) struct Player {
    /// Feet position, Z-up.
    pub(super) pos: [f32; 3],
    pub(super) vz: f32,
    pub(super) airborne: bool,
    pub(super) yaw: f32,
    pub(super) pitch: f32,
}

impl Player {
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
                self.move_axis(solids, supports, axis, d[axis] / n as f32);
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

    // Resolve one axis against the solids at the body's height, then
    // refuse the move if the body would not fit at the new support.
    fn move_axis(&mut self, solids: &[Solid], supports: &[Support], axis: usize, d: f32) {
        const R: f32 = PLAYER_RADIUS;
        let (old, z) = (self.pos[axis], self.pos[2]);
        self.pos[axis] = old + d;
        for s in solids {
            if overlaps(&self.pos, s[0], s[1], s[3], s[4]) && s[5] > z + STEP_HEIGHT && s[2] < z + BODY_HEIGHT {
                self.pos[axis] = if d > 0. { s[axis] - R } else { s[axis + 3] + R };
            }
        }
        let (floor, ceiling) = probe(solids, supports, self.pos, z + STEP_HEIGHT);
        if ceiling < mx(floor, z) + BODY_HEIGHT {
            self.pos[axis] = old;
        }
    }
}

#[cfg(test)]
#[path = "tests/movement.rs"]
mod tests;

#[cfg(test)]
#[path = "../tests/movement_level.rs"]
mod level;
