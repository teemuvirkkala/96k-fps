//! Structural records (#151): one typed description that expands into render
//! boxes, solid volumes and walkable surfaces together. The host includes this
//! file to lower room graphs and count what they generate; Wasm expands the
//! same records at load and on every rebuild. Only `core` is used.
//!
//! Coordinates are integer centimetres in gameplay space: X and Y horizontal,
//! Z up. A part has a local frame: `at` is its origin in world space and
//! `turn` rotates the local X/Y axes counterclockwise about +Z by quarter
//! turns. Local boxes span `[0, size]` unless a kind says otherwise.
#![allow(dead_code)]

/// Collision policy and emission flags. Bits 1–5 match `cuboid` in
/// src/modules/level/level.rs, which receives `flags & CUBOID` unchanged.
/// Emit a smooth walkable support (stairs and ramps).
pub const WALK: u8 = 1;
/// Fit UVs to the box instead of world space.
pub const FIT: u8 = 2;
/// Block the body, support it on top and stop the camera's ceiling probe.
/// Without SOLID a part is trim: drawn and hit by shots, never walked on.
pub const SOLID: u8 = 4;
/// Add a contact footprint for the contact map.
pub const REST: u8 = 8;
/// Chamfer a box's four vertical edges at 45 degrees, 2 cm or 4 cm in.
pub const BEVEL: u8 = 16;
pub const BEVEL2: u8 = 32;
/// Count the box as a light fixture in host budgets.
pub const LIGHT: u8 = 64;
pub const CUBOID: u8 = FIT | SOLID | REST | BEVEL | BEVEL2;
/// `Sink::KINDS` bit for records with a quarter turn.
pub const TURNED: u32 = 1 << 31;

/// A local box `[0, size]`. A box or a pipe is drawn `arg[0]` more times, each
/// copy moved from the one before by `arg[1..4]` in world axes.
pub const BOX: u8 = 0;
/// A wall along local X, `size[1]` thick and `size[2]` tall, with an
/// opening `arg = [offset, width, sill, height]` cut through both the mesh
/// and the collision: jambs either side, a lintel above and a sill below.
/// The gap stays clear. A zero width is a plain wall.
pub const WALL: u8 = 1;
/// `arg[0]` steps climbing `size[2]` along local X over `size[0]`, each a
/// trim block from the base to its tread. With WALK, one smooth support
/// joins the bottom and top landings in place of the risers.
pub const STAIRS: u8 = 2;
/// A wedge climbing `size[2]` along local X, with WALK a sloped support.
pub const RAMP: u8 = 3;
/// A sloped trim strip in the local `y = 0` plane, from height `arg[0]` at
/// `x = 0` climbing `size[2]` over `size[0]`, `arg[1]` tall. Drawn on both
/// sides and never solid: handrails and light strips along an enclosed stair or ramp.
pub const RAIL: u8 = 4;
/// A round pipe along local Y that fills the box `[0, size]`, drawn in
/// the side layer. Its ends are open, or closed in the bottom layer unless
/// that is negative. With SOLID its box blocks.
pub const PIPE: u8 = 5;
/// The layer of a window's pane, `GLASS` in src/layout.rs. rooms.rs puts these records first, so that
/// the game can draw them apart, over the finished level.
pub const GLASS: i8 = 15;
/// Sides of a pipe, as in the corridor.
pub const PIPE_SIDES: i32 = 10;
/// Quads that close one end of a pipe.
pub const PIPE_CAP: i32 = PIPE_SIDES / 2 - 1;
/// The shell of a vaulted room along local Y over the deck `[0, size]`,
/// `size[2]` high at the crown, with the corridor's cross-section: lower walls
/// that slope `arg[1]` out over the first metre, upright walls in the side
/// layer to `arg[0]`, and an arch. The slopes take the bottom layer, the light
/// strips above them and along the crown the top layer; without strips that is
/// negative. The deck and the end walls are records of their own. With SOLID an
/// upright box at each edge of the deck, `arg[2]` thicker than the slope is
/// wide, blocks the body before it reaches the curve.
///
/// With `arg[3]` it is a rib instead: a band that deep along the upright walls
/// and the arch, in the side layer. With REST its feet leave contacts.
pub const VAULT: u8 = 6;
/// Segments of the arch on each side of its crown.
pub const VAULT_ARC: i32 = 12;
/// Height of the sloped lower walls and of the light strips on them.
pub const VAULT_SLOPE: i32 = 100;
pub const VAULT_STRIP: i32 = 12;
/// A sculpted mesh (#272, src/modules/level/mesh.rs) that fills the box `[0, size]`:
/// number `arg[0]` of the page's, with its origin `arg[1..4]` from the middle of the
/// box's base. It has layers of its own, so in place of the side layer the record says
/// how many faces it has, which only the host reads. With SOLID the box blocks and
/// with REST it leaves a contact, never the mesh.
pub const MESH: u8 = 7;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Part {
    pub kind: u8,
    pub turn: u8,
    pub at: [i16; 3],
    pub size: [i16; 3],
    pub arg: [i16; 4],
    /// Render layers of the side, bottom and top faces; -1 omits a face.
    pub mat: [i8; 3],
    pub flags: u8,
    /// Destructible target ID, or -1. A destroyed target emits nothing:
    /// no mesh, no solid, no support.
    pub target: i8,
}

