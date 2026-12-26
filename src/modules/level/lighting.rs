//! Baked bounce light, the lamps of each room, and what a lamp's shadow map holds.
use super::layout::{LAYER_SPAN, PROBE_X, PROBE_Y, PROBE_Z, VERTEX_STRIDE};
use super::level::*;
use super::light_pack;
use super::lights::{self, Light};
use super::materials::NMAT;
use super::math::{cs, mn, mx, sat, sn, sqr, Vec3};
use super::movement::to_render;
use super::state::Core;

// ---------------------------------------------------------------- bounce light
//
// An irradiance volume: a grid of probes, each storing the light that arrives
// from all directions as linear spherical harmonics, per colour channel: a
// constant and a gradient, so the cosine-weighted light from direction n is
// a + b.n. room.frag blends the eight probes around a point (one trilinear
// lookup per channel) and evaluates them for the normal and the reflection.
// The bake casts rays from each probe to the corridor's walls, which are
// convex, so a ray's hit is the nearest of the shell's planes. What a wall
// sends back is its material's mean colour times the light arriving there:
// direct light from the panels, and (after the first pass) the bounce light
// of the previous pass. Small objects are left out of the bake.
pub(super) const GX: usize = PROBE_X;
pub(super) const GY: usize = PROBE_Y;
pub(super) const GZ: usize = PROBE_Z;
const RAYS: usize = 128;
pub(super) type Grid = [[[[f32; 4]; 3 * GX]; GY]; GZ];
const ORG: Vec3 = PROBE_AT;
const STP: Vec3 = PROBE_STEP;

// Every light of the level in play (src/modules/level/light_pack.rs): the corridor's four
// panels, the bay's, then the map's, breakable ones first.
pub(super) type Level = light_pack::Level<MAX_HOSTS, MAX_LIGHTS, CLIP_BOXES>;

/// The level the page starts with, for tests that need no world.
#[cfg(test)]
pub(super) fn shipped() -> &'static Level {
    static LEVEL: std::sync::OnceLock<Level> = std::sync::OnceLock::new();
    LEVEL.get_or_init(|| {
        let mut level = Level::EMPTY;
        level.unpack(LEVELS[0]);
        level
    })
}

// Bake the steady output. Only the live light and diffuser flicker.
pub(super) fn steady(l: &Light) -> f32 {
    lights::OUTPUT * (l.intensity as f32 / 100.)
}
pub(super) fn lpos(l: &Light) -> Vec3 {
    to_render(l.at.map(|v| v as f32 / 100.))
}
pub(super) fn radius(l: &Light) -> f32 {
    l.radius as f32 / 100.
}

// Panels 0-3 light the corridor's bounce; each gets its own part of the
// bake, and the surfaces' own emission a fifth, so the probes can follow
// live power by summing the parts (combine).
pub(super) const BAKE_PARTS: usize = 5;

// Add a panel's light as in room.frag, without shadows.
fn direct(light: &Light, h: &Vec3, n: &Vec3, out: &mut Vec3) {
    let mut l = lpos(light);
    let mut d2 = 0.;
    for k in 0..3 {
        l[k] -= h[k];
        d2 += l[k] * l[k];
    }
    let r = d2 / (radius(light) * radius(light));
    let d = sqr(d2);
    let mut nl = 0.;
    for k in 0..3 {
        nl += n[k] * l[k] / d;
    }
    let w = sat(1. - r * r);
    let s = steady(light) * w * w / (d2 + 1.) * mx(l[1] / d, 0.) * mx(nl, 0.);
    let tint = light.tint();
    for j in 0..3 {
        out[j] += s * tint[j];
    }
}

// Trilinear interpolation of the previous pass.
fn cube(prev: &Grid, p: &Vec3, n: &Vec3, out: &mut Vec3) {
    let mut g = [0.; 3];
    let mut base = [0; 3];
    for k in 0..3 {
        g[k] = mx(
            0.,
            mn((p[k] - ORG[k]) / STP[k], [GX, GY, GZ][k] as f32 - 1.001),
        );
        base[k] = g[k] as usize;
        g[k] -= base[k] as f32;
    }
    for c in 0usize..8 {
        let mut w = 1.;
        let mut q = [0; 3];
        for k in 0..3 {
            let b = c >> k & 1;
            w *= if b != 0 { g[k] } else { 1. - g[k] };
            q[k] = base[k] + b;
        }
        for j in 0..3 {
            let t = &prev[q[2]][q[1]][j * GX + q[0]];
            out[j] += w * (t[0] + t[1] * n[0] + t[2] * n[1] + t[3] * n[2]);
        }
    }
}

