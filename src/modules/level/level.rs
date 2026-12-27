//! The level of the page: the map that the build hands over (src/modules/environment/map.rs),
//! expanded into the mesh and the collision, and the rooms and lamps of its triangles.
use super::collision;
use super::geometry::{Triangles, FIT};
use super::layout::{CONTACT_CHANGED, LAYER_SPAN, MAX_VERTICES, SHADOW_REACH, WORLD_REBUILT};
use super::lighting::{faced, host};
use super::lights;
use super::map::*;
use super::math::{mn, mx};
use super::mesh;
use super::scatter;
use super::shapes::{dist, render_box, Shapes};
use super::state::Core;
use super::store::SOLIDS;
use super::structure::{self, Part};

/// The operators of `mesh::build` that the page has code for: those its meshes use, and
/// all for the tests and tools.
pub(super) const OPS: u8 = if cfg!(any(test, feature = "map-walk", feature = "preview-api")) { !0 } else { MESH_OPS };

const _: () = assert!(LEVEL_VERTICES <= MAX_VERTICES, "the level's mesh is over capacity");
// The records' flags are those of a box.
const _: () = assert!(FIT == structure::FIT as i32 && structure::BEVEL == 1 << 4);
const SOLID: i32 = structure::SOLID as i32;
const REST: i32 = structure::REST as i32;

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
    /// A box as `Triangles::cuboid` builds it. SOLID makes it block the player, and REST
    /// leaves a footprint in the contact map.
    pub(super) fn cuboid(&mut self, x: f32, y: f32, z: f32, X: f32, Y: f32, Z: f32, side: i32, bottom: i32, top: i32, flags: i32) {
        if flags & SOLID != 0 {
            self.collision.solid[self.collision.nsolid] = collision::solid(x, y, z, X, Y, Z);
            self.collision.nsolid += 1;
        }
        if flags & REST != 0 {
            self.contact.foot(x, y, z, X, Y, Z);
        }
        self.mesh.cuboid(x, y, z, X, Y, Z, side, bottom, top, flags);
    }

    /// Expand the level's records again (src/modules/environment/structure.rs), without the targets
    /// in `gone`, a bit each. `dress` gives each record as it is now, or none if it is
    /// not loaded, and `more` adds what no record has. The host lists objects before
    /// the shells, so depth testing skips hidden fragments.
    /// Returns the WORLD_CHANGES bits for JS: the mesh, and the contact map if
    /// `contact` and its bytes were baked again (ADR-0068).
    pub(super) fn rebuild(&mut self, gone: u64, contact: bool, dress: impl Fn(&Part) -> Option<Part>, more: impl FnOnce(&mut Core)) -> usize {
        let (feet, nfeet) = (self.contact.feet, self.contact.nfeet);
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
        if contact && self.contact.bake(&feet[..nfeet]) { WORLD_REBUILT | CONTACT_CHANGED } else { WORLD_REBUILT }
    }

    fn clear(&mut self) {
        self.mesh.nv = 0;
        self.contact.nfeet = 0;
        self.collision.nsolid = 0;
        self.collision.nsupport = 0;
        self.collision.moving = [SOLIDS; DOORS];
    }

    /// Development API (feature `map-walk`, #155): replace the world with a
    /// compiled map's structural records, expanded as `rebuild` does. Movement
    /// then runs over the map's own solids and supports. Lighting and contact
    /// keep the level's.
    #[cfg(feature = "map-walk")]
    pub(super) fn load_map(&mut self, (parts, runs): (&[Part], &[scatter::Run])) {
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
        self.mesh.face(out, mat);
    }

    /// The baked room's cross-section for the bounce bake: its deck, then the
    /// profile its record `p` draws.
    fn bake_planes(&mut self, p: &Part) {
        let m = |cm: i16| cm as f32 / 100.;
        let foot = m(p.size[0]) / 2.;
        let [spring, flare] = [m(p.arg[0]), m(p.arg[1])];
        self.mesh.profile.count = 0;
        self.mesh.line(-foot, 0., foot, 0., 0);
        self.mesh.vault_profile(foot, [foot + flare, spring, m(p.size[2]) - spring], p.mat.map(i32::from));
        self.lighting.npl = 0;
        for i in 1..self.mesh.profile.count {
            let (a, b) = (self.mesh.profile.points[i - 1], self.mesh.profile.points[i]);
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

    /// Note in every triangle of the level which hosts it faces: those a little in
    /// front of its corners, seen from just inside them, and of its sides' middles.
    pub(super) fn assign_hosts(&mut self) {
        let hosts = self.lighting.level.hosts();
        for t in self.mesh.verts[..self.mesh.nv].chunks_exact_mut(3) {
            let sum = [0, 1, 2].map(|k| t[0][k] + t[1][k] + t[2][k]);
            let (mut low, mut high) = (lights::MAX_HOSTS, 0);
            // The far corner's weight, against the sum of all three.
            for w in [0.94, -0.47] {
                for v in t.iter() {
                    let h = host(hosts, [0, 1, 2].map(|k| v[k] * w + sum[k] * (1. - w) / 3. + v[k + 3] * 0.05));
                    low = low.min(h);
                    high = high.max(h);
                }
            }
            for v in t {
                v[8] += (LAYER_SPAN * (low + lights::MAX_HOSTS * high)) as f32;
            }
        }
    }

    /// The lamps that shine in a room which the triangles from vertex `from` to
    /// `to` face, and as far as those, a bit for each. A door only moves up and down,
    /// so the distance is that on the level.
    pub(super) fn shining(&self, (from, to): (usize, usize)) -> u64 {
        let light = &self.lighting.level.buffer;
        let (mut lamps, mut low, mut high) = (0, [1e9; 2], [-1e9; 2]);
        for v in &self.mesh.verts[from..to] {
            let [a, b] = faced(v);
            lamps |= light.lists[a][0] | light.lists[b][0];
            for k in 0..2 {
                low[k] = mn(low[k], v[2 * k]);
                high[k] = mx(high[k], v[2 * k]);
            }
        }
        for (i, l) in light.lamps.iter().enumerate() {
            let [x, z] = [0, 1].map(|k| mx(mx(low[k] - l.at[2 * k], l.at[2 * k] - high[k]), 0.));
            let reach = l.at[3] * SHADOW_REACH;
            if x * x + z * z > reach * reach {
                lamps &= !(1 << i);
            }
        }
        lamps
    }

    /// Those triangles moved or go: draw these lamps' shadow maps again.
    pub(super) fn unshadow(&mut self, triangles: (usize, usize)) {
        self.lighting.stale |= self.shining(triangles);
    }
}

// Records in gameplay centimetres become render boxes in metres through the
// one conversion, `to_render` in src/core/geometry.rs.
impl structure::Sink for Core {
    // Host tests expand room graphs with every kind.
    const KINDS: u32 = if cfg!(test) || cfg!(feature = "map-walk") { !0 } else { PART_KINDS };

    fn block(&mut self, lo: [i32; 3], hi: [i32; 3], mat: [i8; 3], flags: u8) {
        let [side, bottom, top] = mat.map(i32::from);
        let [x, y, z, X, Y, Z] = render_box(lo, hi);
        self.cuboid(x, y, z, X, Y, Z, side, bottom, top, flags as i32);
    }

    fn quad(&mut self, c: [[i32; 3]; 4], mat: i8) {
        self.mesh.face(c.map(|q| q.map(|cm| cm as f32)), mat);
    }

    fn pipe(&mut self, lo: [i32; 3], hi: [i32; 3], across: bool, mat: i8, cap: i8) {
        self.mesh.pipe(lo, hi, across, mat, cap);
    }

    fn vault(&mut self, lo: [i32; 3], hi: [i32; 3], across: bool, spring: i32, flare: i32, rib: i32, mat: [i8; 3]) {
        self.mesh.vault(lo, hi, across, spring, flare, rib, mat);
    }

    fn mesh(&mut self, which: usize, _: usize, at: [i32; 3], turn: u8) {
        self.sculpt(MESHES[which], at, turn, 1);
    }

    fn support(&mut self, lo: [i32; 2], hi: [i32; 2], z: [i32; 2], axis: usize) {
        let c = &mut self.collision;
        c.support[c.nsupport] = collision::support(lo, hi, z, axis);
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
