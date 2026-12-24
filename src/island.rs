//! The island outside the level's last door (#157), grown from a seed. One grid
//! of heights is the mesh, the ground under the player and what the shaders read,
//! so none of them can disagree. Only this file decides where one can walk.
//!
//! Points are gameplay metres from the exit: x east, y north, z up from its sill.
//! The facility lies south of it, under a hill that ends at the exit's wall. Rows
//! are ISLAND_STEP apart, but the two at that wall only SEAM, so the hill can end
//! in a cliff inside it.
use crate::*;

const N: usize = ISLAND_SIDE;
/// The first row in front of the exit, and the column through its middle.
const ROW: usize = ISLAND_ROW;
const MIDDLE: usize = N / 2;
pub(super) const PLANTS: usize = 20480;
/// The kinds of plants, whose shapes are in island.vert, and the radius of each
/// kind's trunk as a share of its size.
const GIANT: usize = 0;
const PALM: usize = 1;
const TIERED: usize = 2;
const ROCK: usize = 3;
const GIRTH: [f32; 4] = [0.045, 0.03, 0.025, 0.8];
/// A plant's last number is its size plus this much per kind.
const SPECIES: f32 = 100.;
/// Water deeper than this hides the ground, which then has no triangles.
const CLEAR: f32 = 6.;
/// The deepest water one can stand in.
const WADE: f32 = 0.9;

pub(super) struct Island {
    /// Per vertex: height, its slope east and north, and the sun it gets (PTR_ISLAND).
    pub(super) ground: [[f32; 4]; N * N],
    /// Two triangles per drawn cell (PTR_ISLAND_CELLS).
    pub(super) cells: [[u16; 6]; N * N],
    /// Render position of each plant or rock, and its size and kind
    /// (PTR_ISLAND_PLANTS). They lie in the order of the rows, whose first
    /// ones `rows` holds.
    pub(super) plants: [[f32; 4]; PLANTS],
    rows: [u16; N + 1],
    pub(super) ncells: usize,
    pub(super) nplants: usize,
    pub(super) seed: u32,
    /// Steps of `grow` done, and whether the page can draw the result.
    grown: usize,
    pub(super) shown: bool,
}

/// Value noise from 0 to 1 with cells of 1 m.
fn noise(x: f32, y: f32, seed: u32) -> f32 {
    let (i, j) = (flo(x), flo(y));
    let (u, v) = (smooth(x - i), smooth(y - j));
    let at = |a: i32, b: i32| rnd(i as i32 + a, j as i32 + b, seed);
    lerp(lerp(at(0, 0), at(1, 0), u), lerp(at(0, 1), at(1, 1), u), v)
}

/// Four octaves of it, from 0 to 1, or with sharp crests where it crosses the middle.
fn fractal(x: f32, y: f32, size: f32, seed: u32, ridged: bool) -> f32 {
    let (mut sum, mut f, mut a) = (0., 1. / size, 0.5333);
    for k in 0..4 {
        let n = noise(x * f, y * f, seed + k);
        sum += a * if ridged { 1. - ab(2. * n - 1.) } else { n };
        f *= 2.;
        a *= 0.5;
    }
    sum
}

/// The height the seed gives a point, with what the facility needs of it.
fn shape(x: f32, y: f32, seed: u32) -> f32 {
    // Land falls from 1 in the middle to 0 at an uneven coast.
    let (cx, cy) = (x, y + 148.);
    let out = sqr(cx * cx + cy * cy);
    if out > 480. {
        return ISLAND_SEA - 20.;
    }
    let land = 1. - out / 400. - 0.5 * (fractal(x, y, 170., seed, false) - 0.5);
    let near = sqr(x * x + y * y);
    let crest = fractal(x, y, 190., seed + 8, true);
    // Mountains stand back from the exit and from the coast.
    let peaks = 125. * crest * crest * smooth(sat(land * 2.5 - 0.3)) * smooth(sat(near / 130. - 0.4));
    let wild = ISLAND_SEA + 48. * land + 14. * (fractal(x, y, 60., seed + 4, false) - 0.5) + peaks
        // The grid ends in deep water.
        - 0.4 * mx(out - 430., 0.);
    // The ground in front of the door falls, which shows the sea from inside.
    let lawn = -0.1 * mx(y - 8., 0.);
    let mut h = lerp(lawn, wild, smooth(sat(near / 90. - 0.1)));
    // The hill over the facility, which is about 90 m long and 35 m wide.
    let (dx, dy) = (mx(ab(x + 8.) - 18., 0.), mx(ab(y + 48.) - 40.5, 0.));
    h = mx(h, 13. - 0.8 * sqr(dx * dx + dy * dy));
    if y >= 0. {
        // A cutting from the door that opens towards the sea, with ever
        // flatter sides. Past 30 m it only takes what would hide the sea.
        h = mn(h, mx(lawn, -2.2) + 1.8 / (1. + y / 40.) * mx(ab(x) - 4.1 - 0.6 * y, 0.) - 0.05);
    }
    h
}

