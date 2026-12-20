mod extrusion;
pub(super) use extrusion::Extrusion;
#[allow(unused_imports)]
pub(super) use extrusion::Pipes;

// Sweep an elliptical profile. World strips need the seam endpoint for UVs,
// closed weapon loops wrap the last edge directly to the first point.
pub(super) fn profile(
    rx: f32, ry: f32, start: f32, end: f32, n: i32, seam: bool,
    mut emit: impl FnMut(i32, f32, f32, f32, f32),
) {
    for i in 0..n + seam as i32 {
        let a = start + (end - start) * i as f32 / n as f32;
        let (c, s) = (crate::cs(a), crate::sn(a));
        emit(i, rx * c, ry * s, c, s);
    }
}

use crate::layout::{RING_MAX, RING_STRIDE};
type Ring = [[f32; RING_STRIDE]; RING_MAX];
static mut RING: Ring = [[0.; RING_STRIDE]; RING_MAX];

// Scratch is valid until the next ring call. Never borrow the world mesh.
#[unsafe(no_mangle)]
pub extern "C" fn ring(n: i32, radius: f32) -> *const Ring {
    assert!((3..=RING_MAX as i32).contains(&n));
    // SAFETY: single-threaded non-reentrant wasm. JS copies before reuse.
    let points = unsafe { &mut *(&raw mut RING) };
    profile(radius, radius, 0., crate::PI * 2., n, false, |i, x, y, _, _| {
        points[i as usize] = [x, y];
    });
    points
}

// Wall boxes in centimetres. The low nibble selects one material for all faces.
const BOX: u8 = 0x10;
const END: u8 = 0;
const WIDTH: usize = 6;
const VERTICES: usize = 6 * 6;

