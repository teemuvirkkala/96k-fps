//! The island outside the level's last door (#157), grown from a seed. One grid
//! of heights is the mesh, the ground under the player and what the shaders read,
//! so none of them can disagree. Only this file decides where one can walk.
//!
//! Points are gameplay metres from the exit: x east, y north, z up from its sill.
//! The facility lies south of it, under a hill that ends at the exit's wall. Rows
//! are ISLAND_STEP apart, but the two at that wall only SEAM, so the hill can end
//! in a cliff inside it.
use crate::*;
use plant::{Models, CANOPY, EMERGENT, FLOOR, KINDS, PALMS, SPECIES, UNDERSTORY};

const N: usize = ISLAND_SIDE;
/// The first row in front of the exit, and the column through its middle.
const ROW: usize = ISLAND_ROW;
const MIDDLE: usize = N / 2;
pub(super) const PLANTS: usize = 61440;
/// Blocks of plants along a side.
pub(super) const ACROSS: usize = N / ISLAND_BLOCK;
pub(super) const BLOCKS: usize = ACROSS * ACROSS;
pub(super) const ROCK: usize = KINDS - 1;
/// Deeper ground than this under the sea has no slopes, light or plants.
pub(super) const CLEAR: f32 = 12.;
/// The sea's floor around the island.
const ABYSS: f32 = ISLAND_SEA - 60.;
/// The deepest water one can stand in.
const WADE: f32 = 0.9;
/// The mountain's top and the middle of the island.
const PEAK: [f32; 2] = [-60., -930.];
const CENTRE: f32 = -820.;
/// Metres between the places where ferns and herbs can grow, and how many places
/// along a side lie around the eye.
const GAP: f32 = 1.5;
const SPREAD: i32 = 30;
/// Metres around the eye in which `sow` leaves none out.
pub(super) const SOWN: f32 = (SPREAD / 2 - 1) as f32 * GAP;
/// Points that `grow` works on per tick, on average. A phone that needs longer for them
/// than a tick lasts would fall further behind with every frame.
const PACE: i32 = 680;
/// What a block of plants takes, in such points, unless it is of the sea.
const SOWING: i32 = 100;

pub(super) struct Island {
    /// Per vertex: height, its slope east and north, and the sun it gets past the
    /// mountains (PTR_ISLAND).
    pub(super) ground: [[f32; 4]; N * N],
    /// Per vertex: how much sky the trees leave open over the ground, and how much
    /// sun they let through (PTR_ISLAND_COVER).
    pub(super) cover: [[u8; 2]; N * N],
    /// Render position of each plant or rock, and its height and kind
    /// (PTR_ISLAND_PLANTS). First come those that show from afar, block by block,
    /// then those that grow under them.
    pub(super) plants: [[f32; 4]; PLANTS],
    /// The first plant of each block among the tall ones and then, from
    /// BLOCKS on, among the low ones. A block ends where the next one starts.
    pub(super) blocks: [u16; 2 * BLOCKS + 1],
    pub(super) models: Models,
    pub(super) nplants: usize,
    pub(super) seed: u32,
    /// Steps of `grow` done. A step is a model, a row of the grid or a block of plants.
    grown: usize,
    /// Points it worked on beyond its pace.
    ahead: i32,
}

/// Value noise from 0 to 1 with cells of 1 m.
fn noise(x: f32, y: f32, seed: u32) -> f32 {
    let (i, j) = (flo(x), flo(y));
    let (u, v) = (smooth(x - i), smooth(y - j));
    let at = |a: i32, b: i32| rnd(i as i32 + a, j as i32 + b, seed);
    lerp(lerp(at(0, 0), at(1, 0), u), lerp(at(0, 1), at(1, 1), u), v)
}

/// Four octaves of it, from 0 to 1, or with sharp crests where it crosses the
/// middle. Each is turned against the last, which hides the lattice.
fn fractal(x: f32, y: f32, size: f32, seed: u32, ridged: bool) -> f32 {
    let (mut sum, mut x, mut y, mut a) = (0., x / size, y / size, 0.5333);
    for k in 0..4 {
        (x, y) = (1.6 * x + 1.2 * y, 1.6 * y - 1.2 * x);
        let n = noise(x * 0.5, y * 0.5, seed + k);
        sum += a * if ridged { 1. - ab(2. * n - 1.) } else { n };
        a *= 0.5;
    }
    sum
}

