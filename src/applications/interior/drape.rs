//! How the curtains hang now, for all who ask: the shader, which draws them and finds their shadow
//! (interior.vert, interior.frag), the light (light.rs) and the player's hand. page.rs drapes the cloth
//! (cloth.rs) each frame that it moves, and the page hands the result to the workers.
use super::cloth::{Curtain, COLS, ROWS};
use super::layout::{DRAPE_FLOATS, DRAPE_HIGH, DRAPE_WIDE};
use super::math::*;
use super::scene::*;

const WIDE: usize = DRAPE_WIDE;
const HIGH: usize = DRAPE_HIGH;
/// Places along a row at which the cloth is looked up by where it is.
const FIELD: usize = 256;

#[repr(C)]
pub(super) struct Drape {
    /// From hem to head, and across each row with X: a point and how much sun falls on its
    /// back if nothing but the cloth is in the way, then which way its front looks: into the room.
    points: [[[[[f32; 4]; 2]; WIDE]; HIGH]; 2],
    /// The edges of the left and of the right one in each row, as the sun sees them in the curtains' plane.
    pub(super) edges: [[f32; 4]; HIGH],
    /// Along each row, evenly from its first point to its last: how far the cloth is from its
    /// plane, how much of its width is before it, and the sun on its back.
    field: [[[[f32; 3]; FIELD]; HIGH]; 2],
}

const _: () = assert!(size_of::<Drape>() == 4 * DRAPE_FLOATS && WIDE == 2 * COLS - 1 && HIGH == ROWS);

/// The cloth that a ray meets.
#[derive(Clone, Copy)]
pub(super) struct Spot {
    /// How far it is from the curtains' plane, away from the room.
    pub(super) deep: f32,
    /// Its place on the cloth, each from 0 to 1.
    pub(super) at: [f32; 2],
    /// How much of the sun falls on its back there.
    pub(super) sun: f32,
}

fn mix<const N: usize>(a: [f32; N], b: [f32; N], t: f32) -> [f32; N] {
    core::array::from_fn(|i| lerp(a[i], b[i], t))
}

/// The row of the drape at height `z`, and how far it is to the next one.
fn row(z: f32) -> (usize, f32) {
    let v = sat((z - HEM) / (HEAD - HEM)) * (HIGH - 1) as f32;
    let j = (v as usize).min(HIGH - 2);
    (j, v - j as f32)
}

impl Drape {
    pub(super) const NEW: Drape = Drape { points: [[[[[0.; 4]; 2]; WIDE]; HIGH]; 2], edges: [[0.; 4]; HIGH], field: [[[[0.; 3]; FIELD]; HIGH]; 2] };

    /// Drape curtain `which` over its points `part` of the way through a tick: a smooth sheet that
    /// follows them (a cubic B-spline).
    pub(super) fn take(&mut self, which: usize, cloth: &Curtain, part: f32) {
        let at = |r: usize, c: usize| mix(cloth.before[r][c], cloth.at[r][c], part);
        for j in 0..HIGH {
            // A row of the cloth, from below: its points smoothed, and how they go down.
            let r = HIGH - 1 - j;
            let (mut line, mut down) = ([[0.; 3]; COLS + 2], [[0.; 3]; COLS + 2]);
            for c in 0..COLS {
                let here = at(r, c);
                // Past an edge the sheet goes straight on.
                let up = if r > 0 { at(r - 1, c) } else { along(here.map(|x| 2. * x), at(r + 1, c), -1.) };
                let low = if r + 1 < ROWS { at(r + 1, c) } else { along(here.map(|x| 2. * x), up, -1.) };
                line[c + 1] = [0, 1, 2].map(|i| (up[i] + 4. * here[i] + low[i]) / 6.);
                down[c + 1] = [0, 1, 2].map(|i| low[i] - up[i]);
            }
            for l in [&mut line, &mut down] {
                l[0] = along(l[1].map(|x| 2. * x), l[2], -1.);
                l[COLS + 1] = along(l[COLS].map(|x| 2. * x), l[COLS - 1], -1.);
            }
            for i in 0..WIDE {
                let c = i / 2;
                // On a point, or halfway to the next.
                let (near, slope): (&[f32], &[f32]) = if i % 2 == 0 {
                    (&[1. / 6., 4. / 6., 1. / 6.], &[-1., 0., 1.])
                } else {
                    (&[1. / 48., 23. / 48., 23. / 48., 1. / 48.], &[-0.25, -1.25, 1.25, 0.25])
                };
                let sum = |l: &[Vec3], k: &[f32]| l[c..].iter().zip(k).fold([0.; 3], |s, (p, k)| along(s, *p, *k));
                let (p, d, a) = (sum(&line, near), sum(&down, near), sum(&line, slope));
                let n = unit([a[2] * d[1] - a[1] * d[2], a[0] * d[2] - a[2] * d[0], a[1] * d[0] - a[0] * d[1]]);
                self.points[which][j][i] = [[p[0], p[1], p[2], 0.], [n[0], n[1], n[2], 0.]];
            }
            self.shade(which, j);
        }
    }