pub(super) struct Lighting {
    pub(super) pl: [[f32; 6]; 48],
    pub(super) npl: usize,
    pub(super) probe: Grid, // the parts summed for the panels' live power (PTR_PROBES)
    pub(super) parts: [Grid; BAKE_PARTS],
    pub(super) prev: [Grid; BAKE_PARTS],
    pub(super) on: [f32; BAKE_PARTS - 1], // each panel's live power over its steady output
    pub(super) level: Level, // hosts, lights and the uniform buffer (PTR_LAMPS), unpacked by spawn()
    pub(super) stale: u64, // the lamps whose shadow maps the page must draw again (PTR_STALE)
    pub(super) fill: Fill, // the terminal's bounce light (PTR_FILL)
}

impl Lighting {
    pub(super) const NEW: Lighting = Lighting {
        pl: [[0.; 6]; 48],
        npl: 0,
        probe: [[[[0.; 4]; 3 * GX]; GY]; GZ],
        parts: [[[[[0.; 4]; 3 * GX]; GY]; GZ]; BAKE_PARTS],
        prev: [[[[[0.; 4]; 3 * GX]; GY]; GZ]; BAKE_PARTS],
        on: [0.; BAKE_PARTS - 1],
        level: Level::EMPTY,
        stale: 0,
        fill: [[[[0.; 4]; FILL_COLS]; FILL_ROWS]; FILL_LEVELS.len()],
    };

    // The probes for each panel's live power relative to its steady output,
    // from the parts of the bake. Bounce light is linear in the panels' power.
    pub(super) fn combine(&mut self, on: [f32; BAKE_PARTS - 1]) {
        self.on = on;
        for iz in 0..GZ {
            for iy in 0..GY {
                for ix in 0..3 * GX {
                    for k in 0..4 {
                        let mut v = self.parts[BAKE_PARTS - 1][iz][iy][ix][k];
                        for i in 0..BAKE_PARTS - 1 {
                            v += on[i] * self.parts[i][iz][iy][ix][k];
                        }
                        self.probe[iz][iy][ix][k] = v;
                    }
                }
            }
        }
    }

    /// The bounce light of a new game, from materials of these mean colours.
    pub(super) fn bake(&mut self, mean: &[[f32; 6]; NMAT]) {
        for b in 0..3 {
            self.prev.copy_from_slice(&self.parts);
            self.gather(b != 0, mean);
        }
        self.combine([1.; BAKE_PARTS - 1]);
        bake_fill(&mut self.fill, &self.level);
    }