/// The height the seed gives a point, with what the facility needs of it.
fn shape(x: f32, y: f32, seed: u32) -> f32 {
    // Land falls from 1 in the middle to 0 at an uneven coast.
    let out = sqr(x * x + (y - CENTRE) * (y - CENTRE));
    if out > 1300. {
        return ABYSS;
    }
    let land = 1. - out / 1100. - 0.6 * (fractal(x, y, 640., seed, false) - 0.5);
    let near = sqr(x * x + y * y);
    let inland = smooth(sat(land * 5.));
    let hills = 90. * land + inland * 55. * (fractal(x, y, 230., seed + 4, true) - 0.45)
        // The grid ends in deep water.
        - 0.002 * mx(out - 1140., 0.) * mx(out - 1140., 0.);
    // One mountain rises over all of it. Its flanks steepen to the top, and
    // ridges and gullies run down them, but none change the top itself.
    let (dx, dy) = (x - PEAK[0], y - PEAK[1]);
    let far = sqr(dx * dx + dy * dy);
    let wide = 860. * (1. + 0.7 * (fractal(x, y, 460., seed + 8, false) - 0.5) * sat(far / 260.));
    let p = sat(1. - far / wide);
    let up = p * sqr(p);
    let crests = (fractal(x, y, 330., seed + 12, true) - 0.6) * 300. * p * mn(4. * (1. - p), 1.);
    let wild = ISLAND_SEA + lerp(hills, ISLAND_PEAK, up) + crests;
    // The ground in front of the door lies at its sill, but a few steps on it is as
    // uneven as anywhere in the forest.
    let mut h = wild;
    if near < 99. {
        let bumps = 7. * (fractal(x, y, 32., seed + 28, false) - 0.4) * sat(near / 16. - 0.6);
        h = lerp(bumps, wild, smooth(sat(near / 90. - 0.1)));
    }
    // The hill over the facility, which is about 90 m long and 35 m wide. It falls
    // faster to the door, whose wall is low.
    let (dx, dy) = (mx(ab(x + 8.) - 18., 0.), mx(ab(y + 48.) - 40.5, 0.) * if y > -48. { 1.35 } else { 1. });
    h = mx(h, 13. - 0.8 * sqr(dx * dx + dy * dy));
    if y >= 0. {
        // A notch in the hill, as wide as the door, that ends where the hill does.
        h = mn(h, 1.8 * mx(ab(x) - 5.1, 0.) + 0.3 * mx(y - 5., 0.) - 0.05);
    }
    h
}

/// The height of a plant, from its last number.
pub(super) fn size_of(kind: f32) -> f32 {
    kind - flo(kind / PLANT_KIND) * PLANT_KIND
}

/// Radius of what stops feet, from the same.
fn girth(kind: f32) -> f32 {
    let k = flo(kind / PLANT_KIND);
    let size = size_of(kind);
    // The buttresses of a tree stand further out than its trunk.
    SPECIES.get(k as usize).map_or(0.85 * size, |s| lerp(1., size / s.height, s.crown) * s.trunk * if s.cards > 0 { 1.5 } else { 1.2 })
}

/// The place of a vertex.
fn place(i: usize, j: usize) -> [f32; 2] {
    let y = (j as f32 - ROW as f32) * ISLAND_STEP;
    [(i as f32 - MIDDLE as f32) * ISLAND_STEP, if j < ROW { y + ISLAND_STEP - ISLAND_SEAM } else { y }]
}

impl Island {
    pub(super) const NEW: Island = Island {
        ground: [[0.; 4]; N * N], cover: [[0; 2]; N * N], plants: [[0.; 4]; PLANTS], blocks: [0; 2 * BLOCKS + 1],
        models: Models::NEW, nplants: 0, seed: 0, grown: 0, ahead: 0,
    };

    /// Forget the island. `grow` makes the one of `seed`.
    pub(super) fn plan(&mut self, seed: u32) {
        (self.seed, self.grown, self.ahead) = (seed, 0, 0);
    }

