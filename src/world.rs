use crate::*;

#[inline(never)]
pub(super) fn mx(a: f32, b: f32) -> f32 {
    if a > b { a } else { b }
}
pub(super) const FIT: i32 = structure::FIT as i32;
pub(super) const SOLID: i32 = structure::SOLID as i32;
pub(super) const REST: i32 = structure::REST as i32;

use entity::Kind::*;
use entity::{Enemy, Gait, Model, Recipe, Spawn, Walker};
#[allow(unused_imports)] // Not every level has enemies, and with legs.
use entity::{Joint, Leg};

include!(concat!(env!("OUT_DIR"), "/rooms.rs"));

use part_pack::{PartLook, Reader};
use scatter::Run;
use structure::Part;

const _: () = assert!(LEVEL_VERTICES <= MAX_VERTICES, "the level's mesh is over capacity");

// Entities: the cargo, the lamps from LIGHT on, the lift, the map's door, and
// then its boosts.
pub(super) const LIFT: usize = LIGHT + BREAKABLE;
pub(super) const FIXED_DOOR: usize = LIFT + 1;
/// Whether the level has its lift and its door. Without them it has no
/// pickups either (rooms.rs).
pub(super) const LIFTED: bool = TARGETS > LIFT;
/// The lift doors: the baked room's and, with an island, the airlock's two.
pub(super) const DOORS: usize = 1 + 2 * ISLAND as usize;
pub(super) const LIFTS: [usize; 3] = [LIFT, FIXED_DOOR + 1, FIXED_DOOR + 2];
pub(super) const TARGETS: usize = ENTITIES.len();

/// The level's structural records, unpacked one at a time.
pub(super) fn records() -> Reader<'static> {
    Reader::new(&LOOKS, &STREAM)
}

