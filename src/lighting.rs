use crate::*;
use lights::Light;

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
pub(super) type Vec3 = [f32; 3];
const ORG: Vec3 = [PROBE_AT_X, PROBE_AT_Y, PROBE_AT_Z];
const STP: Vec3 = [PROBE_STEP_X, PROBE_STEP_Y, PROBE_STEP_Z];

// Every light of the level in play (src/light_pack.rs): the corridor's four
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

// ---------------------------------------------------------------- light slots
//
// The page shades SLOTS lights a frame (#217, ADR-0064). Rust picks them for
// the host, a room or connector, the player stands in: every light that
// reaches it, then lights that reach a host within two doorways, ranked by
// what they add to the view. A light fades in and out as it takes and leaves
// a slot, so walking through a doorway never switches one on or off.
pub(super) const SLOTS: usize = FRAME_LIGHTS_LEN / 8;
const FADE: f32 = 0.4; // seconds
const EMPTY: usize = usize::MAX;

#[derive(Clone, Copy)]
pub(super) struct Slot {
    pub(super) light: usize,
    pub(super) fade: f32,
}
pub(super) const NO_LIGHT: Slot = Slot { light: EMPTY, fade: 0. };

/// The host at gameplay point `p`, or the nearest one.
fn host(hosts: &[lights::Host], p: [f32; 3]) -> usize {
    let p = p.map(|v| (v * 100.) as i32);
    let mut best = (i64::MAX, 0);
    for (h, host) in hosts.iter().enumerate() {
        let d = lights::distance2(p, &host.volume);
        if d < best.0 {
            best = (d, h);
        }
    }
    best.1
}

impl Lighting {
    /// Advance the slots by `dt` for feet at `feet` (gameplay), an eye at
    /// `eye` looking along `ahead` (render). `cut` skips the fades.
    pub(super) fn select(&mut self, feet: [f32; 3], eye: Vec3, ahead: Vec3, dt: f32, cut: bool) {
        let h = host(self.level.hosts(), feet);
        let mut want = 0u64;
        let mut count = 0;
        for (i, l) in self.level.lights.iter().enumerate() {
            if l.cover >> h & 1 != 0 {
                want |= 1 << i;
                count += 1;
            }
        }
        while count < SLOTS {
            let mut best = (0., EMPTY);
            for (i, l) in self.level.lights.iter().enumerate() {
                if l.cover & self.level.near[h] == 0 || want >> i & 1 != 0 {
                    continue;
                }
                let p = lpos(l);
                let d = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]];
                let mut v = steady(l) / (d[0] * d[0] + d[1] * d[1] + d[2] * d[2] + 1.);
                // Its pool of light lies behind the player.
                if d[0] * ahead[0] + d[1] * ahead[1] + d[2] * ahead[2] < -4. {
                    v *= 0.1;
                }
                // Two close scores must not trade a slot back and forth.
                if !cut && self.slots.iter().any(|s| s.light == i) {
                    v *= 1.5;
                }
                if v > best.0 {
                    best = (v, i);
                }
            }
            if best.1 == EMPTY {
                break;
            }
            want |= 1 << best.1;
            count += 1;
        }
        let step = if cut { 1. } else { dt / FADE };
        for s in &mut self.slots {
            if s.light != EMPTY {
                if want >> s.light & 1 != 0 {
                    want &= !(1 << s.light);
                    s.fade = mn(1., s.fade + step);
                } else {
                    s.fade -= step;
                    if s.fade <= 0. {
                        *s = NO_LIGHT;
                    }
                }
            }
        }
        // A light without a free slot waits for one to fade out. Those that
        // reach the player's host go first.
        for own in [true, false] {
            for (i, l) in self.level.lights.iter().enumerate() {
                if want >> i & 1 != 0 && (l.cover >> h & 1 != 0) == own {
                    if let Some(s) = self.slots.iter_mut().find(|s| s.light == EMPTY) {
                        *s = Slot { light: i, fade: step };
                    }
                }
            }
        }
    }
}

