//! The level's mesh and the shapes only a level has, in render metres: boxes that block
//! the player, and swept profiles such as pipes and vaults.
use super::geometry::{Triangles, Vertex, FIT};
use super::layout::MAX_VERTICES;
use super::level::TARGETS;
use super::math::{ab, cs, flo, mx, sn, sqr, Vec3, PI};
use super::movement::{self, to_render};
use super::ray::GROUPS;
use super::state::Core;
use super::structure;

// The records' flags are those of a box.
const _: () = assert!(FIT == structure::FIT as i32 && structure::BEVEL == 1 << 4);
pub(super) const SOLID: i32 = structure::SOLID as i32;
pub(super) const REST: i32 = structure::REST as i32;

// Tops of a vault's sloped lower walls and of the light strips on them.
const SLOPE: f32 = structure::VAULT_SLOPE as f32 / 100.;
const STRIP: f32 = (structure::VAULT_SLOPE + structure::VAULT_STRIP) as f32 / 100.;

#[derive(Clone, Copy)]
pub(super) struct Pt {
    pub(super) x: f32,
    pub(super) y: f32,
    pub(super) nx: f32,
    pub(super) ny: f32,
    pub(super) v: f32,
    pub(super) m: i32,
    pub(super) start: bool,
}

const PROFILE_POINTS: usize = 64;

pub(super) struct Mesh {
    pub(super) verts: [Vertex; MAX_VERTICES], // the last value is the material layer
    pub(super) targets: [(usize, usize); TARGETS], // each entity's triangles, empty without any
    pub(super) nv: usize,
    pub(super) bounds: [[f32; 6]; GROUPS], // of each 64 triangles, see src/modules/level/ray.rs
    pub(super) pr: [Pt; PROFILE_POINTS],
    pub(super) np: usize,
    pub(super) mark: usize, // first vertex of the target a structural part is emitting
}

impl Mesh {
    pub(super) const NEW: Mesh = Mesh {
        verts: [[0.; _]; MAX_VERTICES],
        targets: [(0, 0); TARGETS],
        nv: 0,
        bounds: [[0.; 6]; GROUPS],
        pr: [Pt { x: 0., y: 0., nx: 0., ny: 0., v: 0., m: 0, start: false }; PROFILE_POINTS],
        np: 0,
        mark: 0,
    };
}