/// The place of a vertex.
fn place(i: usize, j: usize) -> [f32; 2] {
    let y = (j as f32 - ROW as f32) * ISLAND_STEP;
    [(i as f32 - MIDDLE as f32) * ISLAND_STEP, if j < ROW { y + ISLAND_STEP - ISLAND_SEAM } else { y }]
}

impl Island {
    pub(super) const NEW: Island = Island { ground: [[0.; 4]; N * N], cells: [[0; 6]; N * N], plants: [[0.; 4]; PLANTS], rows: [0; N + 1], ncells: 0, nplants: 0, seed: 0, grown: 0, shown: false };

    /// Forget the island. `grow` makes the one of `seed`.
    pub(super) fn plan(&mut self, seed: u32) {
        (self.seed, self.grown, self.shown) = (seed, 0, false);
    }

    /// Make the next row and return whether the island is complete: first every
    /// row's heights, then what lies on them, which looks at the rows ahead.
    /// Once complete it stays, also through a restart of the level.
    pub(super) fn grow(&mut self) -> bool {
        const HEIGHTS: usize = N - 1;
        let row = self.grown;
        match row {
            0..N => self.heights(row),
            N.. if row < N + HEIGHTS => self.cover(row - N),
            _ if row == N + HEIGHTS => self.shade(),
            _ => return true,
        }
        self.grown += 1;
        false
    }

    #[cfg(test)]
    pub(super) fn generate(&mut self, seed: u32) {
        self.plan(seed);
        while !self.grow() {}
    }

    fn heights(&mut self, j: usize) {
        for i in 0..N {
            let [x, y] = place(i, j);
            self.ground[j * N + i] = [shape(x, y, self.seed), 0., 0., 1.];
        }
    }

    /// The slopes, light, cells and plants of row `j`.
    fn cover(&mut self, j: usize) {
        let seed = self.seed;
        let s = self;
        if j == 0 {
            (s.ncells, s.nplants) = (0, 0);
        }
        s.rows[j] = s.nplants as u16;
        for i in 0..N {
            let k = j * N + i;
            if i == 0 || i == N - 1 || j == 0 {
                continue;
            }
            let h = |k: usize| s.ground[k][0];
            let slope = [h(k + 1) - h(k - 1), h(k + N) - h(k - N)].map(|d| d / (2. * ISLAND_STEP));
            let own = h(k);
            // Nothing shows or grows under deep water, and most of the grid is that.
            if own < ISLAND_SEA - 2. * CLEAR {
                continue;
            }
            // Look towards the sun: how far the ground rises over the line to it.
            let [x, y] = place(i, j);
            let mut light = 1.;
            for n in 1..32 {
                let t = 8. * n as f32;
                let over = own + 0.5 + SUN_Y * t - s.sample(x + SUN_X * t, y - SUN_Z * t).0;
                light = mn(light, 0.5 + 8. * over / t);
            }
            s.ground[k][1..].copy_from_slice(&[slope[0], slope[1], sat(light)]);
            let [a, b, c, d] = [k, k + 1, k + N, k + N + 1];
            let door = j == ROW - 1 && (i == MIDDLE || i == MIDDLE - 1);
            if !door && [a, b, c, d].iter().any(|&k| s.ground[k][0] > ISLAND_SEA - CLEAR) {
                s.cells[s.ncells] = [a, b, d, a, d, c].map(|k| k as u16);
                s.ncells += 1;
            }
            // Per cell at most one tree or rock and one thing that grows under them.
            for low in [false, true] {
                let [r, u, v, size, kind] = [0, 1, 2, 3, 4].map(|n| rnd(k as i32, n + low as i32 * 5, seed + 20));
                let (x, y) = (x + u * ISLAND_STEP, y + v * ISLAND_STEP);
                let (z, gx, gy) = s.sample(x, y);
                let over = z - ISLAND_SEA;
                let steep = gx * gx + gy * gy;
                // Room to look out of the door, and nothing inside or in the seam.
                let clear = if low { 2.5 + 0.05 * y } else { 5. + 0.25 * y };
                if j == ROW - 1 || over < -1. || s.nplants == PLANTS || (ab(x) < clear && y > -8. && y < 100.) || x * x + y * y < 100. {
                    continue;
                }
                let grove = fractal(x, y, 45., seed + 12, false);
                let grows = over > 2.5 && z < 80.;
                let (species, size, sunk) = if low {
                    if !grows || steep > 0.9 || r > 1.3 * grove - 0.15 {
                        continue;
                    }
                    // Ferns and bushes are palms and tiered trees in the ground up to their crowns.
                    if kind < 0.7 { (PALM, 3.5 + 3. * size, 0.76) } else { (TIERED, 3.5 + 3. * size, 0.6) }
                } else if r > 0.992 {
                    (ROCK, 0.5 + 2.5 * size * size, 0.)
                } else if grows && steep < 0.6 && r < 0.6 * grove - 0.1 {
                    if over < 8. || kind > 0.7 {
                        (PALM, 8. + 5. * size, 0.)
                    } else if kind < 0.35 {
                        (GIANT, 15. + 12. * size, 0.)
                    } else {
                        (TIERED, 8. + 7. * size, 0.)
                    }
                } else {
                    continue;
                };
                s.plants[s.nplants] = [EXIT[0] + x, z - sunk * size, -EXIT[1] - y, size + SPECIES * species as f32];
                s.nplants += 1;
            }
        }
    }

