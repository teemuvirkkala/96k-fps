//! Mesh primitives, in render metres.
use super::layout::{MAX_VERTICES, VERTEX_STRIDE};
use super::level::TARGETS;
use super::math::{ab, cs, flo, mn, mx, sn, sqr, Vec3, PI};
use super::movement::{self, to_render};
use super::ray::GROUPS;
use super::state::Core;
use super::structure;

pub(super) const FIT: i32 = structure::FIT as i32;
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
    pub(super) verts: [[f32; VERTEX_STRIDE]; MAX_VERTICES], // position, normal, UV, material layer
    pub(super) targets: [(usize, usize); TARGETS], // each entity's triangles, empty without any
    pub(super) nv: usize,
    pub(super) bounds: [[f32; 6]; GROUPS], // of each 64 triangles, see src/core/ray.rs
    pub(super) pr: [Pt; PROFILE_POINTS],
    pub(super) np: usize,
    pub(super) mark: usize, // first vertex of the target a structural part is emitting
}

impl Mesh {
    pub(super) const NEW: Mesh = Mesh {
        verts: [[0.; VERTEX_STRIDE]; MAX_VERTICES],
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

impl Mesh {
    // Wind the two triangles towards the first vertex normal.
    pub(super) fn quad(&mut self, c: &[[f32; 9]; 4]) {
        let mut e = [[0.; 3]; 2];
        for j in 0..3 {
            e[0][j] = c[1][j] - c[0][j];
            e[1][j] = c[2][j] - c[0][j];
        }
        let mut s = 0.;
        for j in 0..3 {
            let a = (j + 1) % 3;
            let b = (j + 2) % 3;
            s += (e[0][a] * e[1][b] - e[0][b] * e[1][a]) * c[0][3 + j];
        }
        for &k in &[[0, 1, 2, 0, 2, 3], [0, 3, 2, 0, 2, 1]][(s < 0.) as usize] {
            self.verts[self.nv] = c[k];
            self.nv += 1;
        }
    }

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

    // Negative material numbers omit a face. A chamfer trims the sides, cuts
    // the caps' corners (each cap becomes three quads) and adds a narrow face
    // per vertical edge, with the side material and the UV of the sides it
    // joins, so texture scale and the outer bounds stay as they were.
    pub(super) fn cuboid(
        &mut self,
        x: f32,
        y: f32,
        z: f32,
        X: f32,
        Y: f32,
        Z: f32,
        side: i32,
        bottom: i32,
        top: i32,
        flags: i32,
    ) {
        let lo = [x, y, z];
        let hi = [X, Y, Z];
        if flags & SOLID != 0 {
            self.collision.solid[self.collision.nsolid] = movement::solid(x, y, z, X, Y, Z);
            self.collision.nsolid += 1;
        }
        if flags & REST != 0 {
            self.collision.foot(x, y, z, X, Y, Z);
        }
        let b = mn((flags >> 4) as f32 * 0.02, 0.25 * mn(X - x, Z - z));
        let uv = |p: &[f32; 3], j: usize| {
            if flags & FIT != 0 {
                (p[j] - lo[j]) / (hi[j] - lo[j])
            } else {
                p[j] * 0.5
            }
        };
        for a in 0..3 {
            for s in 0..2 {
                let m = if a != 1 {
                    side
                } else if s == 1 {
                    top
                } else {
                    bottom
                };
                if m < 0 {
                    continue;
                }
                let u = (a + 1) % 3;
                let v = (a + 2) % 3;
                let mut n = [0.; 3];
                n[a] = if s == 1 { 1. } else { -1. };
                // A chamfered cap: strips along z, the outer two with cut corners.
                for t in 0..if a == 1 && b > 0. { 3 } else { 1 } {
                    let mut c = [[0.; 9]; 4];
                    for k in 0..4 {
                        let mut p = lo;
                        if s == 1 {
                            p[a] = hi[a];
                        }
                        if k == 1 || k == 2 {
                            p[u] = hi[u];
                        }
                        if k >= 2 {
                            p[v] = hi[v];
                        }
                        if a == 1 && b > 0. {
                            p[2] = [z, z + b, Z - b, Z][t + (k == 1 || k == 2) as usize];
                        }
                        if a == 0 {
                            p[2] = mx(z + b, mn(Z - b, p[2]));
                        } else if p[2] == z || p[2] == Z {
                            p[0] = mx(x + b, mn(X - b, p[0]));
                        }
                        c[k] = [
                            p[0],
                            p[1],
                            p[2],
                            n[0],
                            n[1],
                            n[2],
                            uv(&p, if a == 0 { 2 } else { 0 }),
                            uv(&p, if a == 1 { 2 } else { 1 }),
                            m as f32,
                        ];
                    }
                    self.quad(&c);
                }
            }
        }
        if b > 0. && side >= 0 {
            for i in 0..4 {
                // Corner (cx, cz); the face runs from the side facing z to the side facing x.
                let (sx, sz) = (
                    if i & 1 != 0 { 1. } else { -1. },
                    if i & 2 != 0 { 1. } else { -1. },
                );
                let (cx, cz) = (
                    if i & 1 != 0 { X } else { x },
                    if i & 2 != 0 { Z } else { z },
                );
                let mut c = [[0.; 9]; 4];
                for k in 0..4 {
                    let e = k == 1 || k == 2;
                    let p = [
                        if e { cx } else { cx - sx * b },
                        if k >= 2 { Y } else { y },
                        if e { cz - sz * b } else { cz },
                    ];
                    c[k] = [
                        p[0],
                        p[1],
                        p[2],
                        sx * 0.70710677,
                        0.,
                        sz * 0.70710677,
                        uv(&p, if e { 2 } else { 0 }),
                        uv(&p, 1),
                        side as f32,
                    ];
                }
                self.quad(&c);
            }
        }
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
