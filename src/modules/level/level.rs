//! The level of the page: what the build hands to this module (rooms.rs), and its records
//! expanded into the mesh and the collision.
use super::collision::SOLIDS;
use super::layout::{CONTACT_CHANGED, MAX_VERTICES, WORLD_REBUILT};
use super::math::PI;
use super::mesh;
use super::part_pack::{PartLook, Reader};
use super::scatter::{self, Run};
use super::shapes::dist;
use super::state::Core;
use super::structure::{self, Part};

include!(concat!(env!("OUT_DIR"), "/level.rs"));

/// The operators of `mesh::build` that the page has code for: those its meshes use, and
/// all for the tests and tools.
pub(super) const OPS: u8 = if cfg!(any(test, feature = "map-walk", feature = "preview-api")) { !0 } else { MESH_OPS };

const _: () = assert!(LEVEL_VERTICES <= MAX_VERTICES, "the level's mesh is over capacity");

/// The level's structural records, unpacked one at a time.
pub(super) fn records() -> Reader<'static> {
    Reader::new(&LOOKS, &STREAM)
}

/// A record of any map, whose meshes are numbered as in `assets/meshes`: MESHES has all of
/// those after the page's own.
#[cfg(any(test, feature = "map-walk"))]
pub(super) fn numbered(p: &Part) -> Part {
    let mut p = *p;
    if p.kind == structure::MESH {
        p.arg[0] += LEVEL_MESHES as i16;
    }
    p
}

impl Core {
    /// Expand the level's records again (src/modules/level/structure.rs), without the targets
    /// in `gone`, a bit each. `dress` gives each record as it is now, or none if it is
    /// not loaded, and `more` adds what no record has. The host lists objects before
    /// the shells, so depth testing skips hidden fragments.
    /// Returns the WORLD_CHANGES bits for JS: the mesh, and the contact map if
    /// `contact` and its bytes were baked again (ADR-0068).
    pub(super) fn rebuild(&mut self, gone: u64, contact: bool, dress: impl Fn(&Part) -> Option<Part>, more: impl FnOnce(&mut Core)) -> usize {
        let (feet, nfeet) = (self.collision.feet, self.collision.nfeet);
        self.gone = gone;
        self.clear();
        // What is not loaded has no triangles to hit.
        self.mesh.targets = [(0, 0); TARGETS];
        let (mut i, mut shell) = (0, None);
        scatter::replay(records(), &RUNS, |p| {
            if i == BAKED {
                shell = Some(*p);
            }
            i += 1;
            if let Some(p) = dress(p) {
                structure::expand(&p, self);
            }
        });
        more(self);
        if let Some(p) = shell {
            self.bake_planes(&p);
        }
        self.assign_hosts();
        self.mesh.bound();
        // The contact map is the baked room's. A restart bakes all of it again.
        if contact && self.collision.bake_contact(&feet[..nfeet]) { WORLD_REBUILT | CONTACT_CHANGED } else { WORLD_REBUILT }
    }

    fn clear(&mut self) {
        self.mesh.nv = 0;
        self.collision.nfeet = 0;
        self.collision.nsolid = 0;
        self.collision.nsupport = 0;
        self.collision.moving = [SOLIDS; DOORS];
    }

    /// Development API (feature `map-walk`, #155): replace the world with a
    /// compiled map's structural records, expanded as `rebuild` does. Movement
    /// then runs over the map's own solids and supports. Lighting and contact
    /// keep the level's.
    #[cfg(feature = "map-walk")]
    pub(super) fn load_map(&mut self, (parts, runs): (&[Part], &[Run])) {
        self.clear();
        scatter::expand(parts, runs, |p| structure::expand(&numbered(p), self));
        self.mesh.bound();
    }

    /// The faces of a mesh, from its stream, with its origin `at` a place in centimetres and
    /// after `turn` quarter turns. A `side` of -1 first mirrors it to the left.
    #[inline(never)]
    pub(super) fn sculpt(&mut self, stream: &[i8], at: [i32; 3], turn: u8, side: i32) {
        mesh::build::<OPS>(stream, |c, mat| self.sculpted(c, at, mat, turn, side));
    }

    #[inline(never)]
    fn sculpted(&mut self, c: &mesh::Corners, at: [i32; 3], mat: i8, turn: u8, side: i32) {
        let mut out = *c;
        for i in 0..4 {
            // A mirror image's corners run backwards.
            let [x, y, z] = c[if side > 0 { i } else { i ^ 3 }];
            let [x, y] = structure::rotate([side as f32 * x, y], turn);
            // Zero stays positive.
            out[i] = [x + at[0] as f32, y + at[1] as f32, z + at[2] as f32];
        }
        self.face(out, mat);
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
}

// Records in gameplay centimetres become render boxes in metres through the
// one conversion in src/modules/level/movement.rs: gameplay (x, y, z) is render (x, z, -y).
impl structure::Sink for Core {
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

    fn mesh(&mut self, which: usize, _: usize, at: [i32; 3], turn: u8) {
        self.sculpt(MESHES[which], at, turn, 1);
    }

    fn support(&mut self, lo: [i32; 2], hi: [i32; 2], z: [i32; 2], axis: usize) {
        let m = |cm: i32| cm as f32 / 100.;
        let c = &mut self.collision;
        c.support[c.nsupport] = [m(lo[0]), m(lo[1]), m(hi[0]), m(hi[1]), m(z[0]), m(z[1]), axis as f32];
        c.nsupport += 1;
    }

    fn begin(&mut self, target: i8) -> bool {
        self.mesh.mark = self.mesh.nv;
        let intact = self.gone >> target & 1 == 0;
        // The lift's solid follows its slab: step() raises it with the door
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