    /// Close the list of plants, and let the giants shade the ground around them.
    fn shade(&mut self) {
        let s = self;
        s.rows[N - 1] = s.nplants as u16;
        s.rows[N] = s.nplants as u16;
        for p in &s.plants[..s.nplants] {
            let size = p[3] - SPECIES * GIANT as f32;
            if size > 8. && size < SPECIES {
                let (x, y) = (p[0] - EXIT[0], -p[2] - EXIT[1]);
                let (i, j) = Self::cell(x, y);
                for k in 0..36 {
                    let k = (j as usize + k / 6 - 2) * N + i as usize + k % 6 - 2;
                    let [vx, vy] = place(k % N, k / N);
                    let d = sqr((vx - x) * (vx - x) + (vy - y) * (vy - y));
                    s.ground[k][3] *= 1. - 0.6 * sat(1.3 - d / (0.45 * size));
                }
            }
        }
    }

    /// Where a point lies on the grid, in cells.
    fn cell(x: f32, y: f32) -> (f32, f32) {
        let on = |t: f32, middle: usize| mx(0., mn(t / ISLAND_STEP + middle as f32, N as f32 - 1.01));
        (on(x, MIDDLE), on(if y < 0. { y + ISLAND_SEAM - ISLAND_STEP } else { y }, ROW))
    }

    /// Height and slope of the drawn ground.
    fn sample(&self, x: f32, y: f32) -> (f32, f32, f32) {
        let (u, v) = Self::cell(x, y);
        let k = v as usize * N + u as usize;
        let (fx, fy) = (fra(u), fra(v));
        let h = |k: usize| self.ground[k][0];
        let (a, d) = (h(k), h(k + N + 1));
        // The two triangles of a cell meet from its south-west to its north-east.
        let (gx, gy) = if fx > fy { (h(k + 1) - a, d - h(k + 1)) } else { (d - h(k + N), h(k + N) - a) };
        (a + fx * gx + fy * gy, gx / ISLAND_STEP, gy / ISLAND_STEP)
    }

    /// Whether feet cannot stand here: deep water, too steep, or a trunk or a rock.
    fn blocked(&self, x: f32, y: f32) -> bool {
        let (z, gx, gy) = self.sample(x, y);
        // Nothing is wider than a cell, so only the rows around it matter: two
        // each way, because one of them can be the seam.
        let row = Self::cell(x, y).1 as usize;
        let near = self.rows[row.saturating_sub(2)] as usize..self.rows[(row + 3).min(N)] as usize;
        z < ISLAND_SEA - WADE || gx * gx + gy * gy > SLOPE_LIMIT * SLOPE_LIMIT || self.plants[near].iter().any(|p| {
            let (dx, dy) = (p[0] - EXIT[0] - x, -p[2] - EXIT[1] - y);
            let species = flo(p[3] / SPECIES);
            let r = PLAYER_RADIUS + GIRTH[species as usize] * (p[3] - SPECIES * species);
            // One can walk through what is sunk into the ground.
            dx * dx + dy * dy < r * r && p[1] > z - 1.5
        })
    }

    /// Stop the step `d` of feet at `p` (gameplay) where the ground cannot take
    /// it, and return the height of the ground it ends on. Feet far under the
    /// ground are in the facility, where only its own walls count. Nobody can
    /// enter what blocks, so no way out can be blocked either.
    pub(super) fn tread(&self, p: Vec3, d: &mut [f32; 2]) -> f32 {
        let mut at = [p[0] - EXIT[0], p[1] - EXIT[1]];
        if self.sample(at[0], at[1]).0 < p[2] + 1. && !self.blocked(at[0], at[1]) {
            for k in 0..2 {
                let mut to = at;
                to[k] += d[k];
                if self.blocked(to[0], to[1]) {
                    d[k] = 0.;
                }
                at[k] += d[k];
            }
        }
        self.sample(at[0], at[1]).0
    }

    /// Where the ray from `eye` along `dir` (gameplay) enters the ground between
    /// `start` and `end`, or `end`. Ground overhead does not count.
    pub(super) fn meet(&self, eye: Vec3, dir: Vec3, start: f32, end: f32) -> f32 {
        let over = |t: f32| eye[2] + dir[2] * t - self.sample(eye[0] + dir[0] * t - EXIT[0], eye[1] + dir[1] * t - EXIT[1]).0;
        let (mut t, mut last) = (start, over(start));
        while t < end {
            let next = mn(t + 0.5, end);
            let now = over(next);
            if last >= 0. && now < 0. && now > -2. {
                return t + (next - t) * last / (last - now);
            }
            (t, last) = (next, now);
        }
        end
    }
}

#[cfg(test)]
#[path = "tests/island.rs"]
mod tests;