    /// Grow it for a tick and return whether it is complete: first the models of
    /// the plants, then every row's heights, then its slopes and light, which look
    /// at the rows ahead, then the plants. Once complete it stays, also through a
    /// restart of the level.
    #[inline(never)]
    pub(super) fn grow(&mut self) -> bool {
        self.ahead -= PACE;
        while self.ahead < 0 {
            // A model takes a tick of its own.
            let step = self.grown;
            self.ahead += if step < KINDS {
                self.models.grow(step);
                PACE
            } else {
                match step - KINDS {
                    j if j < N => self.heights(j),
                    j if j < 2 * N => self.light(j - N),
                    b if b < 2 * N + 2 * BLOCKS => self.plant(b - 2 * N),
                    _ => return true,
                }
            };
            self.grown += 1;
        }
        false
    }

    #[cfg(test)]
    pub(super) fn generate(&mut self, seed: u32) {
        self.plan(seed);
        while !self.grow() {}
    }

    /// The heights of row `j`. As the other steps, returns how many points it worked on.
    fn heights(&mut self, j: usize) -> i32 {
        let mut work = 0;
        for i in 0..N {
            let [x, y] = place(i, j);
            let h = shape(x, y, self.seed);
            self.ground[j * N + i] = [h, 0., 0., 1.];
            self.cover[j * N + i] = [255; 2];
            work += (h > ABYSS) as i32;
        }
        work
    }

    /// The slopes and the sun of row `j`.
    fn light(&mut self, j: usize) -> i32 {
        let s = self;
        let mut work = 0;
        if j == 0 || j == N - 1 {
            return work;
        }
        for i in 1..N - 1 {
            let k = j * N + i;
            let h = |k: usize| s.ground[k][0];
            let own = h(k);
            if own < ISLAND_SEA - CLEAR {
                continue;
            }
            work += 1;
            let slope = [h(k + 1) - h(k - 1), h(k + N) - h(k - N)].map(|d| d / (2. * ISLAND_STEP));
            // Look towards the sun: how far the ground rises over the line to it.
            let [x, y] = place(i, j);
            let (mut light, mut t) = (1., 6.);
            for _ in 0..27 {
                let over = own + 0.5 + SUN_Y * t - s.sample(x + SUN_X * t, y - SUN_Z * t).0;
                light = mn(light, 0.5 + 10. * over / t);
                t *= 1.2;
                // Nothing makes it lighter again.
                if light <= 0. {
                    break;
                }
            }
            s.ground[k][1..].copy_from_slice(&[slope[0], slope[1], sat(light)]);
        }
        work
    }

