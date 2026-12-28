//! Every lit surface as a chart: a grid of points of light, with a place of its own in one
//! atlas that the shader reads. The same charts make the triangles.
use super::drape::Drape;
use super::layout::*;
use super::geometry::{to_render, Triangles, Vertex};
use super::math::*;
use super::scene::*;

// Charts by number: the room's six faces, those of the window's opening, the curtains'
// front and back, and the dome's outside and inside. Then six for each block, the niche's five, and last the
// curtains' plane as the sun would light it without them, which nobody sees.
pub(super) const GROUND: usize = 0;
pub(super) const ROOF: usize = 1;
pub(super) const LEFT: usize = 2;
pub(super) const RIGHT: usize = 3;
pub(super) const NEAR: usize = 4;
pub(super) const FAR_WALL: usize = 5;
pub(super) const REVEAL: usize = 6;
pub(super) const CLOTH: usize = 10;
pub(super) const DOMES: usize = 14;
pub(super) const BOXES: usize = 16;
/// The niche's back, its two sides, its bottom and its top.
pub(super) const NICHES: usize = BOXES + 6 * BLOCKS.len();
pub(super) const VEIL: usize = NICHES + 5;
/// The top of the table.
pub(super) const TABLETOP: usize = BOXES + 5;
pub(super) const CHARTS: usize = VEIL + 1;

/// Points of light along a curtain and up it.
pub(super) const CLOTH_SIZE: [usize; 2] = [104, 72];

/// The most points of light, and the atlas they go to.
pub(super) const POINTS: usize = 210_000;
pub(super) const SIDE: usize = LIGHT_SIDE;
/// Points of sunlight along one of light: the sun draws sharper edges.
pub(super) const FINE: usize = LIGHT_FINE;

#[derive(Clone, Copy)]
pub(super) struct Chart {
    pub(super) mat: usize,
    pub(super) size: [usize; 2],
    /// Its first point of light in the lists, and its corner in the atlas.
    pub(super) start: usize,
    pub(super) at: [usize; 2],
    /// A flat one's corner, its two sides and the way it looks. A curtain and the dome have
    /// functions of their own.
    corner: Vec3,
    sides: [Vec3; 2],
    pub(super) normal: Vec3,
    /// Points per metre along each side, over the side's length.
    scale: [f32; 2],
}

impl Chart {
    pub(super) const NEW: Chart = Chart {
        mat: 0,
        size: [0; 2],
        start: 0,
        at: [0; 2],
        corner: [0.; 3],
        sides: [[0.; 3]; 2],
        normal: [0.; 3],
        scale: [0.; 2],
    };

    /// Where a point of a flat chart is, from 0 to 1 along each side.
    pub(super) fn across(&self, p: Vec3) -> [f32; 2] {
        let q = along(p, self.corner, -1.);
        [0, 1].map(|i| sat(dot(q, self.sides[i]) * self.scale[i]))
    }

    /// The point of light nearest to (u, v), each from 0 to 1.
    pub(super) fn nearest(&self, [u, v]: [f32; 2]) -> usize {
        let [w, h] = self.size;
        let at = |u: f32, n: usize| (u * (n - 1) as f32 + 0.5) as usize;
        self.start + at(v, h) * w + at(u, w)
    }

    /// The same for the finer grid of the sun.
    pub(super) fn sunny(&self, [u, v]: [f32; 2]) -> usize {
        let [w, h] = self.size;
        let at = |u: f32, n: usize| ((u * (n - 1) as f32 + 0.5) * FINE as f32) as usize;
        self.start * FINE * FINE + at(v, h) * w * FINE + at(u, w)
    }

    /// Where it is in the atlas, from 0 to 1. The first point of light is on the chart's edge, so
    /// a filtered read never reaches another chart.
    pub(super) fn place(&self, [u, v]: [f32; 2], rows: usize) -> [f32; 2] {
        let at = |i: usize, u: f32| self.at[i] as f32 + 0.5 + u * (self.size[i] - 1) as f32;
        [at(0, u) / SIDE as f32, at(1, v) / rows as f32]
    }
}

pub(super) struct Atlas {
    pub(super) charts: [Chart; CHARTS],
    pub(super) points: usize,
    pub(super) rows: usize,
}

