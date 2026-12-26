//! Bodies against walls and floors, without anything that moves by itself.
use super::*;

const WALL: Solid = [2., -5., 0., 3., 5., 3.];
const FLOOR: Support = [-9., -9., 9., 9., 0., 0., 0.];

fn moved(solids: &[Solid], from: Vec3, d: [f32; 2]) -> Vec3 {
    let mut p = from;
    for axis in 0..2 {
        slide(solids, &[FLOOR], &mut p, axis, d[axis]);
    }
    p
}

#[test]
fn a_body_stops_at_its_radius_from_a_wall() {
    assert_eq!(moved(&[WALL], [1.5, 0., 0.], [0.4, 0.]), [2. - PLAYER_RADIUS, 0., 0.]);
    assert_eq!(moved(&[WALL], [3.5, 0., 0.], [-0.4, 0.]), [3. + PLAYER_RADIUS, 0., 0.]);
    // In contact, it stays where it is.
    let p = moved(&[WALL], [2. - PLAYER_RADIUS, 0., 0.], [0.1, 0.]);
    assert_eq!(p, [2. - PLAYER_RADIUS, 0., 0.]);
}

#[test]
fn a_body_slides_along_a_wall() {
    let p = moved(&[WALL], [2. - PLAYER_RADIUS, 0., 0.], [0.1, 0.25]);
    assert_eq!(p, [2. - PLAYER_RADIUS, 0.25, 0.]);
    // Into a corner, both axes stop.
    let side = [-5., 1., 0., 2., 2., 3.];
    let p = moved(&[WALL, side], [1.6, 0.6, 0.], [0.4, 0.4]);
    assert_eq!(p, [2. - PLAYER_RADIUS, 1. - PLAYER_RADIUS, 0.]);
}

#[test]
fn only_what_is_at_the_height_of_the_body_blocks_it() {
    let step = [2., -5., 0., 3., 5., STEP_HEIGHT];
    assert_eq!(moved(&[step], [1.5, 0., 0.], [0.5, 0.])[0], 2.);
    let beam = [2., -5., BODY_HEIGHT, 3., 5., 3.];
    assert_eq!(moved(&[beam], [1.5, 0., 0.], [0.5, 0.])[0], 2.);
    // One step up under a beam that leaves too little room: the move is refused.
    let low = [2., -5., BODY_HEIGHT + 0.01, 3., 5., 3.];
    assert_eq!(moved(&[step, low], [1.5, 0., 0.], [0.4, 0.])[0], 1.5);
}

#[test]
fn a_probe_finds_the_floor_below_and_the_ceiling_above() {
    let (table, roof) = ([-1., -1., 0., 1., 1., 0.8], [-9., -9., 3., 9., 9., 4.]);
    let ramp = [4., -1., 8., 1., 0., 2., 0.];
    let at = |x, reach| probe(&[table, roof], &[FLOOR, ramp], [x, 0., 0.], reach);
    // Nobody fits on the floor where the table stands on it.
    assert_eq!(at(0., 0.4), (0., 0.));
    assert_eq!(at(0., 1.), (0.8, 3.));
    assert_eq!(at(-3., 0.4), (0., 3.));
    assert_eq!(at(6., 1.1).0, 1.);
}

#[test]
fn walls_and_floors_block_a_line_of_sight() {
    let deck = [-9., -9., 9., 9., 2., 2., 0.];
    let sees = |a, b| clear(&[WALL], &[deck], a, b);
    assert!(sees([0., 0., 1.], [2., 0., 1.]), "an end only touches the wall");
    assert!(!sees([0., 0., 1.], [4., 0., 1.]));
    assert!(sees([0., 6., 1.], [4., 6., 1.]));
    assert!(!sees([0., 6., 1.], [0., 6., 3.]), "the deck lies between");
}