// ---------------------------------------------------------------- terminal bounce
//
// Past the bay, bounce light comes from the map's own lamps: the probes of
// src/lights.rs, one plane per floor level over the terminal's footprint.
// Between floors light.glsl blends the two planes over the last metre below
// the upper one, so a plane also holds values where it has no host.
pub(super) type Fill = [[[[f32; 4]; FILL_COLS]; FILL_ROWS]; FILL_LEVELS.len()];
// Share of the light arriving at a probe that the room's surfaces return, and
// the glow of its light strips, which reaches every corner. Both are fitted to
// the corridor's baked probes, so the terminal's shadows are as dark and teal
// (ADR-0081): the paint returns little red.
const RETURNED: Vec3 = [0.0116, 0.0493, 0.0402];
const REST_LIGHT: Vec3 = [0.0016, 0.0161, 0.0114];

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

#[cfg(test)]
mod tests {
    use super::*;

    fn lighting() -> Box<Lighting> {
        let mut l = unsafe { Box::<Lighting>::new_zeroed().assume_init() };
        l.slots = [NO_LIGHT; SLOTS];
        l.level = shipped().clone();
        l
    }

    // The clip test of light.glsl at gameplay point `p`.
    fn inside(i: usize, p: [f32; 3]) -> f32 {
        let q = to_render(p);
        shipped().clips[i].iter().fold(0., |best, rows| {
            let w: f32 = [q[0], q[2], -q[0], -q[2]].iter().enumerate().map(|(k, v)| sat(v * rows[k] + rows[k + 4])).product();
            mx(best, if q[1] >= rows[8] - 0.1 { w } else { 0. })
        })
    }

    // Points on a 50 cm grid through a host, up to its walls and ceiling.
    fn points(h: &lights::Host) -> Vec<[f32; 3]> {
        let v = h.volume;
        let axis = |k: usize| (v[k]..v[k + 3]).step_by(50).chain([v[k + 3]]).collect::<Vec<_>>();
        let mut out = vec![];
        for x in axis(0) {
            for y in axis(1) {
                out.extend(axis(2).iter().map(|&z| [x, y, z].map(|c| c as f32 / 100.)));
            }
        }
        out
    }

    #[test]
    fn first_terminal_light_has_the_authored_place_and_power() {
        let l = &shipped().lights[BREAKABLE];
        assert_eq!((lpos(l), radius(l)), ([0., 4.3, -33.5], 9.));
        assert!((steady(l) - 7.2).abs() < 1e-5);
        assert_eq!(l.tint(), [9. / 255., 124. / 255., 126. / 255.]);
        assert_eq!((MAX_LIGHTS, shipped().fixed().len()), (BREAKABLE + 20, 20));
    }

    // A light shines fully in every host of its mask. Beyond them it spills at
    // most a metre through an open end, and never onto another floor.
    #[test]
    fn lights_stay_in_the_hosts_they_reach() {
        let hosts = shipped().hosts();
        for (i, l) in shipped().lights.iter().enumerate() {
            let covered: Vec<_> = (0..hosts.len()).filter(|h| l.cover >> h & 1 != 0).collect();
            for (h, host) in hosts.iter().enumerate() {
                for p in points(host) {
                    let w = inside(i, p);
                    if covered.contains(&h) {
                        assert_eq!(w, 1., "light {i} at {p:?} in host {h}");
                        continue;
                    }
                    let cm = p.map(|v| (v * 100.).round() as i32);
                    // Shadows bound a spill to its doorway; without them it
                    // must stay within a metre of a host the light reaches.
                    let mut bounds = covered.iter().map(|&c| hosts[c].volume).collect::<Vec<_>>();
                    if l.shadow {
                        let side = |k: usize, f: fn(i32, i32) -> i32| bounds.iter().map(|v| v[k]).reduce(f).unwrap();
                        bounds = vec![[side(0, i32::min), side(1, i32::min), side(2, i32::min), side(3, i32::max), side(4, i32::max), side(5, i32::max)]];
                    }
                    let gap = bounds.iter().map(|v| lights::distance2(cm, v)).min().unwrap();
                    // Lamps face down: nothing above one is lit.
                    let reach = cm[2] < l.at[2] && lights::distance2(l.at, &[cm[0], cm[1], cm[2], cm[0], cm[1], cm[2]]) < (l.radius as i64).pow(2);
                    assert!(!reach || gap < 100 * 100 || w == 0., "light {i} leaks to {p:?} in host {h}");
                }
            }
        }
        // The cargo hall, host 6, and the tunnels 4 m up beside it, 20 and 21:
        // the hall's lamps are lights 12 and 13, the tunnels' 26 and 27.
        for (i, h) in [(13, 20), (12, 21), (26, 6), (27, 6)] {
            assert!(points(&hosts[h]).iter().all(|&p| inside(i, p) == 0.), "light {i} in host {h}");
        }
    }

