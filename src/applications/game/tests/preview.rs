use super::*;
use crate::materials::*;

#[test]
fn accepts_every_shipped_material() {
    for m in 0..NMAT {
        let program = crate::materials::material_program(m);
        assert_eq!(check_program(program), Ok(()), "layer {m}");
    }
}

#[test]
fn checks_parameters_after_the_registers() {
    let check = |op: &[u8]| check_program(&[&[SHADE, 0], op, &[NORMAL, 0, 12, END]].concat());
    for good in [&[NOISE, 0, 4, 3, 61][..], &[CELLS, 0, 5, 2, 9], &[BRICK, 0, 1, 2, 3, 2, 0, 1], &[DOTS, 7, 128], &[MIX, 7, 7, 7, 7]] {
        assert_eq!(check(good), Ok(()), "{good:?}");
    }
    for (operand, bad) in [
        (1, &[NOISE, 1, 0, 3, 61][..]), (1, &[NOISE, 1, 129, 3, 61]), (2, &[NOISE, 1, 4, 0, 61]), (2, &[NOISE, 1, 4, 9, 61]),
        (1, &[CELLS, 1, 0, 2, 9]), (2, &[CELLS, 1, 5, 3, 9]),
        (1, &[BRICK, 1, 0, 2, 3, 2, 0, 0]), (2, &[BRICK, 1, 2, 0, 3, 2, 0, 0]), (6, &[BRICK, 1, 2, 2, 3, 2, 0, 2]),
        (1, &[DOTS, 1, 0]), (0, &[DOTS, 8, 16]), (2, &[ADD, 0, 0, 8]), (3, &[MIX, 0, 0, 0, 8]), (1, &[TO, 0, 8, 20]), (0, &[WARP, 8, 0, 9]), (1, &[WARP, 0, 8, 9]), (1, &[BLUR, 0, 8, 1]), (2, &[BLUR, 0, 0, 5]), (3, &[RECT, 1, 9, 9, 0, 9, 9]), (4, &[RECT, 1, 9, 9, 9, 0, 9]), (3, &[DISC, 1, 9, 9, 0, 9]), (0, &[SHADE, 8]),
    ] {
        assert_eq!(check(bad), Err((-3, 1, operand)), "{bad:?}");
    }
    assert_eq!(check(&[PARAM_COUNT.len() as u8]), Err((-2, 1, 0)));
    // A warp and its pattern are one row.
    assert_eq!(check(&[WARP, 0, 0, 9, DOTS, 0, 0]), Err((-3, 1, 1)));
    assert_eq!(check_program(&[NOISE, 0, 4, END]), Err((-1, 0, 0)));
    assert_eq!(check_program(&[[SHADE, 0].repeat(256), vec![END]].concat()), Ok(()));
    assert_eq!(check_program(&[[SHADE, 0].repeat(257), vec![END]].concat()), Err((-7, 256, 0)));
}

#[test]
fn refuses_a_malformed_enemy() {
    let ends = [0.; 30].map(f32::to_le_bytes).concat();
    // One part of one hull, whose vertices are counted in it.
    let record = |part: [u8; 7], shapes: usize| [&[0, 1][..], &part, &ends, &[entity::COPY as u8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0].repeat(shapes)].concat();
    let make = |bytes: &[u8]| enemy(&mut State::fresh(), Record(bytes), 0, &mut [[0.; 16]; ROWS]);
    assert_eq!(make(&record([0, 0, 0, 0, 0, 36, 0], 1)), Ok(1));
    let good = record([0, 0, 0, 0, 0, 36, 0], 1);
    for length in [0, 1, 5, 40, good.len() - 1] {
        assert_eq!(make(&good[..length]), Err(-1), "{length} bytes");
    }
    for (part, shapes, status) in [
        ([0, 0, 0, 0, 0, 72, 0], 1, -5), ([0, 0, 0, 1, 0, 36, 0], 1, -5), ([0, 0, 0, 0, 4, 36, 0], 1, -5), ([0; 7], SHAPE_CAPACITY + 1, -6),
    ] {
        assert_eq!(make(&record(part, shapes)), Err(status), "{part:?} {shapes}");
    }
    assert_eq!(make(&[9; 400]), Err(-5));
    assert_eq!(make(&[0, 9]), Err(-5));
}

