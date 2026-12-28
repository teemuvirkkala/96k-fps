//! The shore below the window: its ground, the rocks piled on it and the grass that grows on the bank.
//! Places are in the room's metres with Z up, and what the page reads is in render axes. The player never leaves the
//! room, so how much detail a rock or a tuft needs is settled here, once.
use super::layout::*;
use super::math::*;
use super::scene::{dot, unit};

const W: usize = GROUND_ACROSS;
const H: usize = GROUND_OUT;
/// The points of one shape: a cube's six sides, blown up to a ball and cut into a rock.
const SIDE: usize = STONE_CELLS + 1;
const SHAPE: usize = 6 * SIDE * SIDE;
/// The most rocks and tufts.
pub(super) const STONES: usize = 4000;
pub(super) const TUFTS: usize = 24_000;
const PLANES: usize = 15;
pub(super) const LISTS: usize = STONE_SHAPES * STONE_DETAILS;
/// Where the eye looks from, about: the window.
const EYE: Vec3 = [0., 2.09, 1.65];

pub(super) struct Shore {
    /// For each point of a grid: height, how rocky it is from 0 to 1, and how it falls to the right and to the house.
    pub(super) ground: [[f32; 4]; W * H],
    /// The same grid with the rocks on it: heights alone.
    pile: [f32; W * H],
    /// Place, direction, and how open it is: 0 in a crack.
    pub(super) shapes: [[f32; 7]; SHAPE * STONE_SHAPES],
    /// How far from its middle the point of any shape is at most.
    pub(super) rim: f32,
    /// Where a rock's middle is and its size, then its turn as a quaternion.
    pub(super) stones: [[f32; 8]; STONES],
    /// A tuft's foot and a number of its own, how the ground falls there, how tall it is and how dry.
    pub(super) tufts: [[f32; 8]; TUFTS],
    /// How many rocks each list has: for each detail, the finest first, one for each shape. Then the
    /// tufts close by and those further off.
    pub(super) counts: [f32; LISTS + 2],
    lists: [u8; STONES],
    /// Which shape each has.
    kinds: [u8; STONES],
    /// Which rocks nobody ever sees from the room, as others and the bank stand before them. They still cast shadows.
    pub(super) hidden: [bool; STONES],
}

struct Dice(u32);
impl Dice {
    /// The next number from `a` to `b`.
    fn from(&mut self, a: f32, b: f32) -> f32 {
        self.0 = self.0.wrapping_add(0x9e37_79b9);
        a + (b - a) * (hash(self.0) >> 8) as f32 / 16_777_216.
    }
}

fn noise(x: f32, y: f32, seed: u32) -> f32 {
    let (i, j) = (flo(x), flo(y));
    let (a, b) = (smooth(x - i), smooth(y - j));
    let at = |di: i32, dj: i32| rnd(i as i32 + di, j as i32 + dj, seed);
    lerp(lerp(at(0, 0), at(1, 0), a), lerp(at(0, 1), at(1, 1), a), b)
}
fn solid(p: Vec3, scale: f32, seed: u32) -> f32 {
    let z = p[2] * scale + 50.;
    let k = flo(z);
    let at = |k: f32| noise(p[0] * scale, p[1] * scale, seed + 31 * k as u32);
    lerp(at(k), at(k + 1.), smooth(z - k))
}

/// How far out the bank ends: the shore is a wide bay.
fn coast(x: f32) -> f32 {
    5. + mn(0.0035 * x * x, 20.) + 2.4 * noise(x * 0.13 + 4., 2., 1)
}

/// The ground's height, and how rocky it is.
fn ground(x: f32, y: f32) -> [f32; 2] {
    let off = y - coast(x);
    let rocky = smooth(sat((off + 1.8 * noise(x * 0.9, y * 0.9, 2) - 0.7) / 0.9));
    let bank = PIER_DECK - 0.28 + 0.3 * noise(x * 0.35, y * 0.35, 3);
    [lerp(bank, SEA_LEVEL - 4.5, smooth(sat(off / 13.))) + 0.25 * rocky * (noise(x * 1.3, y * 1.3, 4) - 0.5), rocky]
}

/// The nearest point of the grid.
fn cell(x: f32, y: f32) -> usize {
    let at = |v: f32, n: usize| ((mx(v, 0.) + 0.5) as usize).min(n - 1);
    at(y / GROUND_STEP, H) * W + at(x / GROUND_STEP + 0.5 * W as f32, W)
}

