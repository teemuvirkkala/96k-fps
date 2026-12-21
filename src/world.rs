use crate::*;

#[inline(never)]
pub(super) fn mx(a: f32, b: f32) -> f32 {
    if a > b { a } else { b }
}
pub(super) const FIT: i32 = 2;
pub(super) const SOLID: i32 = 4;
pub(super) const REST: i32 = 8;
// Chamfer the four vertical edges at 45 degrees, 2 cm (BV) or 4 cm (BV2) in.
pub(super) const BV: i32 = 16;
pub(super) const BV2: i32 = 32;
pub(super) const FW: f32 = 5.;
pub(super) const RW: f32 = 6.;
pub(super) const WH: f32 = 3.2;
pub(super) const VH: f32 = 3.;
pub(super) const RZ: f32 = 12.;
pub(super) const DOOR_FRONT: f32 = -12.1;
pub(super) const DOOR_BACK: f32 = -12.3;

include!(concat!(env!("OUT_DIR"), "/rooms.rs"));

use recipe::Extrusion;

const PIPES: Extrusion<3, 6> = Extrusion::new([
    [535, 295, 20], [535, 245, 12], [535, 350, 14],
    [-535, 280, 16], [-535, 330, 16], [-520, 55, 18],
], [-1200, 1200], 10, 3);
const COLLAR: Extrusion<5, 1> = Extrusion::new([[535, 295, 20, 20, 2]], [5, 11], 10, 3);

// The corridor replaces the 192-vertex cap with 108 vertices of walls and deck.
const REAR_SAVING: usize = if REAR_LENGTH > 0. { 192 - 108 } else { 0 };
// Maximum with all targets intact, excluding the prefab batch. Checked in recipe tests.
pub(super) const OTHER_VERTICES: usize = 10680 - REAR_SAVING + EXTRA_VERTICES + PIPES.vertices() + 3 * COLLAR.vertices() + if TERMINAL_WIDTH > 0. { 696 } else { 0 };

pub(super) const LIGHT: usize = DESTROY.len();
pub(super) const LIFT: usize = LIGHT + 5 + EXTRA_LIGHTS.len();
pub(super) const FIXED_DOOR: usize = LIFT + 1;
pub(super) const TARGETS: usize = FIXED_DOOR + 1;

impl State {
    // Draw objects first so depth testing skips hidden shell fragments.
    pub(super) fn rebuild(&mut self) {
        self.mesh.nv = 0;
        self.collision.nfeet = 0;
        self.collision.nsolid = 0;
        // The decks of the current level are all at Z=0.
        self.collision.support[0] = [-1e3, -1e3, 1e3, 1e3, 0., 0., 0.];
        self.collision.nsupport = 1;
        self.lighting.npl = 0;
        self.build();
        self.collision.bake_contact();
    }

    fn target(&mut self, id: usize, mat: i32, bottom: i32, x: f32, y: f32, z: f32, X: f32, Y: f32, Z: f32, flags: i32) {
        let start = self.mesh.nv;
        if self.destroyed & (1 << id) == 0 {
            self.cuboid(x, y, z, X, Y, Z, mat, bottom, mat, flags);
        }
        self.mesh.targets[id] = (start, self.mesh.nv);
    }

    #[allow(dead_code)]
    #[inline(never)]
    fn segment(&mut self, i: usize, z: f32, end: f32, w: f32, far: f32, fh: f32, near: f32, nh: f32) {
        self.cuboid(-w, -0.1, z, w, 0., end, -1, -1, 0, 0);
        self.cuboid(-w, 4.6, z, w, 4.7, end, -1, 2, -1, 0);
        for (x, right) in [(-4.2, -w), (w, 4.2)] {
            self.cuboid(x, 0., z, right, 4.6, end, 1, -1, -1, SOLID);
        }
        for (a, b, half, height) in [(z, z + 0.2, far, fh), (end - 0.2, end, near, nh)] {
            self.cuboid(-half, height, a, half, 4.6, b, 2, 2, -1, 0);
            if w > half {
                for (x, right) in [(-w, -half), (half, w)] {
                    self.cuboid(x, 0., a, right, 4.6, b, 2, -1, -1, SOLID);
                }
            }
        }
        let centre = EXTRA_LIGHTS[i];
        self.target(LIGHT + 5 + i, 2, 4, -0.7, 4.4, centre - 0.35, 0.7, 4.6, centre + 0.35, FIT);
    }

