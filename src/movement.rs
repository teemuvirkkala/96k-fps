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
mod tests {
    use super::*;

    const FLOOR: Support = [-40., -40., 40., 40., 0., 0., 0.];
    // The recommended surface model: a 3 m ramp rising north from Z=0 to 4 m
    // over 12 m, a landing slab at 4 m (underside 3.8), a catwalk crossing
    // over a lower route along X at Y=20, and 20 smoothed steps of 20 by 60 cm
    // climbing east from the floor to the landing.
    const RAMP: Support = [0., 0., 3., 12., 0., 4., 1.];
    const STAIRS: Support = [-12., 12., 0., 15., 0., 4., 0.];
    pub(super) const FIXTURES: [Support; 3] = [FLOOR, RAMP, STAIRS];
    const SOLIDS: [Solid; 2] = [
        [0., 12., 3.8, 3., 15., 4.],  // landing
        [0., 15., 3.8, 3., 30., 4.],  // catwalk over the lower route
    ];

    fn player(x: f32, y: f32, z: f32) -> Player {
        Player { pos: [x, y, z], vz: 0., airborne: false, yaw: 0., pitch: 0. }
    }

    // Walk at `speed` m/s along `dir` for `seconds` in 0.1 s frames.
    fn walk(p: &mut Player, solids: &[Solid], supports: &[Support], dir: [f32; 2], speed: f32, seconds: f32) {
        for _ in 0..(seconds * 10.) as usize {
            p.walk(solids, supports, [dir[0] * speed * 0.1, dir[1] * speed * 0.1], 0.1);
        }
    }

    fn near(a: f32, b: f32) -> bool {
        ab(a - b) < 1e-3
    }

    #[test]
    fn render_transform_round_trips_points_and_boxes() {
        assert_eq!(to_render([1., 2., 3.]), [1., 3., -2.]);
        // A render box from y 0..1 at z 4..6 lies at gameplay Y -6..-4 and Z 0..1.
        assert_eq!(solid(-1., 0., 4., 1., 1., 6.), [-1., -6., 0., 1., -4., 1.]);
        assert_eq!(player(2., -10., 4.).eye(), [2., 5.65, 10.]);
    }

    #[test]
    fn the_ramp_is_climbed_and_descended_with_interpolated_support() {
        for speed in [4.5, 6.75] {
            let mut p = player(1.5, -2., 0.);
            let supports = [FLOOR, RAMP];
            walk(&mut p, &SOLIDS, &supports, [0., 1.], speed, 8. / speed);
            let y = p.pos[1];
            assert!(y > 4. && near(p.pos[2], y / 3.), "up the slope at {speed}: {:?}", p.pos);
            walk(&mut p, &SOLIDS, &supports, [0., 1.], speed, 2.);
            assert!(near(p.pos[2], 4.) && !p.airborne, "on the landing: {:?}", p.pos);
            walk(&mut p, &SOLIDS, &supports, [0., -1.], speed, 4.);
            assert!(near(p.pos[2], 0.) && !p.airborne && p.pos[1] < 0., "back down: {:?}", p.pos);
        }
    }

    #[test]
    fn halfway_down_the_example_ramp_the_feet_are_at_two_metres() {
        // The ramp from the issue: 400 cm down to 0 over 1200 cm, along -Y.
        let down: Support = [0., 0., 3., 12., 4., 0., 1.];
        assert!(near(probe(&[], &[down], [1.5, 6., 0.], 10.).0, 2.));
    }

    #[test]
    fn smooth_stairs_join_both_landings_in_both_directions() {
        let supports = [FLOOR, RAMP, STAIRS];
        for speed in [4.5, 6.75] {
            let mut p = player(-14., 13.5, 0.);
            walk(&mut p, &SOLIDS, &supports, [1., 0.], speed, 5. / speed);
            assert!(near(p.pos[2], (p.pos[0] + 12.) / 3.), "{:?}", p.pos);
            walk(&mut p, &SOLIDS, &supports, [1., 0.], speed, 10. / speed);
            assert!(near(p.pos[2], 4.) && p.pos[0] > 0. && p.pos[0] < 3., "{:?}", p.pos);
            walk(&mut p, &SOLIDS, &supports, [-1., 0.], speed, 16. / speed);
            assert!(near(p.pos[2], 0.) && p.pos[0] < -12., "{:?}", p.pos);
        }
    }

