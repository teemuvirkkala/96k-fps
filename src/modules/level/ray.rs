//! Rays through the world (#233, ADR-0070). Shots test the drawn triangles,
//! trim included, but skip groups they cannot reach. Sight tests only the
//! collision's solids and supports (`clear` in src/modules/collision/collision.rs).
use super::layout::{FRAME_ROW_STRIDE, FRAME_VIEW_START, MAX_VERTICES};
use super::door::LIFT_HEIGHT;
use super::lighting::layer;
use super::math::{mn, mx, Vec3};
use super::state::Core;
use super::store::Mesh;

/// Vertices per group: 64 triangles, in buffer order. Neighbours in the
/// buffer are mostly neighbours in space, so nothing is sorted.
const GROUP: usize = 3 * 64;
pub(super) const GROUPS: usize = MAX_VERTICES.div_ceil(GROUP);
/// Groups grow by this much, so rounding never skips a hit.
const MARGIN: f32 = 0.01;

// Triangles that intersect() tested on this thread.
#[cfg(test)]
std::thread_local! { pub(super) static TESTED: core::cell::Cell<usize> = const { core::cell::Cell::new(0) }; }

pub(super) fn edge(p: Vec3, q: Vec3) -> f32 {
    p[0] * q[1] - p[1] * q[0]
}

impl Mesh {
    /// Bound every group: low then high corner. Call it whenever the
    /// triangles have changed.
    pub(super) fn bound(&mut self) {
        for (b, group) in self.bounds.iter_mut().zip(self.verts[..self.nv].chunks(GROUP)) {
            *b = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
            for v in group {
                for k in 0..3 {
                    let rise = if k == 1 && layer(v) == 6 { LIFT_HEIGHT } else { 0. };
                    b[k] = mn(b[k], v[k] - MARGIN);
                    b[k + 3] = mx(b[k + 3], v[k] + rise + MARGIN);
                }
            }
        }
    }
}

// Intersect the ray of view-projection `f` with the triangles the player
// sees: the nearest depth in (start, end] and its first vertex, or `end` and
// the vertex count. In clip space the ray has x=y=0.
pub(super) fn intersect(s: &Core, f: &[f32], start: f32, end: f32) -> (f32, usize) {
    let lift = s.doors[s.near].height();
    let mut nearest = end;
    let mut hit = s.mesh.nv;
    let mut i = 0;
    while i < s.mesh.nv {
        // Skip a box wholly on one side of the ray in clip x or y, or beyond
        // either end of the segment. These are the rows that the triangles
        // below use: the frame's forward vector is not exactly this ray, so a
        // test along it could miss.
        let b = &s.mesh.bounds[i / GROUP];
        let outside = |(r, from, to): (usize, f32, f32)| {
            let mut lo = f[FRAME_VIEW_START + 3 * FRAME_ROW_STRIDE + r];
            let mut hi = lo;
            for k in 0..3 {
                let m = f[FRAME_VIEW_START + k * FRAME_ROW_STRIDE + r];
                lo += mn(m * b[k], m * b[k + 3]);
                hi += mx(m * b[k], m * b[k + 3]);
            }
            lo > to || hi < from
        };
        if i % GROUP == 0 && [(0, 0., 0.), (1, 0., 0.), (3, start, nearest)].into_iter().any(outside) {
            i += GROUP;
            continue;
        }
        #[cfg(test)]
        TESTED.with(|t| t.set(t.get() + 1));
        let project = |j: usize| {
            let v = &s.mesh.verts[i + j];
            let y = v[1] + if layer(v) == 6 { lift } else { 0. };
            let row = |r: usize| {
                let k = FRAME_VIEW_START + r;
                f[k] * v[0]
                    + f[k + FRAME_ROW_STRIDE] * y
                    + f[k + 2 * FRAME_ROW_STRIDE] * v[2]
                    + f[k + 3 * FRAME_ROW_STRIDE]
            };
            [row(0), row(1), row(3)]
        };
        let (a, b, c) = (project(0), project(1), project(2));
        // Signed edge areas give barycentric weights without dividing by
        // depth, even for triangles that cross the eye plane.
        let (u, v, w) = (edge(b, c), edge(c, a), edge(a, b));
        if u >= 0. && v >= 0. && w >= 0. && u + v + w > 0. {
            let depth = (u * a[2] + v * b[2] + w * c[2]) / (u + v + w);
            if depth > start && depth <= nearest {
                nearest = depth;
                hit = i;
            }
        }
        i += 3;
    }
    (nearest, hit)
}
