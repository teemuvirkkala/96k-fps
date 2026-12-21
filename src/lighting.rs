use crate::*;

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
pub(super) const GX: usize = 9;
pub(super) const GY: usize = 6;
pub(super) const GZ: usize = 13;
const RAYS: usize = 128;
pub(super) type Grid = [[[[f32; 4]; 3 * GX]; GY]; GZ];
pub(super) type Vec3 = [f32; 3];
const ORG: Vec3 = [-6., 0.3, -12.];
const STP: Vec3 = [1.5, 1.18, 2.];
const LI: f32 = 12.;
pub(super) const RADIUS: f32 = 12.;

// Bake the steady output. Only the live light and diffuser flicker.
pub(super) fn steady(i: usize) -> f32 {
    LI * [1., 0.75, 1., 0.55, 1.][i.min(4)]
}

#[inline(never)]
pub(super) fn lpos(i: usize) -> Vec3 {
    if !EXTRA_LIGHTS.is_empty() && i > 4 {
        return [0., 4.38, EXTRA_LIGHTS[i - 5]];
    }
    if i == 4 {
        return [0., 4.38, -17.];
    }
    [
        if i & 1 != 0 { 3. } else { -3. },
        4.38,
        if i & 2 != 0 { 4. } else { -4. },
    ]
}
// Hadal Echo fixture tints in corridor order, then the bay and terminal.
const LRGB: [Vec3; 5] = [
    [0.03375, 0.4875, 0.495],
    [0.705, 0.12, 0.045],
    [0.1575, 0.345, 0.405],
    [0.01875, 0.36, 0.3075],
    [0.045, 0.3975, 0.435],
];
pub(super) fn lcol(i: usize) -> &'static Vec3 {
    &LRGB[i.min(4)]
}

// Panels 0-3 light the corridor's bounce; each gets its own part of the
// bake, and the surfaces' own emission a fifth, so the probes can follow
// live power by summing the parts (combine).
pub(super) const BAKE_PARTS: usize = 5;

// Add panel i's light as in room.frag, without shadows.
fn direct(i: usize, h: &Vec3, n: &Vec3, out: &mut Vec3) {
    let mut l = lpos(i);
    let mut d2 = 0.;
    for k in 0..3 {
        l[k] -= h[k];
        d2 += l[k] * l[k];
    }
    let r = d2 / (RADIUS * RADIUS);
    let d = sqr(d2);
    let mut nl = 0.;
    for k in 0..3 {
        nl += n[k] * l[k] / d;
    }
    let w = sat(1. - r * r);
    let s = steady(i) * w * w / (d2 + 1.) * mx(l[1] / d, 0.) * mx(nl, 0.);
    for j in 0..3 {
        out[j] += s * lcol(i)[j];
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

impl Lighting {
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

    pub(super) fn gather(&mut self, bounce: bool, mean: &[[f32; 6]; NMAT]) {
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
                    p[2] = mx(-RZ + 0.5, mn(RZ - 0.5, p[2]));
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
                            (if d[2] > 0. { RZ } else { -RZ } - p[2]) / d[2]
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
                                direct(i, &h, &n, &mut e);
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
