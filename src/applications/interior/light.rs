//! The room's light, traced from every point of light (charts.rs) in passes. Each pass sends new
//! rays out and reads what the pass before found where they land, so that light bounces once
//! more in each and the noise falls. A point's result depends only on the pass and on what the
//! pass before found, so any number of workers gives the same picture. When a curtain moves, the
//! passes go on with the drape as it is then, and what the old ones found counts less and less.
//! Every ray finds three lights: that of a clear day, the lamp's, and that of an overcast day. They never mix, so the page shows
//! any of them at once.
use super::air::{self, Air};
use super::charts::*;
use super::drape::{Drape, Spot};
use super::dial::CLOSED;
use super::layout::{AIR_ROWS, AIR_SIDE, DIAL_FLOATS, LIGHTS, LIGHT_FOUND, MAT_CURTAIN, NICHE_WIDE};
use super::math::*;
use super::scene::*;
use super::star::stain;

/// What a pass finds for a point: its light by day, where that comes from as a direction weighted by
/// brightness, both again by night and without sun, and 1, or all zeros for a point inside something.
pub(super) const FOUND: usize = LIGHT_FOUND;
const SURE: usize = FOUND - 1;
/// Light by day, by night from the lamp alone, and by day from an overcast sky.
pub(super) type Lights = [Vec3; LIGHTS];
const DARK: Lights = [[0.; 3]; LIGHTS];
/// Rays of a point in each pass: to the lamp's shade, to the window and its curtains, and to everywhere else.
const AT_SHADE: u32 = 4;
const AT_WINDOW: u32 = 20;
const AROUND: u32 = 20;
/// Rays from a finer point to the sun: to its rim, and to all of it from a shadow's edge.
const AT_RIM: u32 = 6;
const AT_SUN: u32 = 64;

/// The rectangle that the brightest light comes through, in the curtains' plane.
const BRIGHT: [[f32; 2]; 2] = [[-1.3, 1.3], [0.3, 2.4]];

pub(super) struct Light {
    /// What arrives at each point, without the sun itself.
    pub(super) light: [Lights; POINTS],
    /// How much of the sun's disc each finer point sees, up to 255, if there were no
    /// curtains. The drape knows what they cover, so this never changes.
    pub(super) sun: [u8; POINTS * FINE * FINE],
    /// How the curtains hang.
    pub(super) drape: Drape,
    /// How the star is turned, and how far the niche is open.
    pub(super) dial: [f32; DIAL_FLOATS],
    /// The clear sky.
    pub(super) air: Air,
}

#[derive(Clone, Copy, PartialEq)]
enum Hit {
    Outside,
    Chart(usize),
    Bulb,
}

/// The inside of the lamp's shade.
const SHADE: Hit = Hit::Chart(DOMES + 1);

/// Random numbers of a point in one pass: evenly spread over all passes, and each point
/// starts elsewhere.
struct Dice {
    seed: u32,
    at: u32,
}

impl Dice {
    fn new(point: usize, what: u32, at: u32) -> Dice {
        Dice { seed: hash(point as u32 ^ hash(what)), at }
    }
    fn two(&mut self) -> [f32; 2] {
        self.at += 1;
        // The R2 sequence (Roberts).
        [(3242174889, self.seed), (2447445414, hash(self.seed))]
            .map(|(step, from): (u32, u32)| (from.wrapping_add(self.at.wrapping_mul(step)) >> 8) as f32 / 16777216.)
    }
}

/// Where the ray leaves a box that it starts in, and through which side.
fn leave(o: Vec3, d: Vec3, lo: Vec3, hi: Vec3) -> (f32, usize) {
    let (mut t, mut side) = (NEVER, 0);
    for a in 0..3 {
        if d[a] != 0. {
            let s = (d[a] > 0.) as usize;
            let k = ([lo, hi][s][a] - o[a]) / d[a];
            if k < t {
                (t, side) = (k, 2 * a + s);
            }
        }
    }
    (t, side)
}

/// Where the ray enters a box from outside, before `most`, and through which side.
fn enter(o: Vec3, back: Vec3, lo: &Vec3, hi: &Vec3, most: f32) -> Option<(f32, usize)> {
    let (mut from, mut to, mut side) = (0f32, most, 6);
    for a in 0..3 {
        let (p, q) = ((lo[a] - o[a]) * back[a], (hi[a] - o[a]) * back[a]);
        let (near, far, s) = if p < q { (p, q, 2 * a) } else { (q, p, 2 * a + 1) };
        if near > from {
            (from, side) = (near, s);
        }
        to = if far < to { far } else { to };
    }
    if from < to && side < 6 { Some((from, side)) } else { None }
}

