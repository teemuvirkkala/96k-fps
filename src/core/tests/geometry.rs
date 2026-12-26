use super::*;

/// The page's own list of triangles.
struct List(Vec<Vertex>);
impl Triangles for List {
    fn vertex(&mut self, v: Vertex) {
        self.0.push(v);
    }
}

// Sizes and corners that a float holds exactly.
const LO: [f32; 3] = [-1., 0.5, 2.];
const HI: [f32; 3] = [3., 2., 4.];
const SIDE: i32 = 5;
const BOTTOM: i32 = 6;
const TOP: i32 = 7;
const CHAMFER: i32 = 6 << 4;

fn cuboid([side, bottom, top]: [i32; 3], flags: i32) -> Vec<Vertex> {
    let mut list = List(Vec::new());
    list.cuboid(LO[0], LO[1], LO[2], HI[0], HI[1], HI[2], side, bottom, top, flags);
    list.0
}

/// The faces of a box without a chamfer: the axis each looks along, whether at its high
/// end, and its two triangles.
fn faces(solid: &[Vertex]) -> Vec<(usize, bool, &[Vertex])> {
    let look = |c: &[Vertex]| (0..3).find(|&a| c[0][3 + a] != 0.).unwrap();
    solid.chunks(6).map(|c| (look(c), c[0][3 + look(c)] > 0., c)).collect()
}

#[test]
fn a_box_without_a_chamfer_has_six_whole_faces() {
    let solid = cuboid([SIDE, BOTTOM, TOP], 0);
    assert_eq!(solid.len(), 36);
    let mut seen = Vec::new();
    for (a, high, face) in faces(&solid) {
        seen.push((a, high));
        let mut normal = [0.; 3];
        normal[a] = if high { 1. } else { -1. };
        let (u, v) = ((a + 1) % 3, (a + 2) % 3);
        for p in face {
            assert_eq!(p[3..6], normal);
            assert_eq!(p[a], if high { HI[a] } else { LO[a] }, "on the bounds");
            assert_eq!(p[8] as i32, if a != 1 { SIDE } else if high { TOP } else { BOTTOM });
            // The material repeats every 2 m of the world, upright on the sides.
            assert_eq!(p[6..8], [p[if a == 0 { 2 } else { 0 }] / 2., p[if a == 1 { 2 } else { 1 }] / 2.]);
        }
        // Each triangle is half of the face and turns the way of its normal.
        for t in face.chunks(3) {
            let d = |i: usize, k: usize| t[i][k] - t[0][k];
            let area = (d(1, u) * d(2, v) - d(1, v) * d(2, u)) * normal[a];
            assert_eq!(area, (HI[u] - LO[u]) * (HI[v] - LO[v]));
        }
        for corner in [[LO[u], LO[v]], [HI[u], LO[v]], [HI[u], HI[v]], [LO[u], HI[v]]] {
            assert!(face.iter().any(|p| [p[u], p[v]] == corner), "no corner {corner:?}");
        }
    }
    seen.sort();
    assert_eq!(seen, [(0, false), (0, true), (1, false), (1, true), (2, false), (2, true)]);
}

#[test]
fn a_negative_material_leaves_out_its_faces_and_no_others() {
    let all = [SIDE, BOTTOM, TOP];
    for flags in [0, CHAMFER] {
        let whole = cuboid(all, flags);
        for left_out in 0..3 {
            let mut materials = all;
            materials[left_out] = -1;
            let rest: Vec<Vertex> = whole.iter().copied().filter(|v| v[8] as i32 != all[left_out]).collect();
            assert!(!rest.is_empty() && rest.len() < whole.len());
            assert_eq!(cuboid(materials, flags), rest, "without material {left_out}, flags {flags}");
        }
        assert_eq!(cuboid([-1; 3], flags), [[0.; VERTEX_STRIDE]; 0]);
    }
}