    fn gather(&mut self, bounce: bool, mean: &[[f32; 6]; NMAT]) {
        for iz in 0..GZ {
            for iy in 0..GY {
                for ix in 0..GX {
                    // Keep probes half a metre inside to avoid over-weighting a nearby light strip.
                    let mut p = [
                        ORG[0] + ix as f32 * STP[0],
                        ORG[1] + iy as f32 * STP[1],
                        ORG[2] + iz as f32 * STP[2],
                    ];
                    for _ in 0..2 {
                        for P in &self.pl[..self.npl] {
                            let e = (p[0] - P[0]) * P[2] + (p[1] - P[1]) * P[3];
                            if e < 0.5 {
                                p[0] += P[2] * (0.5 - e);
                                p[1] += P[3] * (0.5 - e);
                            }
                        }
                    }
                    p[2] = mx(BAKED_ROOM[1] + 0.5, mn(BAKED_ROOM[3] - 0.5, p[2]));
                    let mut acc = [[[0.; 4]; 3]; BAKE_PARTS];
                    for r in 0..RAYS {
                        // Fibonacci sphere
                        let y = 1. - (2. * r as f32 + 1.) / RAYS as f32;
                        let s = sqr(1. - y * y);
                        let ph = r as f32 * 2.39996;
                        let d = [cs(ph) * s, y, sn(ph) * s];
                        let mut t = if d[2] == 0. {
                            99.
                        } else {
                            (BAKED_ROOM[if d[2] > 0. { 3 } else { 1 }] - p[2]) / d[2]
                        };
                        let mut n = [0., 0., if d[2] > 0. { -1. } else { 1. }];
                        let mut m = 1;
                        for P in &self.pl[..self.npl] {
                            let dn = d[0] * P[2] + d[1] * P[3];
                            if dn > -1e-6 {
                                continue;
                            }
                            let tj = ((p[0] - P[0]) * P[2] + (p[1] - P[1]) * P[3]) / -dn;
                            // Break ties between coplanar strips by checking which contains the hit.
                            let s =
                                (p[0] + d[0] * tj - P[0]) * P[3] - (p[1] + d[1] * tj - P[1]) * P[2];
                            if tj < t - 1e-4 || (tj < t + 1e-4 && s >= 0. && s <= P[5]) {
                                t = tj;
                                n = [P[2], P[3], 0.];
                                m = P[4] as usize;
                            }
                        }
                        let mut h = [0.; 3];
                        for k in 0..3 {
                            h[k] = p[k] + d[k] * t;
                        }
                        // The ray's hit is shared; each part adds its own light.
                        for (i, acc) in acc.iter_mut().enumerate() {
                            let mut e = [0.; 3];
                            if i < BAKE_PARTS - 1 {
                                direct(&self.level.lights[i], &h, &n, &mut e);
                            }
                            if bounce {
                                cube(&self.prev[i], &h, &n, &mut e);
                            }
                            for j in 0..3 {
                                let L = mean[m][j] * e[j] + if i == BAKE_PARTS - 1 { mean[m][3 + j] } else { 0. };
                                acc[j][0] += L;
                                for a in 0..3 {
                                    acc[j][a + 1] += L * d[a];
                                }
                            }
                        }
                    }
                    // Limit each part's gradient so irradiance cannot go negative;
                    // any sum of the parts with non-negative weights stays so.
                    for (i, acc) in acc.iter_mut().enumerate() {
                        for j in 0..3 {
                            let a = &mut acc[j];
                            let mut b = 0.;
                            for k in 1..4 {
                                a[k] *= 2.;
                                b += a[k] * a[k];
                            }
                            b = mn(1., a[0] / mx(sqr(b), 1e-9));
                            for k in 0..4 {
                                self.parts[i][iz][iy][j * GX + ix][k] =
                                    a[k] * (if k != 0 { b } else { 1. }) / RAYS as f32;
                            }
                        }
                    }
                }
            }
        }
    }
}

// ---------------------------------------------------------------- lamps per room
//
// Every surface is lit by the lamps that shine in its room (ADR-0106), however
// many rooms are in view. src/modules/level/light_pack.rs works out the list of each host, a
// room or connector, when it unpacks the level. A vertex says which hosts its
// triangle faces, and room.vert looks up their lists.
//
// A triangle's material number is its layer, below LAYER_SPAN, plus that times
// the two hosts: the lower one, and MAX_HOSTS of src/modules/level/lights.rs times the other.
// They are the same host unless the triangle lies in a doorway.

/// The material layer of a vertex.
pub(super) fn layer(v: &[f32; VERTEX_STRIDE]) -> usize {
    v[8] as usize % LAYER_SPAN
}

/// The two hosts that the triangle of a vertex faces.
pub(super) fn faced(v: &[f32; VERTEX_STRIDE]) -> [usize; 2] {
    let pair = v[8] as usize / LAYER_SPAN;
    [pair % lights::MAX_HOSTS, pair / lights::MAX_HOSTS]
}

/// The host at render point `p`, or the nearest one.
pub(super) fn host(hosts: &[lights::Host], [x, y, z]: Vec3) -> usize {
    let p = [x, -z, y].map(|v| (v * 100.) as i32);
    let mut best = (i64::MAX, 0);
    for (h, host) in hosts.iter().enumerate() {
        let d = lights::distance2(p, &host.volume);
        if d < best.0 {
            best = (d, h);
            if d == 0 {
                break;
            }
        }
    }
    best.1
}