impl State {
    /// A flat face with its corners in gameplay centimetres.
    pub(super) fn face(&mut self, c: mesh::Corners, mat: i8) {
        let p = c.map(|q| to_render(q.map(|cm| cm / 100.)));
        let (u, v) = (sub(p[1], p[0]), sub(p[2], p[0]));
        let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        let l = sqr(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]);
        // World-space UVs on the two axes the face spans most.
        let a = if ab(n[0]) >= mx(ab(n[1]), ab(n[2])) { 0 } else if ab(n[1]) >= ab(n[2]) { 1 } else { 2 };
        let (i, j) = ([2, 0, 0][a], [1, 2, 1][a]);
        self.quad(&p.map(|q| [q[0], q[1], q[2], n[0] / l, n[1] / l, n[2] / l, q[i] * 0.5, q[j] * 0.5, mat as f32]));
    }

    // Expand the level's records (src/structure.rs). The host lists objects
    // before the shells, so depth testing skips hidden fragments.
    // Returns the WORLD_CHANGES bits for JS: the mesh, and the contact map
    // when its bytes were baked again (ADR-0068).
    pub(super) fn rebuild(&mut self) -> usize {
        let (feet, nfeet) = (self.collision.feet, self.collision.nfeet);
        self.mesh.nv = 0;
        self.collision.nfeet = 0;
        self.collision.nsolid = 0;
        self.collision.nsupport = 0;
        self.collision.moving = [SOLIDS; DOORS];
        // What is not loaded has no triangles to hit.
        self.mesh.targets = [(0, 0); TARGETS];
        let (mut i, mut shell) = (0, None);
        scatter::replay(records(), &RUNS, |p| {
            if i == BAKED {
                shell = Some(*p);
            }
            i += 1;
            if self.loaded((p.at[1] as i32).min(p.point(p.size.map(i32::from))[1])) {
                structure::expand(&Part { mat: self.lock_look(p.at[1], p.mat), ..*p }, self);
            }
        });
        // The map's pickups (#156), drawn where step() collects them: a green
        // box for a boost and a blue cross for health, three bars about one centre.
        for id in 0..TARGETS * GAME as usize {
            let e = self.entities[id];
            let here = e.state == 0 && self.loaded((e.at[1] * 100.) as i32);
            let mut bar = |a: f32, b: f32, c: f32, m: i32| {
                let [x, y, z] = [e.at[0], e.at[2] + 0.65, -e.at[1]];
                self.cuboid(x - a, y - b, z - c, x + a, y + b, z + c, m, -1, m, FIT);
            };
            match e.kind {
                _ if !here => {}
                Kind::Boost => bar(0.35, 0.35, 0.35, 12),
                Kind::Health => {
                    for i in 0..3 {
                        let [a, b, c] = [0, 1, 2].map(|k| if k == i { 0.35 } else { 0.11 });
                        bar(a, b, c, 13);
                    }
                }
                _ => {}
            }
        }
        if let Some(p) = shell {
            self.bake_planes(&p);
        }
        self.assign_hosts();
        self.mesh.bound();
        // The contact map is the baked room's. A restart bakes all of it again.
        if self.place != PLACE_LEVEL {
            return WORLD_REBUILT;
        }
        if self.collision.bake_contact(&feet[..nfeet]) { WORLD_REBUILT | CONTACT_CHANGED } else { WORLD_REBUILT }
    }

    /// Development API (feature `map-walk`, #155): replace the world with a
    /// compiled map's structural records, expanded as `rebuild` does. Movement
    /// then runs over the map's own solids and supports. Lighting and contact
    /// keep the level's.
    #[cfg(feature = "map-walk")]
    pub(super) fn load_map(&mut self, (parts, runs): (&[Part], &[Run])) {
        self.mesh.nv = 0;
        self.collision.nfeet = 0;
        self.collision.nsolid = 0;
        self.collision.nsupport = 0;
        self.collision.moving = [SOLIDS; DOORS];
        scatter::expand(parts, runs, |p| structure::expand(p, self));
        self.mesh.bound();
    }

    /// The baked room's cross-section for the bounce bake: its deck, then the
    /// profile its record `p` draws.
    fn bake_planes(&mut self, p: &Part) {
        let m = |cm: i16| cm as f32 / 100.;
        let foot = m(p.size[0]) / 2.;
        let [spring, flare] = [m(p.arg[0]), m(p.arg[1])];
        self.mesh.np = 0;
        self.line(-foot, 0., foot, 0., 0);
        self.vault_profile(foot, [foot + flare, spring, m(p.size[2]) - spring], p.mat.map(i32::from));
        self.lighting.npl = 0;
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
    const KINDS: u32 = if cfg!(test) || cfg!(feature = "map-walk") { !0 } else { PART_KINDS };

    fn block(&mut self, lo: [i32; 3], hi: [i32; 3], mat: [i8; 3], flags: u8) {
        let m = |cm: i32| cm as f32 / 100.;
        let [side, bottom, top] = mat.map(i32::from);
        self.cuboid(m(lo[0]), m(lo[2]), m(-hi[1]), m(hi[0]), m(hi[2]), m(-lo[1]), side, bottom, top, flags as i32);
    }

    fn quad(&mut self, c: [[i32; 3]; 4], mat: i8) {
        self.face(c.map(|q| q.map(|cm| cm as f32)), mat);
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
    fn vault(&mut self, lo: [i32; 3], hi: [i32; 3], across: bool, spring: i32, flare: i32, rib: i32, mat: [i8; 3]) {
        let m = |cm: i32| cm as f32 / 100.;
        let start = self.mesh.nv;
        let (x, foot) = if across { (m(lo[1] + hi[1]) / 2., m(hi[1] - lo[1]) / 2.) } else { (m(lo[0] + hi[0]) / 2., m(hi[0] - lo[0]) / 2.) };
        let (z0, z1) = if across { (m(lo[0]), m(hi[0])) } else { (m(-hi[1]), m(-lo[1])) };
        self.mesh.np = 0;
        let arch = [foot + m(flare), m(spring), m(hi[2] - lo[2] - spring)];
        let mat = mat.map(i32::from);
        if rib > 0 {
            self.upper(arch, mat[0], -1);
        } else {
            self.vault_profile(foot, arch, mat);
        }
        self.sweep(z0, z1, m(rib));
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
        let intact = self.entities[target as usize].hp > 0;
        // The lift's solid follows its slab: frame() raises it with the door
        // before movement.
        for i in 0..DOORS * LIFTED as usize {
            if target as usize == LIFTS[i] && intact {
                self.collision.moving[i] = self.collision.nsolid;
            }
        }
        intact
    }

    fn end(&mut self, target: i8) {
        self.mesh.targets[target as usize] = (self.mesh.mark, self.mesh.nv);
        let c = &mut self.collision;
        for i in 0..DOORS * LIFTED as usize {
            if c.moving[i] < c.nsolid {
                c.lift[i] = c.solid[c.moving[i]];
            }
        }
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
        let mut r = if old.is_empty() { [-999., -999., 999., 999.] } else { [999., 999., -999., -999.] };
        for f in old.iter().chain(feet) {
            if !old.contains(f) || !feet.contains(f) {
                r = [mn(r[0], f[0]), mn(r[1], f[2]), mx(r[2], f[3]), mx(r[3], f[5])];
            }
        }
        // Negative values convert to 0, so a rectangle beside the map is empty.
        let texel = |v: f32, n: usize| ((v * 20.) as usize).min(n);
        let (x0, x1) = (texel(r[0] - 0.32 - CONTACT_AT[0], CW), texel(r[2] + 0.37 - CONTACT_AT[0], CW));
        let (z0, z1) = (texel(r[1] - 0.32 - CONTACT_AT[1], CH), texel(r[3] + 0.37 - CONTACT_AT[1], CH));
        for i in z0 * CW..z1 * CW {
            if i % CW < x0 || i % CW >= x1 {
                continue;
            }
            let x = ((i % CW) as f32 + 0.5) * 0.05 + CONTACT_AT[0];
            let z = ((i / CW) as f32 + 0.5) * 0.05 + CONTACT_AT[1];
            let [x0, z0, x1, z1] = BAKED_ROOM;
            let mut d = [mn(mn(x - x0, x1 - x), mn(z - z0, z1 - z)), 9.];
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

#[cfg(test)]
#[path = "tests/world_structures.rs"]
mod structures;

#[cfg(test)]
#[path = "tests/world_terminal.rs"]
mod terminal;

#[cfg(test)]
#[path = "tests/world_contact.rs"]
mod contact;