/// Whether a place is under the pier, or closer to it than `by`.
fn under_pier(x: f32, y: f32, by: f32) -> bool {
    let (dx, dy) = (x - PIER_X, y + PIER_Z);
    ab(dx * PIER_COS - dy * PIER_SIN) < PIER_HALF + by && dx * PIER_SIN + dy * PIER_COS > -by
}

/// The planes that shape number `which` is broken along, each over its distance. They face every way, or a corner
/// would stick out.
fn planes(which: usize) -> [Vec3; PLANES] {
    let mut dice = Dice(977 * which as u32 + 5);
    let size = [1., dice.from(0.62, 0.86), dice.from(0.7, 0.95)];
    let mut all = [[0.; 3]; PLANES];
    for (i, plane) in all.iter_mut().enumerate() {
        let z = mx(-1., mn(1., 1. - (2 * i + 1) as f32 / PLANES as f32 + dice.from(-0.12, 0.12)));
        let turn = 2.4 * i as f32 + dice.from(-0.35, 0.35);
        let r = sqr(1. - z * z);
        let n = [r * cs(turn), z, r * sn(turn)];
        let wide = [0, 1, 2].map(|i| n[i] * size[i]);
        let away = sqr(dot(wide, wide)) * dice.from(0.72, 0.98);
        *plane = n.map(|x| x / away);
    }
    all
}

/// A point on the shape number `which`, along `d`: how far it is from the middle, and how open.
fn rock(which: usize, planes: &[Vec3], d: Vec3) -> [f32; 2] {
    // The high power rounds what is between the planes, as the sea does.
    let mut sum = 0.;
    for &n in planes {
        let mut k = mx(dot(d, n), 0.);
        for _ in 0..6 {
            k *= k;
        }
        sum += k;
    }
    // Where planes meet far out, the ball ends it.
    let mut r = sum + 0.02;
    for _ in 0..6 {
        r = sqr(r);
    }
    let seed = 40 + 7 * which as u32;
    let crack = 1. - sat(ab(solid(d, 1.9, seed) - 0.5) / 0.035);
    let worn = 0.07 * (solid(d, 2.6, seed + 1) - 0.5) + 0.045 * (solid(d, 6.5, seed + 2) - 0.5) + 0.03 * (solid(d, 13., seed + 3) - 0.5);
    [(1. + worn - 0.05 * smooth(crack)) / r, 1. - 0.75 * smooth(crack)]
}

/// Point (i, j) of a cube's side, as a direction.
fn blown(side: usize, i: usize, j: usize) -> Vec3 {
    let at = |k: usize| {
        let x = 2. * k as f32 / STONE_CELLS as f32 - 1.;
        // Evenly spread over the ball, nearly.
        x * (0.76 + 0.24 * x * x)
    };
    let (a, up) = (side / 2, side % 2 == 1);
    let mut d = [0.; 3];
    d[a] = if up { 1. } else { -1. };
    d[(a + 1) % 3] = at(if up { i } else { j });
    d[(a + 2) % 3] = at(if up { j } else { i });
    unit(d)
}

fn unit4(q: [f32; 4]) -> [f32; 4] {
    let k = 1. / sqr(q.iter().map(|x| x * x).sum());
    q.map(|x| x * k)
}
fn cross(a: Vec3, b: Vec3) -> Vec3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// A point of what the sea threw ashore, along `d`, and which: two logs, one of them thin and crooked, then a heap of weed.
fn thrown(which: usize, d: Vec3) -> Vec3 {
    let seed = 90 + 5 * which as u32;
    if which == 2 {
        let r = 0.62 + 0.5 * (solid(d, 2.2, seed) - 0.5) + 0.75 * (solid(d, 7., seed + 1) - 0.5) + 0.4 * (solid(d, 17., seed + 2) - 0.5);
        return [d[0] * r, 0.3 * d[1] * r, d[2] * r];
    }
    // The sides of the cube that the directions come from: two are the ends, and the others go around.
    let around = mx(ab(d[1]), ab(d[2]));
    let (t, out) = if ab(d[0]) > around { (if d[0] < 0. { -1. } else { 1. }, around / ab(d[0])) } else { (d[0] / around, 1.) };
    let k = 1. / mx(sqr(d[1] * d[1] + d[2] * d[2]), 1e-6);
    let (y, z) = (d[1] * k, d[2] * k);
    let thick = [0.085, 0.045][which] * (1. - 0.28 * t + 0.35 * (noise(3. * t + 9., 0., seed) - 0.5) + 0.22 * (noise(5. * t + 9., 2. * y + 2. * z + 9., seed + 1) - 0.5));
    let bend = [0.03, 0.11][which] * (sn(2.3 * t + 0.8) + 0.4 * sn(5.1 * t));
    [t * (1. - 0.03 * out * (1. + y)), out * thick * y + bend, out * thick * z + 0.5 * bend * t]
}

