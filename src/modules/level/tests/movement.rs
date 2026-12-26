use super::*;
use crate::math::ab;

const FLOOR: Support = [-40., -40., 40., 40., 0., 0., 0.];
// The recommended surface model: a 3 m ramp rising north from Z=0 to 4 m
// over 12 m, a landing slab at 4 m (underside 3.8), a catwalk crossing
// over a lower route along X at Y=20, and 20 smoothed steps of 20 by 60 cm
// climbing east from the floor to the landing.
const RAMP: Support = [0., 0., 3., 12., 0., 4., 1.];
const STAIRS: Support = [-12., 12., 0., 15., 0., 4., 0.];
pub(crate) const FIXTURES: [Support; 3] = [FLOOR, RAMP, STAIRS];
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