    #[test]
    fn steps_up_to_the_limit_and_no_higher() {
        let steps: [Solid; 2] = [[2., -5., 0., 3., 5., 0.2], [3., -5., 0., 20., 5., 0.4]];
        let mut p = player(0., 0., 0.);
        walk(&mut p, &steps, &[FLOOR], [1., 0.], 4.5, 2.);
        assert!(near(p.pos[2], 0.4) && p.pos[0] > 4.35, "{:?}", p.pos);
        let wall: [Solid; 1] = [[2., -5., 0., 3., 5., 0.5]];
        let mut p = player(0., 0., 0.);
        walk(&mut p, &wall, &[FLOOR], [1., 0.], 6.75, 2.);
        assert!(near(p.pos[0], 2. - PLAYER_RADIUS) && p.pos[2] == 0., "{:?}", p.pos);
    }

    #[test]
    fn the_bridge_is_walked_over_and_under_without_snapping() {
        let supports = [FLOOR, RAMP];
        // Along the lower route under the catwalk, both ways.
        let mut p = player(-6., 20., 0.);
        walk(&mut p, &SOLIDS, &supports, [1., 0.], 6.75, 2.);
        assert!(p.pos[0] > 6. && p.pos[2] == 0., "{:?}", p.pos);
        walk(&mut p, &SOLIDS, &supports, [-1., 0.], 4.5, 4.);
        assert!(p.pos[0] < -6. && p.pos[2] == 0., "{:?}", p.pos);
        // Along the catwalk above the same point.
        let mut p = player(1.5, 13., 4.);
        walk(&mut p, &SOLIDS, &supports, [0., 1.], 4.5, 2.);
        assert!(near(p.pos[1], 22.) && p.pos[2] == 4. && !p.airborne, "{:?}", p.pos);
    }

    #[test]
    fn walking_off_an_edge_falls_and_lands_without_climbing_back() {
        let supports = [FLOOR, RAMP];
        let mut p = player(1.5, 20., 4.);
        walk(&mut p, &SOLIDS, &supports, [1., 0.], 4.5, 0.5);
        assert!(p.airborne && p.pos[2] < 4., "falling: {:?}", p.pos);
        walk(&mut p, &SOLIDS, &supports, [0., 0.], 0., 1.);
        assert!(!p.airborne && p.pos[2] == 0. && p.vz == 0., "landed: {:?}", p.pos);
        walk(&mut p, &SOLIDS, &supports, [-1., 0.], 4.5, 1.);
        assert!(p.pos[2] == 0. && p.pos[0] < 0., "passes under, stays down: {:?}", p.pos);
    }

    #[test]
    fn the_ramp_is_not_climbed_from_its_high_side() {
        // From the floor beside the high end, the ramp is a ceiling, and where
        // it is too low to pass under it blocks the body.
        let supports = [FLOOR, RAMP];
        let mut p = player(-2., 11., 0.);
        walk(&mut p, &[], &supports, [1., 0.], 4.5, 2.);
        assert!(p.pos[0] > 3. && p.pos[2] == 0., "under the high end: {:?}", p.pos);
        let mut p = player(-2., 3., 0.);
        walk(&mut p, &[], &supports, [1., 0.], 4.5, 2.);
        assert!(p.pos[0] < 0. && p.pos[2] == 0., "blocked by the low underside: {:?}", p.pos);
    }

    #[test]
    fn low_ceilings_block_the_body_and_steps_without_headroom() {
        let beam: [Solid; 1] = [[2., -5., 1.7, 3., 5., 2.]];
        let mut p = player(0., 0., 0.);
        walk(&mut p, &beam, &[FLOOR], [1., 0.], 4.5, 2.);
        assert!(p.pos[0] < 2. - PLAYER_RADIUS + 1e-3, "{:?}", p.pos);
        // A 30 cm step under a beam at 2 m leaves 1.7 m: flat passes, the step does not.
        let tight: [Solid; 2] = [[2., -5., 2., 6., 5., 2.2], [4., -5., 0., 6., 5., 0.3]];
        let mut p = player(0., 0., 0.);
        walk(&mut p, &tight, &[FLOOR], [1., 0.], 4.5, 2.);
        assert!(p.pos[0] > 2. && p.pos[0] <= 4. - PLAYER_RADIUS && p.pos[2] == 0., "{:?}", p.pos);
    }

    #[test]
    fn flat_floors_keep_axis_sliding_along_walls() {
        let wall: [Solid; 1] = [[2., -5., 0., 3., 5., 3.]];
        let mut p = player(0., 0., 0.);
        let d = sqr(0.5);
        walk(&mut p, &wall, &[FLOOR], [d, d], 4.5, 1.);
        assert!(near(p.pos[0], 2. - PLAYER_RADIUS) && p.pos[1] > 3. && p.pos[2] == 0., "{:?}", p.pos);
    }