    #[allow(dead_code)]
    fn breach(&mut self, z: f32, half: f32, height: f32) {
        self.target(FIXED_DOOR, 8, -1, -half, 0., z - 0.1, half, height, z + 0.1, FIT | SOLID);
        self.cuboid(-0.7, height + 0.03, z - 0.22, 0.7, height + 0.17, z + 0.22, 10, 10, 10, FIT);
    }

    fn rear_corridor(&mut self) {
        let end = RZ + REAR_LENGTH;
        for (x, right) in [(-RW, -1.5), (1.5, RW)] {
            self.cuboid(x, 0., RZ, right, 6.3, end, 1, -1, -1, SOLID);
        }
        self.cuboid(-1.5, 3.7, RZ, 1.5, 6.3, end, 1, 2, -1, 0);
        self.cuboid(-1.5, -0.1, RZ, 1.5, 0., end, -1, -1, 0, 0);
        self.cuboid(-1.5, 0., end, 1.5, 3.7, end + 0.2, 1, -1, -1, 0);
        // Static steel has no damage target. Material 11 is always red.
        self.cuboid(-1.5, 0., 11.75, 1.5, 3.7, RZ, 2, -1, 2, FIT | REST | SOLID);
        self.cuboid(-0.7, 4.25, 11.92, 0.7, 4.4, RZ, 11, 11, 11, FIT);
    }

    // A wide terminal with a parallel maintenance route and a recessed store.
    // The positions are relative to the final segment so the assembly moves
    // with the chain. SOLID walls also define the two routes for movement.
    fn terminal(&mut self) {
        let w = TERMINAL_WIDTH;
        let near = TERMINAL_START;
        let far = TERMINAL_END;
        for (x, X, z, Z) in [(-w, w, far, near), (w, w + 4., far + 3., far + 7.), (-4., 4., BAY_END, far)] {
            self.cuboid(x, -0.1, z, X, 0., Z, -1, -1, 0, 0);
            self.cuboid(x, 4.6, z, X, 4.7, Z, -1, 2, -1, 0);
        }
        for (x, z, X, Z) in [
            (-w - 0.2, far, -w, near),
            (w, far, w + 0.2, far + 3.),
            (w, far + 7., w + 0.2, near),
            (-w, far - 0.2, -1.5, far),
            (1.5, far - 0.2, w, far),
            (-w, near, -4., near + 0.2),
            (4., near, w, near + 0.2),
            (w + 4., far + 3., w + 4.2, far + 7.),
            (w, far + 2.8, w + 4., far + 3.),
            (w, far + 7., w + 4., far + 7.2),
            (-4.2, BAY_END, -4., far),
            (4., BAY_END, 4.2, far),
        ] {
            self.cuboid(x, 0., z, X, 4.6, Z, 1, -1, -1, SOLID);
        }
        self.cuboid(3.5, 0., far + 4., 3.7, 3.4, near - 3.5, 1, -1, 2, SOLID);
        self.cuboid(-4., 0., BAY_END - 0.2, 4., 4.6, BAY_END, 1, -1, -1, 0);
        for z in [BAY_END + 3., far + 5., near - 4.] {
            self.cuboid(-0.7, 4.59, z - 0.35, 0.7, 4.6, z + 0.35, -1, 4, -1, 0);
        }
        self.cuboid(-7., 0., far + 7., -5.5, 1.2, far + 8.5, 5, -1, 5, SOLID | BV);
        self.cuboid(-6.9, 1.2, far + 7.1, -5.6, 2.4, far + 8.4, 5, -1, 5, BV);
        self.cuboid(-7., 0., far + 12., -5.5, 1.2, far + 13.5, 5, -1, 5, SOLID | BV);
        for x in [-3.5, 2.] {
            self.cuboid(x, 0., BAY_END + 1., x + 1.5, 1.2, BAY_END + 2.5, 5, -1, 5, SOLID | BV);
        }
        if !self.boost_collected {
            self.cuboid(w + 1.65, 0.3, far + 4.65, w + 2.35, 1., far + 5.35, 12, -1, 12, FIT);
        }
    }

