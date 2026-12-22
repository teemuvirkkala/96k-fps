use crate::*;

#[inline(never)]
pub(super) fn mx(a: f32, b: f32) -> f32 {
    if a > b { a } else { b }
}
pub(super) const FIT: i32 = structure::FIT as i32;
pub(super) const SOLID: i32 = structure::SOLID as i32;
pub(super) const REST: i32 = structure::REST as i32;
// Chamfer the four vertical edges at 45 degrees, 2 cm (BV) or 4 cm (BV2) in.
pub(super) const BV: i32 = structure::BEVEL as i32;
pub(super) const BV2: i32 = structure::BEVEL2 as i32;
pub(super) const FW: f32 = 5.;
pub(super) const RW: f32 = 6.;
pub(super) const WH: f32 = 3.2;
pub(super) const VH: f32 = 3.;
pub(super) const RZ: f32 = 12.;
pub(super) const DOOR_FRONT: f32 = -12.1;
pub(super) const DOOR_BACK: f32 = -12.3;

use entity::Kind::*;
use entity::Spawn;

include!(concat!(env!("OUT_DIR"), "/rooms.rs"));

use structure::Part;

use recipe::Extrusion;

const PIPES: Extrusion<3, 6> = Extrusion::new([
    [535, 295, 20], [535, 245, 12], [535, 350, 14],
    [-535, 280, 16], [-535, 330, 16], [-520, 55, 18],
], [-1200, 1200], 10, 3);
const COLLAR: Extrusion<5, 1> = Extrusion::new([[535, 295, 20, 20, 2]], [5, 11], 10, 3);

// Maximum with all targets intact, excluding the prefab batch. Checked in recipe tests.
pub(super) const OTHER_VERTICES: usize = 10536 + EXTRA_VERTICES + PIPES.vertices() + 3 * COLLAR.vertices();

// Entities: the cargo, the lamps from LIGHT on, the lift, the map's door, and
// then its boosts.
pub(super) const LIFT: usize = LIGHT + BREAKABLE;
// Layer of light i's diffuser: room.vert draws layer 4 and adds the lamp's glow.
const LAMP: i32 = 16;
pub(super) const FIXED_DOOR: usize = LIFT + 1;
pub(super) const TARGETS: usize = ENTITIES.len();

impl State {
    // Draw objects first so depth testing skips hidden shell fragments.
    // Returns the WORLD_CHANGES bits for JS: the mesh, and the contact map
    // when its bytes were baked again (ADR-0068).
    pub(super) fn rebuild(&mut self) -> usize {
        let (feet, nfeet) = (self.collision.feet, self.collision.nfeet);
        self.mesh.nv = 0;
        self.collision.nfeet = 0;
        self.collision.nsolid = 0;
        // The decks of the current level are all at Z=0.
        self.collision.support[0] = [-1e3, -1e3, 1e3, 1e3, 0., 0., 0.];
        self.collision.nsupport = 1;
        self.lighting.npl = 0;
        self.collision.moving = SOLIDS;
        self.build();
        self.mesh.bound();
        if self.collision.bake_contact(&feet[..nfeet]) { WORLD_REBUILT | CONTACT_CHANGED } else { WORLD_REBUILT }
    }

    /// Development API (feature `map-walk`, #155): replace the world with a
    /// compiled map's structural records, 17 little-endian i16 words each, as
    /// build.rs writes them. Movement then runs over the map's own solids and
    /// supports. Lighting and contact keep the level's.
    #[cfg(feature = "map-walk")]
    pub(super) fn load_map(&mut self, records: &[u8]) {
        self.mesh.nv = 0;
        self.collision.nfeet = 0;
        self.collision.nsolid = 0;
        self.collision.nsupport = 0;
        self.collision.moving = SOLIDS;
        for r in records.chunks_exact(34) {
            let w = |i: usize| i16::from_le_bytes([r[2 * i], r[2 * i + 1]]);
            let p = structure::Part {
                kind: w(0) as u8,
                turn: w(1) as u8,
                at: [w(2), w(3), w(4)],
                size: [w(5), w(6), w(7)],
                arg: [w(8), w(9), w(10), w(11)],
                mat: [w(12) as i8, w(13) as i8, w(14) as i8],
                flags: w(15) as u8,
                target: w(16) as i8,
            };
            structure::expand(&p, self);
        }
        self.mesh.bound();
    }

    fn target(&mut self, id: usize, mat: i32, bottom: i32, x: f32, y: f32, z: f32, X: f32, Y: f32, Z: f32, flags: i32) {
        let start = self.mesh.nv;
        if self.entities[id].hp > 0 {
            self.cuboid(x, y, z, X, Y, Z, mat, bottom, mat, flags);
        }
        self.mesh.targets[id] = (start, self.mesh.nv);
    }

