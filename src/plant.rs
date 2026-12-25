//! The island's plants, made from the recipes in assets/plants. Every limb is a
//! chain of stiff rods on springs, as strong and as heavy as its wood and leaves
//! make it. Gravity bends the chain to its rest here, and the same springs say
//! how far a wind moves each point and how fast it swings back. So a page that
//! knows the wind can move every leaf without simulating one (island.vert), and
//! a later simulation of the trees nearby can take the same rods.
//!
//! Metres, with z up. A model stands on the origin.
use crate::*;

pub struct Species {
    /// 1 if a limb is one broad leaf instead of a row of leaflets.
    pub blade: f32,
    /// Of the whole tree, or of a palm's stems up to their leaves.
    pub height: f32,
    /// Radius at the foot.
    pub trunk: f32,
    /// Length of the green sleeve under a palm's leaves.
    pub shaft: f32,
    pub stems: usize,
    pub spread: f32,
    /// Fronds or branches, the share of the height where they start, and their
    /// length, radius and angle over the horizon, oldest to youngest.
    pub limbs: usize,
    pub from: f32,
    pub length: f32,
    pub thick: f32,
    pub low: f32,
    pub high: f32,
    /// Leaves on a limb in kg/m.
    pub load: f32,
    /// Length of the leaflets, or side of a card of twigs.
    pub leaf: f32,
    /// How far leaflets hang, in radians.
    pub hang: f32,
    /// Cards of twigs per limb. Without any, the limb is a frond.
    pub cards: usize,
    pub vines: usize,
    /// How much of a change of height the crown and the thickness follow: 1 all of
    /// it, 0 only the stem gets longer.
    pub crown: f32,
    /// Smallest and largest, as shares of the size above.
    pub range: [f32; 2],
    /// Height, reach and number of the stilts of a palm or the buttresses of a tree.
    pub roots: [f32; 3],
}
include!(concat!(env!("OUT_DIR"), "/plants.rs"));

pub const RODS: usize = 8;
const GRAVITY: f32 = 9.81;
/// Green wood: Young's modulus in Pa and density in kg/m³.
const STIFF: f32 = 6e9;
const WOOD: f32 = 700.;

/// A limb at rest, in the upright plane it grows in.
pub struct Limb {
    /// The ends of the rods: outwards and up from its foot.
    pub at: [[f32; 2]; RODS + 1],
    /// How far each end moves in a wind that presses with 1 Pa.
    pub sway: [f32; RODS + 1],
    /// How fast it swings on its own, in rad/s.
    pub pulse: f32,
}

/// Let gravity bend a limb that grows at `angle` over the horizon and thins to
/// `taper` of its radius. It carries `load` per metre and `tip` at its end, and
/// gives the wind `width` metres to press on.
pub fn limb(length: f32, radius: f32, taper: f32, angle: f32, load: f32, tip: f32, width: f32) -> Limb {
    let l = length / RODS as f32;
    let (mut spring, mut mass, mut a) = ([0.; RODS], [0.; RODS], [angle; RODS]);
    for i in 0..RODS {
        let r = radius * lerp(1., taper, (i as f32 + 0.5) / RODS as f32);
        // A joint gives for the wood half a rod to both sides, the first for one.
        spring[i] = STIFF * PI / 4. * r * r * r * r / l * if i > 0 { 1. } else { 2. };
        mass[i] = l * (WOOD * PI * r * r + load);
    }
    // Each joint gives until its spring holds what hangs past it.
    for _ in 0..96 {
        let (mut past, mut moment, mut give) = (tip, 0., [0.; RODS]);
        for i in (0..RODS).rev() {
            let reach = cs(a[i]) * l;
            moment += past * reach + mass[i] * reach / 2.;
            past += mass[i];
            give[i] = GRAVITY * moment / spring[i];
        }
        let mut turned = 0.;
        for i in 0..RODS {
            turned += give[i];
            a[i] = lerp(a[i], angle - turned, 0.15);
        }
    }
    let mut s = Limb { at: [[0.; 2]; RODS + 1], sway: [0.; RODS + 1], pulse: 0. };
    // What an even wind bends is close to the shape it swings in, so Rayleigh's
    // quotient of the two energies gives the pulse.
    let (mut turned, mut held, mut moved) = (0., 0., 0.);
    for i in 0..RODS {
        let rest = length - i as f32 * l;
        let give = width * rest * rest / 2. / spring[i];
        turned += give;
        held += spring[i] * give * give;
        s.sway[i + 1] = s.sway[i] + turned * l;
        let mid = (s.sway[i] + s.sway[i + 1]) / 2.;
        moved += mass[i] * mid * mid;
        s.at[i + 1] = [s.at[i][0] + cs(a[i]) * l, s.at[i][1] + sn(a[i]) * l];
    }
    s.pulse = sqr(held / (moved + tip * s.sway[RODS] * s.sway[RODS]));
    s
}