    fn service_bay(&mut self) {
        // Bulkhead, jambs and guide lights, visible from both sides.
        for side in [-1., 1.] {
            let span = |a: f32, b: f32| if side > 0. { (a, b) } else { (-b, -a) };
            let (x, X) = span(1.9, RW);
            self.cuboid(x, 0., -12.4, X, 6.3, -RZ, 1, -1, -1, SOLID);
            let (x, X) = span(1.5, 1.9);
            self.cuboid(x, 0., -12.55, X, 4.1, -11.85, 2, -1, 2, SOLID | REST);
            let (x, X) = span(1.62, 1.78);
            self.cuboid(x, 0.4, -12.57, X, 3.3, -11.83, 9, 9, 9, FIT);
            let (x, X) = span(4., 4.2);
            self.cuboid(x, 0., SERVICE_START, X, 4.6, -12.4, 1, -1, -1, SOLID);
            let (x, X) = span(3.75, 4.);
            bay_ribs!(self, x, X);
        }
        self.cuboid(-1.9, 4.1, -12.4, 1.9, 6.3, -RZ, 1, 2, -1, 0);
        // Leave clearance on both sides of the slab inside the lintel.
        for (z, Z) in [(-12.55, DOOR_BACK - 0.06), (DOOR_FRONT + 0.06, -11.85)] {
            self.cuboid(-1.5, 3.7, z, 1.5, 4.1, Z, 2, 2, -1, 0);
        }
        // Layer 6 tags the moving slab for both vertex shaders.
        self.target(LIFT, 6, 6, -1.5, 0., DOOR_BACK, 1.5, 3.7, DOOR_FRONT, FIT);
        self.cuboid(-4., -0.1, SERVICE_START, 4., 0., -RZ, -1, -1, 0, 0);
        self.cuboid(-4., 4.6, SERVICE_START, 4., 4.7, -12.4, -1, 2, -1, 0);
        if TERMINAL_WIDTH == 0. {
            self.cuboid(-4., 0., BAY_END - 0.2, 4., 4.6, BAY_END, 1, -1, -1, 0);
        }
        self.target(LIGHT + 4, 2, 4, -0.7, 4.4, -17.35, 0.7, 4.6, -16.65, FIT);
        if TERMINAL_WIDTH == 0. {
            self.cuboid(-2.8, 2.8, BAY_END, 2.8, 3., BAY_END + 0.05, 7, 7, 7, FIT);
        } else {
            self.terminal();
        }
        annex!(self);
        bay_cargo!(self);
    }

    pub(super) fn wall_prefabs(&mut self) {
        // Above the strip and outside the walkable deck. No floor contacts.
        use recipe::panel;
        wall_panels!(self);
    }

    #[inline(always)]
    fn pipe_support(&mut self, z: f32, detailed: bool) {
        self.cuboid(5.08, 2.2, z - 0.05, RW, 3.75, z + 0.05, 2, 2, 2, 0);
        if detailed {
            // Selected supports for the large positive-X pipe. The collar
            // sits just beyond the bracket edge, where it stays visible.
            COLLAR.emit(self, z);
            // Paired bolt heads sit on the bracket's exposed x=5.08 face.
            for y in [2.3, 3.65] {
                self.cuboid(
                    5.03,
                    y - 0.04,
                    z - 0.04,
                    5.12,
                    y + 0.04,
                    z + 0.04,
                    2,
                    2,
                    2,
                    0,
                );
            }
        }
        self.cuboid(-RW, 2.1, z - 0.05, -5.08, 3.55, z + 0.05, 2, 2, 2, 0);
    }