/// Chart `c` at (u, v): the point and the way it looks there.
pub(super) fn surface(c: usize, chart: &Chart, drape: &Drape, [u, v]: [f32; 2]) -> (Vec3, Vec3) {
    if (CLOTH..DOMES).contains(&c) {
        let (p, n) = drape.cloth((c - CLOTH) / 2, u, v);
        return (p, if c % 2 == 0 { n } else { n.map(|x| -x) });
    }
    if (DOMES..BOXES).contains(&c) {
        let n = toward(2. * PI * u, 0.5 * PI * v);
        // The metal is two millimetres thick.
        return if c == DOMES { (along(DOME, n, DOME_R), n) } else { (along(DOME, n, DOME_R - 0.002), n.map(|x| -x)) };
    }
    (along(along(chart.corner, chart.sides[0], u), chart.sides[1], v), chart.normal)
}

impl Atlas {
    pub(super) const NEW: Atlas = Atlas { charts: [Chart::NEW; CHARTS], points: 0, rows: 0 };

    fn add(&mut self, c: usize, mat: usize, size: [usize; 2]) {
        let chart = &mut self.charts[c];
        chart.mat = mat;
        chart.size = size;
        chart.start = self.points;
        self.points += size[0] * size[1];
    }

    /// The face of a box at end `s` of axis `a`, seen from outside it, or from `within`.
    fn face(&mut self, c: usize, lo: Vec3, hi: Vec3, a: usize, s: usize, within: bool, mat: usize, grain: f32) {
        let (u, v) = ((a + 1) % 3, (a + 2) % 3);
        let mut sides = [[0.; 3]; 2];
        let (mut size, mut scale) = ([0; 2], [0.; 2]);
        for (i, k) in [u, v].into_iter().enumerate() {
            let long = hi[k] - lo[k];
            sides[i][k] = long;
            scale[i] = 1. / (long * long);
            size[i] = 2 + (long / grain) as usize;
        }
        self.add(c, mat, size);
        let chart = &mut self.charts[c];
        chart.corner = lo;
        chart.corner[a] = [lo, hi][s][a];
        chart.sides = sides;
        chart.scale = scale;
        chart.normal = [0.; 3];
        chart.normal[a] = if (s == 1) != within { 1. } else { -1. };
    }

    /// Lay out every chart, then give each its place: the tallest first, each as low
    /// in the atlas as it can go.
    pub(super) fn build(&mut self) {
        self.points = 0;
        let [lo, hi] = ROOM;
        for (c, a, s, mat, grain) in [
            (GROUND, 2, 0, MAT_FLOOR, 0.02),
            (ROOF, 2, 1, MAT_CEILING, 0.04),
            (LEFT, 0, 0, MAT_WALL, 0.03),
            (RIGHT, 0, 1, MAT_WALL, 0.03),
            (NEAR, 1, 0, MAT_WALL, 0.04),
            (FAR_WALL, 1, 1, MAT_WALL, 0.025),
        ] {
            self.face(c, lo, hi, a, s, true, mat, grain);
        }
        for (i, (a, s)) in [(0, 0), (0, 1), (2, 0), (2, 1)].into_iter().enumerate() {
            self.face(REVEAL + i, WINDOW[0], WINDOW[1], a, s, true, MAT_WALL, 0.02);
        }
        for c in CLOTH..DOMES {
            self.add(c, MAT_CURTAIN, CLOTH_SIZE);
        }
        self.add(DOMES, MAT_BRASS, [32, 10]);
        self.add(DOMES + 1, MAT_ENAMEL, [32, 12]);
        for (b, block) in BLOCKS.iter().enumerate() {
            for f in 0..6 {
                self.face(BOXES + 6 * b + f, block.lo, block.hi, f / 2, f % 2, false, block.mat as usize, block.grain);
            }
        }
        for (i, (a, s)) in [(0, 1), (1, 0), (1, 1), (2, 0), (2, 1)].into_iter().enumerate() {
            // Oak like the floor's, as far as light goes.
            self.face(NICHES + i, NICHE[0], NICHE[1], a, s, true, MAT_FLOOR, 0.02);
        }
        let [[x0, _], [_, x1]] = DRAWN;
        self.face(VEIL, [x0, HANG, HEM], [x1, HANG, HEAD], 1, 1, false, MAT_CURTAIN, 0.026);
        let mut placed = [false; CHARTS];
        let mut taken = [0; SIDE]; // rows, in each column
        for _ in 0..CHARTS {
            let mut next = CHARTS;
            for c in 0..CHARTS {
                if !placed[c] && (next == CHARTS || self.charts[c].size[1] > self.charts[next].size[1]) {
                    next = c;
                }
            }
            placed[next] = true;
            let chart = &mut self.charts[next];
            let [w, h] = chart.size;
            chart.at = [0, usize::MAX];
            // Beside what is there already.
            for x in (0..SIDE - w + 1).filter(|&x| x == 0 || taken[x] != taken[x - 1]) {
                let y = taken[x..x + w].iter().fold(0, |y, &t| t.max(y));
                if y < chart.at[1] {
                    chart.at = [x, y];
                }
            }
            let [x, y] = chart.at;
            taken[x..x + w].fill(y + h);
        }
        self.rows = taken.iter().fold(0, |y, &t| t.max(y));
    }