#[test]
fn fit_lays_one_tile_on_each_face_and_moves_nothing() {
    let shape = |solid: &[Vertex]| solid.iter().map(|v| (v[..6].to_vec(), v[8])).collect::<Vec<_>>();
    let materials = [SIDE, BOTTOM, TOP];
    let fitted = cuboid(materials, FIT);
    assert_eq!(shape(&fitted), shape(&cuboid(materials, 0)));
    for (a, high, face) in faces(&fitted) {
        for corner in [[0., 0.], [1., 0.], [1., 1.], [0., 1.]] {
            assert!(face.iter().any(|p| p[6..8] == corner), "axis {a}, high {high}: no {corner:?}");
        }
        assert!(face.iter().all(|p| p[6..8].iter().all(|&t| t == 0. || t == 1.)));
    }
    // A chamfer cuts the corners off, and the tile stays where it was.
    let cut = cuboid(materials, FIT | CHAMFER);
    assert_eq!(shape(&cut), shape(&cuboid(materials, CHAMFER)));
    for v in cut.iter().filter(|v| v[8] as i32 != SIDE) {
        assert_eq!(v[6..8], [(v[0] - LO[0]) / 4., (v[2] - LO[2]) / 2.]);
    }
}

#[test]
fn a_vertex_is_its_position_normal_uv_and_material_in_this_order() {
    // The order in which uploadMesh in render.js reads them (test/render.test.mjs).
    for (flags, uv) in [(0, 0.5), (FIT, 1.)] {
        let mut list = List(Vec::new());
        list.cuboid(0., 0., 0., 1., 1., 1., 7, 7, 7, flags);
        assert_eq!(list.0.len(), 36);
        let corner: Vec<_> = list.0.iter().filter(|v| v[..6] == [1., 1., 1., 1., 0., 0.]).collect();
        assert!(!corner.is_empty());
        for v in corner {
            assert_eq!(*v, [1., 1., 1., 1., 0., 0., uv, uv, 7.], "flags {flags}");
        }
    }
}

#[test]
fn a_chamfered_box_has_its_faces_in_order_and_wound_towards_their_normals() {
    const D: f32 = 0.70710677;
    let solid = cuboid([SIDE, BOTTOM, TOP], CHAMFER);
    let (side, bottom, top) = (SIDE as f32, BOTTOM as f32, TOP as f32);
    let mut order = vec![([-1., 0., 0.], side), ([1., 0., 0.], side)];
    order.extend([([0., -1., 0.], bottom); 3]);
    order.extend([([0., 1., 0.], top); 3]);
    order.extend([([0., 0., -1.], side), ([0., 0., 1.], side)]);
    order.extend([[-D, 0., -D], [D, 0., -D], [-D, 0., D], [D, 0., D]].map(|n| (n, side)));
    assert_eq!(solid.len(), order.len() * 6);
    for (face, (normal, material)) in solid.chunks(6).zip(order) {
        assert!(face.iter().all(|v| v[3..6] == normal && v[8] == material), "{normal:?}: {face:?}");
        for t in face.chunks(3) {
            let d = |i: usize, k: usize| t[i][k] - t[0][k];
            let turn: f32 = (0..3)
                .map(|j| (j + 1) % 3)
                .zip([2, 0, 1])
                .zip(normal)
                .map(|((a, b), n)| (d(1, a) * d(2, b) - d(1, b) * d(2, a)) * n)
                .sum();
            assert!(turn > 0., "{normal:?} turns the wrong way: {t:?}");
        }
    }
}

/// FNV-1a over the bits of every value, in order.
fn digest(solid: &[Vertex]) -> u64 {
    solid.iter().flatten().flat_map(|f| f.to_bits().to_le_bytes()).fold(0xcbf29ce484222325, |h, b| {
        (h ^ u64::from(b)).wrapping_mul(0x100000001b3)
    })
}

#[test]
fn every_bit_of_a_box_stays_as_it_was() {
    // Taken before the vertices were packed in one place (#384). A box is 4 by 2 m from above.
    // Change these only together with GOLDEN in test/build.test.mjs.
    let golden = [
        (0, 36, 0x6bc3f020987094c5),
        (FIT, 36, 0x4681671ac95c2845),
        (CHAMFER, 84, 0x4a69bd6ed28a5351),
        (FIT | CHAMFER, 84, 0x8821ab72635aa741),
    ];
    let found = golden.map(|(flags, ..)| {
        let solid = cuboid([SIDE, BOTTOM, TOP], flags);
        (flags, solid.len(), digest(&solid))
    });
    assert_eq!(found, golden, "{found:#x?}");
}