impl Part {
    pub const fn new(kind: u8, at: [i32; 3], size: [i32; 3], mat: [i8; 3], flags: u8) -> Part {
        Part {
            kind,
            turn: 0,
            at: [at[0] as i16, at[1] as i16, at[2] as i16],
            size: [size[0] as i16, size[1] as i16, size[2] as i16],
            arg: [0; 4],
            mat,
            flags,
            target: -1,
        }
    }

    /// The record as numbers, for tests and tools: kind, turn, place, size, arguments,
    /// layers, flags and target.
    pub fn words(&self) -> [i16; 17] {
        let ([x, y, z], [w, l, h], [a, b, c, d], [side, bottom, top]) = (self.at, self.size, self.arg, self.mat.map(i16::from));
        [self.kind as i16, self.turn as i16, x, y, z, w, l, h, a, b, c, d, side, bottom, top, self.flags as i16, self.target as i16]
    }

    /// A local point in world centimetres.
    pub fn point(&self, p: [i32; 3]) -> [i32; 3] {
        self.place::<Count>(p)
    }

    // Without turned records in the sink's map the rotation folds away.
    fn place<S: Sink>(&self, p: [i32; 3]) -> [i32; 3] {
        let turn = if S::KINDS & TURNED != 0 { self.turn } else { 0 };
        let [x, y] = rotate([p[0], p[1]], turn);
        [self.at[0] as i32 + x, self.at[1] as i32 + y, self.at[2] as i32 + p[2]]
    }

    fn block<S: Sink>(&self, sink: &mut S, lo: [i32; 3], hi: [i32; 3], mat: [i8; 3], flags: u8) {
        if (0..3).any(|i| hi[i] <= lo[i]) {
            return;
        }
        let (a, b) = (self.place::<S>(lo), self.place::<S>(hi));
        let (mut l, mut h) = ([0; 3], [0; 3]);
        for i in 0..3 {
            l[i] = a[i].min(b[i]);
            h[i] = a[i].max(b[i]);
        }
        sink.block(l, h, mat, flags & CUBOID);
    }

    fn quad<S: Sink>(&self, sink: &mut S, c: [[i32; 3]; 4], mat: i8) {
        if mat >= 0 {
            sink.quad(c.map(|p| self.place::<S>(p)), mat);
        }
    }

    // A support rising from z=0 at local x=0 to `rise` at x=size[0].
    fn slope<S: Sink>(&self, sink: &mut S, rise: i32) {
        let [sx, sy, _] = self.size.map(i32::from);
        let (a, b) = (self.place::<S>([0, 0, 0]), self.place::<S>([sx, sy, rise]));
        let dir = rotate([1, 0], self.turn);
        let axis = (dir[0] == 0) as usize;
        let up = dir[axis] > 0;
        let z = if up { [a[2], b[2]] } else { [b[2], a[2]] };
        sink.support([a[0].min(b[0]), a[1].min(b[1])], [a[0].max(b[0]), a[1].max(b[1])], z, axis);
    }
}

/// Rotate a horizontal vector by quarter turns counterclockwise about +Z.
pub fn rotate<T: Copy + core::ops::Neg<Output = T>>([x, y]: [T; 2], turn: u8) -> [T; 2] {
    match turn % 4 {
        0 => [x, y],
        1 => [-y, x],
        2 => [-x, -y],
        _ => [y, -x],
    }
}