impl Core {
    /// Note in every triangle of the level which hosts it faces: those a little in
    /// front of its corners, seen from just inside them, and of its sides' middles.
    pub(super) fn assign_hosts(&mut self) {
        let hosts = self.lighting.level.hosts();
        for t in self.mesh.verts[..self.mesh.nv].chunks_exact_mut(3) {
            let sum = [0, 1, 2].map(|k| t[0][k] + t[1][k] + t[2][k]);
            let (mut low, mut high) = (lights::MAX_HOSTS, 0);
            // The far corner's weight, against the sum of all three.
            for w in [0.94, -0.47] {
                for v in t.iter() {
                    let h = host(hosts, [0, 1, 2].map(|k| v[k] * w + sum[k] * (1. - w) / 3. + v[k + 3] * 0.05));
                    low = low.min(h);
                    high = high.max(h);
                }
            }
            for v in t {
                v[8] += (LAYER_SPAN * (low + lights::MAX_HOSTS * high)) as f32;
            }
        }
    }

    /// The lamps that shine in a room which the triangles from vertex `from` to
    /// `to` face, a bit for each.
    pub(super) fn shining(&self, (from, to): (usize, usize)) -> u64 {
        let mut lamps = 0;
        for v in &self.mesh.verts[from..to] {
            let [a, b] = faced(v);
            lamps |= self.lighting.level.buffer.lists[a][0] | self.lighting.level.buffer.lists[b][0];
        }
        lamps
    }

    /// Those triangles moved or go: draw these lamps' shadow maps again.
    pub(super) fn unshadow(&mut self, triangles: (usize, usize)) {
        self.lighting.stale |= self.shining(triangles);
    }
}

// ---------------------------------------------------------------- terminal bounce
//
// Past the bay, bounce light comes from the map's own lamps: the probes of
// src/modules/level/lights.rs, one plane per floor level over the terminal's footprint.
// Between floors light.glsl blends the two planes over the last metre below
// the upper one, so a plane also holds values where it has no host.
pub(super) type Fill = [[[[f32; 4]; FILL_COLS]; FILL_ROWS]; FILL_LEVELS.len()];
// Share of the light arriving at a probe that the room's surfaces return, and
// the glow of its light strips, which reaches every corner. Both are fitted to
// the corridor's baked probes, so the terminal's shadows are as dark and teal
// (ADR-0081): the paint returns little red.
const RETURNED: Vec3 = [0.0116, 0.0493, 0.0402];
pub(super) const REST_LIGHT: Vec3 = [0.0016, 0.0161, 0.0114];

pub(super) fn bake_fill(fill: &mut Fill, level: &Level) {
    // The fourth value counts the pass that filled a probe, 0 while empty.
    *fill = [[[[0.; 4]; FILL_COLS]; FILL_ROWS]; FILL_LEVELS.len()];
    lights::plane(level.hosts(), level.fixed(), FILL_LEVELS.len(), FILL_AT, (FILL_COLS, FILL_ROWS), |l, x, y, _, _, c| {
        let at = |k: usize| c[k] * RETURNED[k] + REST_LIGHT[k];
        fill[l][y][x] = [at(0), at(1), at(2), 1.];
    });
    for pass in 1..(FILL_COLS + FILL_ROWS) as i32 {
        for l in 0..FILL_LEVELS.len() {
            for y in 0..FILL_ROWS {
                for x in 0..FILL_COLS {
                    if fill[l][y][x][3] > 0. {
                        continue;
                    }
                    let mut sum = [0.; 4];
                    let mut add = |c: [f32; 4]| {
                        if c[3] > 0. && c[3] <= pass as f32 {
                            for k in 0..3 {
                                sum[k] += c[k];
                            }
                            sum[3] += 1.;
                        }
                    };
                    // One probe past a wall, then the other floors, then on.
                    if pass == 2 {
                        for other in 0..FILL_LEVELS.len() {
                            add(fill[other][y][x]);
                        }
                    } else {
                        for (dx, dy) in [(1, 0), (0, 1), (2, 1), (1, 2)] {
                            if (1..=FILL_COLS).contains(&(x + dx)) && (1..=FILL_ROWS).contains(&(y + dy)) {
                                add(fill[l][y + dy - 1][x + dx - 1]);
                            }
                        }
                    }
                    if sum[3] > 0. {
                        fill[l][y][x] = [sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3], pass as f32 + 1.];
                    }
                }
            }
        }
    }
}