impl Shore {
    pub(super) const NEW: Shore = Shore {
        ground: [[0.; 4]; W * H],
        pile: [0.; W * H],
        shapes: [[0.; 7]; SHAPE * STONE_SHAPES],
        rim: 0.,
        stones: [[0.; 8]; STONES],
        tufts: [[0.; 8]; TUFTS],
        counts: [0.; LISTS + 2],
        lists: [0; STONES],
        kinds: [0; STONES],
        hidden: [false; STONES],
    };

    pub(super) fn build(&mut self) {
        for (at, point) in self.ground.iter_mut().enumerate() {
            let (x, y) = (((at % W) as f32 - 0.5 * W as f32) * GROUND_STEP, (at / W) as f32 * GROUND_STEP);
            let [high, rocky] = ground(x, y);
            let fall = |dx: f32, dy: f32| (ground(x + dx, y + dy)[0] - ground(x - dx, y - dy)[0]) / 0.4;
            *point = [high, rocky, fall(0.2, 0.), -fall(0., 0.2)];
            self.pile[at] = high;
        }
        self.shape();
        let n = self.heap();
        let n = self.strew(n);
        self.sort(n);
        self.hide(n);
        self.grow();
    }

    /// The ground's height at a place as the page's texture of it has it: between the points of the grid.
    pub(super) fn high(&self, x: f32, y: f32) -> f32 {
        let split = |v: f32, n: usize| {
            let v = mn(mx(v, 0.), (n - 1) as f32);
            let i = (v as usize).min(n - 2);
            (i, v - i as f32)
        };
        let ((i, a), (j, b)) = (split(x / GROUND_STEP + 0.5 * W as f32, W), split(y / GROUND_STEP, H));
        let row = |j: usize| lerp(self.ground[j * W + i][0], self.ground[j * W + i + 1][0], a);
        lerp(row(j), row(j + 1), b)
    }

    fn shape(&mut self) {
        let broken: [_; STONE_LOGS] = core::array::from_fn(planes);
        self.rim = 0.;
        for (at, point) in self.shapes.iter_mut().enumerate() {
            let (which, at) = (at / SHAPE, at % SHAPE);
            let d = blown(at / (SIDE * SIDE), at % SIDE, at / SIDE % SIDE);
            let place = |d: Vec3| {
                if which >= STONE_LOGS {
                    return thrown(which - STONE_LOGS, d);
                }
                let [r, _] = rock(which, &broken[which], d);
                d.map(|x| x * r)
            };
            let u = unit(cross(if ab(d[1]) > 0.9 { [1., 0., 0.] } else { [0., 1., 0.] }, d));
            let v = cross(d, u);
            let near = |t: Vec3, by: f32| place(unit([0, 1, 2].map(|i| d[i] + t[i] * by)));
            const E: f32 = 0.025;
            let along = |t: Vec3| {
                let (a, b) = (near(t, E), near(t, -E));
                [0, 1, 2].map(|i| a[i] - b[i])
            };
            let (p, [nx, ny, nz]) = (place(d), unit(cross(along(u), along(v))));
            self.rim = mx(self.rim, sqr(dot(p, p)));
            // Above 1 it says what is not a rock: 2 for driftwood, and 4 for weed, whose hollows are dark.
            let open = match which {
                0..STONE_LOGS => rock(which, &broken[which], d)[1],
                10 => 4. + sat(1.6 * sqr(dot(p, p)) - 0.2),
                _ => 2.,
            };
            *point = [p[0], p[1], p[2], nx, ny, nz, open];
        }
    }