    // Steps of 50 ms: a light changes by an eighth at most, takes a slot from
    // nothing, and gives it up at nothing.
    #[test]
    fn slots_fade_and_never_trade_places() {
        let mut l = lighting();
        let at = |y: f32| [0., y, 0.];
        let eye = |y: f32| [0., 1.65, -y];
        l.select(at(30.), eye(30.), [0., 0., -1.], 0., true);
        assert!(l.slots.iter().all(|s| s.fade == 1.));
        // Steps each light has been short of full in a host it reaches.
        let mut late = [0; MAX_LIGHTS];
        for k in 0..340 {
            // North to the vault, then back.
            let (y, ahead) = if k < 170 { (30. + k as f32 * 0.225, -1.) } else { (68.25 - (k - 170) as f32 * 0.225, 1.) };
            let before = l.slots;
            l.select(at(y), eye(y), [0., 0., ahead], 0.05, false);
            for (a, b) in before.iter().zip(&l.slots) {
                if a.light == b.light {
                    assert!((a.fade - b.fade).abs() <= 0.1251, "step {k}");
                } else {
                    assert!((a.light == EMPTY || a.fade <= 0.1251) && b.fade <= 0.1251, "step {k}: {} to {}", a.light, b.light);
                }
            }
            for (i, light) in shipped().lights.iter().enumerate() {
                assert!(l.slots.iter().filter(|s| s.light == i).count() <= 1);
                // A light is up when the player steps into its reach, or, in a
                // room that needs every slot, once the lamp left behind has
                // faded out and it has faded in (ADR-0081).
                let up = l.slots.iter().any(|s| s.light == i && s.fade == 1.);
                late[i] = if light.cover >> host(shipped().hosts(), at(y)) & 1 != 0 && !up { late[i] + 1 } else { 0 };
                assert!(late[i] as f32 * 0.05 <= 2. * FADE, "step {k}: light {i} is late");
            }
        }
    }

    // Any level fits these, so a second one can be loaded over the first.
    type Roomy = light_pack::Level<64, 64, 4>;

    fn unpacked(data: &[u8]) -> Box<Roomy> {
        let mut level = Box::new(Roomy::EMPTY);
        level.unpack(data);
        level
    }

    // The page's unpacker against the host's table, for the shipped level and
    // a second one (#227).
    #[test]
    fn every_level_unpacks_to_the_hosts_table() {
        for t in crate::rooms::light_levels() {
            let l = unpacked(&t.pack());
            let n = t.lights.len();
            assert_eq!((l.hosts().len(), l.fixed().len()), (t.hosts.len(), n - t.breakable));
            for (a, b) in l.hosts().iter().zip(&t.hosts) {
                assert_eq!((a.volume, a.level), (b.volume, b.level));
            }
            assert_eq!(l.near[..t.hosts.len()], t.near);
            for (i, (a, b)) in l.lights.iter().zip(&t.lights).enumerate() {
                assert_eq!((a.at, a.colour, a.intensity, a.radius), (b.at, b.colour, b.intensity, b.radius), "{} light {i}", t.id);
                assert_eq!((a.shadow, a.flicker, a.host, a.cover), (b.shadow, b.flicker, b.host, b.cover), "{} light {i}", t.id);
                let boxes = &t.clips[i];
                for (k, rows) in l.clips[i].iter().enumerate() {
                    assert_eq!(*rows, boxes[k.min(boxes.len() - 1)].rows(b.shadow, i), "{} light {i} box {k}", t.id);
                }
            }
            assert!(l.lights[n..].iter().all(|l| l.cover == 0 && l.intensity == 0));
        }
    }