    #[test]
    fn volumes_check_height() {
        let low = player(0., 0., 0.);
        let high = player(0., 0., 4.);
        let door = ([-1., -1., 0.], [1., 1., 3.7]);
        assert!(low.within(door.0, door.1) && !high.within(door.0, door.1));
    }
}

#[cfg(test)]
mod level {
    use super::*;

    fn walkable(s: &Support) -> bool {
        let a = s[6] as usize;
        ab(s[5] - s[4]) <= SLOPE_LIMIT * (s[a + 2] - s[a]) && s[2] > s[0] && s[3] > s[1]
    }

    #[test]
    fn level_surfaces_respect_the_limits() {
        let s = &mut *unsafe { Box::<crate::State>::new_zeroed().assume_init() };
        s.rebuild();
        let c = &s.collision;
        assert!(c.support[..c.nsupport].iter().all(walkable));
        assert!(tests::FIXTURES.iter().all(walkable));
        // The flat level plays as before: no box is low enough to step onto,
        // and lintels and the shell's headers stay above the body. The
        // terminal map's decks and stairs are checked on foot by the map
        // validator (#155, #156).
        let level = |b: &&Solid| !TERMINAL || b[4] <= -TERMINAL_START + 1e-3;
        for b in c.solid[..c.nsolid].iter().filter(level) {
            assert!((b[2] == 0. && b[5] > STEP_HEIGHT) || b[2] >= BODY_HEIGHT, "{b:?}");
        }
        assert!(c.nsolid <= SOLIDS);
    }

    // The envelope the hand-written room bounds used to enforce (render z is
    // -Y): the corridor width and the two ends of the level, then the
    // terminal map's footprint from its rooms and connectors (#156), whose
    // floors reach 4 m.
    fn inside(p: &[f32; 3]) -> bool {
        let r = PLAYER_RADIUS - 1e-3;
        if TERMINAL && -p[1] < TERMINAL_START {
            let [x0, y0, x1, y1] = TERMINAL_BOUNDS;
            return p[0] >= x0 + r && p[0] <= x1 - r && p[1] >= y0 && p[1] <= y1 - r && (0. ..=4.).contains(&p[2]);
        }
        let z = -p[1];
        // Without the rear corridor the drawn end cap at RZ stops the body; the
        // old bound held it 25 cm short beside the sealed door.
        let rear = if REAR_LENGTH > 0. { RZ + REAR_LENGTH } else { RZ };
        p[0].abs() <= FW - r && z >= BAY_END + r && z <= rear - r && p[2] == 0.
    }

    #[test]
    fn walls_from_level_data_keep_the_player_inside() {
        let s = &mut *unsafe { Box::<crate::State>::new_zeroed().assume_init() };
        // Breach the door so the walk reaches the chain and the terminal.
        s.destroyed = 1 << crate::FIXED_DOOR;
        s.rebuild();
        let open = s.collision.lift;
        let (mut seed, mut far) = (7u32, 0f32);
        for raised in [0., 3.94] {
            // The lift's solid at rest, then raised with the slab.
            let c = &mut s.collision;
            c.solid[c.moving] = [open[0], open[1], open[2] + raised, open[3], open[4], open[5] + raised];
            let mut p = Player { pos: [0., -10., 0.], vz: 0., airborne: false, yaw: 0., pitch: 0. };
            let mut dir = [0., 1.];
            for i in 0..60000 {
                if i % 40 == 0 {
                    // Mostly toward the bay, sometimes sideways or back.
                    seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                    let a = (seed >> 8) as f32 / 16777216. * 6.283;
                    dir = [sn(a), 0.6 + cs(a)];
                }
                p.walk(&c.solid[..c.nsolid], &c.support[..c.nsupport], [dir[0] * 0.3375, dir[1] * 0.3375], 0.05);
                assert!(inside(&p.pos), "escaped at {:?}", p.pos);
                far = mn(far, -p.pos[1]);
            }
            if raised == 0. {
                assert!(far > DOOR_FRONT, "the closed lift stops the walk: {far}");
            }
        }
        // It reaches the terminal, or the far end of the bay without one.
        let goal = if TERMINAL { TERMINAL_START } else { BAY_END + 2. };
        assert!(far < goal, "the walk got only to {far}");
    }
}