    /// The top of the table in the atlas: where its middle is, and how far a metre across and along it goes.
    pub(super) fn across_top(&self) -> [f32; 4] {
        let chart = &self.charts[TABLETOP];
        let [[x0, y0], [x1, y1]] = [[0.; 2], [1.; 2]].map(|at| chart.place(at, self.rows));
        let [wide, long] = [chart.sides[0][0], chart.sides[1][1]];
        [0.5 * (x0 + x1), 0.5 * (y0 + y1), (x1 - x0) / wide, (y1 - y0) / long]
    }

    /// The triangles of everything there is to see. The curtains' are flat, from 0 to 1 along
    /// and up, and their rings are in one place: interior.vert puts both where the drape has them.
    pub(super) fn draw(&self, drape: &Drape, out: &mut impl Triangles) {
        // The curtains first, as page.js draws them on their own: one sheet each, seen from both
        // sides. Its corners say where in the front's chart they are.
        for which in 0..2 {
            let (wide, high) = (DRAPE_WIDE - 1, DRAPE_HIGH - 1);
            for (i, j) in (0..wide * high).map(|i| (i % wide, i / wide)) {
                out.quad(&[[0, 0], [1, 0], [1, 1], [0, 1]].map(|[a, b]| {
                    let at = [(i + a) as f32 / wide as f32, (j + b) as f32 / high as f32];
                    let place = self.charts[CLOTH + 2 * which].place(at, self.rows);
                    vertex([at[0], -(which as f32), at[1]], [0., -1., 0.], place, MAT_CURTAIN)
                }));
            }
        }
        for (c, chart) in self.charts[..VEIL].iter().enumerate().filter(|(c, _)| !(CLOTH..DOMES).contains(c)) {
            if c == FAR_WALL {
                // Around the window's opening.
                let (u, v) = ([0., 0.25, 0.75, 1.], [0., 0.5 / 2.6, 2.3 / 2.6, 1.]);
                for (i, j) in (0..9).map(|i| (i % 3, i / 3)).filter(|&at| at != (1, 1)) {
                    // Across this face goes Z, and up goes X.
                    self.patch(c, drape, [v[i], v[i + 1]], [u[j], u[j + 1]], chart.mat, out);
                }
            } else if c == RIGHT {
                // Around the niche, whose panel is the piece in the middle.
                let ends = |a: usize| [ROOM[0][a], NICHE[0][a], NICHE[1][a], ROOM[1][a]].map(|x| (x - ROOM[0][a]) / (ROOM[1][a] - ROOM[0][a]));
                let (y, z) = (ends(1), ends(2));
                for (i, j) in (0..9).map(|i| (i % 3, i / 3)) {
                    let mat = if (i, j) == (1, 1) { MAT_PANEL } else { chart.mat };
                    self.patch(c, drape, [y[i], y[i + 1]], [z[j], z[j + 1]], mat, out);
                }
                // The panel's edge that shows while it slides.
                let at = chart.place([y[1], 0.5 * (z[1] + z[2])], self.rows);
                let corner = |x: f32, z: f32| vertex([NICHE_X + x, NICHE_Y, z], [0., -1., 0.], at, MAT_PANEL);
                let [lo, hi] = [NICHE[0][2], NICHE[1][2]];
                out.quad(&[corner(0., lo), corner(PANEL_THICK, lo), corner(PANEL_THICK, hi), corner(0., hi)]);
            } else if (DOMES..BOXES).contains(&c) {
                for i in 0..48 * 12 {
                    let at = |k: usize, n: f32| [k as f32 / n, (k + 1) as f32 / n];
                    self.patch(c, drape, at(i % 48, 48.), at(i / 48, 12.), chart.mat, out);
                }
            } else if c >= NICHES {
                self.patch(c, drape, [0., 1.], [0., 1.], MAT_NICHE, out);
            } else if c >= BOXES {
                self.rounded(chart, &BLOCKS[(c - BOXES) / 6], (c - BOXES) % 6, out);
            } else {
                self.patch(c, drape, [0., 1.], [0., 1.], chart.mat, out);
            }
        }
        // The lamp's bulb, neck and cable, and what it hangs from.
        let up = |z: f32, r: f32| ([DOME[0], DOME[1], z], r);
        ball(LIGHT, LIGHT_R, MAT_BULB, out);
        turned(&[up(DOME[2], DOME_R), up(DOME[2] - 1e-4, DOME_R - 0.002)], 2, 48, MAT_BRASS, out);
        let dome = DOME[2] + DOME_R;
        turned(&[up(LIGHT[2] + 0.03, 0.017), up(dome - 0.002, 0.017)], 2, 16, MAT_BRASS, out);
        turned(&[up(dome - 0.004, 0.03), up(dome + 0.006, 0.03), up(dome + 0.012, 0.016), up(dome + 0.05, 0.014), up(dome + 0.056, 0.004)], 2, 24, MAT_BRASS, out);
        turned(&[up(dome + 0.05, 0.0032), up(2.58, 0.0032)], 2, 10, MAT_CABLE, out);
        turned(&[up(2.565, 0.004), up(2.57, 0.03), up(2.578, 0.05), up(2.6, 0.054)], 2, 32, MAT_BRASS, out);
        // The curtains' rod, its ends and its holders, and a ring for each fold.
        const ROD: f32 = 2.43;
        let (y, r) = (HANG, 0.0125);
        turned(&[([-1.42, y, ROD], r), ([1.42, y, ROD], r)], 0, 20, MAT_BRASS, out);
        for x in [-1.42, 1.42] {
            ball([x, y, ROD], 0.024, MAT_BRASS, out);
        }
        for x in [-1.36, 1.36] {
            turned(&[([x, y, ROD], 0.006), ([x, 2.488, ROD], 0.006), ([x, 2.488, ROD], 0.024), ([x, 2.5, ROD], 0.026)], 1, 16, MAT_BRASS, out);
        }
        for i in 0..2 * (FOLDS + 1) {
            ring([0., y, ROD - 0.007], [(i / 2) as f32, (i % 2) as f32], out);
        }
        super::star::draw(out);
        super::puzzle::draw(out);
        let wall = &self.charts[NEAR];
        super::switch::draw(wall.place(wall.across(SWITCH), self.rows), SWITCH, false, out);
        let back = &self.charts[NICHES];
        for place in SECRETS {
            super::switch::draw(back.place(back.across(place), self.rows), place, true, out);
        }
        super::disco::draw(out);
        // The panes, the farthest first, as page.js blends each over what is behind it. The outer one fills the
        // whole opening, for pictures in which it is the view. The others are in their sashes, and
        // have their number in place of a place in the atlas.
        let [lo, hi] = WINDOW;
        for (i, x0, x1) in [(0, lo[0], hi[0]), (1, -0.9, -0.05), (1, 0.05, 0.9), (2, -0.9, -0.05), (2, 0.05, 0.9)] {
            let mat = if i == 0 { MAT_OUTSIDE } else { MAT_PANE };
            let corner = |x: f32, z: f32| vertex([x, PANES[i], z], [0., -1., 0.], [i as f32, 0.], mat);
            let [z0, z1] = if i == 0 { [lo[2], hi[2]] } else { [0.6, 2.2] };
            out.quad(&[corner(x0, z0), corner(x1, z0), corner(x1, z1), corner(x0, z1)]);
        }
    }

