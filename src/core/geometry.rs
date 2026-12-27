//! What a solid is built from, in render metres: quads and boxes.
use super::layout::VERTEX_STRIDE;
use super::math::{mn, mx, Vec3};

/// Points and directions of a world with X and Y horizontal and Z up, in the Y-up axes of
/// the renderer: (x, y, z) is (x, z, -y).
pub(super) fn to_render(p: Vec3) -> Vec3 {
    [p[0], p[2], -p[1]]
}

/// Position, normal, UV and material, as `uploadMesh` in render.js hands them to a shader.
pub(super) type Vertex = [f32; VERTEX_STRIDE];

/// A cuboid whose faces take one tile each. From bit 4 its flags hold the chamfer, in
/// steps of 2 cm. The other bits are the page's own.
pub(super) const FIT: i32 = 2;

/// A list of triangles. The page brings the storage, as large as it needs.
pub(super) trait Triangles {
    fn vertex(&mut self, v: Vertex);

    // Wind the two triangles towards the first vertex normal.
    fn quad(&mut self, c: &[Vertex; 4]) {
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
            self.vertex(c[k]);
        }
    }

    // Negative material numbers omit a face.
    fn cuboid(&mut self, x: f32, y: f32, z: f32, X: f32, Y: f32, Z: f32, side: i32, bottom: i32, top: i32, flags: i32) {
        let chamfer = mn((flags >> 4) as f32 * 0.02, 0.25 * mn(X - x, Z - z));
        let solid = Cuboid { ends: [[x, y, z], [X, Y, Z]], chamfer, fit: flags & FIT != 0 };
        for i in 0..6 {
            let (a, s) = (i / 2, i % 2);
            let material = [side, side, bottom, top, side, side][i];
            if material >= 0 {
                for strip in 0..if a == 1 && chamfer > 0. { 3 } else { 1 } {
                    self.quad(&solid.face(a, s, strip, material));
                }
            }
        }
        if chamfer > 0. && side >= 0 {
            for i in 0..4 {
                self.quad(&solid.chamfer(i, side));
            }
        }
    }
}

/// A box between its low and high corner. A chamfer trims the sides, cuts the caps'
/// corners (each cap becomes three quads) and adds a narrow face per vertical edge, with
/// the side material and the UV of the sides it joins, so texture scale and the outer
/// bounds stay as they were.
struct Cuboid {
    ends: [Vec3; 2],
    chamfer: f32,
    fit: bool,
}

/// Whether corner k of a quad is at the far end of its first and its second direction.
fn far(k: usize) -> [usize; 2] {
    [(k == 1 || k == 2) as usize, (k >= 2) as usize]
}

impl Cuboid {
    /// The face at end `s` of axis `a`. A chamfered cap is three strips along z, the outer
    /// two with cut corners.
    fn face(&self, a: usize, s: usize, strip: usize, material: i32) -> [Vertex; 4] {
        let ([lo, hi], b) = (self.ends, self.chamfer);
        let (u, v) = ((a + 1) % 3, (a + 2) % 3);
        let mut n = [0.; 3];
        n[a] = [-1., 1.][s];
        let mut c = [[0.; VERTEX_STRIDE]; 4];
        for k in 0..4 {
            let [i, j] = far(k);
            let mut p = [0.; 3];
            p[a] = self.ends[s][a];
            p[u] = self.ends[i][u];
            p[v] = self.ends[j][v];
            if a == 1 && b > 0. {
                p[2] = [lo[2], lo[2] + b, hi[2] - b, hi[2]][strip + i];
            }
            if a == 0 {
                p[2] = mx(lo[2] + b, mn(hi[2] - b, p[2]));
            } else if p[2] == lo[2] || p[2] == hi[2] {
                p[0] = mx(lo[0] + b, mn(hi[0] - b, p[0]));
            }
            c[k] = self.vertex(p, n, if a == 0 { 2 } else { 0 }, if a == 1 { 2 } else { 1 }, material);
        }
        c
    }

    /// The narrow face at vertical edge `i`, from the side facing z to the side facing x.
    fn chamfer(&self, i: usize, material: i32) -> [Vertex; 4] {
        let (ends, b) = (self.ends, self.chamfer);
        let (sx, sz) = (i & 1, i >> 1);
        let (cx, cz) = (ends[sx][0], ends[sz][2]);
        let [nx, nz] = [sx, sz].map(|s| [-1., 1.][s]);
        let mut c = [[0.; VERTEX_STRIDE]; 4];
        for k in 0..4 {
            let [e, j] = far(k);
            let y = ends[j][1];
            let p = if e == 1 { [cx, y, cz - nz * b] } else { [cx - nx * b, y, cz] };
            c[k] = self.vertex(p, [nx * 0.70710677, 0., nz * 0.70710677], 2 * e, 1, material);
        }
        c
    }

    /// A vertex at p, whose UV runs along the axes `u` and `v`.
    fn vertex(&self, p: Vec3, n: Vec3, u: usize, v: usize, material: i32) -> Vertex {
        let [lo, hi] = self.ends;
        let [u, v] = [u, v].map(|j| if self.fit { (p[j] - lo[j]) / (hi[j] - lo[j]) } else { p[j] * 0.5 });
        [p[0], p[1], p[2], n[0], n[1], n[2], u, v, material as f32]
    }
}

#[cfg(test)]
#[path = "tests/geometry.rs"]
mod tests;