/// The model of every species, one after another: corners of 12 numbers (place
/// and packed normal; u, v, layer of the textures and light from the sky; sway
/// of the limb, its pulse, sway of the trunk and phase) and triangles.
pub struct Models {
    pub corners: [[f32; 12]; MODEL_CORNERS],
    pub triangles: [u16; MODEL_INDICES],
    pub nc: usize,
    pub ni: usize,
    /// Per species: its first index, how many, the height, the radius of a ball
    /// around it whose middle is at half the height, the trunk's pulse, and how far it
    /// reaches to the side, and `crown` above.
    pub table: [[f32; 7]; KINDS],
    /// Where the next corners belong: sway of the trunk, light, layer.
    bough: [f32; 3],
}

/// Layers of the page's plant textures (island.frag).
const LEAFLETS: f32 = 0.;
const TWIGS: f32 = 1.;
const BLADE: f32 = 2.;
const BARK: f32 = 3.;
const PALM: f32 = 4.;
const STONE: f32 = 7.;
/// Every kind of plant, and after them the rock.
pub const KINDS: usize = SPECIES.len() + 1;

impl Models {
    pub const NEW: Models = Models { corners: [[0.; 12]; MODEL_CORNERS], triangles: [0; MODEL_INDICES], nc: 0, ni: 0, table: [[0.; 7]; KINDS], bough: [0.; 3] };

    fn corner(&mut self, p: Vec3, u: f32, v: f32, light: f32, sway: [f32; 3]) {
        // Half of a layer's step is the light.
        self.corners[self.nc] = [p[0], p[1], p[2], 0., u, v, self.bough[2] + 0.5 * sat(light), 0., sway[0], sway[1], self.bough[0], sway[2]];
        self.nc += 1;
    }

    /// Join the last `rows` rows of `across` corners into a sheet, or a tube if
    /// its first and last column meet.
    fn join(&mut self, rows: usize, across: usize, tube: bool) {
        let first = self.nc - rows * across;
        for r in 0..rows {
            for c in 0..across {
                let k = first + r * across + c;
                let (left, right) = if tube && (c == 0 || c == across - 1) { (across - 2, 1) } else { (c.saturating_sub(1), (c + 1).min(across - 1)) };
                let at = |r: usize, c: usize| self.corners[first + r * across + c];
                let (a, b, d, e) = (at(r, left), at(r, right), at(r.saturating_sub(1), c), at((r + 1).min(rows - 1), c));
                let (u, v) = ([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [e[0] - d[0], e[1] - d[1], e[2] - d[2]]);
                let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
                self.normal(k, n);
                if r + 1 < rows && c + 1 < across {
                    self.triangles[self.ni..self.ni + 6].copy_from_slice(&[k, k + 1, k + across + 1, k, k + across + 1, k + across].map(|k| k as u16));
                    self.ni += 6;
                }
            }
        }
    }

    /// Eight bits per axis in one number, which a float holds exactly.
    fn normal(&mut self, k: usize, n: Vec3) {
        let l = mx(sqr(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]), 1e-9);
        let [x, y, z] = n.map(|v| flo(v / l * 127. + 128.));
        self.corners[k][3] = x + 256. * y + 65536. * z;
    }