/// What a part expands into. Wasm writes vertices and collision; the host
/// counts them. Boxes are axis-aligned in world space after the turn.
pub trait Sink {
    /// The kinds this sink expands, one bit per kind, and TURNED if records
    /// rotate. A page compiles only the generators its records use; `kinds`
    /// derives the mask from them.
    const KINDS: u32 = !0;
    fn block(&mut self, lo: [i32; 3], hi: [i32; 3], mat: [i8; 3], flags: u8);
    /// A planar quad, corners counterclockwise seen from its front.
    fn quad(&mut self, corners: [[i32; 3]; 4], mat: i8);
    /// The surface of a round pipe inside `lo..hi`, along X if `across`, else
    /// along Y. `cap` closes its ends unless negative.
    fn pipe(&mut self, lo: [i32; 3], hi: [i32; 3], across: bool, mat: i8, cap: i8);
    /// The curved shell of a vaulted room over the deck `lo..hi`, along X if
    /// `across`, else along Y, or a rib `rib` deep. See VAULT.
    fn vault(&mut self, lo: [i32; 3], hi: [i32; 3], across: bool, spring: i32, flare: i32, rib: i32, mat: [i8; 3]);
    /// Mesh number `which`, whose `faces` the host has counted, with its origin `at` a
    /// place and after `turn` quarter turns. See MESH.
    fn mesh(&mut self, which: usize, faces: usize, at: [i32; 3], turn: u8);
    /// A walkable surface over `lo..hi`, its height running from `z[0]` at the
    /// low edge of `axis` to `z[1]` at the high edge.
    fn support(&mut self, lo: [i32; 2], hi: [i32; 2], z: [i32; 2], axis: usize);
    /// Start a destructible target; false if it is destroyed.
    fn begin(&mut self, _target: i8) -> bool {
        true
    }
    fn end(&mut self, _target: i8) {}
}

/// Expand one record. Every output of a part comes from this function, so
/// the host's counts and the runtime's buffers cannot drift apart.
pub fn expand<S: Sink>(p: &Part, sink: &mut S) {
    if p.target >= 0 && !sink.begin(p.target) {
        sink.end(p.target);
        return;
    }
    let copies = if matches!(p.kind, BOX | PIPE) { p.arg[0] } else { 0 };
    let mut copy = *p;
    for _ in 0..=copies {
        generate(&copy, sink);
        for (at, step) in copy.at.iter_mut().zip(&p.arg[1..]) {
            *at = at.wrapping_add(*step);
        }
    }
    if p.target >= 0 {
        sink.end(p.target);
    }
}

fn generate<S: Sink>(p: &Part, sink: &mut S) {
    let [sx, sy, sz] = p.size.map(i32::from);
    let [a0, a1, a2, a3] = p.arg.map(i32::from);
    let [side, bottom, top] = p.mat;
    match p.kind {
        WALL if S::KINDS & 1 << WALL != 0 && a1 > 0 => {
            // Lintel first, then the jambs and the sill, which stand on the
            // wall's base and so have no bottom face.
            p.block(sink, [a0, 0, a2 + a3], [a0 + a1, sy, sz], p.mat, p.flags);
            // A sill shows its top, in the finish of the lintel's underside.
            let standing = [side, -1, top];
            p.block(sink, [0, 0, 0], [a0, sy, sz], standing, p.flags);
            p.block(sink, [a0 + a1, 0, 0], [sx, sy, sz], standing, p.flags);
            p.block(sink, [a0, 0, 0], [a0 + a1, sy, a2], [side, -1, bottom], p.flags);
        }
        STAIRS if S::KINDS & 1 << STAIRS != 0 => {
            // Treads and risers are trim: the support is the collision.
            for i in 0..a0 {
                let (x0, x1) = (i * sx / a0, (i + 1) * sx / a0);
                p.block(sink, [x0, 0, 0], [x1, sy, (i + 1) * sz / a0], [side, -1, top], p.flags & FIT);
            }
            if p.flags & WALK != 0 {
                p.slope(sink, sz);
            }
        }
        RAMP if S::KINDS & 1 << RAMP != 0 => {
            let (l0, l1) = ([0, 0, 0], [0, sy, 0]);
            let (h0, h1) = ([sx, 0, sz], [sx, sy, sz]);
            let (b0, b1) = ([sx, 0, 0], [sx, sy, 0]);
            p.quad(sink, [l0, h0, h1, l1], top);
            p.quad(sink, [l0, l1, b1, b0], bottom);
            p.quad(sink, [l0, b0, h0, h0], side);
            p.quad(sink, [l1, h1, b1, b1], side);
            p.quad(sink, [b0, b1, h1, h0], side);
            if p.flags & WALK != 0 {
                p.slope(sink, sz);
            }
        }
        RAIL if S::KINDS & 1 << RAIL != 0 => {
            let c = [[0, 0, a0], [sx, 0, a0 + sz], [sx, 0, a0 + sz + a1], [0, 0, a0 + a1]];
            p.quad(sink, c, side);
            p.quad(sink, [c[0], c[3], c[2], c[1]], side);
        }
        PIPE if S::KINDS & 1 << PIPE != 0 => {
            let (a, b) = (p.place::<S>([0; 3]), p.place::<S>([sx, sy, sz]));
            let (lo, hi) = ([0, 1, 2].map(|i| a[i].min(b[i])), [0, 1, 2].map(|i| a[i].max(b[i])));
            sink.pipe(lo, hi, S::KINDS & TURNED != 0 && p.turn % 2 == 1, side, bottom);
            if p.flags & SOLID != 0 {
                sink.block(lo, hi, [-1; 3], SOLID);
            }
        }
        VAULT if S::KINDS & 1 << VAULT != 0 => {
            let (a, b) = (p.place::<S>([0; 3]), p.place::<S>([sx, sy, sz]));
            let (lo, hi) = ([0, 1, 2].map(|i| a[i].min(b[i])), [0, 1, 2].map(|i| a[i].max(b[i])));
            sink.vault(lo, hi, S::KINDS & TURNED != 0 && p.turn % 2 == 1, a0, a1, a3, p.mat);
            if a3 > 0 {
                for x in [-a1, sx + a1 - a3] {
                    p.block(sink, [x, 0, VAULT_SLOPE], [x + a3, sy, VAULT_SLOPE + 1], [-1; 3], p.flags & REST);
                }
            } else {
                for x in [-a1 - a2, sx] {
                    p.block(sink, [x, 0, 0], [x + a1 + a2, sy, sz], [-1; 3], p.flags & SOLID);
                }
            }
        }
        MESH if S::KINDS & 1 << MESH != 0 => {
            let turn = if S::KINDS & TURNED != 0 { p.turn } else { 0 };
            sink.mesh(a0 as usize, side as usize, p.place::<S>([sx / 2 + a1, sy / 2 + a2, a3]), turn);
            p.block(sink, [0; 3], [sx, sy, sz], [-1; 3], p.flags & (SOLID | REST));
        }
        _ => p.block(sink, [0; 3], [sx, sy, sz], p.mat, p.flags),
    }
}