    /// The tall plants of block `b`, or the low ones of the block BLOCKS before it.
    fn plant(&mut self, b: usize) -> i32 {
        let seed = self.seed;
        let s = self;
        let low = b >= BLOCKS;
        if b == 0 {
            s.nplants = 0;
        }
        const SLOTS: usize = ISLAND_BLOCK / 2;
        let [left, front] = [b % ACROSS, b / ACROSS % ACROSS].map(|k| k * ISLAND_BLOCK);
        s.blocks[b] = s.nplants as u16;
        // A block of the sea.
        let mid = s.ground[(front + ISLAND_BLOCK / 2) * N + left + ISLAND_BLOCK / 2][0];
        let land = mid > ISLAND_SEA - 2. * CLEAR;
        if land {
            // A thicket of young trees and palms hides the door on every island. Their
            // crowns are as low as its wall, and the gaps wide enough to walk through.
            for n in 0..14 {
                let [r, t] = [0, 1].map(|k| rnd(n, k, seed + 32));
                let [x, y] = [n as f32 * 1.7 - 11., 8.3 + 5. * r + 3. * (n % 2) as f32];
                let (u, v) = Self::cell(x, y);
                if low && u as usize / ISLAND_BLOCK == left / ISLAND_BLOCK && v as usize / ISLAND_BLOCK == front / ISLAND_BLOCK {
                    let (kind, size) = if n % 5 == 2 { (UNDERSTORY, 9. + 3. * t) } else { (CANOPY, 2.4 + 2.6 * t) };
                    s.put(x, y, kind, size);
                }
            }
            for n in if low { SLOTS * SLOTS..3 * SLOTS * SLOTS } else { 0..SLOTS * SLOTS } {
                let pass = n / (SLOTS * SLOTS);
                let (i, j) = (left + n % SLOTS * 2, front + n / SLOTS % SLOTS * 2);
                let [r, u, v, size, kind] = [0, 1, 2, 3, 4].map(|k| rnd((j * N + i) as i32, k + pass as i32 * 5, seed + 20));
                // Crowns keep their distance, so they hold back from the slot's edge.
                let margin = if pass == 0 { 0.6 } else { 1. };
                let (u, v) = ((u - 0.5) * margin + 0.5, (v - 0.5) * margin + 0.5);
                let [x, y] = [(i as f32 - MIDDLE as f32 + 2. * u) * ISLAND_STEP, place(i, j)[1] + 2. * v * ISLAND_STEP];
                let (z, gx, gy) = s.sample(x, y);
                let over = z - ISLAND_SEA;
                let steep = gx * gx + gy * gy;
                // Nothing stands in the way out of the door or on the edge over it.
                if over < -1. || ab(x) < 4. && y > -5. && y < 8. {
                    continue;
                }
                // Where trees thin out: gaps, the beach, steep rock and the heights.
                // None of the gaps shows the door.
                let grove = mx(fractal(x, y, 90., seed + 16, false), 0.4 * sat(3. - sqr(x * x + y * y) / 40.));
                let wood = over > 3. + 5. * grove && steep < 1.5 && over < 480. + 260. * grove;
                let (kind, size) = if pass == 2 {
                    if r > 0.04 + 0.08 * mn(steep, 1.) {
                        continue;
                    }
                    (ROCK, 0.4 + 3.2 * size * size * size)
                } else if pass == 0 {
                    if !wood || r > 0.35 + 2.4 * grove {
                        continue;
                    }
                    (if kind < 0.035 { EMERGENT } else { CANOPY }, size)
                } else if over > 2. && over < 9. && r < 0.35 || wood && r < 0.42 {
                    // The palms grow in stands of one kind.
                    let stand = fractal(x, y, 70., seed + 24, false) * 5. - 1. + 0.8 * (kind - 0.5);
                    (UNDERSTORY + (mx(stand, 0.) as usize).min(PALMS - 1), size)
                } else if wood && r < 0.68 {
                    // A young tree of the canopy.
                    s.put(x, y, CANOPY, 5. + 9. * size);
                    continue;
                } else {
                    continue;
                };
                let size = if kind < FLOOR { SPECIES[kind].height * lerp(SPECIES[kind].range[0], SPECIES[kind].range[1], size) } else { size };
                s.put(x, y, kind, size);
                if pass == 0 {
                    s.shade(x, y, kind, size);
                }
            }
        }
        s.blocks[b + 1] = s.nplants as u16;
        if land { SOWING } else { 1 }
    }

    fn put(&mut self, x: f32, y: f32, kind: usize, size: f32) {
        if self.nplants < PLANTS {
            let (z, gx, gy) = self.sample(x, y);
            // Deep enough that no foot hangs over a slope.
            let sunk = 0.15 + SPECIES.get(kind).map_or(0.2, |s| s.trunk) * mn(sqr(gx * gx + gy * gy), 1.5);
            self.plants[self.nplants] = [EXIT[0] + x, z - sunk, -EXIT[1] - y, size + PLANT_KIND * kind as f32];
            self.nplants += 1;
        }
    }

    /// Ferns and herbs grow only around the eye, which is at `x`, `y`. Gives `each` their
    /// rows, as in `plants`. The seed says where, so the same ones are there whenever
    /// the player comes back. Feet go through them.
    pub(super) fn sow(&self, x: f32, y: f32, mut each: impl FnMut([f32; 4])) {
        let at = [x, y].map(|v| flo(v / GAP) as i32 - SPREAD / 2);
        for n in 0..2 * SPREAD * SPREAD {
            let (i, j, k) = (at[0] + n % SPREAD, at[1] + n / SPREAD % SPREAD, n / (SPREAD * SPREAD));
            let roll = |i: i32, j: i32, n: i32| rnd(i, j, self.seed + (36 + 5 * k + n) as u32);
            // Each kind has patches it likes.
            if roll(i, j, 1) > 0.3 + 0.5 * roll(i >> 2, j >> 2, 0) {
                continue;
            }
            let (x, y) = ((i as f32 + roll(i, j, 2)) * GAP, (j as f32 + roll(i, j, 3)) * GAP);
            let (z, gx, gy) = self.sample(x, y);
            // Not in the way out of the door, on the beach or on steep ground.
            if mx(ab(x), ab(y) + 2.) < 5. || z < ISLAND_SEA + 4. || gx * gx + gy * gy >= 0.81 {
                continue;
            }
            let kind = FLOOR + k as usize;
            let size = SPECIES[kind].height * (0.45 + 0.6 * roll(i, j, 4));
            each([EXIT[0] + x, z - 0.06, -EXIT[1] - y, size + PLANT_KIND * kind as f32]);
        }
    }