    fn rear_corridor(&mut self) {
        let end = RZ + REAR_LENGTH;
        for (x, right) in [(-RW, -1.5), (1.5, RW)] {
            self.cuboid(x, 0., RZ, right, 6.3, end, 1, -1, -1, SOLID);
        }
        self.cuboid(-1.5, 3.7, RZ, 1.5, 6.3, end, 1, 2, -1, 0);
        self.cuboid(-1.5, -0.1, RZ, 1.5, 0., end, -1, -1, 0, 0);
        self.cuboid(-1.5, 0., end, 1.5, 3.7, end + 0.2, 1, -1, -1, SOLID);
        // Static steel has no damage target. Material 11 is always red.
        self.cuboid(-1.5, 0., 11.75, 1.5, 3.7, RZ, 2, -1, 2, FIT | REST | SOLID);
        self.cuboid(-0.7, 4.25, 11.92, 0.7, 4.4, RZ, 11, 11, 11, FIT);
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
        // Layer 6 tags the moving slab for both vertex shaders. Its solid
        // follows the slab: frame() raises it with the door before movement.
        let i = self.collision.nsolid;
        let (x, y, z, X, Y, Z) = (-1.5, 0., DOOR_BACK, 1.5, 3.7, DOOR_FRONT);
        self.target(LIFT, 6, 6, x, y, z, X, Y, Z, FIT | SOLID);
        self.collision.lift = movement::solid(x, y, z, X, Y, Z);
        if self.collision.nsolid > i {
            self.collision.moving = i;
        }
        self.cuboid(-4., -0.1, SERVICE_START, 4., 0., -RZ, -1, -1, 0, 0);
        self.cuboid(-4., 4.6, SERVICE_START, 4., 4.7, -12.4, -1, 2, -1, 0);
        let [x, _, z] = lpos(&self.lighting.level.lights[4]);
        self.target(LIGHT + 4, 2, LAMP + 4, x - 0.7, 4.4, z - 0.35, x + 0.7, 4.6, z + 0.35, FIT);
        // The map's boosts (#156), drawn where frame() collects them.
        for id in 0..TARGETS {
            let e = self.entities[id];
            if e.kind == Kind::Boost && e.state == 0 {
                let [x, y, z] = e.at;
                self.cuboid(x - 0.35, z + 0.3, -y - 0.35, x + 0.35, z + 1., -y + 0.35, 12, -1, 12, FIT);
            }
        }
        // The map attached at the bay's far doorway, its door first: each
        // record expanded once into mesh, solids, supports and target ranges.
        for p in &PARTS {
            structure::expand(p, self);
        }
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
            self.upper([RW, WH, VH], 2, -1);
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
            let [x, _, z] = lpos(&self.lighting.level.lights[i]);
            self.target(LIGHT + i, 2, LAMP + i as i32, x - 0.7, 4.4, z - 0.35, x + 0.7, 4.5, z + 0.35, FIT);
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
        self.rear_corridor();
        self.service_bay();
        hall_cargo!(self);

        // The corridor shell.
        self.mesh.np = 0;
        self.line(-FW, 0., FW, 0., 0);
        self.vault_profile(FW, [RW, WH, VH], [1, 2, 7]);
        self.sweep(-RZ, RZ, 0.);
        // The shell's collision: the lower wall slopes out from FW to RW, and
        // the body stops at its foot. These solids are not drawn.
        for x in [-RW, FW] {
            self.cuboid(x, 0., -RZ, x + RW - FW, 6.3, RZ, -1, -1, -1, SOLID);
        }

        for i in 1..self.mesh.np {
            let (a, b) = (self.mesh.pr[i - 1], self.mesh.pr[i]);
            if b.start {
                continue;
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

// Records in gameplay centimetres become render boxes in metres through the
// one conversion in src/movement.rs: gameplay (x, y, z) is render (x, z, -y).
impl structure::Sink for State {
    // Host tests expand room graphs with every kind.
    const KINDS: u32 = if cfg!(test) || cfg!(feature = "map-walk") { !0 } else { structure::kinds(&PARTS) };

    fn block(&mut self, lo: [i32; 3], hi: [i32; 3], mat: [i8; 3], flags: u8) {
        let m = |cm: i32| cm as f32 / 100.;
        let [side, bottom, top] = mat.map(i32::from);
        self.cuboid(m(lo[0]), m(lo[2]), m(-hi[1]), m(hi[0]), m(hi[2]), m(-lo[1]), side, bottom, top, flags as i32);
    }

    fn quad(&mut self, c: [[i32; 3]; 4], mat: i8) {
        let p = c.map(|q| to_render(q.map(|cm| cm as f32 / 100.)));
        let (u, v) = (sub(p[1], p[0]), sub(p[2], p[0]));
        let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        let l = sqr(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]);
        // World-space UVs on the two axes the face spans most.
        let a = if ab(n[0]) >= mx(ab(n[1]), ab(n[2])) { 0 } else if ab(n[1]) >= ab(n[2]) { 1 } else { 2 };
        let (i, j) = ([2, 0, 0][a], [1, 2, 1][a]);
        self.quad(&p.map(|q| [q[0], q[1], q[2], n[0] / l, n[1] / l, n[2] / l, q[i] * 0.5, q[j] * 0.5, mat as f32]));
    }

    // Swept along render z like the corridor's pipes. One along X is swept
    // with X in z's place and then turned a quarter turn about Y.
    fn pipe(&mut self, lo: [i32; 3], hi: [i32; 3], across: bool, mat: i8, cap: i8) {
        let m = |cm: i32| cm as f32 / 100.;
        let start = self.mesh.nv;
        let (x, r) = if across { (m(lo[1] + hi[1]) / 2., m(hi[1] - lo[1]) / 2.) } else { (m(lo[0] + hi[0]) / 2., m(hi[0] - lo[0]) / 2.) };
        let (z0, z1) = if across { (m(lo[0]), m(hi[0])) } else { (m(-hi[1]), m(-lo[1])) };
        self.mesh.np = 0;
        self.arc(x, m(lo[2] + hi[2]) / 2., r, r, PI / 2., PI * 2.5, structure::PIPE_SIDES, mat as i32, -1.);
        self.sweep(z0, z1, 0.);
        if cap >= 0 {
            // A fan of quads from the profile's first point.
            for (z, n) in [(z0, -1.), (z1, 1.)] {
                for i in 0..structure::PIPE_CAP as usize {
                    let c = [0, 2 * i + 1, 2 * i + 2, 2 * i + 3].map(|k| {
                        let p = self.mesh.pr[k];
                        [p.x, p.y, z, 0., 0., n, p.x * 0.5, p.y * 0.5, cap as f32]
                    });
                    self.quad(&c);
                }
            }
        }
        if across {
            self.mesh.turn(start);
        }
    }

    // The corridor's shell around its own centre line, moved over the deck and
    // then turned like a pipe.
    fn vault(&mut self, lo: [i32; 3], hi: [i32; 3], across: bool, spring: i32, flare: i32, mat: [i8; 3]) {
        let m = |cm: i32| cm as f32 / 100.;
        let start = self.mesh.nv;
        let (x, foot) = if across { (m(lo[1] + hi[1]) / 2., m(hi[1] - lo[1]) / 2.) } else { (m(lo[0] + hi[0]) / 2., m(hi[0] - lo[0]) / 2.) };
        let (z0, z1) = if across { (m(lo[0]), m(hi[0])) } else { (m(-hi[1]), m(-lo[1])) };
        self.mesh.np = 0;
        self.vault_profile(foot, [foot + m(flare), m(spring), m(hi[2] - lo[2] - spring)], mat.map(i32::from));
        self.sweep(z0, z1, 0.);
        for v in &mut self.mesh.verts[start..self.mesh.nv] {
            v[0] += x;
            v[1] += m(lo[2]);
        }
        if across {
            self.mesh.turn(start);
        }
    }

    fn support(&mut self, lo: [i32; 2], hi: [i32; 2], z: [i32; 2], axis: usize) {
        let m = |cm: i32| cm as f32 / 100.;
        let c = &mut self.collision;
        c.support[c.nsupport] = [m(lo[0]), m(lo[1]), m(hi[0]), m(hi[1]), m(z[0]), m(z[1]), axis as f32];
        c.nsupport += 1;
    }

    fn begin(&mut self, target: i8) -> bool {
        self.mesh.mark = self.mesh.nv;
        self.entities[target as usize].hp > 0
    }

    fn end(&mut self, target: i8) {
        self.mesh.targets[target as usize] = (self.mesh.mark, self.mesh.nv);
    }
}

fn sub(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

impl Collision {
    /// Bake the rectangle around every footprint that is not in both `old`,
    /// the map's present footprints, and `feet`. Distances saturate 0.32 m
    /// away, so nothing outside it can change. Without `old` ones, bake the
    /// whole map. Returns whether any texel was baked.
    fn bake_contact(&mut self, old: &[[f32; 6]]) -> bool {
        let feet = &self.feet[..self.nfeet];
        // Low x and z, high x and z in render metres.
        let mut r = if old.is_empty() { [-9., -99., 9., 99.] } else { [9., 99., -9., -99.] };
        for f in old.iter().chain(feet) {
            if !old.contains(f) || !feet.contains(f) {
                r = [mn(r[0], f[0]), mn(r[1], f[2]), mx(r[2], f[3]), mx(r[3], f[5])];
            }
        }
        // Negative values convert to 0, so a rectangle beside the map is empty.
        let texel = |v: f32, n: usize| ((v * 20.) as usize).min(n);
        let (x0, x1) = (texel(r[0] - 0.32 + 6.4, CW), texel(r[2] + 0.37 + 6.4, CW));
        let (z0, z1) = (texel(r[1] - 0.32 + 12.8, CH), texel(r[3] + 0.37 + 12.8, CH));
        for i in z0 * CW..z1 * CW {
            if i % CW < x0 || i % CW >= x1 {
                continue;
            }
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
        x0 < x1 && z0 < z1
    }
}
pub(super) const CW: usize = CONTACT_W;
pub(super) const CH: usize = CONTACT_H;

// Room graphs lowered on the host (src/graph.rs) and expanded into the
// runtime's own buffers: walking, aiming and drawing all read what the
// records produced, with no bounds written by hand.
#[cfg(test)]
mod structures {
    use super::*;
    use crate::rooms::{graph, structure as host};
    use graph::{transformed, Graph};
    use structure::rotate;

    fn convert(p: &host::Part) -> Part {
        Part { kind: p.kind, turn: p.turn, at: p.at, size: p.size, arg: p.arg, mat: p.mat, flags: p.flags, target: p.target }
    }

    fn compile(map: &graph::Map) -> Graph {
        graph::compile(&graph::templates(), map).unwrap()
    }

    fn world(parts: &[host::Part], destroyed: u64) -> Box<State> {
        let mut s = State::fresh();
        s.raze(destroyed);
        for p in parts {
            structure::expand(&convert(p), &mut *s);
        }
        s
    }

    fn player(p: [f32; 3]) -> Player {
        Player { pos: p, vz: 0., airborne: false, yaw: 0., pitch: 0. }
    }

    fn cm(p: [i32; 3]) -> [f32; 3] {
        p.map(|v| v as f32 / 100.)
    }

    // Walk straight toward `to` at boosted speed in 50 ms frames. Returns
    // whether the feet got within a centimetre.
    fn walk(s: &State, p: &mut Player, to: [f32; 2]) -> bool {
        let c = &s.collision;
        for _ in 0..2000 {
            let d = [to[0] - p.pos[0], to[1] - p.pos[1]];
            let l = sqr(d[0] * d[0] + d[1] * d[1]);
            if l < 0.01 {
                return true;
            }
            let k = mn(6.75 * 0.05, l) / l;
            p.walk(&c.solid[..c.nsolid], &c.support[..c.nsupport], [d[0] * k, d[1] * k], 0.05);
        }
        false
    }

    // Distance along a gameplay ray to the nearest drawn triangle.
    fn aim(s: &State, from: [f32; 3], dir: [f32; 3]) -> f32 {
        hit(s, from, dir).0
    }

    // That distance and the triangle's index.
    fn hit(s: &State, from: [f32; 3], dir: [f32; 3]) -> (f32, usize) {
        let (o, d) = (to_render(from), to_render(dir));
        let mut best = (1e9, usize::MAX);
        for (i, t) in s.mesh.verts[..s.mesh.nv].chunks(3).enumerate() {
            let (a, b, c) = (t[0], t[1], t[2]);
            let e1 = sub([b[0], b[1], b[2]], [a[0], a[1], a[2]]);
            let e2 = sub([c[0], c[1], c[2]], [a[0], a[1], a[2]]);
            let cross = |u: [f32; 3], v: [f32; 3]| [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
            let dot = |u: [f32; 3], v: [f32; 3]| u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
            let p = cross(d, e2);
            let det = dot(e1, p);
            if ab(det) < 1e-9 {
                continue;
            }
            let q = sub(o, [a[0], a[1], a[2]]);
            let (u, w) = (dot(q, p) / det, dot(d, cross(q, e1)) / det);
            let t = dot(e2, cross(q, e1)) / det;
            if u >= 0. && w >= 0. && u + w <= 1. && t > 1e-4 && t < best.0 {
                best = (t, i);
            }
        }
        best
    }

    fn near(a: f32, b: f32) -> bool {
        ab(a - b) < 0.011
    }

    fn opening(g: &Graph, port: &str) -> usize {
        let (room, name) = port.split_once('.').unwrap();
        let r = g.rooms.iter().position(|r| r.id == room).unwrap();
        g.rooms[r].openings.iter().copied().find(|&o| g.openings[o].name == name).unwrap()
    }

    // Room centres and doorways along a route, as feet positions.
    fn route(g: &Graph, stops: &[&str]) -> Vec<[f32; 3]> {
        stops
            .iter()
            .map(|s| match s.contains('.') {
                true => cm(g.openings[opening(g, s)].center),
                false => cm(g.rooms.iter().find(|r| r.id == *s).unwrap().origin),
            })
            .collect()
    }

    // Walk the stops in order. At each one the feet stand on its floor; on
    // the way the grounded body follows the stairs and the ramp.
    fn follow(s: &State, stops: &[[f32; 3]]) {
        let mut p = player(stops[0]);
        for pair in stops.windows(2) {
            let [a, b] = [pair[0], pair[1]];
            let mid = [(a[0] + b[0]) / 2., (a[1] + b[1]) / 2.];
            assert!(walk(s, &mut p, mid), "blocked between {a:?} and {b:?} at {:?}", p.pos);
            if a[2] != b[2] {
                assert!(near(p.pos[2], (a[2] + b[2]) / 2.) && !p.airborne, "halfway up: {:?}", p.pos);
            }
            assert!(walk(s, &mut p, [b[0], b[1]]), "blocked before {b:?} at {:?}", p.pos);
            assert!(near(p.pos[2], b[2]) && !p.airborne, "landed at {b:?}: {:?}", p.pos);
        }
    }

    #[test]
    fn freight_loop_walks_both_routes_in_both_directions() {
        let main = ["fork", "fork.n", "cargo.s", "cargo", "cargo.n", "join.s", "join"];
        let service = ["fork", "fork.w", "a.e", "a", "a.n", "b.s", "b", "b.e", "join.w", "join"];
        let mut resized = graph::freight();
        // The second hall of #153: wider, the same ports.
        resized.rooms[1].size = Some([1200, 1200, 600]);
        for (turn, offset) in [(0, [0; 3]), (1, [700, -1300, 200]), (2, [-400, 900, -100]), (3, [2500, 0, 50])] {
            for map in [graph::freight(), resized.clone()] {
                let g = compile(&transformed(&map, turn, offset));
                let parts = g.parts();
                let s = world(&parts, 0);
                // The host's budget is exactly what the runtime emitted.
                let c = &s.collision;
                assert_eq!((s.mesh.nv, c.nsolid, c.nsupport), (g.budget.vertices, g.budget.solids, g.budget.supports));
                for stops in [&main[..], &service[..]] {
                    let mut stops = route(&g, stops);
                    follow(&s, &stops);
                    stops.reverse();
                    follow(&s, &stops);
                }
            }
        }
    }

    // Pipes, bevels and strips (#218) on every wall, so along both axes.
    #[test]
    fn fixture_parts_expand_as_the_host_counts_them_in_every_turn() {
        use crate::rooms::maps::tests::{dressed, only};
        let (catalog, source) = dressed(r#"[{"op":"fill","along":"sides","item":{"op":"prefab","id":"parts"}}]"#);
        let source = only(source, "cargo");
        for (turn, offset) in [(0, [0; 3]), (1, [700, -1300, 200]), (2, [-400, 900, -100]), (3, [2500, 0, 50])] {
            let mut source = source.clone();
            source.map = transformed(&source.map, turn, offset);
            let m = catalog.resolve(&source).unwrap();
            let s = world(&m.parts, 0);
            let c = &s.collision;
            assert_eq!((s.mesh.nv, c.nsolid, c.nsupport), (m.budget.vertices, m.budget.solids, m.budget.supports));
            // Part by part: a pipe's normals point away from its axis, one per
            // side edge, and out of its ends if it is closed. Its triangles
            // face the same way.
            let pipes: Vec<_> = m.parts.iter().filter(|p| p.kind == host::PIPE).collect();
            assert!(pipes.iter().any(|p| p.mat[1] < 0) && pipes.iter().any(|p| p.mat[1] >= 0));
            assert!(pipes.iter().all(|p| (p.turn % 2 == 1) == (turn % 2 == 1)));
            for p in pipes {
                let s = world(&[*p], 0);
                let ends = if p.mat[1] < 0 { 0 } else { 2 };
                assert_eq!((s.mesh.nv, s.collision.nsolid), (6 * (host::PIPE_SIDES + ends * host::PIPE_CAP) as usize, 1));
                let (a, b) = (cm(p.at.map(i32::from)), cm(p.point(p.size.map(i32::from))));
                let centre = to_render([0, 1, 2].map(|k| (a[k] + b[k]) / 2.));
                let r = p.size[0] as f32 / 200.;
                let along = if turn % 2 == 1 { 0 } else { 2 };
                let mut normals = std::collections::HashSet::new();
                let mut closed = 0.;
                for t in s.mesh.verts[..s.mesh.nv].chunks(3) {
                    let end = ab(t[0][3 + along]) > 0.5;
                    for v in t {
                        let mut out = sub([v[0], v[1], v[2]], centre);
                        assert!((ab(out[along]) - p.size[1] as f32 / 200.).abs() < 1e-3);
                        if end {
                            assert!(out[along] * v[3 + along] > 0.);
                        }
                        out[along] = 0.;
                        assert!((out.iter().map(|c| c * c).sum::<f32>().sqrt() - r).abs() < 1e-3);
                        for k in 0..3 {
                            assert!(end || (out[k] - r * v[3 + k]).abs() < 1e-3, "{out:?} {v:?}");
                        }
                        assert_eq!(v[8], p.mat[0] as f32);
                        normals.insert([3, 4, 5].map(|k| (v[k] * 100.).round() as i32));
                    }
                    let [e, f] = [1, 2].map(|k| sub([t[k][0], t[k][1], t[k][2]], [t[0][0], t[0][1], t[0][2]]));
                    let facing = (0..3).map(|k| (e[(k + 1) % 3] * f[(k + 2) % 3] - e[(k + 2) % 3] * f[(k + 1) % 3]) * t[0][3 + k]).sum::<f32>();
                    assert!(facing > 0.);
                    closed += if end { facing / 2. } else { 0. };
                }
                assert_eq!(normals.len(), (host::PIPE_SIDES + ends) as usize);
                // Two regular polygons.
                let area = ends as f32 * host::PIPE_SIDES as f32 / 2. * r * r * (2. * PI / host::PIPE_SIDES as f32).sin();
                assert!((closed - area).abs() < 1e-4, "{closed} {area}");
            }
        }
    }

    // The freight loop with the template of #222 as its cargo hall.
    fn vaulted(turn: u8, offset: [i32; 3]) -> crate::rooms::maps::Compiled {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("assets/maps");
        let catalog = crate::rooms::maps::load(&dir, "assets/maps").unwrap();
        let mut source = catalog.map("freight").unwrap().clone();
        source.map.rooms[1].template = "vault-hall".into();
        source.map = transformed(&source.map, turn, offset);
        // On foot: no leaks and no obstructions.
        catalog.compile(&source).unwrap_or_else(|e| panic!("{e:#?}"))
    }

    const TURNS: [(u8, [i32; 3]); 4] = [(0, [0; 3]), (1, [700, -1300, 200]), (2, [-400, 900, -100]), (3, [2500, 0, 50])];

    #[test]
    fn a_vault_has_the_corridors_cross_section() {
        // The corridor's shell is built last: its deck, then the same quads.
        let mut corridor = State::fresh();
        corridor.rebuild();
        let end = corridor.mesh.nv;
        let g = vaulted(0, [0; 3]).graph;
        let vault = *g.parts().iter().find(|p| p.kind == host::VAULT).unwrap();
        for turn in 0..4 {
            let mut p = vault;
            (p.turn, p.at) = (turn, [0; 3]);
            let s = world(&[p], 0);
            assert_eq!(s.mesh.nv, 186);
            for (v, c) in s.mesh.verts[..186].iter().zip(&corridor.mesh.verts[end - 186..end]) {
                // Back into the room's own frame, centred on its deck.
                let local = |x: f32, z: f32| [rotate([1, 0], turn), rotate([0, 1], turn)].map(|[i, j]| x * i as f32 - z * j as f32);
                let ([x, y], [nx, ny]) = (local(v[0], v[2]), local(v[3], v[5]));
                // The section is symmetric, and turns 2 and 3 mirror it.
                let side = if turn > 1 { -1. } else { 1. };
                assert!(ab((x - 5.) * side - c[0]) < 0.01 && ab(v[1] - c[1]) < 0.01, "turn {turn}: {v:?} {c:?}");
                assert!(ab(nx * side - c[3]) < 1e-3 && ab(v[4] - c[4]) < 1e-3 && ab(ny) < 1e-3, "turn {turn}: {v:?} {c:?}");
                assert_eq!((v[7], v[8]), (c[7], c[8]));
                assert!(near(y, 0.) || near(y, 12.), "{y}");
            }
        }
        // The numbers of the issue.
        let mut s = world(&[vault], 0);
        s.mesh.verts[..186].iter_mut().for_each(|v| v[0] -= (vault.at[0] as f32 + 500.) / 100.);
        let at = |f: &dyn Fn(&[f32; 9]) -> bool| s.mesh.verts[..186].iter().filter(|v| f(*v)).count();
        assert!(at(&|v| near(ab(v[0]), 6.) && near(v[1], 1.)) > 0 && at(&|v| near(ab(v[0]), 6.) && near(v[1], 3.2)) > 0);
        assert_eq!(at(&|v| ab(v[0]) > 6.001 || v[1] > 6.201), 0);
        assert!(s.mesh.verts[..186].iter().map(|v| v[1]).fold(0., mx) > 6.19);
    }

    #[test]
    fn a_vault_is_closed_and_walks_like_the_corridor_in_every_turn() {
        let stops = ["fork", "fork.n", "cargo.s", "cargo", "cargo.n", "join.s", "join"];
        for (turn, offset) in TURNS {
            let m = vaulted(turn, offset);
            let g = &m.graph;
            let s = world(&m.parts, 0);
            let c = &s.collision;
            assert_eq!((s.mesh.nv, c.nsolid, c.nsupport), (m.budget.vertices, m.budget.solids, m.budget.supports));
            let mut stops = route(g, &stops);
            follow(&s, &stops);
            stops.reverse();
            follow(&s, &stops);
            // Sideways the body stops at the deck's edge, all along the room.
            let hall = cm(g.rooms[1].origin);
            for along in [-5.6, -3., 0., 4., 5.6] {
                for side in [-1., 1.] {
                    let world = |x: f32, y: f32| {
                        let ([i, j], [k, l]) = (rotate([1, 0], turn), rotate([0, 1], turn));
                        [hall[0] + x * i as f32 + y * k as f32, hall[1] + x * j as f32 + y * l as f32]
                    };
                    let [x, y] = world(0., along);
                    let mut p = player([x, y, hall[2]]);
                    assert!(!walk(&s, &mut p, world(side * 9., along)));
                    let edge = world(side * 4.65, along);
                    assert!(near(p.pos[0], edge[0]) && near(p.pos[1], edge[1]) && p.pos[2] == hall[2], "{:?} {edge:?}", p.pos);
                }
            }
            // Closed: from inside, every ray meets a surface that faces it, on
            // the profile or an end wall if the doorways are sealed. The lamp
            // hangs in the way of neither.
            let mut sealed = g.clone();
            sealed.openings.iter_mut().for_each(|o| o.connector = None);
            sealed.connectors.clear();
            let alone = world(&sealed.parts_lit(|_| false), 0);
            let across = rotate([1, 0], turn);
            for (s, sealed) in [(&s, false), (&alone, true)] {
                for (dx, height) in [(0., EYE_HEIGHT), (4.5, 0.3), (-3., 4.)] {
                    let from = [hall[0] + dx * across[0] as f32, hall[1] + dx * across[1] as f32, hall[2] + height];
                    for i in 0..60 {
                        for j in 0..120 {
                            // Never exactly along a face or an edge.
                            let (a, b) = ((i as f32 + 0.37) * PI / 60., (j as f32 + 0.41) * PI / 60.);
                            let dir = [a.sin() * b.cos(), a.sin() * b.sin(), a.cos()];
                            let (t, k) = hit(s, from, dir);
                            assert!(t < 50., "turn {turn}: a gap toward {dir:?}");
                            let (n, d) = (&s.mesh.verts[3 * k], to_render(dir));
                            assert!(n[3] * d[0] + n[4] * d[1] + n[5] * d[2] < 0., "turn {turn}: a back face toward {dir:?}");
                            if sealed {
                                let p = [0, 1, 2].map(|k| from[k] + dir[k] * t - hall[k]);
                                let [x, y] = [0, 1].map(|k| ab([across, rotate([0, 1], turn)][k].iter().zip(p).map(|(a, b)| *a as f32 * b).sum::<f32>()));
                                let z = p[2];
                                let arch = ab(sqr(x * x / 36. + (z - 3.2) * (z - 3.2) / 9.) - 1.) * 3. < 0.02;
                                assert!(near(y, 6.) || near(z, 0.) && x < 5.01 || near(x - 5., z) && z < 1.01 || near(x, 6.) && (0.99..3.21).contains(&z) || z > 3.19 && arch,
                                    "turn {turn}: {x} {y} {z}");
                            }
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn sealed_openings_and_walls_stop_the_body() {
        let g = compile(&graph::freight());
        let s = world(&g.parts(), 0);
        // Fork's east and south openings are sealed. The lamp above is trim.
        for to in [[5., 0.], [0., -5.], [5., -5.]] {
            let mut p = player([0., 0., 0.]);
            let reached = walk(&s, &mut p, to);
            assert!(!reached && p.pos[0].abs() <= 3. - PLAYER_RADIUS + 1e-3 && p.pos[1].abs() <= 3. - PLAYER_RADIUS + 1e-3, "{to:?}: {:?}", p.pos);
        }
        // Looking east from the eye: the sealed wall's inner face, 3 m out.
        assert!(near(aim(&s, [0., 0., EYE_HEIGHT], [1., 0., 0.]), 3.));
    }

    #[test]
    fn the_overpass_stacks_two_paths_in_any_orientation() {
        for deck in [400, 500] {
            for turn in 0..4 {
                let offset = [-900, 2500, 100];
                let g = compile(&transformed(&graph::overpass(deck), turn, offset));
                let s = world(&g.parts(), 0);
                let base = offset[2] as f32 / 100.;
                let top = base + deck as f32 / 100.;
                let centre = [offset[0] as f32 / 100., offset[1] as f32 / 100.];
                let at = |id: &str| route(&g, &[id])[0];
                // Below: west to east under the deck, staying at the lower floor.
                let mut low = player(at("w"));
                assert!(walk(&s, &mut low, centre) && low.pos[2] == base, "{:?}", low.pos);
                assert!(walk(&s, &mut low, [at("e")[0], at("e")[1]]) && low.pos[2] == base);
                // Above: south to north over the same point, staying on the deck.
                let mut high = player(at("s"));
                assert!(walk(&s, &mut high, centre) && near(high.pos[2], top), "{:?}", high.pos);
                assert!(walk(&s, &mut high, [at("n")[0], at("n")[1]]) && near(high.pos[2], top));
                // A shot from below meets the slab's underside, 20 cm under the
                // deck; one from above meets the deck.
                let up = aim(&s, [centre[0], centre[1], base + EYE_HEIGHT], [0., 0., 1.]);
                assert!(near(up, top - 0.2 - base - EYE_HEIGHT), "{up}");
                let down = aim(&s, [centre[0], centre[1], top + EYE_HEIGHT], [0., 0., -1.]);
                assert!(near(down, EYE_HEIGHT), "{down}");
                // A pickup on the deck is out of reach from the path below.
                let (lo, hi) = ([centre[0] - 0.8, centre[1] - 0.8, top + 0.3], [centre[0] + 0.8, centre[1] + 0.8, top + 1.]);
                let mut below = player([centre[0], centre[1], base]);
                let mut above = player([centre[0], centre[1], top]);
                assert!(!below.within(lo, hi) && above.within(lo, hi));
                // The deck's railings block a step off its edge; the floors
                // meet only by the stairs, so the route round is still walkable.
                let side = rotate([0, 1], turn).map(|v| v as f32 * 5.);
                assert!(!walk(&s, &mut above, [centre[0] + side[1], centre[1] - side[0]]) && near(above.pos[2], top));
                follow(&s, &route(&g, &["w", "w.e", "e.w", "e", "e.n", "ne.s", "ne", "ne.w", "n.e", "n"]));
                follow(&s, &route(&g, &["n", "n.s", "s.n", "s"]));
                below.pos = at("e");
                assert!(walk(&s, &mut below, [at("w")[0], at("w")[1]]) && below.pos[2] == base);
            }
        }
    }

    // The gantry of #152 from assets/maps: stairs up, a catwalk over the
    // tunnel to the exit and a ramp down, then the same assembly turned a
    // quarter turn. The runtime expands both through the same records.
    #[test]
    fn the_gantry_walks_over_and_under_its_catwalk_both_ways_in_any_orientation() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("assets/maps");
        let catalog = crate::rooms::maps::load(&dir, "assets/maps").unwrap();
        let source = &catalog.map("gantry").unwrap().map;
        let gantry = |at: &str| ["start", "start.n", "up.s", "up", "up.n", "down.s", "down", "down.n", "end.s", "end"].map(|s| format!("{at}/{s}"));
        let mut stops: Vec<String> = gantry("a").into();
        stops.extend(gantry("b"));
        stops.extend(["b/end.e", "r", "r.w", "l.e", "l"].map(String::from));
        let stops: Vec<&str> = stops.iter().map(String::as_str).collect();
        for (turn, offset) in [(0, [0; 3]), (1, [700, -1300, 200]), (2, [-400, 900, -100]), (3, [2500, 0, 50])] {
            let g = graph::compile(&catalog.templates, &transformed(source, turn, offset)).unwrap();
            let s = world(&g.parts(), 0);
            let c = &s.collision;
            assert_eq!((s.mesh.nv, c.nsolid, c.nsupport), (g.budget.vertices, g.budget.solids, g.budget.supports));
            let mut stops = route(&g, &stops);
            follow(&s, &stops);
            stops.reverse();
            follow(&s, &stops);
            // Over and under the first catwalk's midpoint.
            let base = offset[2] as f32 / 100.;
            let [x, y] = rotate([0, 2700], turn);
            let mid = [(x + offset[0]) as f32 / 100., (y + offset[1]) as f32 / 100.];
            let (l, r) = (route(&g, &["l"])[0], route(&g, &["r"])[0]);
            let mut low = player(l);
            assert!(walk(&s, &mut low, mid) && low.pos[2] == base, "{:?}", low.pos);
            // The tunnel's ceiling is 3 m up; from the catwalk, its grating.
            assert!(near(aim(&s, [mid[0], mid[1], base + EYE_HEIGHT], [0., 0., 1.]), 3. - EYE_HEIGHT));
            assert!(walk(&s, &mut low, [r[0], r[1]]) && low.pos[2] == base);
            let mut high = player(route(&g, &["a/up"])[0]);
            assert!(walk(&s, &mut high, mid) && near(high.pos[2], base + 4.), "{:?}", high.pos);
            assert!(near(aim(&s, [mid[0], mid[1], base + 4. + EYE_HEIGHT], [0., 0., -1.]), EYE_HEIGHT));
            // Railings stop a step off the catwalk or the landing, either side.
            let side = rotate([1, 0], turn).map(|v| v as f32 * 3.);
            for k in [-1., 1.] {
                let mut p = player(high.pos);
                assert!(!walk(&s, &mut p, [mid[0] + k * side[0], mid[1] + k * side[1]]) && near(p.pos[2], base + 4.));
                assert!((p.pos[0] - mid[0]).abs().max((p.pos[1] - mid[1]).abs()) <= 1. - PLAYER_RADIUS + 1e-3, "{:?}", p.pos);
                let landing = route(&g, &["b/down"])[0];
                let mut p = player(landing);
                let across = rotate([0, 1], turn).map(|v| v as f32 * 3.);
                assert!(!walk(&s, &mut p, [landing[0] + k * across[0], landing[1] + k * across[1]]) && near(p.pos[2], landing[2]));
            }
        }
    }

    #[test]
    fn a_breached_door_opens_the_path_for_walking_aiming_and_drawing() {
        for turn in [0, 1] {
            let g = compile(&transformed(&graph::freight(), turn, [300, -200, 0]));
            let o = opening(&g, "fork.n");
            let mut parts = g.parts();
            parts.push(g.door(o, 0));
            let (from, to) = (route(&g, &["fork"])[0], route(&g, &["cargo"])[0]);
            let dir = rotate([0, 1], turn).map(|v| v as f32);
            let ahead = [dir[0], dir[1], 0.];
            let eye = [from[0], from[1], EYE_HEIGHT];
            let intact = world(&parts, 0);
            let mut p = player(from);
            assert!(!walk(&intact, &mut p, [to[0], to[1]]));
            // Stopped at the door's face, 3 m out; the bolt hits the slab there.
            let travelled = (p.pos[0] - from[0]) * dir[0] + (p.pos[1] - from[1]) * dir[1];
            assert!(near(travelled, 3. - PLAYER_RADIUS), "{:?}", p.pos);
            assert!(near(aim(&intact, eye, ahead), 3.));
            let (start, end) = intact.mesh.targets[0];
            assert_eq!(end - start, 30, "four sides and the top");
            // One rebuild with the target destroyed updates every output.
            let breached = world(&parts, 1);
            assert_eq!(breached.mesh.nv, intact.mesh.nv - 30);
            assert_eq!(breached.collision.nsolid, intact.collision.nsolid - 1);
            assert_eq!(breached.mesh.targets[0].0, breached.mesh.targets[0].1);
            let mut p = player(from);
            assert!(walk(&breached, &mut p, [to[0], to[1]]));
            assert!(aim(&breached, eye, ahead) > 15., "the bolt now crosses the hall");
        }
    }

    #[test]
    fn sloped_faces_point_out_of_their_wedge_in_every_turn() {
        for turn in 0..4 {
            let mut ramp = host::Part::new(host::RAMP, [100, -200, 50], [1200, 300, 400], [2, 2, 0], host::WALK);
            ramp.turn = turn;
            let mut rail = host::Part::new(host::RAIL, [100, -200, 50], [1200, 0, 400], [2, -1, -1], 0);
            (rail.turn, rail.arg) = (turn, [90, 5, 0, 0]);
            let s = world(&[ramp], 0);
            // The wedge's centroid, in render space.
            let c = to_render(cm(ramp.point([800, 150, 133])));
            assert_eq!(s.mesh.nv, 30);
            for v in &s.mesh.verts[..s.mesh.nv] {
                let out = (v[0] - c[0]) * v[3] + (v[1] - c[1]) * v[4] + (v[2] - c[2]) * v[5];
                assert!(out > 0., "turn {turn}: {v:?}");
            }
            // The support climbs along the turned axis from the low end.
            let sup = s.collision.support[0];
            let low = cm(ramp.point([0, 150, 0]));
            assert!(near(probe(&[], &[sup], low, 10.).0, 0.5));
            assert!(near(probe(&[], &[sup], cm(ramp.point([600, 150, 0])), 10.).0, 2.5));
            // A rail is a two-sided strip: one face each way.
            let s = world(&[rail], 0);
            assert_eq!(s.mesh.nv, 12);
            assert!(s.mesh.verts[0][3] * s.mesh.verts[6][3] + s.mesh.verts[0][5] * s.mesh.verts[6][5] < -0.99);
        }
    }

    #[test]
    fn trim_is_drawn_and_hit_but_never_blocks() {
        let g = compile(&graph::freight());
        let mut parts = g.parts();
        // A pipe run across the fork at waist height, declared without SOLID.
        parts.push(host::Part::new(host::BOX, [-300, -10, 80], [600, 20, 20], [3; 3], 0));
        let s = world(&parts, 0);
        let mut p = player([0., -1., 0.]);
        assert!(walk(&s, &mut p, [0., 1.]) && p.pos[2] == 0.);
        assert!(near(aim(&s, [0., -1., 0.9], [0., 1., 0.]), 0.9));
        // The stairs' handrails are trim too: only the walls and the smooth
        // support decide where the body goes.
        let rails = g.parts().iter().filter(|p| p.kind == host::RAIL).count();
        assert_eq!(rails, 4);
        assert!(g.parts().iter().filter(|p| p.kind == host::RAIL).all(|p| p.flags & host::SOLID == 0));
    }

    // Sight (src/ray.rs) follows the same solids and supports as walking.
    #[test]
    fn sight_passes_trim_and_railings_but_no_deck_or_slope() {
        let g = compile(&graph::overpass(400));
        let s = world(&g.parts(), 0);
        let eye = 4. + EYE_HEIGHT;
        assert!(!s.collision.clear([0., 0., eye], [0., 0., EYE_HEIGHT]), "through the bridge's deck");
        // The bridge is 3 m wide. Its railings are solid bars 1 m tall.
        assert!(s.collision.clear([0., 0., eye], [2.5, 0., eye]), "over the railing");
        assert!(!s.collision.clear([0., 0., 4.5], [2.5, 0., 4.5]), "through the bar");
        let g = compile(&graph::freight());
        let mut parts = g.parts();
        // A pipe across the fork at eye height: a shot hits it, sight does not.
        parts.push(host::Part::new(host::BOX, [-300, -10, 155], [600, 20, 20], [3; 3], 0));
        let s = world(&parts, 0);
        assert!(near(aim(&s, [0., -1., EYE_HEIGHT], [0., 1., 0.]), 0.9));
        assert!(s.collision.clear([0., -1., EYE_HEIGHT], [0., 1., EYE_HEIGHT]), "past the pipe");
        // Halfway up a flight, across its handrail (5 cm off the wall, 90 to
        // 95 cm up) and through its smooth slope.
        let stairs = g.parts().into_iter().find(|p| p.kind == host::STAIRS).unwrap();
        let [run, width, rise] = stairs.size.map(i32::from);
        let at = |y: i32, z: i32| cm(stairs.point([run / 2, y, rise / 2 + z]));
        assert!(s.collision.clear(at(2, 92), at(width / 2, 92)), "across the handrail");
        assert!(!s.collision.clear(at(width / 2, 100), at(width / 2, -100)), "through the stairs");
        assert!(s.collision.clear(at(width / 2, 100), at(width / 2 + 50, 10)), "above the stairs");
    }

    // Themed maps (#154): the details and lights compiled on the host from
    // assets/maps, expanded into the runtime's own buffers in every
    // orientation. The routes stay walkable around solid details, which
    // block and take shots, and the runtime bakes the same probes.
    #[test]
    fn themed_maps_stay_walkable_and_bake_the_same_probes() {
        use crate::rooms::{lights as host_lights, maps};
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("assets/maps");
        let mut catalog = maps::load(&dir, "assets/maps").unwrap();
        catalog.weapons = maps::weapon_table(include_str!(concat!(env!("OUT_DIR"), "/weapons.txt")));
        let routes: [(&str, &[&[&str]]); 2] = [
            ("depot", &[&["fork", "fork.n", "cargo.s", "cargo", "cargo.n", "join.s", "join"], &["fork", "fork.w", "service/a.e", "service/a", "service/a.n", "service/b.s", "service/b", "service/b.e", "join.w", "join"]]),
            ("crossing", &[&["w", "w.e", "e.w", "e", "e.n", "ne.s", "ne", "ne.w", "n.e", "n"], &["n", "n.s", "s.n", "s"]]),
        ];
        for (id, stops) in routes {
            for (turn, offset) in [(0, [0; 3]), (1, [700, -1300, 200]), (2, [-400, 900, -100]), (3, [2500, 0, 50])] {
                let mut src = catalog.map(id).unwrap().clone();
                src.map = transformed(&src.map, turn, offset);
                let m = catalog.compile(&src).unwrap();
                let s = world(&m.parts, 0);
                let c = &s.collision;
                assert_eq!((s.mesh.nv, c.nsolid, c.nsupport), (m.budget.vertices, m.budget.solids, m.budget.supports), "{id} turn {turn}");
                for stops in stops {
                    let mut stops = route(&m.graph, stops);
                    follow(&s, &stops);
                    stops.reverse();
                    follow(&s, &stops);
                }
                // Walk at a support: the body stops at its face and a shot
                // from there meets it.
                let support = m.placements.iter().find(|p| p.fixture == "support" && p.solid).unwrap();
                let b = support.boxes[0];
                let host = m.hosts[support.host].volume;
                let centre = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2];
                // It stands against the nearest wall: approach from the
                // other side, starting 1 m out from its face.
                let gap = |k: usize| [b[k] - host[k], host[k + 3] - b[k + 3]];
                let axis = (0..2).min_by_key(|&k| gap(k)[0].min(gap(k)[1])).unwrap();
                let sign = if gap(axis)[1] < gap(axis)[0] { -1 } else { 1 };
                let face = if sign > 0 { b[axis + 3] } else { b[axis] };
                let mut from = [centre[0], centre[1], b[2]];
                from[axis] = face + sign * 100;
                let mut p = player(cm(from));
                let target = cm([centre[0], centre[1], b[2]]);
                assert!(!walk(&s, &mut p, [target[0], target[1]]), "{id} turn {turn}: walked through {b:?}");
                let face = face as f32 / 100.;
                assert!(near(ab(p.pos[axis] - face), PLAYER_RADIUS), "{id} turn {turn}: {:?} {face}", p.pos);
                let mut dir = [0.; 3];
                dir[axis] = -sign as f32;
                let eye = [cm(from)[0], cm(from)[1], b[2] as f32 / 100. + 1.];
                assert!(near(aim(&s, eye, dir), 1.), "{id} turn {turn}");
                // The runtime's lights module bakes the host's probes.
                let hosts: Vec<_> = m.hosts.iter().map(|h| crate::lights::Host { volume: h.volume, level: h.level }).collect();
                let lights: Vec<_> = m
                    .lights
                    .iter()
                    .map(|l| crate::lights::Light { at: l.at, colour: l.colour, intensity: l.intensity, radius: l.radius, shadow: l.shadow, flicker: l.flicker, host: l.host, cover: l.cover })
                    .collect();
                let (mut ours, mut theirs) = (vec![], vec![]);
                crate::lights::bake(&hosts, &lights, m.levels.len(), |level, x, y, h, p, rgb| ours.push((level, x, y, h, p, rgb)));
                host_lights::bake(&m.hosts, &m.lights, m.levels.len(), |level, x, y, h, p, rgb| theirs.push((level, x, y, h, p, rgb)));
                assert!(!ours.is_empty() && ours == theirs, "{id} turn {turn}");
            }
        }
    }
}

// The terminal of the shipped map (#156, #234), walked in the
// runtime's own collision with one branch closed by a blocker at a time.
#[cfg(test)]
mod terminal {
    use super::*;
    use crate::rooms::maps;

    // Floor centres of the terminal's rooms in gameplay metres: the map's own
    // frame moved to the service bay's far doorway, which is its entry.
    fn room(id: &str) -> [f32; 3] {
        let catalog = maps::load(std::path::Path::new("assets/maps"), "assets/maps").unwrap();
        let c = catalog.resolve(catalog.map("level").unwrap()).unwrap();
        let entry = c.graph.openings[c.graph.entry.unwrap()].center;
        let r = c.graph.rooms.iter().find(|r| r.id.strip_prefix("terminal/") == Some(id)).unwrap();
        let o = r.origin;
        [(o[0] - entry[0]) as f32 / 100., (o[1] - entry[1]) as f32 / 100. - SERVICE_START, o[2] as f32 / 100.]
    }

    // The level with the bay door breached, plus an optional blocker.
    fn level(blocker: Option<Solid>) -> Box<State> {
        let mut s = State::fresh();
        s.raze(1 << FIXED_DOOR);
        s.rebuild();
        if let Some(b) = blocker {
            let c = &mut s.collision;
            c.solid[c.nsolid] = b;
            c.nsolid += 1;
        }
        s
    }

    // Walk room centre to room centre in 50 ms frames; the feet must arrive
    // on each room's floor. Returns the first leg that fails.
    fn route(s: &State, ids: &[&str]) -> Result<(), String> {
        let c = &s.collision;
        let mut p = Player { pos: room(ids[0]), vz: 0., airborne: false, yaw: 0., pitch: 0. };
        for pair in ids.windows(2) {
            let to = room(pair[1]);
            let mut arrived = false;
            for _ in 0..2000 {
                let d = [to[0] - p.pos[0], to[1] - p.pos[1]];
                let l = sqr(d[0] * d[0] + d[1] * d[1]);
                if l < 0.01 {
                    arrived = true;
                    break;
                }
                let k = mn(4.5 * 0.05, l) / l;
                p.walk(&c.solid[..c.nsolid], &c.support[..c.nsupport], [d[0] * k, d[1] * k], 0.05);
            }
            if !arrived || ab(p.pos[2] - to[2]) > 0.01 {
                return Err(format!("{} → {} stopped at {:?}", pair[0], pair[1], p.pos));
            }
        }
        Ok(())
    }

    const MAIN: [&str; 5] = ["fork", "cargo", "join", "vault", "join"];
    const SERVICE: [&str; 6] = ["fork", "a", "node", "b", "join", "vault"];

    fn back(r: &[&'static str]) -> Vec<&'static str> {
        r.iter().rev().copied().collect()
    }

    #[test]
    fn each_branch_walks_both_ways_with_the_other_closed() {
        let open = level(None);
        for r in [&MAIN[..], &SERVICE[..]] {
            route(&open, r).unwrap();
            route(&open, &back(r)).unwrap();
        }
        // Close the corridor from the fork into the cargo hall.
        let fork = room("fork");
        let main = level(Some([-1.5, fork[1] + 4., 0., 1.5, fork[1] + 4.2, 3.]));
        route(&main, &SERVICE).unwrap();
        route(&main, &back(&SERVICE)).unwrap();
        assert!(route(&main, &MAIN[..2]).is_err(), "the cargo route is closed");
        // Close the upper tunnel between bend A and the node.
        let a = room("a");
        let service = level(Some([a[0] - 1.5, a[1] + 4., a[2], a[0] + 1.5, a[1] + 4.2, a[2] + 3.]));
        route(&service, &MAIN).unwrap();
        route(&service, &back(&MAIN)).unwrap();
        assert!(route(&service, &SERVICE).is_err(), "the maintenance route is closed");
        // The store is a detour off the tunnel, on its floor.
        route(&open, &["fork", "a", "node", "store", "node", "b", "join"]).unwrap();
    }

    #[test]
    fn no_lateral_shortcut_between_the_routes() {
        let s = level(None);
        let c = &s.collision;
        // From the hall west and east, 2 m short of its midpoint between the
        // crates and the supports, and from the tunnel node east.
        let hall = room("cargo");
        let hall = [hall[0], hall[1] - 2., hall[2]];
        for (from, dir, wall) in [(hall, -1., -5.), (hall, 1., 5.), (room("node"), 1., -16.)] {
            let mut p = Player { pos: from, vz: 0., airborne: false, yaw: 0., pitch: 0. };
            for _ in 0..200 {
                p.walk(&c.solid[..c.nsolid], &c.support[..c.nsupport], [dir * 0.225, 0.], 0.05);
            }
            let stop = wall - dir * PLAYER_RADIUS;
            assert!(ab(p.pos[0] - stop) < 0.02 && p.pos[2] == from[2], "{:?}", p.pos);
        }
        // The two centrelines are 18 m apart at the midpoint.
        assert_eq!(room("cargo")[0] - room("node")[0], 18.);
    }

    #[test]
    fn the_boost_stands_on_the_store_floor() {
        let boosts: Vec<_> = State::fresh().entities.iter().filter(|e| e.kind == Boost).map(|e| e.at).collect();
        assert_eq!(boosts, [room("store")]);
    }
}

// The contact map is baked again only around the footprints that change (ADR-0068).
#[cfg(test)]
mod contact {
    use super::*;

    // Rebuild with a cleared alpha, which every baked texel sets, and return
    // how many were baked. The flag must agree.
    fn baked(s: &mut State) -> usize {
        s.collision.contact.iter_mut().for_each(|t| t[3] = 0);
        let changes = s.rebuild();
        let n = s.collision.contact.iter_mut().filter(|t| t[3] != 0).count();
        s.collision.contact.iter_mut().for_each(|t| t[3] = 255);
        assert_eq!(changes, if n > 0 { WORLD_REBUILT | CONTACT_CHANGED } else { WORLD_REBUILT });
        n
    }

    // The map must equal a bake of all its texels.
    fn check(s: &mut State, what: &str) {
        let partial = s.collision.contact.to_vec();
        assert!(s.collision.bake_contact(&[]));
        assert!(partial == s.collision.contact, "{what}: differs from a full bake");
    }

    // The entity and all that stands on it.
    fn mask(id: usize) -> u64 {
        let last = entity::destroy(&mut State::fresh().entities[..TARGETS], id);
        (id..=last).map(|i| 1 << i).sum()
    }

    #[test]
    fn a_partial_bake_equals_a_full_one() {
        let mut s = State::fresh();
        assert_eq!(baked(&mut s), CW * CH, "a new game bakes the whole map");
        check(&mut s, "new game");
        assert_eq!(baked(&mut s), 0, "nothing changed");
        let mut crates = 0;
        for id in 0..TARGETS {
            // Alone: destroy it, then put it back.
            for destroyed in [mask(id), 0] {
                s.raze(destroyed);
                let n = baked(&mut s);
                check(&mut s, &format!("target {id}, destroyed {destroyed:#x}"));
                // Only the hall's crates stand in the map. The widest are
                // 1.2 m, stacked at an offset, plus 0.32 m a side.
                if id >= LIGHT {
                    assert_eq!(n, 0, "target {id} has no footprint in the map");
                } else if n > 0 {
                    crates += 1;
                    assert!(n <= 44 * 44, "target {id} bakes {n} texels");
                }
            }
        }
        assert!(crates >= 2 * 4, "{crates} bakes for hall crates");
        for id in 0..TARGETS {
            entity::destroy(&mut s.entities[..TARGETS], id);
            baked(&mut s);
            check(&mut s, &format!("targets up to {id}"));
        }
        s.entities.iter_mut().filter(|e| e.kind == Boost).for_each(|e| e.state = 1);
        assert_eq!(baked(&mut s), 0, "a boost has no footprint");
        check(&mut s, "boost");
    }

    #[test]
    fn footprints_compare_as_a_set() {
        let mut s = State::fresh();
        s.rebuild();
        let mut old = s.collision.feet[..s.collision.nfeet].to_vec();
        old.reverse();
        assert!(!s.collision.bake_contact(&old), "order does not matter");
        // One beside the map changes nothing in it.
        for f in [[9., 0., 0., 10., 1., 1.], [-10., 0., 0., -9., 1., 1.], [0., 0., -30., 1., 1., -29.], [0., 0., 29., 1., 1., 30.]] {
            old.push(f);
            assert!(!s.collision.bake_contact(&old), "{f:?}");
            old.pop();
        }
    }
}