    /// A tube along `path`, whose corners swing as `sway` says. `fins` push its
    /// foot out as buttresses.
    fn tube(&mut self, path: &[Vec3], radius: [f32; 2], across: usize, span: [f32; 2], sway: &dyn Fn(usize) -> [f32; 3], fins: [f32; 3]) {
        let n = path.len();
        for r in 0..n {
            let (a, b) = (path[r.saturating_sub(1)], path[(r + 1).min(n - 1)]);
            let t = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
            // Any two directions across it.
            let x = unit(if ab(t[2]) > 0.7 { [t[2], 0., -t[0]] } else { [t[1], -t[0], 0.] });
            let y = [t[1] * x[2] - t[2] * x[1], t[2] * x[0] - t[0] * x[2], t[0] * x[1] - t[1] * x[0]];
            let s = r as f32 / (n - 1) as f32;
            let up = path[r][2];
            for c in 0..across {
                let share = c as f32 / (across - 1) as f32;
                let turn = share * 2. * PI;
                let mut w = lerp(radius[0], radius[1], s);
                if fins[0] > mx(up, 0.) {
                    let low = sqr(1. - mx(up, 0.) / fins[0]);
                    let ridge = 0.5 + 0.5 * cs(turn * fins[2]);
                    w += fins[1] * low * low * low * low * ridge * ridge + 0.3 * radius[0] * low;
                }
                let (p, q) = (cs(turn) * w, sn(turn) * w);
                let light = self.bough[1] * if fins[0] > 0. { lerp(0.6, 1., sat(up / 4.)) } else { 1. };
                self.corner([0, 1, 2].map(|k| path[r][k] + x[k] * p + y[k] * q), lerp(span[0], span[1], share), up, light, sway(r));
            }
        }
        self.join(n, across, true);
    }

    /// Grow every species.
    #[inline(never)]
    pub fn grow(&mut self) {
        (self.nc, self.ni) = (0, 0);
        for (i, s) in SPECIES.iter().enumerate() {
            let (start, foot) = (self.ni, self.nc);
            let pulse = self.plant(s, i as u32);
            self.list(i, start, foot, s.height, pulse, s.crown);
        }
        // A rock 1 m high: a ball with a rough skin.
        let (start, foot) = (self.ni, self.nc);
        self.bough = [0., 1., STONE];
        for k in 0..9 * 13 {
            let (up, turn) = ((k / 13) as f32 / 8. * PI - PI / 2., (k % 13) as f32 / 12. * 2. * PI);
            let p = [cs(up) * cs(turn), cs(up) * sn(turn), sn(up)];
            // Flat faces, as if it broke off along planes.
            let mut r = 1.;
            for n in 0..9 {
                let a = unit([0, 1, 2].map(|k| rnd(n, k, 31) - 0.5));
                r = mn(r, 0.72 / mx(p[0] * a[0] + p[1] * a[1] + p[2] * a[2], 0.1));
            }
            self.corner([p[0] * r * 1.15, p[1] * r * 0.9, 0.3 + p[2] * r * 0.75], turn * 0.3, up * 0.5, 0.75 + 0.25 * p[2], [0.; 3]);
        }
        self.join(9, 13, true);
        self.list(SPECIES.len(), start, foot, 1., 0., 1.);
    }

    /// Grow one plant alone, as the one in place `seed` of the recipes, for the previews.
    #[cfg(feature = "preview-api")]
    pub fn alone(&mut self, s: &Species, seed: u32) {
        (self.nc, self.ni) = (0, 0);
        let pulse = self.plant(s, seed);
        self.list(0, 0, 0, s.height, pulse, s.crown);
    }