pub(super) fn sub(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

#[inline(never)]
pub(super) fn dist(a: Pt, b: Pt) -> f32 {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    sqr(dx * dx + dy * dy)
}

impl Triangles for Mesh {
    fn vertex(&mut self, v: Vertex) {
        self.verts[self.nv] = v;
        self.nv += 1;
    }
}

impl Mesh {
    // Turn the vertices from `start` on a quarter turn about Y: what was swept
    // along z then runs along x.
    pub(super) fn turn(&mut self, start: usize) {
        for v in &mut self.verts[start..self.nv] {
            (v[0], v[2]) = (v[2], -v[0]);
            (v[3], v[5]) = (v[5], -v[3]);
        }
    }
}

// Sweep an elliptical profile, with the seam's endpoint for its UVs.
fn profile(rx: f32, ry: f32, start: f32, end: f32, n: i32, mut emit: impl FnMut(i32, f32, f32, f32, f32)) {
    for i in 0..n + 1 {
        let a = start + (end - start) * i as f32 / n as f32;
        let (c, s) = (cs(a), sn(a));
        emit(i, rx * c, ry * s, c, s);
    }
}

impl Core {
    // Geometry assembly spans mesh and collision storage; quad itself belongs to Mesh.
    pub(super) fn quad(&mut self, c: &[[f32; 9]; 4]) {
        self.mesh.quad(c);
    }
    /// A flat face with its corners in gameplay centimetres.
    pub(super) fn face(&mut self, c: [Vec3; 4], mat: i8) {
        let p = c.map(|q| to_render(q.map(|cm| cm / 100.)));
        let (u, v) = (sub(p[1], p[0]), sub(p[2], p[0]));
        let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        let l = sqr(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]);
        // World-space UVs on the two axes the face spans most.
        let a = if ab(n[0]) >= mx(ab(n[1]), ab(n[2])) { 0 } else if ab(n[1]) >= ab(n[2]) { 1 } else { 2 };
        let (i, j) = ([2, 0, 0][a], [1, 2, 1][a]);
        self.quad(&p.map(|q| [q[0], q[1], q[2], n[0] / l, n[1] / l, n[2] / l, q[i] * 0.5, q[j] * 0.5, mat as f32]));
    }

    /// A box as `Triangles::cuboid` builds it. SOLID makes it block the player, and REST
    /// leaves a footprint in the contact map.
    pub(super) fn cuboid(&mut self, x: f32, y: f32, z: f32, X: f32, Y: f32, Z: f32, side: i32, bottom: i32, top: i32, flags: i32) {
        if flags & SOLID != 0 {
            self.collision.solid[self.collision.nsolid] = movement::solid(x, y, z, X, Y, Z);
            self.collision.nsolid += 1;
        }
        if flags & REST != 0 {
            self.collision.foot(x, y, z, X, Y, Z);
        }
        self.mesh.cuboid(x, y, z, X, Y, Z, side, bottom, top, flags);
    }
    pub(super) fn add(&mut self, x: f32, y: f32, nx: f32, ny: f32, m: i32, start: bool) {
        self.mesh.pr[self.mesh.np] = Pt {
            x,
            y,
            nx,
            ny,
            m,
            start,
            v: 0.,
        };
        self.mesh.np += 1;
    }
    pub(super) fn line(&mut self, x: f32, y: f32, X: f32, Y: f32, m: i32) {
        let dx = X - x;
        let dy = Y - y;
        let l = sqr(dx * dx + dy * dy);
        self.add(x, y, -dy / l, dx / l, m, true);
        self.add(X, Y, -dy / l, dx / l, m, false);
    }
    // Positive sign points into the vault, negative out of a pipe.
    pub(super) fn arc(
        &mut self,
        x: f32,
        y: f32,
        rx: f32,
        ry: f32,
        a0: f32,
        a1: f32,
        n: i32,
        m: i32,
        sign: f32,
    ) {
        profile(rx, ry, a0, a1, n, |i, dx, dy, c, s| {
            let (nx, ny) = (-ry * c, -rx * s);
            let l = sqr(nx * nx + ny * ny) * sign;
            self.add(x + dx, y + dy, nx / l, ny / l, m, i == 0);
        });
    }
    // Fit whole tiles across each smooth strip. Offset ribs also need end caps.
    pub(super) fn sweep(&mut self, z0: f32, z1: f32, d: f32) {
        let mut i = 0;
        while i < self.mesh.np {
            let mut j = i + 1;
            let mut len = 0.;
            while j < self.mesh.np && !self.mesh.pr[j].start {
                len += dist(self.mesh.pr[j - 1], self.mesh.pr[j]);
                self.mesh.pr[j].v = len;
                j += 1;
            }
            let scale = mx(1., flo(len * 0.5 + 0.5)) / len;
            for q in i..j {
                self.mesh.pr[q].v *= scale;
            }
            i = j;
        }
        for i in 1..self.mesh.np {
            if self.mesh.pr[i].start {
                continue;
            }
            let m = self.mesh.pr[i - 1].m as f32;
            for face in 0..if d == 0. { 1 } else { 3 } {
                let mut c = [[0.; 9]; 4];
                for k in 0..4 {
                    let p = self.mesh.pr[i - 1 + (k == 1 || k == 2) as usize];
                    let o = if face == 0 || k >= 2 { d } else { 0. };
                    let x = p.x + p.nx * o;
                    let y = p.y + p.ny * o;
                    c[k] = if face == 0 {
                        let z = if k < 2 { z0 } else { z1 };
                        [x, y, z, p.nx, p.ny, 0., z * 0.5, p.v, m]
                    } else {
                        [
                            x,
                            y,
                            if face == 1 { z0 } else { z1 },
                            0.,
                            0.,
                            if face == 1 { -1. } else { 1. },
                            x * 0.5,
                            y * 0.5,
                            m,
                        ]
                    };
                }
                self.quad(&c);
            }
        }
    }
    // Upright walls `w` from the centre line and, from `spring`, an arch that
    // rises by `rise`. `strip` is the layer of a light strip under the walls
    // and one along the crown, negative without them.
    pub(super) fn upper(&mut self, [w, spring, rise]: Vec3, m: i32, strip: i32) {
        let h = if strip >= 0 { STRIP } else { SLOPE };
        self.line(w, h, w, spring, m);
        self.arc(0., spring, w, rise, 0., PI * 0.485, structure::VAULT_ARC, m, 1.);
        self.arc(
            0.,
            spring,
            w,
            rise,
            PI * 0.485,
            PI * 0.515,
            1,
            if strip >= 0 { strip } else { m },
            1.,
        );
        self.arc(0., spring, w, rise, PI * 0.515, PI, structure::VAULT_ARC, m, 1.);
        self.line(-w, spring, -w, h, m);
    }
    // The corridor's cross-section above a deck `foot` wide from its centre
    // line, counter-clockwise seen from +z, so normals point in.
    pub(super) fn vault_profile(&mut self, foot: f32, arch: Vec3, [wall, slope, strip]: [i32; 3]) {
        let w = arch[0];
        self.line(foot, 0., w, SLOPE, slope);
        if strip >= 0 {
            self.line(w, SLOPE, w, STRIP, strip);
        }
        self.upper(arch, wall, strip);
        if strip >= 0 {
            self.line(-w, STRIP, -w, SLOPE, strip);
        }
        self.line(-w, SLOPE, -foot, 0., slope);
    }
}