/// One bit per kind used by `parts`, for `Sink::KINDS`.
pub const fn kinds(parts: &[Part]) -> u32 {
    let (mut mask, mut i) = (0, 0);
    while i < parts.len() {
        mask |= 1 << parts[i].kind | if parts[i].turn % 4 != 0 { TURNED } else { 0 };
        i += 1;
    }
    mask
}

/// What a list of parts generates, counted by the same expansion that
/// builds them. Matches `cuboid`: six vertices per face, and a chamfer adds a
/// face per vertical edge and two strips per cap.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Count {
    pub vertices: usize,
    pub solids: usize,
    pub supports: usize,
    pub feet: usize,
    pub lights: usize,
}

impl Sink for Count {
    fn block(&mut self, _: [i32; 3], _: [i32; 3], mat: [i8; 3], flags: u8) {
        let (sides, caps) = if flags & (BEVEL | BEVEL2) != 0 { (8, 3) } else { (4, 1) };
        let faces = sides * (mat[0] >= 0) as usize + caps * ((mat[1] >= 0) as usize + (mat[2] >= 0) as usize);
        self.vertices += 6 * faces;
        self.solids += (flags & SOLID != 0) as usize;
        self.feet += (flags & REST != 0) as usize;
    }

    fn quad(&mut self, _: [[i32; 3]; 4], _: i8) {
        self.vertices += 6;
    }

    fn pipe(&mut self, _: [i32; 3], _: [i32; 3], _: bool, _: i8, cap: i8) {
        self.vertices += 6 * (PIPE_SIDES + if cap < 0 { 0 } else { 2 * PIPE_CAP }) as usize;
    }

    // A slope, a wall and half the arch on each side, the crown, and a strip
    // on each side. A rib has no slopes, and a face at each end.
    fn vault(&mut self, _: [i32; 3], _: [i32; 3], _: bool, _: i32, _: i32, rib: i32, mat: [i8; 3]) {
        let faces = 2 * (2 + VAULT_ARC) + 1 + if mat[2] < 0 { 0 } else { 2 };
        self.vertices += 6 * if rib > 0 { 3 * (2 * (1 + VAULT_ARC) + 1) } else { faces } as usize;
    }

    fn mesh(&mut self, _: usize, faces: usize, _: [i32; 3], _: u8) {
        self.vertices += 6 * faces;
    }

    fn support(&mut self, _: [i32; 2], _: [i32; 2], _: [i32; 2], _: usize) {
        self.supports += 1;
    }
}

impl Count {
    pub fn of(parts: &[Part]) -> Count {
        let mut c = Count::default();
        for p in parts {
            expand(p, &mut c);
            c.lights += (p.flags & LIGHT != 0) as usize;
        }
        c
    }
}
