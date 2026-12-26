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

    // Negative material numbers omit a face. A chamfer trims the sides, cuts
    // the caps' corners (each cap becomes three quads) and adds a narrow face
    // per vertical edge, with the side material and the UV of the sides it
    // joins, so texture scale and the outer bounds stay as they were.
    fn cuboid(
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
}

#[cfg(test)]
#[path = "tests/geometry.rs"]
mod tests;