    /// The part of a chart between two values of u and of v, of material `mat`.
    fn patch(&self, c: usize, drape: &Drape, u: [f32; 2], v: [f32; 2], mat: usize, out: &mut impl Triangles) {
        let chart = &self.charts[c];
        out.quad(&[[u[0], v[0]], [u[1], v[0]], [u[1], v[1]], [u[0], v[1]]].map(|at| {
            let (p, n) = surface(c, chart, drape, at);
            vertex(p, n, chart.place(at, self.rows), mat)
        }));
    }

    /// A face of a block with its half of the rounded edges around it.
    fn rounded(&self, chart: &Chart, block: &Block, f: usize, out: &mut impl Triangles) {
        let (a, r) = (f / 2, block.round);
        let axes = [(a + 1) % 3, (a + 2) % 3];
        let corner = |i: usize, j: usize| {
            // Halfway round an edge, or round a corner between three.
            let rim = [i, j].map(|k| k == 0 || k == 3);
            let cut = r * if rim[0] && rim[1] { 0.4226 } else { 0.2929 };
            let mut p = chart.corner;
            let mut n = chart.normal;
            let mut at = [0.; 2];
            for (e, k) in [i, j].into_iter().enumerate() {
                let (lo, hi) = (block.lo[axes[e]], block.hi[axes[e]]);
                let from = if rim[e] { cut } else { r };
                p[axes[e]] = if k < 2 { lo + from } else { hi - from };
                at[e] = (p[axes[e]] - lo) / (hi - lo);
                if rim[e] {
                    n[axes[e]] = if k == 0 { -1. } else { 1. };
                }
            }
            if rim[0] || rim[1] {
                p[a] -= chart.normal[a] * cut;
            }
            vertex(p, unit(n), chart.place(at, self.rows), chart.mat)
        };
        for (i, j) in (0..9).map(|k| (k % 3, k / 3)) {
            out.quad(&[corner(i, j), corner(i + 1, j), corner(i + 1, j + 1), corner(i, j + 1)]);
        }
    }
}