    fn build(&mut self) {
        for i in -1..=1 {
            // ribs on buttresses
            let z = i as f32 * 8.;
            self.mesh.np = 0;
            self.upper(2, 0);
            self.sweep(z - 0.3, z + 0.3, 0.35);
            self.cuboid(
                FW - 0.4,
                0.,
                z - 0.3,
                RW,
                1.2,
                z + 0.3,
                2,
                -1,
                2,
                SOLID | REST | BV2,
            );
            // Leave a 44 cm square passage around the 36 cm return.
            // Movement and contact shading still use the full buttress footprint.
            let edge = -FW + 0.4;
            let (lo, hi) = (z - 0.3, z + 0.3);
            self.cuboid(-RW, 0., lo, edge, 0.33, hi, 2, -1, 2, SOLID | BV2);
            self.cuboid(-RW, 0.77, lo, edge, 1.2, hi, 2, 2, 2, BV2);
            for (x, end) in [(-RW, -5.42), (-4.98, edge)] {
                self.cuboid(x, 0.33, lo, end, 0.77, hi, 2, -1, -1, BV2);
            }
            self.collision.foot(-RW, 0., lo, edge, 1.2, hi);
            self.collision
                .foot(RW - 0.35, 1.2, z - 0.3, RW, 1.2, z + 0.3); // the rib, on the buttress
            self.collision
                .foot(-RW, 1.2, z - 0.3, -RW + 0.35, 1.2, z + 0.3);
        }
        for i in 0..4 {
            // light fixtures, hung from the vault
            let [x, _, z] = lpos(i);
            self.target(LIGHT + i, 2, 4, x - 0.7, 4.4, z - 0.35, x + 0.7, 4.5, z + 0.35, FIT);
            self.cuboid(
                x - 0.6,
                4.5,
                z - 0.03,
                x - 0.54,
                6.3,
                z + 0.03,
                2,
                -1,
                -1,
                0,
            );
            self.cuboid(
                x + 0.54,
                4.5,
                z - 0.03,
                x + 0.6,
                6.3,
                z + 0.03,
                2,
                -1,
                -1,
                0,
            );
        }
        for c in [-3., 3.] {
            // Ladder cable trays above each row of lights: two side rails,
            // rungs every 30 cm, three cables, and trapezes every 4 m that
            // share the fixtures' hangers or hang from the vault and ribs.
            for s in [-1., 1.] {
                let r = c + s * 0.4;
                self.cuboid(
                    mn(r, r + s * 0.03),
                    4.95,
                    -11.85,
                    mx(r, r + s * 0.03),
                    5.07,
                    11.85,
                    3,
                    3,
                    3,
                    0,
                );
            }
            for i in 0..79 {
                let z = i as f32 * 0.3 - 11.7;
                self.cuboid(
                    c - 0.4,
                    4.95,
                    z - 0.015,
                    c + 0.4,
                    4.98,
                    z + 0.015,
                    3,
                    3,
                    -1,
                    0,
                );
            }
            for i in 0..3 {
                let r = 0.022 + 0.008 * i as f32;
                self.mesh.np = 0;
                self.arc(
                    c - 0.2 + 0.17 * i as f32,
                    4.98 + r,
                    r,
                    r,
                    PI / 2.,
                    PI * 2.5,
                    6,
                    2,
                    -1.,
                );
                self.sweep(-11.85, 11.85, 0.);
            }
            for i in 0..5 {
                let z = i as f32 * 4. - 8.;
                self.cuboid(c - 0.6, 4.9, z - 0.03, c + 0.6, 4.95, z + 0.03, 2, 2, 2, 0);
                if i & 1 == 0 {
                    for s in [-1., 1.] {
                        let r = c + s * 0.57;
                        self.cuboid(
                            r - 0.012,
                            4.95,
                            z - 0.012,
                            r + 0.012,
                            6.3,
                            z + 0.012,
                            2,
                            -1,
                            -1,
                            0,
                        );
                    }
                }
            }
        }
        self.wall_prefabs();
        // Five rack pipes clear the ribs. The return passes through the buttresses.
        PIPES.emit(self, 0.);
        pipe_supports!(self);
        // Sealed door behind spawn.
        for x in [-1.9, 1.5] {
            self.cuboid(x, 0., 11.85, x + 0.4, 3.7, RZ, 2, -1, -1, REST);
        }
        self.cuboid(-1.9, 3.7, 11.85, 1.9, 4.1, RZ, 2, 2, 2, 0);
        if REAR_LENGTH > 0. {
            self.rear_corridor();
        } else {
            self.target(FIXED_DOOR, 8, -1, -1.5, 0., 11.75, 1.5, 3.7, RZ, FIT | REST);
            self.cuboid(-0.7, 4.25, 11.92, 0.7, 4.4, RZ, 10, 10, 10, FIT);
        }
        self.service_bay();
        hall_cargo!(self);

        // The corridor shell, counter-clockwise seen from +z, so normals point in.
        self.mesh.np = 0;
        self.line(-FW, 0., FW, 0., 0);
        self.line(FW, 0., RW, 1., 2);
        self.line(RW, 1., RW, 1.12, 7);
        self.upper(1, 1);
        self.line(-RW, 1.12, -RW, 1., 7);
        self.line(-RW, 1., -FW, 0., 2);
        self.sweep(-RZ, RZ, 0.);

        for i in 1..self.mesh.np {
            let (a, b) = (self.mesh.pr[i - 1], self.mesh.pr[i]);
            if b.start {
                continue;
            }
            // Only the spawn end is capped. The bay has a framed opening.
            let vertex = |x: f32, y: f32| [x, y, RZ, 0., 0., -1., x * 0.5, y * 0.5, 1.];
            let centre = vertex(0., 2.5);
            if REAR_LENGTH == 0. {
                self.quad(&[vertex(a.x, a.y), vertex(b.x, b.y), centre, centre]);
            }
            let l = dist(a, b);
            if l < 1e-3 {
                continue;
            }
            // Plane point, inward normal, material and segment length for the bake.
            self.lighting.pl[self.lighting.npl] =
                [a.x, a.y, -(b.y - a.y) / l, (b.x - a.x) / l, a.m as f32, l];
            self.lighting.npl += 1;
        }
    }
    // ---------------------------------------------------------------- contact map
    //
    // Contact darkening, baked top-down over the corridor in 5 cm texels (texel
    // edges fall on the footprints' edges, which are on a 5 cm grid). room.frag
    // darkens the bounce light within 20 cm of a contact:
    //   r: signed distance to the nearest foot standing on the floor or to the
    //      base of a wall, negative inside: for faces turned up at the floor
    //   g: the same for feet standing on a box (a stacked crate, a rib): for faces
    //      turned up above the floor. A box's own top is inside its foot: unshaded.
    //   b: height of the surface there, in cm: for the other faces, which room.frag
    //      samples 5 cm out along the normal, onto the surface they stand on.
    // Signed distances (the union's is the minimum) interpolate through 0 exactly
    // at an edge, so the linear filter adds no halo.
}

