use super::*;

const BOX: Part = Part::new(structure::BOX, [0; 3], [100; 3], [-1; 3], 0);
const BASE: [usize; 2] = [0, 1];

fn kept(parts: &[Part], meshes: &[&[i8]]) -> Vec<usize> {
    let live = Live::of(parts, meshes, &[]);
    (0..LAYERS).filter(|&layer| !live.0[layer].is_empty()).collect()
}

#[test]
fn a_layer_comes_with_its_first_user_and_goes_with_its_last() {
    let pipe = Part::new(structure::PIPE, [0; 3], [20, 300, 20], [3, -1, -1], 0);
    assert_eq!(kept(&[], &[]), BASE);
    assert_eq!(kept(&[BOX], &[]), BASE, "nothing of it is drawn");
    assert_eq!(kept(&[BOX, pipe], &[]), [0, 1, 3]);
    assert_eq!(kept(&[pipe, pipe], &[]), [0, 1, 3]);
    assert_eq!(kept(&[Part { mat: [3, 5, -1], ..pipe }], &[]), [0, 1, 3, 5], "its ends too");
}

#[test]
fn a_material_that_the_shader_draws_with_another_layer_keeps_that() {
    for (m, layers) in [(1, vec![0, 1, 8, 9]), (6, vec![0, 1, 2]), (8, vec![0, 1, 2]), (9, vec![0, 1, 7]), (15, vec![0, 1, 7]), (16, vec![0, 1, 4]), (79, vec![0, 1, 4]), (80, vec![0, 1, 6]), (84, vec![0, 1, 6])] {
        assert_eq!(kept(&[Part { mat: [-1, -1, m], ..BOX }], &[]), layers, "material {m}");
    }
}

#[test]
fn a_mesh_keeps_the_layers_of_its_faces_and_not_the_number_of_them() {
    // Of a record of a mesh, `mat[0]` says how many faces it has.
    let record = Part { kind: structure::MESH, mat: [6, -1, -1], arg: [1, 0, 0, 0], ..BOX };
    let block = [0, 5, -60, 60, -60, 60, 0, -60, 60, -60, 60, 120];
    assert_eq!(kept(&[record], &[&[], &block]), [0, 1, 5]);
}

#[test]
fn an_empty_program_takes_the_place_of_one_that_is_left_out() {
    let sizes = [2, 2, 2, 2, 2, 2, 2, 2, 2, 3];
    let all: Vec<u8> = (1..=9).flat_map(|i| [i, 0]).chain([10, 10, 0]).collect();
    let mut live = Live::of(&[Part { mat: [2; 3], ..BOX }], &[], &[]);
    assert_eq!(live.programs(&all, &sizes), [1, 0, 2, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0]);
    live.keep_all("not certain");
    assert_eq!(live.programs(&all, &sizes), all);
    assert_eq!((&live.0[3][..], &live.0[2][..]), (&["not certain".to_string()][..], &["the level's box".to_string()][..]));
}

#[test]
fn the_shipped_level_draws_every_layer_and_the_core_room_does_not() {
    let live = |folder: &str, id: &str| {
        let mut catalog = super::super::maps::load(folder.as_ref(), folder).unwrap();
        catalog.weapons = super::super::maps::weapon_table(include_str!(concat!(env!("OUT_DIR"), "/weapons.txt")));
        super::super::generate(&catalog.resolve(catalog.map(id).unwrap()).unwrap()).live.0.map(|why| !why.is_empty())
    };
    assert_eq!(live("assets/maps", "level"), [true; LAYERS]);
    assert_eq!(live("assets/core-page/maps", "core"), [true, true, true, false, true, false, false, true, true, true]);
}
