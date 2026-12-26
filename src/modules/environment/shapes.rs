//! Shapes of a building beyond a box, in render metres: flat faces, and profiles swept into
//! pipes and vaults. They go to any list of triangles that also keeps a profile.
use super::geometry::{to_render, Triangles, Vertex};
use super::math::{ab, cs, flo, mx, sn, sqr, Vec3, PI};
use super::structure;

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

/// The outline that a sweep follows.
pub(super) struct Profile {
    pub(super) points: [Pt; PROFILE_POINTS],
    pub(super) count: usize,
}

impl Profile {
    pub(super) const NEW: Profile = Profile { points: [Pt { x: 0., y: 0., nx: 0., ny: 0., v: 0., m: 0, start: false }; PROFILE_POINTS], count: 0 };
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

/// A record's box in gameplay centimetres (src/modules/environment/structure.rs) as the
/// arguments of `Triangles::cuboid`: x, y, z, X, Y, Z.
pub(super) fn render_box(lo: [i32; 3], hi: [i32; 3]) -> [f32; 6] {
    let m = |cm: i32| cm as f32 / 100.;
    [m(lo[0]), m(lo[2]), m(-hi[1]), m(hi[0]), m(hi[2]), m(-lo[1])]
}

// Sweep an elliptical profile, with the seam's endpoint for its UVs.
fn profile(rx: f32, ry: f32, start: f32, end: f32, n: i32, mut emit: impl FnMut(i32, f32, f32, f32, f32)) {
    for i in 0..n + 1 {
        let a = start + (end - start) * i as f32 / n as f32;
        let (c, s) = (cs(a), sn(a));
        emit(i, rx * c, ry * s, c, s);
    }
}

pub(super) trait Shapes: Triangles {
    /// How many vertices there are.
    fn count(&self) -> usize;
    /// The vertices from `start` on.
    fn since(&mut self, start: usize) -> &mut [Vertex];
    fn profile(&mut self) -> &mut Profile;

    // Turn the vertices from `start` on a quarter turn about Y: what was swept
    // along z then runs along x.
    fn turn(&mut self, start: usize) {
        for v in self.since(start) {
            (v[0], v[2]) = (v[2], -v[0]);
            (v[3], v[5]) = (v[5], -v[3]);
        }
    }

    /// A flat face with its corners in gameplay centimetres.
    fn face(&mut self, c: [Vec3; 4], mat: i8) {
        let p = c.map(|q| to_render(q.map(|cm| cm / 100.)));
        let (u, v) = (sub(p[1], p[0]), sub(p[2], p[0]));
        let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        let l = sqr(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]);
        // World-space UVs on the two axes the face spans most.
        let a = if ab(n[0]) >= mx(ab(n[1]), ab(n[2])) { 0 } else if ab(n[1]) >= ab(n[2]) { 1 } else { 2 };
        let (i, j) = ([2, 0, 0][a], [1, 2, 1][a]);
        self.quad(&p.map(|q| [q[0], q[1], q[2], n[0] / l, n[1] / l, n[2] / l, q[i] * 0.5, q[j] * 0.5, mat as f32]));
    }