    /// Drop rocks on the slope, the largest first. Each comes to rest on what lies there already. Returns how many.
    fn heap(&mut self) -> usize {
        let mut dice = Dice(7);
        let mut n = 0;
        // How many are tried, from which size to which, how far to the sides, and how close to one of their kind.
        for (tries, small, large, wide, apart) in [(1500, 0.8, 1.55, 80., 0.72), (6000, 0.38, 0.75, 70., 0.72), (14_000, 0.12, 0.34, 24., 0.6)] {
            let kind = n;
            for _ in 0..tries {
                // More of the large than of the largest.
                let t = dice.from(0., 1.);
                let r = lerp(small, large, t * t);
                // Most of them where the window looks.
                let t = dice.from(-1., 1.);
                let x = wide * t * (0.35 + 0.65 * ab(t));
                let y = coast(x) + dice.from(-0.9, 11.);
                let [high, rocky, ..] = self.ground[cell(x, y)];
                let far = sqr(x * x + (y - EYE[1]) * (y - EYE[1]) + 16.);
                if n == STONES || rocky < dice.from(0.35, 0.9) || high < SEA_LEVEL - 2.6 - r || r < 0.007 * far {
                    continue;
                }
                if self.stones[kind..n].iter().any(|s| {
                    let (dx, dy, gap) = (s[0] - x, -s[2] - y, apart * (r + s[3]));
                    dx * dx + dy * dy < gap * gap
                }) {
                    continue;
                }
                let middle = self.pile[cell(x, y)];
                let mut around = 0.;
                for k in 0..8 {
                    let turn = 0.25 * PI * k as f32;
                    around += self.pile[cell(x + 0.7 * r * cs(turn), y + 0.7 * r * sn(turn))] / 8.;
                }
                // Nothing stays on top of another, only in a gap or on the ground.
                if middle > high + 0.05 && (middle > around - 0.1 * r || middle > high + 0.55) {
                    continue;
                }
                let z = mn(middle, around) + r * dice.from(0.1, 0.3);
                // The way to the pier stays clear, and its deck.
                if under_pier(x, y, 0.8 * r) && z + 0.8 * r > PIER_DECK - 0.45 {
                    continue;
                }
                // Turned any way, then tilted with the slope.
                let (turn, lean, way) = (dice.from(0., PI), dice.from(0., 0.3), dice.from(0., 2. * PI));
                let (qy, qw) = (sn(turn), cs(turn));
                let (ax, az) = (lean * cs(way) + 0.15, lean * sn(way));
                let q = [ax * qw - az * qy, qy, az * qw + ax * qy, qw];
                let k = 1. / sqr(q.iter().map(|x| x * x).sum());
                self.stones[n] = [x, z, -y, r, q[0] * k, q[1] * k, q[2] * k, q[3] * k];
                self.kinds[n] = (hash(n as u32) as usize % STONE_LOGS) as u8;
                n += 1;
                let reach = (r / GROUND_STEP) as i32 + 1;
                for (i, j) in (-reach..=reach).flat_map(|j| (-reach..=reach).map(move |i| (i, j))) {
                    let (dx, dy) = (i as f32 * GROUND_STEP, j as f32 * GROUND_STEP);
                    let left = 0.8 - (dx * dx + dy * dy) / (r * r);
                    if left > 0. {
                        let top = &mut self.pile[cell(x + dx, y + dy)];
                        *top = mx(*top, z + 0.68 * r * sqr(left));
                    }
                }
            }
        }
        n
    }

    /// Throw driftwood and weed between the rocks, where the highest waves leave them. `n`: how many rocks there are. Returns how many things.
    fn strew(&mut self, mut n: usize) -> usize {
        let mut dice = Dice(23);
        for (tries, shape, small, large, low, top) in [(900, 8, 0.7, 1.4, 2.3, 6.4), (1500, 9, 0.35, 0.9, 2., 6.4), (4000, 10, 0.18, 0.55, 1.2, 5.7)] {
            let kind = n;
            for _ in 0..tries {
                let (r, t, turn) = (dice.from(small, large), dice.from(-1., 1.), dice.from(0., 2. * PI));
                let x = 34. * t * (0.35 + 0.65 * ab(t));
                let y = coast(x) + dice.from(0., 9.);
                // Most logs lie along the shore, as the waves leave them.
                let turn = if shape == 10 { turn } else { 0.3 * turn - 0.3 * PI };
                let (dx, dy) = (cs(turn), sn(turn));
                let at = |t: f32| self.pile[cell(x + t * r * dx, y + t * r * dy)];
                let over = at(0.) - SEA_LEVEL;
                let near = |s: &[f32; 8], by: f32| (s[0] - x) * (s[0] - x) + (s[2] + y) * (s[2] + y) < by * by;
                if n == STONES || over < low || over > top || self.ground[cell(x, y)][1] < 0.6 || under_pier(x, y, 0.4) || self.stones[kind..n].iter().any(|s| near(s, 1.3 * (r + s[3]))) {
                    continue;
                }
                // It rests on what is highest below it, and leans from one end to the other.
                let (a, b) = (at(-0.7), at(0.7));
                let lean = (b - a) / 1.4;
                let lift = (-4..5).map(|i| i as f32 / 5.).fold(-1e9, |lift, t| mx(lift, at(t) - 0.5 * (a + b) - lean * t));
                if ab(lean) > 0.45 * r || lift > 0.3 * r {
                    continue;
                }
                let z = 0.5 * (a + b) + if shape == 10 { 0.4 * lift + 0.04 * r } else { lift + 0.05 * r };
                let d = unit([dx, lean / r, -dy]);
                // The turn from the shape's X to there.
                let q = unit4([0., -d[2], d[1], 1. + d[0]]);
                self.stones[n] = [x, z, -y, r, q[0], q[1], q[2], q[3]];
                self.kinds[n] = shape;
                n += 1;
            }
        }
        n
    }