const fn around(from: usize, to: usize) -> [Vec3; 2] {
    let (mut lo, mut hi) = ([NEVER; 3], [-NEVER; 3]);
    let mut i = from;
    while i < to {
        let mut a = 0;
        while a < 3 {
            if BLOCKS[i].lo[a] < lo[a] {
                lo[a] = BLOCKS[i].lo[a];
            }
            if BLOCKS[i].hi[a] > hi[a] {
                hi[a] = BLOCKS[i].hi[a];
            }
            a += 1;
        }
        i += 1;
    }
    [lo, hi]
}
const GROUPS: [([Vec3; 2], usize, usize); 2] =
    [(around(0, TABLE_BLOCKS), 0, TABLE_BLOCKS), (around(TABLE_BLOCKS, TRACED), TABLE_BLOCKS, TRACED)];

fn ball(o: Vec3, d: Vec3, at: Vec3, r: f32) -> Option<[f32; 2]> {
    let q = along(o, at, -1.);
    let (b, c) = (dot(q, d), dot(q, q) - r * r);
    let e = b * b - c;
    if e < 0. {
        return None;
    }
    let e = sqr(e);
    Some([-b - e, -b + e])
}

/// Whether a point is inside something, or in no room at all.
fn within(p: Vec3) -> bool {
    BLOCKS[..TRACED].iter().any(|b| (0..3).all(|a| p[a] > b.lo[a] && p[a] < b.hi[a]))
        || ![ROOM, WINDOW, NICHE].iter().any(|[lo, hi]| (0..3).all(|a| p[a] >= lo[a] && p[a] <= hi[a]))
}

/// What a ray meets first, before `most`. `cloth`: the curtains, if they stop it. `open`: how many metres of the niche
/// are, for a ray from the room.
fn trace(o: Vec3, d: Vec3, most: f32, cloth: Option<&Drape>, open: f32) -> (f32, Hit) {
    let (mut t, mut hit) = (most, Hit::Outside);
    // The room itself, seen from inside, and what goes into its walls: the window's opening and the niche.
    #[derive(PartialEq)]
    enum In {
        Room,
        Window,
        Niche,
    }
    let (mut k, mut side, mut inner) = (0., 0, In::Room);
    // A ray from one of them may stay in it, or come out into the room.
    let out = if o[1] > ROOM[1][1] { Some((In::Window, WINDOW, 2)) } else if o[0] > ROOM[1][0] { Some((In::Niche, NICHE, 0)) } else { None };
    if let Some((place, [lo, hi], way)) = out {
        (k, side) = leave(o, d, lo, hi);
        if side != way {
            inner = place;
        }
    }
    if inner == In::Room {
        (k, side) = leave(o, d, ROOM[0], ROOM[1]);
        let p = along(o, d, k);
        let within = |[lo, hi]: [Vec3; 2], a: usize| p[a] > lo[a] && p[a] < hi[a];
        let next = if side == 3 && within(WINDOW, 0) && within(WINDOW, 2) {
            Some((In::Window, WINDOW))
        } else if side == 1 && within(NICHE, 1) && within(NICHE, 2) && p[1] < NICHE[0][1] + open {
            Some((In::Niche, NICHE))
        } else {
            None
        };
        if let Some((place, [lo, hi])) = next {
            inner = place;
            (k, side) = leave(p, d, lo, hi);
            let q = along(p, d, k);
            k = dot(along(q, o, -1.), d);
        }
    }
    if k < t {
        t = k;
        hit = if inner == In::Room {
            Hit::Chart([LEFT, RIGHT, NEAR, FAR_WALL, GROUND, ROOF][side])
        } else if inner == In::Niche {
            Hit::Chart(NICHES + side.saturating_sub(1))
        } else {
            match side {
                0 | 1 => Hit::Chart(REVEAL + side),
                4 | 5 => Hit::Chart(REVEAL + side - 2),
                _ => Hit::Outside,
            }
        };
    }
    let back = d.map(|x| if x == 0. { NEVER } else { 1. / x });
    for ([lo, hi], from, to) in &GROUPS {
        let inside = (0..3).all(|a| o[a] >= lo[a] && o[a] <= hi[a]);
        if inside || enter(o, back, lo, hi, t).is_some() {
            for b in *from..*to {
                if let Some((k, side)) = enter(o, back, &BLOCKS[b].lo, &BLOCKS[b].hi, t) {
                    (t, hit) = (k, Hit::Chart(BOXES + 6 * b + side));
                }
            }
        }
    }
    if let Some([near, far]) = ball(o, d, DOME, DOME_R) {
        for (k, c) in [(near, DOMES), (far, DOMES + 1)] {
            if k > 1e-4 && k < t && o[2] + d[2] * k > DOME[2] {
                (t, hit) = (k, Hit::Chart(c));
            }
        }
        if let Some([k, _]) = ball(o, d, LIGHT, LIGHT_R) {
            if k > 0. && k < t {
                (t, hit) = (k, Hit::Bulb);
            }
        }
    }
    let k = (HANG - o[1]) * back[1];
    if let Some(drape) = cloth.filter(|_| k > 0. && k < t) {
        if let Some(i) = (0..2).find(|&i| drape.spot(i, along(o, d, k), 0.).is_some()) {
            (t, hit) = (k, Hit::Chart(CLOTH + 2 * i + (d[1] < 0.) as usize));
        }
    }
    (t, hit)
}