#[test]
fn refuses_a_malformed_mesh() {
    let block = [mesh::HULL, 2, 0, 9, 0, 9, 0, 0, 9, 0, 9, 9];
    let with = |more: &[i8]| check_mesh(&[&block[..], more].concat());
    assert_eq!(with(&[]), Ok(6));
    assert_eq!(with(&[mesh::SELECT, 63, mesh::INSET, 1]), Ok(30));
    assert_eq!(with(&[mesh::SELECT, 63, mesh::INSET, 1, mesh::EXTRUDE, 1, mesh::EXTRUDE, 1, mesh::EXTRUDE, 1]), Err(-8));
    for bad in [&[mesh::SELECT][..], &[5, 0], &[-1, 0], &block[..11]] {
        assert_eq!(with(bad), Err(-5), "{bad:?}");
    }
    assert_eq!((check_mesh(&[]), check_mesh(&[mesh::SELECT, 1])), (Err(-5), Err(-5)));
    // As a row of an enemy: its length and stream follow it.
    let record = |faces: u8, length: u8| {
        let row = [(entity::MESH + entity::COPY) as u8, 0, 0, 0, 0, faces, 0, 0, 0, 0, 0, 0];
        [&[0, 1, 0, 0, 0, 0, 0, 6 * faces, 0][..], &[0; 120], &row, &[length, 0], &block.map(|b| b as u8)].concat()
    };
    let make = |bytes: &[u8]| enemy(&mut State::fresh(), Record(bytes), 0, &mut [[0.; 16]; ROWS]);
    assert_eq!([make(&record(6, 12)), make(&record(7, 12)), make(&record(6, 13))], [Ok(1), Err(-5), Err(-1)]);
}

#[test]
fn checks_map_records() {
    let bytes = |parts: &[[i16; RECORD_WORDS]]| parts.iter().flatten().flat_map(|w| w.to_le_bytes()).collect::<Vec<_>>();
    // A wall with a doorway: a jamb on each side and a lintel over it.
    let wall = [1, 3, -200, 40, -20, 400, 20, 340, 100, 200, 0, 300, 1, 2, -1, 4, -1];
    let part = Part { turn: 3, arg: [100, 200, 0, 300], ..Part::new(structure::WALL, [-200, 40, -20], [400, 20, 340], [1, 2, -1], structure::SOLID) };
    assert_eq!(record(&mut Record(&bytes(&[wall]))), Ok((part, &[][..])));
    assert_eq!(part.words(), wall);
    assert_eq!(check_map(&bytes(&[wall, wall])), Ok(2 * (24 + 24 + 30)));
    // A box of 24 vertices drawn `copies` more times.
    let tower = |copies| [0, 0, 0, 0, 0, 10, 10, 10, copies, 0, 0, 10, 1, -1, -1, 0, -1];
    let most = (MAX_VERTICES / 24) as i16;
    assert_eq!(check_map(&bytes(&[tower(most - 1)])), Ok(24 * most as usize));
    assert_eq!(check_map(&bytes(&[tower(most)])), Err(-8));
    let mut unknown = wall;
    unknown[0] = 8;
    assert_eq!(check_map(&bytes(&[wall, unknown])), Err(-3));
    assert_eq!(check_map(&[]), Err(-1));
    assert_eq!(check_map(&bytes(&[wall])[1..]), Err(-1));
    // The stream of a mesh follows its record, whatever its number, and the host has counted its faces.
    let stream = [mesh::HULL, 2, 0, 9, 0, 9, 0, 0, 9, 0, 9, 9];
    let sculpted = |faces: i16, length: u8| [bytes(&[[7, 1, 0, 0, 0, 10, 10, 9, 99, -5, -5, 0, faces, -1, -1, 2, -1]]), vec![length, 0], stream.map(|b| b as u8).to_vec()].concat();
    let make = |faces, length| check_map(&[sculpted(faces, length), bytes(&[wall])].concat());
    assert_eq!([make(6, 12), make(7, 12), make(6, 11), make(6, 255)], [Ok(36 + 78), Err(-5), Err(-5), Err(-1)]);
    assert_eq!((check_map(&sculpted(6, 13)), check_map(&sculpted(6, 12)[..34])), (Err(-1), Err(-1)));
}