    fn list(&mut self, kind: usize, start: usize, foot: usize, height: f32, pulse: f32, crown: f32) {
        let (mut ball, mut side) = (0., 0.);
        for c in &self.corners[foot..self.nc] {
            let (out, up) = (c[0] * c[0] + c[1] * c[1], c[2] - height / 2.);
            side = mx(side, out);
            ball = mx(ball, out + up * up);
        }
        self.table[kind] = [start as f32, (self.ni - start) as f32, height, sqr(ball), pulse, sqr(side), crown];
    }

    fn plant(&mut self, s: &Species, seed: u32) -> f32 {
        let palm = s.cards == 0;
        let bark = if palm { PALM } else { BARK };
        let mut pulse = 0.;
        for stem in 0..s.stems {
            let rand = |n: i32| rnd(n, stem as i32, 90 + seed);
            let turn = stem as f32 * 2.4 + rand(0);
            // Stems of a clump are of all ages and lean away from each other.
            let age = 1. - 0.55 * stem as f32 / s.stems as f32;
            let height = s.height * age;
            let out = s.spread * sqr(stem as f32 / s.stems as f32);
            // The crown rides on the trunk's end.
            let crown = s.limbs as f32 * s.length * s.load * 0.8;
            let lean = PI / 2. - 0.02 - 0.05 * out * rand(1);
            let trunk = limb(height, s.trunk, if palm { 0.75 } else { 0.42 }, lean, 0., crown, s.length * s.leaf * 0.5);
            let (cx, cy) = (cs(turn), sn(turn));
            let stand = |t: f32| {
                let (i, f) = ((t * RODS as f32) as usize, fra(t * RODS as f32));
                let (i, f) = if i < RODS { (i, f) } else { (RODS - 1, 1.) };
                let [x, z] = [0, 1].map(|k| lerp(trunk.at[i][k], trunk.at[i + 1][k], f));
                ([(out + x) * cx, (out + x) * cy, z], lerp(trunk.sway[i], trunk.sway[i + 1], f))
            };
            if stem == 0 {
                pulse = trunk.pulse;
            }
            self.bough = [0., 1., bark];
            // Rows close up towards the foot, where the buttresses are.
            let path: [Vec3; 11] = core::array::from_fn(|r| {
                let t = r as f32 / 10.;
                let mut p = stand(if palm { t } else { t * t }).0;
                p[2] -= if r == 0 { 0.6 * sat(s.height / 8.) } else { 0. };
                p
            });
            let across = if palm { 7 } else { 21 };
            let taper = if palm { 0.75 } else { 0.35 };
            let from = self.nc;
            self.tube(&path, [s.trunk, s.trunk * taper], across, [0., if palm { 0.5 } else { flo(s.trunk * 5.) + 1. }], &|_| [0.; 3], if palm { [0.; 3] } else { s.roots });
            // The trunk's own corners swing with it.
            for (r, row) in self.corners[from..].chunks_mut(across).take(11).enumerate() {
                let t = r as f32 / 10.;
                for c in row {
                    c[10] = stand(if palm { t } else { t * t }).1;
                }
            }
            if palm && s.roots[2] > 0. {
                // Stilts: a cone of thin roots that carries the foot.
                self.bough[1] = 0.6;
                for k in 0..s.roots[2] as usize {
                    let a = k as f32 * 2.4 + rand(5);
                    let far = s.roots[1] * (0.8 + 0.4 * rand(k as i32 + 20));
                    let (dx, dy, foot) = (cs(a), sn(a), stand(0.).0);
                    let ray = |t: f32| [foot[0] + dx * (s.trunk * 0.5 + far * t), foot[1] + dy * (s.trunk * 0.5 + far * t), s.roots[0] * (1. - t * t) - 0.1 * t];
                    self.tube(&[ray(0.), ray(0.5), ray(1.)], [s.trunk * 0.26, s.trunk * 0.18], 4, [0.5, 0.], &|_| [0.; 3], [0.; 3]);
                }
            }
            if s.shaft > 0. {
                let (top, sway) = stand(1.);
                self.bough = [sway, 1., PALM];
                let low = stand(1. - s.shaft / height).0;
                let mid = [0, 1, 2].map(|k| lerp(low[k], top[k], 0.35));
                self.tube(&[low, mid, [top[0], top[1], top[2] + 0.1]], [s.trunk * 1.35, s.trunk * 0.5], 7, [0.52, 0.98], &|_| [0.; 3], [0.; 3]);
            }
            for i in 0..s.limbs {
                self.limb(s, i, stem, seed, age, &stand);
            }
            for i in 0..s.vines {
                // A vine is a rope: it hangs from a branch straight down.
                let a = i as f32 * 2.4 + 1.;
                let out = s.length * (0.25 + 0.4 * rnd(i as i32, 7, seed));
                let top = s.height * (s.from + 0.1);
                let drop = top * (0.55 + 0.45 * rnd(i as i32, 8, seed));
                self.bough = [stand(s.from).1, 0.5, BARK];
                let path: [Vec3; 5] = core::array::from_fn(|k| {
                    let t = k as f32 / 4.;
                    [cs(a) * out + 0.25 * sn(t * 7. + a), sn(a) * out + 0.25 * cs(t * 5.), top - drop * t]
                });
                // A pendulum of its length.
                self.tube(&path, [0.05, 0.03], 4, [0., 1.], &|k| [0.12 * k as f32 * k as f32 / 16., sqr(GRAVITY / drop), a], [0.; 3]);
            }
        }
        pulse
    }