    /// Finish row `j`: its edges, its field and the sun on its back.
    fn shade(&mut self, which: usize, j: usize) {
        let row = &mut self.points[which][j];
        let field = &mut self.field[which][j];
        let (from, long) = (row[0][0][0], row[WIDE - 1][0][0] - row[0][0][0]);
        let mut i = 0;
        for (k, spot) in field.iter_mut().enumerate() {
            let x = from + long * k as f32 / (FIELD - 1) as f32;
            while i + 2 < WIDE && row[i + 1][0][0] < x {
                i += 1;
            }
            let (a, b) = (row[i][0], row[i + 1][0]);
            let t = sat((x - a[0]) / mx(b[0] - a[0], 1e-6));
            *spot = [lerp(a[1], b[1], t) - HANG, (i as f32 + t) / (WIDE - 1) as f32, 0.];
        }
        let (mut low, mut high) = (NEVER, -NEVER);
        for point in row.iter_mut() {
            let [p, n] = point;
            let deep = p[1] - HANG;
            let seen = p[0] - deep * SUN_AT[0] / SUN_AT[1];
            (low, high) = (mn(low, seen), mx(high, seen));
            // Whether the folds beside it are in the sun's way: how clear of them its ray stays.
            let mut clear = 1f32;
            for k in 1..20 {
                let far = 0.007 * k as f32;
                let (x, y) = (p[0] + SUN_AT[0] * far, deep + SUN_AT[1] * far);
                let place = (x - from) / long;
                if place <= 0. || place >= 1. || y > 0.09 {
                    break;
                }
                clear = mn(clear, 0.7 + (y - field[(place * (FIELD - 1) as f32 + 0.5) as usize][0]) / (0.25 * far));
            }
            p[3] = sat(-dot([n[0], n[1], n[2]], SUN_AT)) * sat(clear);
        }
        (self.edges[j][2 * which], self.edges[j][2 * which + 1]) = (low, high);
        for spot in field.iter_mut() {
            let u = spot[1] * (WIDE - 1) as f32;
            let i = (u as usize).min(WIDE - 2);
            spot[2] = lerp(row[i][0][3], row[i + 1][0][3], u - i as f32);
        }
    }

    /// The cloth at (u, v), v from hem to head, and which way its front looks.
    pub(super) fn cloth(&self, which: usize, u: f32, v: f32) -> (Vec3, Vec3) {
        let (j, s) = row(HEM + (HEAD - HEM) * v);
        let u = sat(u) * (WIDE - 1) as f32;
        let i = (u as usize).min(WIDE - 2);
        let points = &self.points[which];
        let [p, n] = [0, 1].map(|k| {
            let [a, b] = [j, j + 1].map(|j| mix(points[j][i][k], points[j][i + 1][k], u - i as f32));
            let [x, y, z, _] = mix(a, b, s);
            [x, y, z]
        });
        (p, unit(n))
    }

    /// Curtain `which` where it hangs before or behind `p`, up to `beside` metres past an edge.
    pub(super) fn spot(&self, which: usize, p: Vec3, beside: f32) -> Option<Spot> {
        if p[2] < HEM || p[2] > HEAD {
            return None;
        }
        let (j, s) = row(p[2]);
        let points = &self.points[which];
        let ends = [0, WIDE - 1].map(|i| lerp(points[j][i][0][0], points[j + 1][i][0][0], s));
        if p[0] < ends[0] - beside || p[0] > ends[1] + beside {
            return None;
        }
        let k = (sat((p[0] - ends[0]) / (ends[1] - ends[0])) * (FIELD - 1) as f32 + 0.5) as usize;
        let [deep, u, sun] = mix(self.field[which][j][k], self.field[which][j + 1][k], s);
        Some(Spot { deep, at: [u, (p[2] - HEM) / (HEAD - HEM)], sun })
    }

    /// Whether a curtain is between `p`, a point of the room, and the sun.
    pub(super) fn covers(&self, p: Vec3) -> bool {
        let k = (HANG - p[1]) / SUN_AT[1];
        let [x, _, z] = along(p, SUN_AT, k);
        if k <= 0. || z < HEM || z > HEAD {
            return false;
        }
        let (j, s) = row(z);
        let [a, b, c, d] = mix(self.edges[j], self.edges[j + 1], s);
        x > a && x < b || x > c && x < d
    }
}