/// Towards a place of the sun's disc, as star.rs asks for it.
pub(super) fn sunward(seed: u32) -> Vec3 {
    let [a, b] = [seed & 65535, seed >> 16].map(|x| x as f32 / 65536.);
    let [right, up] = across(SUN_AT);
    let (r, turn) = (SUN_R * sqr(a), 2. * PI * b);
    unit(along(along(SUN_AT, right, r * cs(turn)), up, r * sn(turn)))
}

/// Whether the sun's light comes along a ray towards it, but for the star and the curtains.
pub(super) fn sunlit(o: Vec3, d: Vec3) -> bool {
    trace(o, d, NEVER, None, 0.).1 == Hit::Outside
}

/// A ray from the cloth itself starts between its folds. Where it leaves them, or where it
/// meets them again.
fn unfold(drape: &Drape, which: usize, front: bool, mut p: Vec3, d: Vec3) -> (Vec3, bool) {
    let step = 0.008;
    let sign = if front { -1. } else { 1. };
    for _ in 0..40 {
        p = along(p, d, step);
        let far = (p[1] - HANG) * sign;
        match drape.spot(which, p, 0.) {
            Some(Spot { deep, .. }) if far <= DEEP => {
                if far < deep * sign {
                    return (p, true);
                }
            }
            _ => return (p, false),
        }
    }
    (p, false)
}