    /// Limb `i`, from the oldest at the bottom to the youngest at the top.
    fn limb(&mut self, s: &Species, i: usize, stem: usize, seed: u32, age: f32, stand: &dyn Fn(f32) -> (Vec3, f32)) {
        let t = (i as f32 + 0.5) / s.limbs as f32;
        let rand = |n: i32| rnd(i as i32 + 64 * stem as i32, n, 40 + seed);
        let (foot, sway) = stand(lerp(s.from, 1., t));
        let turn = i as f32 * 2.4 + 0.5 * rand(0) + stem as f32;
        let (dx, dy) = (cs(turn), sn(turn));
        let palm = s.cards == 0;
        // The oldest leaves of a palm and the lowest branches of a tree reach furthest.
        let length = s.length * (0.8 + 0.3 * rand(1)) * if palm { sqr(age) } else { 1. - 0.45 * t };
        let l = limb(length, s.thick, if palm { 0.15 } else { 0.25 }, lerp(s.low, s.high, t) + 0.25 * (rand(2) - 0.5), s.load, 0., s.leaf * if palm { 0.8 } else { 0.5 });
        let phase = 6.28 * rand(3);
        let on = |r: usize| [foot[0] + dx * l.at[r][0], foot[1] + dy * l.at[r][0], foot[2] + l.at[r][1]];
        let swing = |r: usize| [l.sway[r], l.pulse, phase];
        if palm {
            self.bough = [sway, 1., if s.blade > 0. { BLADE } else { LEAFLETS }];
            // Small plants stand close together, so they take fewer corners.
            let (step, across) = if s.height < 1. { (2, 3) } else { (1, 5) };
            for r in (0..=RODS).step_by(step) {
                let along = r as f32 / RODS as f32;
                // A bare stalk, then leaflets that shorten to the tip.
                let w = s.leaf * age * if s.blade > 0. { 0.5 } else { smooth(sat(along * 7. - 0.3)) * (1. - 0.88 * along * along * along) + 0.015 };
                let k = r.min(RODS - 1);
                let rod = [l.at[k + 1][0] - l.at[k][0], l.at[k + 1][1] - l.at[k][1]];
                let d = sqr(rod[0] * rod[0] + rod[1] * rod[1]);
                let (fx, fz) = (rod[0] / d, rod[1] / d);
                for c in 0..across {
                    let side = c as f32 * 2. / (across - 1) as f32 - 1.;
                    let half = ab(side);
                    // Leaflets point a little ahead, and hang more the further out.
                    let drop = s.hang * half * (0.7 + 0.6 * rnd((r * 8 + c) as i32, i as i32, seed)) - 0.35 * (1. - along);
                    let (wide, down, ahead) = (side * w * cs(drop), half * w * sn(drop), (0.35 + 0.8 * along * along) * half * w);
                    let p = on(r);
                    // Across the frond, along it, and off its upper face.
                    let q = [
                        p[0] - dy * wide + dx * (fx * ahead + fz * down),
                        p[1] + dx * wide + dy * (fx * ahead + fz * down),
                        p[2] + fz * ahead - fx * down,
                    ];
                    let (u, v) = if s.blade > 0. { (0.5 + 0.5 * side, along) } else { (half, along * length * 1.1 / s.leaf) };
                    self.corner(q, u, v, 0.35 + 0.65 * sqr(along) * lerp(0.6, 1., t), swing(r));
                }
            }
            self.join(RODS / step + 1, across, false);
            return;
        }
        self.bough = [sway, 0.7, BARK];
        let path: [Vec3; 5] = core::array::from_fn(|r| on(r * 2));
        self.tube(&path, [s.thick, s.thick * 0.25], 5, [0., 1.], &|r| swing(r * 2), [0.; 3]);
        for c in 0..s.cards {
            // Twigs along the outer part of the branch, on both sides of it.
            let r = 3 + c * (RODS - 2) / s.cards;
            let rand = |n: i32| rnd(i as i32 * 32 + c as i32, n, 60 + seed) - 0.5;
            let p = on(r.min(RODS));
            let spread = s.leaf * 1.3 * (1.1 - 0.5 * r as f32 / RODS as f32);
            let mid = [p[0] + spread * rand(0) * 1.6, p[1] + spread * rand(1) * 1.6, p[2] + s.leaf * (0.25 + 0.5 * rand(2))];
            // They face up and away from the trunk, towards the light.
            let top = s.height * 0.98;
            let face = unit([dx * 0.55 + rand(3) * 1.1, dy * 0.55 + rand(4) * 1.1, 0.75 + 0.5 * rand(5)]);
            let x = unit([face[2], 0., -face[0]]);
            let y = [face[1] * x[2] - face[2] * x[1], face[2] * x[0] - face[0] * x[2], face[0] * x[1] - face[1] * x[0]];
            let (spin, half) = (6.28 * rand(6), s.leaf * (0.5 + 0.2 * rand(7)));
            self.bough[2] = TWIGS;
            let from = self.nc;
            for k in 0..9 {
                let (a, b) = ((k % 3) as f32 - 1., (k / 3) as f32 - 1.);
                let (e, f) = (half * (a * cs(spin) - b * sn(spin)), half * (a * sn(spin) + b * cs(spin)));
                // Their ends droop.
                let droop = 0.22 * half * (a * a + b * b);
                let q = [0, 1, 2].map(|k| mid[k] + x[k] * e + y[k] * f - face[k] * droop);
                let light = 0.25 + 0.75 * sat((q[2] / top - s.from) / (1. - s.from)) + 0.2 * rand(8);
                let [sw, pulse, _] = swing(r.min(RODS));
                // The ends of the twigs flutter on their own.
                self.corner(q, a * 0.5 + 0.5, b * 0.5 + 0.5, light, [sw + 0.02 * (a * a + b * b), pulse, phase + c as f32]);
            }
            self.join(3, 3, false);
            // Lit as the crown's round side, so that the cards do not show as sheets.
            for k in from..self.nc {
                let q = self.corners[k];
                let n = unit([q[0], q[1], (q[2] - s.height * lerp(s.from, 1., 0.35)) * 1.3]);
                self.normal(k, [0, 1, 2].map(|k| n[k] + face[k] * 0.9));
            }
        }
    }
}

fn unit(v: Vec3) -> Vec3 {
    let l = mx(sqr(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]), 1e-9);
    [v[0] / l, v[1] / l, v[2] / l]
}

#[cfg(test)]
#[path = "tests/plant.rs"]
mod tests;