impl Collision {
    fn bake_contact(&mut self) {
        for i in 0..CW * CH {
            let x = ((i % CW) as f32 + 0.5) * 0.05 - 6.4;
            let z = ((i / CW) as f32 + 0.5) * 0.05 - 12.8;
            let mut d = [mn(FW - ab(x), RZ - ab(z)), 9.];
            let mut top = 0.;
            for f in &self.feet[..self.nfeet] {
                let dx = mx(f[0] - x, x - f[3]);
                let dz = mx(f[2] - z, z - f[5]);
                let e = mx(dx, dz);
                let k = (f[1] > 0.) as usize;
                d[k] = mn(
                    d[k],
                    if e < 0. {
                        top = mx(top, f[4]);
                        e
                    } else {
                        sqr(mx(dx, 0.) * mx(dx, 0.) + mx(dz, 0.) * mx(dz, 0.))
                    },
                );
            }
            let encode = |v: f32| (sat((v + 0.32) / 0.64) * 255. + 0.5) as u8;
            // Keep the low byte of centimetres, including door heights above 255.
            self.contact[i] = [
                encode(d[0]),
                encode(d[1]),
                (top * 100. + 0.5) as u32 as u8,
                255,
            ];
        }
    }
}
pub(super) const CW: usize = 256;
pub(super) const CH: usize = 512;