    fn add(&mut self, x: f32, y: f32, nx: f32, ny: f32, m: i32, start: bool) {
        let p = self.profile();
        p.points[p.count] = Pt {
            x,
            y,
            nx,
            ny,
            m,
            start,
            v: 0.,
        };
        p.count += 1;
    }
    fn line(&mut self, x: f32, y: f32, X: f32, Y: f32, m: i32) {
        let dx = X - x;
        let dy = Y - y;
        let l = sqr(dx * dx + dy * dy);
        self.add(x, y, -dy / l, dx / l, m, true);
        self.add(X, Y, -dy / l, dx / l, m, false);
    }
    // Positive sign points into the vault, negative out of a pipe.
    fn arc(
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
    fn sweep(&mut self, z0: f32, z1: f32, d: f32) {
        let mut i = 0;
        while i < self.profile().count {
            let mut j = i + 1;
            let mut len = 0.;
            while j < self.profile().count && !self.profile().points[j].start {
                len += dist(self.profile().points[j - 1], self.profile().points[j]);
                self.profile().points[j].v = len;
                j += 1;
            }
            let scale = mx(1., flo(len * 0.5 + 0.5)) / len;
            for q in i..j {
                self.profile().points[q].v *= scale;
            }
            i = j;
        }
        for i in 1..self.profile().count {
            if self.profile().points[i].start {
                continue;
            }
            let m = self.profile().points[i - 1].m as f32;
            for face in 0..if d == 0. { 1 } else { 3 } {
                let mut c = [[0.; 9]; 4];
                for k in 0..4 {
                    let p = self.profile().points[i - 1 + (k == 1 || k == 2) as usize];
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
    fn upper(&mut self, [w, spring, rise]: Vec3, m: i32, strip: i32) {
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
    fn vault_profile(&mut self, foot: f32, arch: Vec3, [wall, slope, strip]: [i32; 3]) {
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

    // Swept along render z like the corridor's pipes. One along X is swept
    // with X in z's place and then turned a quarter turn about Y.
    fn pipe(&mut self, lo: [i32; 3], hi: [i32; 3], across: bool, mat: i8, cap: i8) {
        let m = |cm: i32| cm as f32 / 100.;
        let start = self.count();
        let (x, r) = if across { (m(lo[1] + hi[1]) / 2., m(hi[1] - lo[1]) / 2.) } else { (m(lo[0] + hi[0]) / 2., m(hi[0] - lo[0]) / 2.) };
        let (z0, z1) = if across { (m(lo[0]), m(hi[0])) } else { (m(-hi[1]), m(-lo[1])) };
        self.profile().count = 0;
        self.arc(x, m(lo[2] + hi[2]) / 2., r, r, PI / 2., PI * 2.5, structure::PIPE_SIDES, mat as i32, -1.);
        self.sweep(z0, z1, 0.);
        if cap >= 0 {
            // A fan of quads from the profile's first point.
            for (z, n) in [(z0, -1.), (z1, 1.)] {
                for i in 0..structure::PIPE_CAP as usize {
                    let c = [0, 2 * i + 1, 2 * i + 2, 2 * i + 3].map(|k| {
                        let p = self.profile().points[k];
                        [p.x, p.y, z, 0., 0., n, p.x * 0.5, p.y * 0.5, cap as f32]
                    });
                    self.quad(&c);
                }
            }
        }
        if across {
            self.turn(start);
        }
    }

    // The corridor's shell around its own centre line, moved over the deck and
    // then turned like a pipe.
    fn vault(&mut self, lo: [i32; 3], hi: [i32; 3], across: bool, spring: i32, flare: i32, rib: i32, mat: [i8; 3]) {
        let m = |cm: i32| cm as f32 / 100.;
        let start = self.count();
        let (x, foot) = if across { (m(lo[1] + hi[1]) / 2., m(hi[1] - lo[1]) / 2.) } else { (m(lo[0] + hi[0]) / 2., m(hi[0] - lo[0]) / 2.) };
        let (z0, z1) = if across { (m(lo[0]), m(hi[0])) } else { (m(-hi[1]), m(-lo[1])) };
        self.profile().count = 0;
        let arch = [foot + m(flare), m(spring), m(hi[2] - lo[2] - spring)];
        let mat = mat.map(i32::from);
        if rib > 0 {
            self.upper(arch, mat[0], -1);
        } else {
            self.vault_profile(foot, arch, mat);
        }
        self.sweep(z0, z1, m(rib));
        for v in self.since(start) {
            v[0] += x;
            v[1] += m(lo[2]);
        }
        if across {
            self.turn(start);
        }
    }
}