pub(super) fn vertex(p: Vec3, n: Vec3, at: [f32; 2], mat: usize) -> Vertex {
    let ([x, y, z], [nx, ny, nz]) = (to_render(p), to_render(n));
    let v: [f32; VERTEX_STRIDE] = [x, y, z, nx, ny, nz, at[0], at[1], mat as f32];
    v
}

// What is too small for light of its own: metal that only mirrors, glass and rubber.

/// A profile turned around `axis`: points on the axis, each with the radius there.
pub(super) fn turned(profile: &[(Vec3, f32)], axis: usize, n: usize, mat: usize, out: &mut impl Triangles) {
    for pair in profile.windows(2) {
        let [(p, r), (q, s)] = [pair[0], pair[1]];
        let (rise, run) = (q[axis] - p[axis], s - r);
        let corner = |k: usize, (at, r): (Vec3, f32)| {
            let turn = 2. * PI * k as f32 / n as f32;
            let (mut o, mut m) = (at, [0.; 3]);
            for (k, w) in [((axis + 1) % 3, cs(turn)), ((axis + 2) % 3, sn(turn))] {
                o[k] += r * w;
                m[k] = w * rise;
            }
            m[axis] = -run;
            vertex(o, unit(m), [0.; 2], mat)
        };
        for k in 0..n {
            out.quad(&[corner(k, pair[0]), corner(k + 1, pair[0]), corner(k + 1, pair[1]), corner(k, pair[1])]);
        }
    }
}

pub(super) fn ball(at: Vec3, r: f32, mat: usize, out: &mut impl Triangles) {
    const N: usize = 20;
    for k in 0..N * N / 2 {
        let corner = |i: usize, j: usize| {
            let n = toward(2. * PI * i as f32 / N as f32, 0.998 * PI * (2. * j as f32 / N as f32 - 0.5)); // open at the poles
            vertex(along(at, n, r), n, [0.; 2], mat)
        };
        let (i, j) = (k % N, k / N);
        out.quad(&[corner(i, j), corner(i + 1, j), corner(i + 1, j + 1), corner(i, j + 1)]);
    }
}

/// A ring around the rod. `whose`: which one it is, from the left, and of which curtain.
fn ring(at: Vec3, whose: [f32; 2], out: &mut impl Triangles) {
    const N: usize = 18;
    for k in 0..N * 8 {
        let corner = |i: usize, j: usize| {
            let (a, b) = (2. * PI * i as f32 / N as f32, 2. * PI * j as f32 / 8.);
            let n = [sn(b), cs(b) * cs(a), cs(b) * sn(a)];
            let middle = [at[0], at[1] + 0.02 * cs(a), at[2] + 0.02 * sn(a)];
            vertex(along(middle, n, 0.0022), n, whose, MAT_RING)
        };
        let (i, j) = (k % N, k / N);
        out.quad(&[corner(i, j), corner(i + 1, j), corner(i + 1, j + 1), corner(i, j + 1)]);
    }
}
