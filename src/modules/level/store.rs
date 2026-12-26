//! What a level is kept in: its triangles, and what stops and carries bodies.
use super::collision::{self, Solid, Support};
use super::geometry::{Triangles, Vertex};
use super::layout::MAX_VERTICES;
use super::map::{DOORS, TARGETS};
use super::math::Vec3;
use super::ray::GROUPS;
use super::shapes::{Profile, Shapes};

pub(super) struct Mesh {
    pub(super) verts: [Vertex; MAX_VERTICES], // the last value is the material layer
    pub(super) targets: [(usize, usize); TARGETS], // each entity's triangles, empty without any
    pub(super) nv: usize,
    pub(super) bounds: [[f32; 6]; GROUPS], // of each 64 triangles, see src/modules/level/ray.rs
    pub(super) profile: Profile,
    pub(super) mark: usize, // first vertex of the target a structural part is emitting
}

impl Mesh {
    pub(super) const NEW: Mesh = Mesh {
        verts: [[0.; _]; MAX_VERTICES],
        targets: [(0, 0); TARGETS],
        nv: 0,
        bounds: [[0.; 6]; GROUPS],
        profile: Profile::NEW,
        mark: 0,
    };
}

impl Triangles for Mesh {
    fn vertex(&mut self, v: Vertex) {
        self.verts[self.nv] = v;
        self.nv += 1;
    }
}

impl Shapes for Mesh {
    fn count(&self) -> usize {
        self.nv
    }

    fn since(&mut self, start: usize) -> &mut [Vertex] {
        &mut self.verts[start..self.nv]
    }

    fn profile(&mut self) -> &mut Profile {
        &mut self.profile
    }
}

// The hand-written level and the map's parts. rooms.rs checks the total.
pub(super) const SOLIDS: usize = 320;

pub(super) struct Collision {
    pub(super) solid: [Solid; SOLIDS], // Z-up gameplay boxes
    pub(super) support: [Support; 9],  // walkable floors and slopes, and a game's own ground
    pub(super) nsupport: usize,
    pub(super) nsolid: usize,
    // Per lift door: its slab at rest, for its solid and reach volumes, and the
    // index of the slab's solid, SOLIDS while it is destroyed.
    pub(super) lift: [Solid; DOORS],
    pub(super) moving: [usize; DOORS],
}

impl Collision {
    pub(super) const NEW: Collision = Collision {
        solid: [[0.; 6]; SOLIDS],
        support: [[0.; 7]; 9],
        nsupport: 0,
        nsolid: 0,
        lift: [[0.; 6]; DOORS],
        moving: [0; DOORS],
    };

    /// Whether the line from `a` to `b` is free (`clear` in src/modules/collision/collision.rs).
    pub(super) fn clear(&self, a: Vec3, b: Vec3) -> bool {
        collision::clear(&self.solid[..self.nsolid], &self.support[..self.nsupport], a, b)
    }
}