    /// Put the first `n` rocks in the order of their lists.
    fn sort(&mut self, n: usize) {
        for (i, s) in self.stones[..n].iter().enumerate() {
            let d = [s[0] - EYE[0], -s[2] - EYE[1], s[1] - EYE[2]];
            let size = s[3] / sqr(dot(d, d));
            let detail = [0.15, 0.075, 0.04].iter().filter(|&&least| size < least).count();
            self.lists[i] = (detail * STONE_SHAPES) as u8 + self.kinds[i];
            self.counts[self.lists[i] as usize] += 1.;
        }
        for i in 1..n {
            let mut k = i;
            while k > 0 && self.lists[k - 1] > self.lists[k] {
                self.lists.swap(k - 1, k);
                self.stones.swap(k - 1, k);
                k -= 1;
            }
        }
    }

    /// Find the rocks that never show. Over ground that is one height for each place, whoever sees a point sees it from any
    /// higher place too. So eyes along the window, as close to it as the player gets, see all that others see.
    fn hide(&mut self, n: usize) {
        const EYES: usize = 13;
        // Room for the gaps between rocks, which are finer than the grid.
        const SLACK: f32 = 0.12;
        for i in 0..n {
            let [x, high, z, r, ..] = self.stones[i];
            let shows = |eye: usize, side: f32| {
                let from = 1.65 * (2. * eye as f32 / (EYES - 1) as f32 - 1.);
                let [dx, dy] = [x - from, -z - EYE[1]];
                let far = sqr(dx * dx + dy * dy);
                // Its top, and its left and right shoulder.
                let [tx, ty] = [x - side * r * dy / far, -z + side * r * dx / far];
                let top = high + r * self.rim * (1. - 0.4 * side * side);
                let (step, end) = (GROUND_STEP / far, 1. - 1.3 * r / far);
                let mut t = 0.8 / far;
                while t < end {
                    let at = cell(lerp(from, tx, t), lerp(EYE[1], ty, t));
                    if self.pile[at] - SLACK > lerp(1.65, top, t) {
                        return false;
                    }
                    t += step;
                }
                true
            };
            self.hidden[i] = !(0..3 * EYES).any(|k| shows(k / 3, (k % 3) as f32 - 1.));
        }
    }

    /// Grass on the bank where no rock lies: dense close to the window, and in fewer and larger tufts further off.
    fn grow(&mut self) {
        let mut dice = Dice(11);
        let mut from = 0;
        for (list, step, near, far) in [(0, 0.13, 0., 13.), (1, 0.3, 13., 62.)] {
            let mut n = from;
            let across = (2. * far / step) as usize;
            for at in 0..across * (30. / step) as usize {
                let (i, j) = (at % across, at / across);
                let x = (i as f32 + dice.from(0., 1.)) * step - far;
                let y = 2.85 + (j as f32 + dice.from(0., 1.)) * step;
                let at = cell(x, y);
                let [_, rocky, right, near_] = self.ground[at];
                let bare = rocky > dice.from(0.05, 0.75) || self.pile[at] > self.ground[at][0] + 0.05 || under_pier(x, y, 0.05);
                if ab(x) < near || bare || n == TUFTS {
                    continue;
                }
                let lush = noise(x * 0.55, y * 0.55, 21);
                let tall = (0.15 + 0.2 * lush + dice.from(0., 0.1)) * (1. - 0.4 * rocky);
                let dry = sat(noise(x * 0.4 + 9., y * 0.4, 22) * 0.9 - 0.15 + 0.5 * rocky + dice.from(-0.15, 0.15));
                self.tufts[n] = [x, ground(x, y)[0], -y, dice.from(0., 1.), right, near_, tall, dry];
                n += 1;
            }
            // In no order, so that any first part of a list is the same grass, only thinner.
            for i in (from + 1..n).rev() {
                self.tufts.swap(i, from + dice.from(0., (i - from + 1) as f32) as usize);
            }
            self.counts[LISTS + list] = (n - from) as f32;
            from = n;
        }
    }
}