/// Two directions across `n`.
fn across(n: Vec3) -> [Vec3; 2] {
    let a = if ab(n[2]) > 0.9 { [1., 0., 0.] } else { [0., 0., 1.] };
    let cross = |a: Vec3, b: Vec3| [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    let u = unit(cross(a, n));
    [u, cross(n, u)]
}

/// The curtain and the side of a chart: whether it is the front.
fn cloth(c: usize) -> Option<(usize, bool)> {
    if (CLOTH..DOMES).contains(&c) { Some(((c - CLOTH) / 2, c % 2 == 0)) } else { None }
}

impl Light {
    pub(super) const NEW: Light = Light { light: [DARK; POINTS], sun: [0; POINTS * FINE * FINE], drape: Drape::NEW, dial: CLOSED, air: [[[0.; 4]; AIR_SIDE]; AIR_ROWS] };

    /// The light that a surface sends towards whoever looks at it, over PI.
    fn sent(&self, atlas: &Atlas, c: usize, p: Vec3) -> Lights {
        let mut chart = &atlas.charts[c];
        let at = if let Some((which, front)) = cloth(c) {
            let Some(Spot { at, sun, .. }) = self.drape.spot(which, p, 0.) else { return DARK };
            // Both sides: what one gets, the other shows too.
            let (near, far) = (self.light[chart.nearest(at)], self.light[atlas.charts[c ^ 1].nearest(at)]);
            let veil = &atlas.charts[VEIL];
            let sun = sun * self.sun[veil.sunny(veil.across(p))] as f32 / 255.;
            let on = if front { THROUGH } else { ALBEDO[MAT_CURTAIN] };
            return [0, 1, 2].map(|n| {
                let sun = if n == 0 { sun } else { 0. };
                [0, 1, 2].map(|i| ALBEDO[MAT_CURTAIN][i] * near[n][i] + THROUGH[i] * far[n][i] + on[i] * sun * SUN[i])
            });
        } else if c >= DOMES && c < BOXES {
            let q = along(p, DOME, -1.);
            // Around the dome the light hardly changes: a coarse way round is enough.
            let turn = if ab(q[0]) > ab(q[1]) { if q[0] > 0. { 0. } else { 0.5 } } else if q[1] > 0. { 0.25 } else { 0.75 };
            [turn, sat(q[2] / DOME_R) * 0.9]
        } else {
            chart = &atlas.charts[c];
            chart.across(p)
        };
        let light = self.light[chart.nearest(at)];
        let facing = dot(chart.normal, SUN_AT);
        let sun = if facing > 0. { self.sun[chart.sunny(at)] as f32 / 255. * facing } else { 0. };
        // Through the cloth comes only a little.
        let left = if sun > 0. && self.drape.covers(p) { STRAIGHT } else { [1.; 3] };
        [0, 1, 2].map(|n| [0, 1, 2].map(|i| ALBEDO[chart.mat][i] * (light[n][i] + if n == 0 { SUN[i] * sun * left[i] } else { 0. })))
    }

    /// The light along a ray that met `hit`.
    fn seen(&self, atlas: &Atlas, o: Vec3, d: Vec3, (t, hit): (f32, Hit)) -> Lights {
        match hit {
            Hit::Outside => [sky(air::clear(&self.air, d), d), [0.; 3], overcast(d)],
            Hit::Chart(c) => self.sent(atlas, c, along(o, d, t)).map(|light| light.map(|x| x / PI)),
            Hit::Bulb => DARK, // `gather` asks for the lamp by itself
        }
    }

    /// What reaches point `i` of the grid of chart `c` in this pass.
    pub(super) fn gather(&self, atlas: &Atlas, c: usize, i: usize, pass: usize) -> [f32; FOUND] {
        let chart = &atlas.charts[c];
        let [w, h] = chart.size;
        if c == VEIL {
            return [0.; FOUND];
        }
        let point = chart.start + i;
        let mut dice = Dice::new(point, 1, pass as u32 * (AT_SHADE + AT_WINDOW + AROUND + 2));
        let [a, b] = dice.two();
        // Somewhere around the point, but never in a corner's very edge.
        let at = [(i % w, a, w), (i / w, b, h)].map(|(k, r, n)| mx(0.004, mn(0.996, (k as f32 + r - 0.5) / (n - 1) as f32)));
        let (p, n) = surface(c, chart, &self.drape, at);
        let start = along(p, n, 1e-3);
        if within(start) {
            return [0.; FOUND];
        }
        let folds = cloth(c);
        // The niche has the light that it gets when it is open, also before: the shader takes it away.
        let open = if c >= NICHES { NICHE_WIDE } else { self.dial[3] };
        let [u, v] = across(n);
        let mut found = [0.; FOUND];
        found[SURE] = 1.;
        let mut add = |d: Vec3, lights: Lights, k: f32, far: f32| {
            let stain = stain([self.dial[0], self.dial[1]], start, d, far);
            for (light, found) in lights.iter().zip(found.chunks_exact_mut(6)) {
                let light = [0, 1, 2].map(|i| light[i] * stain[i] * k);
                let bright = light[0] * 0.3 + light[1] * 0.59 + light[2] * 0.11;
                for j in 0..3 {
                    found[j] += light[j];
                    found[3 + j] += d[j] * bright;
                }
            }
        };
        // The lamp: one point of its bulb.
        let [a, b] = dice.two();
        let bulb = along(LIGHT, toward(2. * PI * a, PI * (b - 0.5)), LIGHT_R * 0.9);
        let to = along(bulb, start, -1.);
        let (far, d) = (dot(to, to), unit(to));
        let facing = dot(n, d);
        if facing > 0. {
            let (o, met) = match folds {
                Some((which, front)) => unfold(&self.drape, which, front, start, d),
                None => (start, false),
            };
            let (t, hit) = trace(o, d, sqr(far), Some(&self.drape).filter(|_| folds.is_none()), open);
            if !met && (hit == Hit::Bulb || t >= sqr(far)) {
                add(d, [[0.; 3], GLOW, [0.; 3]], facing / far, sqr(far));
            }
        }
        // The inside of the shade gives almost as much, and is far too small for chance to find: through its opening.
        let below = start[2] < DOME[2];
        for _ in 0..if below { AT_SHADE } else { 0 } {
            let [a, b] = dice.two();
            let to = along(along(DOME, toward(2. * PI * b, 0.), DOME_R * sqr(a)), start, -1.);
            let (far, d) = (dot(to, to), unit(to));
            let facing = dot(n, d);
            if facing > 0. {
                let (o, met) = match folds {
                    Some((which, front)) => unfold(&self.drape, which, front, start, d),
                    None => (start, false),
                };
                let hit = trace(o, d, NEVER, Some(&self.drape).filter(|_| folds.is_none()), open);
                if !met && hit.1 == SHADE {
                    add(d, self.seen(atlas, o, d, hit), facing * d[2] / far * PI * DOME_R * DOME_R / AT_SHADE as f32, hit.0);
                }
            }
        }
        // The window with its curtains, as a lamp of its own.
        let plane = start[1] < HANG - DEEP && folds.is_none();
        if plane {
            let [[x0, x1], [z0, z1]] = BRIGHT;
            let k = (x1 - x0) * (z1 - z0) / AT_WINDOW as f32;
            for _ in 0..AT_WINDOW {
                let [a, b] = dice.two();
                let to = along([x0 + (x1 - x0) * a, HANG, z0 + (z1 - z0) * b], start, -1.);
                let (far, d) = (dot(to, to), unit(to));
                let facing = dot(n, d);
                if facing > 0. {
                    let hit = trace(start, d, NEVER, Some(&self.drape), open);
                    // Anything nearer is not in the window: `around` finds it.
                    if hit.0 * d[1] > HANG - start[1] - 1e-3 {
                        add(d, self.seen(atlas, start, d, hit), mn(facing * d[1] / far, 4.) * k, hit.0);
                    }
                }
            }
        }
        // Everything else, more often where it counts more.
        for _ in 0..AROUND {
            let [a, b] = dice.two();
            let (r, turn) = (sqr(a), 2. * PI * b);
            let d = along(along(n.map(|x| x * sqr(1. - a)), u, r * cs(turn)), v, r * sn(turn));
            let k = PI / AROUND as f32;
            if let Some((which, front)) = folds {
                let (o, met) = unfold(&self.drape, which, front, start, d);
                let hit = trace(o, d, NEVER, None, open);
                if met {
                    add(d, self.sent(atlas, c, o).map(|light| light.map(|x| x / PI)), k, 0.);
                } else if !(below && hit.1 == SHADE) {
                    add(d, self.seen(atlas, o, d, hit), k, 0.);
                }
                continue;
            }
            let hit = trace(start, d, NEVER, Some(&self.drape), open);
            if below && hit.1 == SHADE {
                continue;
            }
            if plane && hit.0 * d[1] > HANG - start[1] - 1e-3 {
                let p = along(start, d, (HANG - start[1]) / d[1]);
                if p[0] > BRIGHT[0][0] && p[0] < BRIGHT[0][1] && p[2] > BRIGHT[1][0] && p[2] < BRIGHT[1][1] {
                    continue;
                }
            }
            add(d, self.seen(atlas, start, d, hit), k, hit.0);
        }
        found
    }

    /// The sun on row `j` of the finer grid of chart `c`, as if there were no curtains. On them
    /// the shader looks it up in their plane.
    pub(super) fn shine(&mut self, atlas: &Atlas, c: usize, j: usize) {
        let chart = &atlas.charts[c];
        let [w, h] = chart.size;
        let first = (chart.start * FINE + j * w) * FINE;
        let [right, up] = across(SUN_AT);
        let at = |i: usize, n: usize| sat(((i as f32 + 0.5) / FINE as f32 - 0.5) / (n - 1) as f32);
        for i in 0..w * FINE {
            self.sun[first + i] = 0;
            if cloth(c).is_some() {
                continue;
            }
            let (p, n) = surface(c, chart, &self.drape, [at(i, w), at(j, h)]);
            if dot(n, SUN_AT) <= 0. {
                continue;
            }
            let start = along(p, n, 1.5e-3);
            let (mut bare, mut rays) = (0., 0.);
            // Rays to the rim of the sun first. If they agree, the point is on no shadow's edge.
            // Every point sends the same rays, so that an edge comes out smooth.
            let mut dice = Dice { seed: 1, at: 0 };
            for k in 0..AT_RIM + AT_SUN {
                if k == AT_RIM {
                    if bare == 0. || bare == rays {
                        break;
                    }
                    (bare, rays) = (0., 0.);
                }
                let [a, b] = if k < AT_RIM { [1., k as f32 / AT_RIM as f32] } else { dice.two() };
                let (r, turn) = (SUN_R * sqr(a), 2. * PI * b);
                let d = unit(along(along(SUN_AT, right, r * cs(turn)), up, r * sn(turn)));
                rays += 1.;
                bare += (trace(start, d, NEVER, None, 0.).1 == Hit::Outside) as u32 as f32;
            }
            self.sun[first + i] = (bare * 255. / rays + 0.5) as u8;
        }
    }
}

/// Add what a pass found to what is known, and write `light` for the next one: averages of the
/// passes, spread to points inside something and smoothed. All passes before this one count for
/// `most` at most, and on the table's top for `top`. `alone`: only that was traced. `seen` gets each point's direction.
pub(super) fn settle(atlas: &Atlas, [most, top]: [f32; 2], alone: bool, found: &[[f32; FOUND]], known: &mut [[f32; FOUND]], light: &mut [Lights], seen: &mut [Lights]) {
    let table = &atlas.charts[TABLETOP];
    let table = table.start..table.start + table.size[0] * table.size[1];
    for (i, (k, f)) in known.iter_mut().zip(found).enumerate() {
        let on = table.contains(&i);
        if alone && !on {
            continue;
        }
        let most = if on { top } else { most };
        let less = if k[SURE] > most { most / k[SURE] } else { 1. };
        for (k, f) in k.iter_mut().zip(f) {
            *k = *f + *k * less;
        }
    }
    for (c, chart) in atlas.charts.iter().enumerate() {
        let [w, h] = chart.size;
        let mut sum = [0.; FOUND];
        for (j, i) in (0..w * h).map(|i| (i / w, i % w)) {
            // A point inside something takes what its neighbours have, and any other a little.
            for reach in [1, 2, 4] {
                sum = around_point(&known[chart.start..], [w, h], [i, j], reach);
                if sum[SURE] > 0. {
                    break;
                }
            }
            let at = chart.start + j * w + i;
            let k = 1. / mx(sum[SURE], 1e-6);
            for (n, sum) in sum.chunks_exact(6).enumerate() {
                light[at][n] = [sum[0] * k, sum[1] * k, sum[2] * k];
                let bright = 1. / mx(sum[0] * 0.3 + sum[1] * 0.59 + sum[2] * 0.11, 1e-9);
                seen[at][n] = [sum[3] * bright, sum[4] * bright, sum[5] * bright];
            }
        }
        // Nothing stands close to the ceiling and the walls, so their light has no edges.
        if [ROOF, LEFT, RIGHT, NEAR, FAR_WALL].contains(&c) {
            for n in 0..LIGHTS {
                smooth_out(&mut light[chart.start..][..w * h], n, &known[chart.start..], w);
            }
        }
    }
}

/// The weighted sum of the points within `reach` of a chart's point that were ever found.
fn around_point(known: &[[f32; FOUND]], [w, h]: [usize; 2], [i, j]: [usize; 2], reach: usize) -> [f32; FOUND] {
    let near = [4., 2., 1., 0.5, 0.5];
    let mut sum = [0.; FOUND];
    for y in j.saturating_sub(reach)..(j + reach + 1).min(h) {
        for x in i.saturating_sub(reach)..(i + reach + 1).min(w) {
            let point = &known[y * w + x];
            if point[SURE] > 0. {
                let k = near[x.abs_diff(i)] * near[y.abs_diff(j)] / point[SURE];
                for (s, p) in sum.iter_mut().zip(point) {
                    *s += p * k;
                }
            }
        }
    }
    sum
}

/// Even out the noise of light `which` on a chart `w` points wide, along both of its sides. Points that were never
/// `known` give nothing.
fn smooth_out(light: &mut [Lights], which: usize, known: &[[f32; FOUND]], w: usize) {
    let n = light.len();
    for (step, long) in [(1, w), (w, n / w)] {
        for line in 0..n / long {
            let from = if step == 1 { line * w } else { line };
            for _ in 0..4 {
                let mut before = light[from][which];
                for i in 0..long {
                    let at = from + i * step;
                    let here = light[at][which];
                    if known[at][SURE] > 0. {
                        let after = if i + 1 < long && known[at + step][SURE] > 0. { light[at + step][which] } else { here };
                        light[at][which] = [0, 1, 2].map(|k| 0.25 * before[k] + 0.5 * here[k] + 0.25 * after[k]);
                        before = here;
                    } else if i + 1 < long {
                        before = light[at + step][which];
                    }
                }
            }
        }
    }
}