struct Recipe(&'static [u8], bool);

#[rustfmt::skip]
const FRAME: Recipe = Recipe::new(&[
    // material, depth, bottom Y, signed center Z, height, half-width
    BOX | 2,  4, 135,           0, 62, 42, // plate
    BOX | 2, 18, 132,           0,  8, 48, // lower rail
    BOX | 2, 18, 192,           0,  8, 48, // upper rail
    BOX | 2, 15, 138, -42i8 as u8, 56,  4, // posts
    BOX | 2, 15, 138,          42, 56,  4,
    END,
]);

impl Recipe {
    // Validate the entire static stream at compile time, before any emission.
    const fn new(bytes: &'static [u8]) -> Self {
        let mut i = 0;
        while i < bytes.len() && bytes[i] != END {
            assert!(bytes.len() - i >= WIDTH);
            let op = bytes[i];
            assert!(op & 0xf0 == BOX);
            let mat = op & 15;
            assert!((mat as usize) < crate::NMAT && mat != 6);
            assert!(bytes[i + 1] > 0 && bytes[i + 4] > 0 && bytes[i + 5] > 0);
            i += WIDTH;
        }
        assert!(i + 1 == bytes.len());
        Self(bytes, false)
    }

    // Trim vertical edges on every box in this recipe, leaving fins alone.
    #[allow(dead_code)]
    const fn bevel(self) -> Self {
        Self(self.0, true)
    }

    const fn vertices(&self) -> usize {
        // Four extra sides and two extra strips per cap.
        self.0.len() / WIDTH * (VERTICES + self.1 as usize * 48)
    }

    fn emit(&self, mut part: impl FnMut(f32, f32, f32, f32, f32, i32)) {
        for b in self.0.chunks_exact(WIDTH) {
            part(
                b[1] as f32 / 100.,
                b[2] as f32 / 100.,
                b[3] as i8 as f32 / 100.,
                b[4] as f32 / 100.,
                b[5] as f32 / 100.,
                (b[0] & 15) as i32,
            );
        }
    }
}

const PANEL: usize = 0;
#[rustfmt::skip]
const PREFABS: &[Recipe] = &[
    FRAME,
    #[cfg(test)]
    FRAME.bevel(),
    #[cfg(test)]
    // Asymmetric pipe bracket with a narrow flange.
    Recipe::new(&[
        BOX | 2, 60, 180,            0, 60,  5,
        BOX | 3, 10, 170, -10i8 as u8, 80, 15,
        END,
    ]),
];
const LIMIT: u8 = 32;

#[derive(Clone, Copy)]
pub(super) struct Placement<const TURN: u8 = 0> {
    id: usize,
    origin: [f32; 3],
    mirror: bool,
    fins: u8,
    count: u8,
    step: [f32; 3],
}

pub(super) const fn panel(side: i8, z: i8, fins: u8) -> Placement {
    assert!(side == 1 || side == -1);
    Placement::new(
        PANEL,
        [side as f32 * crate::RW, 0., z as f32],
        side < 0,
        fins,
    )
}

impl<const TURN: u8> Placement<TURN> {
    pub(super) const fn new(id: usize, origin: [f32; 3], mirror: bool, fins: u8) -> Self {
        assert!(id < PREFABS.len() && TURN < 4);
        assert!(fins <= LIMIT && (id == PANEL || fins == 0));
        Self {
            id,
            origin,
            mirror,
            fins,
            count: 1,
            step: [0.; 3],
        }
    }

    #[allow(dead_code)] // Authoring option exercised by the bracket fixture.
    pub(super) const fn repeat(mut self, count: u8, step: [f32; 3]) -> Self {
        assert!(count <= LIMIT);
        self.count = count;
        self.step = step;
        self
    }

    pub(super) const fn vertices(self) -> usize {
        (PREFABS[self.id].vertices() + self.fins as usize * VERTICES) * self.count as usize
    }

    #[inline(always)]
    pub(super) fn emit(self, state: &mut crate::State) {
        let [x, y, z] = self.origin;
        let [dx, dy, dz] = self.step;
        for i in 0..self.count {
            let i = i as f32;
            emit::<TURN>(
                state,
                self.id,
                x + i * dx,
                y + i * dy,
                z + i * dz,
                self.mirror,
                self.fins as i32,
            );
        }
    }
}

fn emit<const TURN: u8>(
    state: &mut crate::State,
    id: usize,
    x: f32,
    y: f32,
    z: f32,
    mirror: bool,
    fins: i32,
) {
    let flags = if PREFABS[id].1 { crate::world::BV } else { 0 };
    let mut part = |depth: f32, bottom: f32, dz: f32, h: f32, half: f32, mat: i32, flags: i32| {
        // Reflect local X, then rotate around Y. Sort before cuboid so face
        // order, winding, normals and world-space UVs stay canonical.
        let (a, b) = if mirror {
            (-0.02, depth)
        } else {
            (-depth, 0.02)
        };
        let (x0, x1, z0, z1) = match TURN {
            0 => (x + a, x + b, z + dz - half, z + dz + half),
            1 => (x + dz - half, x + dz + half, z - b, z - a),
            2 => (x - b, x - a, z - dz - half, z - dz + half),
            _ => (x - dz - half, x - dz + half, z + a, z + b),
        };
        let y0 = y + bottom;
        state.cuboid(x0, y0, z0, x1, y0 + h, z1, mat, mat, mat, flags);
    };
    PREFABS[id].emit(|a, b, c, d, e, m| part(a, b, c, d, e, m, flags));
    for i in 0..fins {
        let pitch = 0.52 / fins as f32;
        let bottom = 1.4 + (i as f32 + 0.3) * pitch;
        part(0.12, bottom, 0., 0.4 * pitch, 0.39, 3, 0);
    }
}

#[allow(dead_code)]
pub(super) struct Clamps(pub &'static [[i16; 6]], pub i32);

#[allow(dead_code)]
impl Clamps {
    pub(super) const fn vertices(&self) -> usize {
        self.0.len() * VERTICES
    }

    pub(super) fn emit(self, state: &mut crate::State) {
        for &bounds in self.0 {
            let [x, y, z, right, top, end] = bounds.map(|v| v as f32 / 100.);
            let m = self.1;
            state.cuboid(x, y, z, right, top, end, m, m, m, 0);
        }
    }
}

pub(super) const fn check(vertices: usize, available: usize) {
    assert!(vertices <= available);
}

// One preflight for the complete expansion. Keep common arguments constant
// across calls so unused orientations and prefab IDs compile away.
macro_rules! place {
    ($state:expr, $($p:expr),+ $(,)?) => {{
        const COUNT: usize = 0 $(+ $p.vertices())+;
        const { crate::recipe::check(COUNT, crate::MAX_VERTICES - crate::world::OTHER_VERTICES); }
        crate::recipe::check(COUNT, $state.mesh.verts.len() - $state.mesh.nv);
        $(const { $p }.emit($state);)+
    }};
}
pub(super) use place;

#[cfg(test)]
mod tests {
    const BRACKET_ID: usize = PREFABS.len() - 1; // Keep the test fixture last.
    use super::*;

    #[test]
    fn change_width_in_data_only() {
        let decode = |bytes| {
            let mut boxes = Vec::new();
            Recipe::new(bytes).emit(|d, y, z, h, w, m| boxes.push((d, y, z, h, w, m)));
            boxes
        };
        let post = decode(&[0x12, 15, 138, 214, 56, 4, 0]);
        assert_eq!(post, [(0.15, 1.38, -0.42, 0.56, 0.04, 2)]);
        let wider = decode(&[0x12, 15, 138, 214, 56, 6, 0]);
        assert_eq!(wider, [(0.15, 1.38, -0.42, 0.56, 0.06, 2)]);
    }

    #[test]
    fn reject_before_first_box() {
        fn reject(bytes: &'static [u8], capacity: usize) {
            let mut emitted = false;
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                let recipe = Recipe::new(bytes);
                check(recipe.vertices(), capacity);
                recipe.emit(|_, _, _, _, _, _| emitted = true);
            }));
            assert!(result.is_err() && !emitted);
        }
        for end in 0..FRAME.0.len() {
            reject(&FRAME.0[..end], 180);
        }
        reject(&[END, END], 180);
        reject(&[0x22, 1, 0, 0, 1, 1, END], 36); // unknown primitive
        reject(&[0x16, 1, 0, 0, 1, 1, END], 36); // unused layer
        reject(&[0x1a, 1, 0, 0, 1, 1, END], 36); // past last layer
        reject(&[BOX, 0, 0, 0, 1, 1, END], 36);
        reject(&[BOX, 1, 0, 0, 0, 1, END], 36);
        reject(&[BOX, 1, 0, 0, 1, 0, END], 36);
        reject(FRAME.0, 179);
        let mut count = 0;
        FRAME.emit(|_, _, _, _, _, _| count += 1);
        assert_eq!(count, 5);
    }
    #[test]
    fn pipe_and_sleeve_match_direct_mesh() {
        use crate::{PI, cs, sn};
        const PIPE: Extrusion<3, 1> = Extrusion::new([[-125, 90, 15]], [-80, 80], 10, 3);
        const SLEEVE: Extrusion<5, 1> = Extrusion::new([[-125, 90, 15, 15, 3]], [-5, 5], 10, 2);
        let s = &mut *blank();
        PIPE.emit(s, 0.);
        SLEEVE.emit(s, 0.);
        assert_eq!(s.mesh.nv, 180);
        let actual = s.mesh.verts[..180].to_vec();
        s.mesh.nv = 0;
        let (x, y, r) = (-1.25, 0.9, 0.15);
        let outer = r + 0.03;
        for (radius, z, m) in [(r, 0.8, 3), (outer, 0.05, 2)] {
            s.mesh.np = 0;
            s.arc(x, y, radius, radius, PI / 2., PI * 2.5, 10, m, -1.);
            s.sweep(-z, z, 0.);
        }
        let point = |radius: f32, i: usize| {
            let a = PI / 2. + PI * 2. * i as f32 / 10.;
            let px = x + radius * cs(a);
            let py = y + radius * sn(a);
            [px, py, 0.05, 0., 0., 1., px * 0.5, py * 0.5, 2.]
        };
        for i in 0..10 {
            s.quad(&[point(r, i), point(outer, i), point(outer, i + 1), point(r, i + 1)]);
        }
        // Ordered triangles include both seam UVs, winding, normals and material.
        assert_eq!(actual, s.mesh.verts[..s.mesh.nv]);
        for (strip, radius, z) in [(&actual[..60], r, 0.8), (&actual[60..], outer, 0.05)] {
            assert_eq!(strip[0][7], 0.);
            assert!((strip[55][7] - 1.).abs() < 1e-5);
            for v in strip {
                assert!((v[0] - x).abs() <= radius + 1e-5);
                assert!((v[1] - y).abs() <= radius + 1e-5);
                assert_eq!(v[2].abs(), z);
            }
        }
        assert_eq!(s.collision.nsolid, 0);
    }

    #[test]
    fn extrusion_limits_before_writes() {
        use std::panic::{catch_unwind, AssertUnwindSafe};
        assert!(catch_unwind(|| Extrusion::new([[0, 0]], [0, 1], 3, 1)).is_err());
        for (r, z, n, m) in [
            (-1, 1, 3, 1), (0, 1, 3, 1), (1, 0, 3, 1), (1, 1, 2, 1),
            (1, 1, 64, 1), (1, 1, 3, 6), (1, 1, 3, -1),
        ] {
            assert!(catch_unwind(|| Extrusion::new([[0, 0, r]], [0, z], n, m)).is_err());
        }
        for row in [[0, 0, 1, 1, 0], [0, 0, 1, 2, 1]] {
            assert!(catch_unwind(|| Extrusion::new([row], [0, 1], 3, 1)).is_err());
        }
        assert!(catch_unwind(|| Extrusion::new([[0, 0, 1, 1, 1]; 44], [0, 1], 63, 1)).is_err());
        let batch = Extrusion::new([[0, 0, 10, 10, 2]; 43], [-1, 1], 63, 1);
        let s = &mut *blank();
        let start = crate::MAX_VERTICES - batch.vertices();
        s.mesh.nv = start + 1;
        assert!(catch_unwind(AssertUnwindSafe(|| batch.emit(s, 0.))).is_err());
        assert_eq!((s.mesh.nv, s.mesh.np), (start + 1, 0));
        s.mesh.nv = start;
        batch.emit(s, 0.);
        assert_eq!((s.mesh.nv, s.mesh.np), (crate::MAX_VERTICES, 64));
        s.mesh.nv = 0;
        Extrusion::new([[0, 0, 20, 10]], [-1, 1], 3, 1).emit(s, 0.);
        assert_eq!(s.mesh.nv, 18);
    }

    #[test]
    fn bevel_is_scoped_to_the_selected_frame() {
        let s = &mut *blank();
        let frame = Placement::<0>::new(1, [0.; 3], false, 0);
        frame.emit(s);
        assert_eq!(s.mesh.nv, 5 * 84);
        assert_eq!(frame.vertices(), s.mesh.nv);
        assert_eq!(FRAME.vertices(), 180);
        assert!(s.mesh.verts[..s.mesh.nv].iter().any(|v| v[3] != 0. && v[5] != 0.));
    }

    fn blank() -> Box<crate::State> {
        // State contains only numeric fields, booleans and arrays of those.
        // Allocate on the heap because the material maps exceed the test stack.
        unsafe { Box::<crate::State>::new_zeroed().assume_init() }
    }

    #[test]
    fn panel_vertices_match_direct_boxes() {
        let s = &mut *blank();
        place!(s, panel(1, 4, 5), panel(-1, -4, 3));
        assert_eq!(
            (s.mesh.nv, s.collision.nsolid, s.collision.nfeet),
            (648, 0, 0)
        );
        let actual = s.mesh.verts[..648].to_vec();
        s.mesh.nv = 0;
        for (wall, z, fins) in [(1., 4., 5), (-1., -4., 3)] {
            let mut part = |d: f32, y: f32, dz: f32, h: f32, half: f32, mat| {
                let front = wall * (crate::RW - d);
                let back = wall * (crate::RW + 0.02);
                s.cuboid(
                    crate::mn(front, back),
                    y,
                    z + dz - half,
                    crate::mx(front, back),
                    y + h,
                    z + dz + half,
                    mat,
                    mat,
                    mat,
                    0,
                );
            };
            part(0.04, 1.35, 0., 0.62, 0.42, 2);
            for y in [1.32, 1.92] {
                part(0.18, y, 0., 0.08, 0.48, 2);
            }
            for dz in [-0.42, 0.42] {
                part(0.15, 1.38, dz, 0.56, 0.04, 2);
            }
            let pitch = 0.52 / fins as f32;
            for i in 0..fins {
                part(
                    0.12,
                    1.4 + (i as f32 + 0.3) * pitch,
                    0.,
                    0.4 * pitch,
                    0.39,
                    3,
                );
            }
        }
        assert_eq!(actual, s.mesh.verts[..s.mesh.nv]);
    }

    #[test]
    fn rotated_brackets_and_repeat_limits() {
        let s = &mut *blank();
        const BRACKET: Placement<1> = Placement::new(BRACKET_ID, [-2., 1., 3.], true, 0);
        place!(
            s,
            panel(1, 0, 0).repeat(0, [0.; 3]),
            BRACKET.repeat(LIMIT, [-1., 0.5, -2.])
        );
        assert_eq!(s.mesh.nv, LIMIT as usize * 72);
        for i in 0..LIMIT as usize {
            let [x, y, z] = [-2. - i as f32, 1. + i as f32 * 0.5, 3. - i as f32 * 2.];
            let flange = &s.mesh.verts[i * 72 + 36..i * 72 + 72];
            for (axis, lo, hi) in [
                (0, x - 0.1 - 0.15, x - 0.1 + 0.15),
                (1, y + 1.7, y + 1.7 + 0.8),
                (2, z - 0.1, z + 0.02),
            ] {
                assert_eq!(
                    flange.iter().map(|v| v[axis]).fold(f32::INFINITY, f32::min),
                    lo
                );
                assert_eq!(
                    flange
                        .iter()
                        .map(|v| v[axis])
                        .fold(f32::NEG_INFINITY, f32::max),
                    hi
                );
            }
        }
        s.mesh.nv = 0;
        place!(
            s,
            Placement::<2>::new(BRACKET_ID, [0.; 3], false, 0),
            Placement::<3>::new(BRACKET_ID, [0.; 3], false, 0),
            panel(-1, 0, 0)
        );
        assert_eq!(s.mesh.verts[0][0], -0.02);
        assert_eq!(s.mesh.verts[72][0], -0.05);
        assert_eq!(s.mesh.verts[72][2], -0.6);
        assert_eq!(s.mesh.nv, 144 + 180);
        assert_eq!((s.collision.nsolid, s.collision.nfeet), (0, 0));
    }

    #[test]
    fn reject_invalid_placements_before_emission() {
        use std::panic::{AssertUnwindSafe, catch_unwind};
        assert!(catch_unwind(|| Placement::<0>::new(PREFABS.len(), [0.; 3], false, 0)).is_err());
        assert!(catch_unwind(|| Placement::<4>::new(0, [0.; 3], false, 0)).is_err());
        assert!(catch_unwind(|| panel(1, 0, LIMIT + 1)).is_err());
        assert!(catch_unwind(|| panel(1, 0, 0).repeat(LIMIT + 1, [0.; 3])).is_err());
        let large = panel(1, 0, LIMIT).repeat(LIMIT, [0.; 3]);
        assert!(catch_unwind(|| check(large.vertices(), crate::MAX_VERTICES)).is_err());
        let s = &mut *blank();
        s.mesh.nv = crate::MAX_VERTICES - 647;
        assert!(
            catch_unwind(AssertUnwindSafe(|| {
                place!(s, panel(1, 4, 5), panel(-1, -4, 3));
            }))
            .is_err()
        );
        assert_eq!(s.mesh.nv, crate::MAX_VERTICES - 647);
        s.mesh.nv -= 1;
        place!(s, panel(1, 4, 5), panel(-1, -4, 3));
        assert_eq!(s.mesh.nv, crate::MAX_VERTICES);
    }

    #[test]
    fn parameterized_pipes_match_explicit_extrusions() {
        use crate::recipe;
        let s = &mut *blank();
        include!(concat!(env!("OUT_DIR"), "/pipe_fixture.rs"));
        assert_eq!(s.mesh.nv, 7 * 60);
        let actual = s.mesh.verts[..s.mesh.nv].to_vec();
        s.mesh.nv = 0;
        Extrusion::new([[550, 200, 10], [550, 230, 10]], [-900, -780], 10, 3).emit(s, 0.);
        Extrusion::new([[550, 200, 10], [550, 230, 10], [550, 260, 10]], [-600, -200], 10, 2).emit(s, 0.);
        Extrusion::new([[550, 200, 10], [550, 230, 10]], [200, 420], 10, 4).emit(s, 0.);
        assert_eq!(actual, s.mesh.verts[..s.mesh.nv]);
    }

    #[test]
    fn clamps_only_add_render_vertices() {
        use crate::recipe;
        let s = &mut *blank();
        s.rebuild();
        let c = &s.collision;
        let before = (c.nsolid, c.nfeet, c.solid, c.feet, c.contact.to_vec());
        let start = s.mesh.nv;
        let mut first = None;
        for _ in 0..2 {
            s.rebuild();
            include!(concat!(env!("OUT_DIR"), "/detail_fixture.rs"));
            assert_eq!(s.mesh.nv - start, (4 + 4 + 3) * VERTICES);
            let added = &s.mesh.verts[start..s.mesh.nv];
            assert_eq!(added, first.get_or_insert_with(|| added.to_vec()).as_slice());
            let c = &s.collision;
            assert_eq!((c.nsolid, c.nfeet, c.solid, c.feet, c.contact.to_vec()), before);
        }
    }

    #[test]
    fn nested_bay_matches_manual_placements() {
        use crate::recipe;
        let s = &mut *blank();
        s.rebuild();
        let c = &s.collision;
        let before = (c.nsolid, c.nfeet, c.solid, c.feet, c.contact.to_vec());
        let start = s.mesh.nv;
        place!(s,
            Placement::<3>::new(0, [4., 0., 0.8], true, 2),
            Placement::<3>::new(0, [3., 0., 0.8], true, 2),
            Placement::<0>::new(0, [5., 0.5, 1.], true, 2),
            Placement::<3>::new(0, [4., 0., 3.8], true, 2),
            Placement::<3>::new(0, [3., 0., 3.8], true, 2),
            Placement::<0>::new(0, [5., 0.5, 4.], true, 2),
        );
        // Ordered vertex records include positions (hence bounds), normals,
        // UVs and material. Triangle order fixes winding.
        let expected = s.mesh.verts[start..s.mesh.nv].to_vec();
        for _ in 0..2 {
            s.rebuild();
            include!(concat!(env!("OUT_DIR"), "/bay_fixture.rs"));
            assert_eq!(s.mesh.verts[start..s.mesh.nv], expected);
            let c = &s.collision;
            assert_eq!((c.nsolid, c.nfeet, c.solid, c.feet, c.contact.to_vec()), before);
        }
    }

    #[test]
    fn rebuild_restores_world_buffers() {
        let s = &mut *blank();
        let snapshot = |s: &crate::State| {
            let c = &s.collision;
            (
                s.mesh.verts[..s.mesh.nv].to_vec(),
                s.mesh.targets,
                c.solid[..c.nsolid].to_vec(),
                c.feet[..c.nfeet].to_vec(),
                c.contact.to_vec(),
            )
        };
        s.wall_prefabs();
        let placed = s.mesh.nv;
        s.rebuild();
        assert_eq!(s.mesh.nv, crate::world::OTHER_VERTICES + placed);
        let original = snapshot(s);
        s.destroyed = (1 << crate::world::TARGETS) - 1;
        s.rebuild();
        s.destroyed = 0;
        s.rebuild();
        assert_eq!(snapshot(s), original);
    }
}