    /// The crown of a tree takes sky from the ground under it, and sun from where
    /// its shadow falls.
    fn shade(&mut self, x: f32, y: f32, kind: usize, size: f32) {
        let own = &SPECIES[kind];
        let r = size / own.height * (own.length + own.leaf * 0.5);
        let t = 0.75 * size / SUN_Y;
        for (n, [x, y]) in [[x, y], [x - SUN_X * t, y + SUN_Z * t]].into_iter().enumerate() {
            let (i, j) = Self::cell(x, y);
            for k in 0..49 {
                let (i, j) = ((i as usize + k % 7).saturating_sub(3).min(N - 1), (j as usize + k / 7).saturating_sub(3).min(N - 1));
                let [vx, vy] = place(i, j);
                let d = sqr((vx - x) * (vx - x) + (vy - y) * (vy - y));
                let c = &mut self.cover[j * N + i][n];
                *c = (*c as f32 * (1. - 0.75 * smooth(sat(1.45 - d / r)))) as u8;
            }
        }
    }

    /// Whether anything grows in block `b`.
    pub(super) fn grows(&self, b: usize) -> bool {
        let any = |b: usize| self.blocks[b] < self.blocks[b + 1];
        any(b) || any(b + BLOCKS)
    }

    /// The shares of the sun and of the sky that reach the ground at a point.
    pub(super) fn daylight(&self, x: f32, y: f32) -> [f32; 2] {
        let (u, v) = Self::cell(x, y);
        let mut sum = [0.; 3];
        for n in 0..4 {
            let k = (v as usize + n / 2) * N + u as usize + n % 2;
            let part = ab(1. - fra(u) - (n % 2) as f32) * ab(1. - fra(v) - (n / 2) as f32);
            sum[0] += part * self.ground[k][3];
            sum[1] += part * self.cover[k][1] as f32 / 255.;
            sum[2] += part * self.cover[k][0] as f32 / 255.;
        }
        [sum[0] * sum[1], sum[2]]
    }

    /// Where a point lies on the grid, in cells.
    fn cell(x: f32, y: f32) -> (f32, f32) {
        let on = |t: f32, middle: usize| mx(0., mn(t / ISLAND_STEP + middle as f32, N as f32 - 1.01));
        (on(x, MIDDLE), on(if y < 0. { y + ISLAND_SEAM - ISLAND_STEP } else { y }, ROW))
    }

    /// Height and slope of the drawn ground.
    pub(super) fn sample(&self, x: f32, y: f32) -> (f32, f32, f32) {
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
        if z < ISLAND_SEA - WADE || gx * gx + gy * gy > SLOPE_LIMIT * SLOPE_LIMIT {
            return true;
        }
        // No trunk or rock reaches further than a cell, so only the blocks that
        // the corners of a square around the point lie in matter.
        [[-1., -1.], [1., -1.], [-1., 1.], [1., 1.]].iter().any(|d| {
            let (i, j) = Self::cell(x + d[0] * ISLAND_STEP, y + d[1] * ISLAND_STEP);
            let b = j as usize / ISLAND_BLOCK * ACROSS + i as usize / ISLAND_BLOCK;
            [b, b + BLOCKS].iter().flat_map(|&b| &self.plants[self.blocks[b] as usize..self.blocks[b + 1] as usize]).any(|p| {
                let (dx, dy) = (p[0] - EXIT[0] - x, -p[2] - EXIT[1] - y);
                let r = PLAYER_RADIUS + girth(p[3]);
                dx * dx + dy * dy < r * r
            })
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