    #[test]
    fn a_level_loads_over_another() {
        let [first, second] = crate::rooms::light_levels().map(|t| t.pack());
        let alone = unpacked(&first);
        let mut level = unpacked(&second);
        assert!(level != alone);
        level.unpack(&first);
        assert!(level == alone);
        assert_eq!(first, LEVELS[0]);
    }

    // The terminal's shadows match the corridor's (ADR-0081): dark teal under
    // lamps of any colour.
    #[test]
    fn bounce_light_matches_the_corridor() {
        let mut fill = Box::new([[[[0.; 4]; FILL_COLS]; FILL_ROWS]; FILL_LEVELS.len()]);
        bake_fill(&mut fill, shipped());
        for c in fill.iter().flatten().flatten() {
            assert!(c[3] > 0. && c[0] >= REST_LIGHT[0], "every probe holds light");
            // At most twice the corridor's brightest probes at head height.
            assert!(c[0] < 2. * 0.0081 && c[1] < 2. * 0.0403 && c[2] < 2. * 0.0290 && c[1] > 1.5 * c[0], "{c:?}");
        }
        let at = |x, y, z| fill_at(&fill, [x, y, z]);
        // The hall's lamps still tint it, up to the ceiling: orange-red in the
        // south west and cyan in the north east. The tunnel is bluer, and none
        // of it shows before the terminal.
        let ratio = |c: [f32; 4], a: usize, b: usize| c[a] / c[b];
        for z in [0.1, 3., 5.9] {
            let (south, north) = (at(-2., 43.5, z), at(2., 47.5, z));
            assert!(ratio(south, 0, 2) > 1.5 * ratio(north, 0, 2), "hall at {z}: {south:?} {north:?}");
        }
        assert!(ratio(at(-18., 40., 5.), 2, 1) > ratio(at(2., 47.5, 1.), 2, 1));
        assert_eq!(at(0., 30.5, 1.)[3], 0.);
        assert_eq!(at(0., 34.5, 1.)[3], 1.);
        // Continuous along the walked routes, doorways included.
        let mut last = at(0., 31., 1.65);
        for k in 1..720 {
            let c = at(0., 31. + k as f32 * 0.05, 1.65);
            assert!((0..3).all(|j| (c[j] - last[j]).abs() < 0.01), "jump at step {k}");
            last = c;
        }
    }

    // The terminal's bounce light at gameplay point `p` as light.glsl blends it,
    // and its share against the corridor's probes.
    fn fill_at(fill: &Fill, p: [f32; 3]) -> [f32; 4] {
        let step = lights::PROBE_STEP as f32 / 100.;
        let cell = |v: f32, at: i32, n: usize| {
            let g = mx(0., mn((v - at as f32 / 100.) / step, n as f32 - 1.));
            let i = (g as usize).min(n.saturating_sub(2));
            (i, g - i as f32)
        };
        let ((x, u), (y, v)) = (cell(p[0], FILL_AT[0], FILL_COLS), cell(p[1], FILL_AT[1], FILL_ROWS));
        let mut out = [0.; 4];
        for (l, plane) in fill.iter().enumerate() {
            // Each floor takes over from those below it.
            let t = if l == 0 { 1. } else { smooth(sat(p[2] - FILL_LEVELS[l] + 1.)) };
            for k in 0..3 {
                let row = |y: usize| plane[y][x][k] * (1. - u) + plane[y][(x + 1).min(FILL_COLS - 1)][k] * u;
                let c = row(y) * (1. - v) + row((y + 1).min(FILL_ROWS - 1)) * v;
                out[k] += (c - out[k]) * t;
            }
        }
        out[3] = smooth(sat((p[1] + TERMINAL_START) / 4.));
        out
    }
}
