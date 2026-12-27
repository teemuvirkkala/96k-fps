//! The curtains as cloth: each a grid of points that hangs from rings on the rod. The rings
//! slide with friction, and between two of them the cloth lies in one fold, as deep as its
//! length and the gap allow. Below, gravity pulls on every point, and the lengths between the
//! points hold (position-based dynamics). A hand or the player's body moves the cloth, and what
//! it pulls on moves the rings. Along the rod the points of a row never change places, so
//! the cloth cannot pass through itself.
use super::clock::DT;
use super::math::*;
use super::scene::*;

/// Points of a fold along the rod, and of a curtain along and down.
const FOLD: usize = 8;
pub(super) const COLS: usize = FOLDS * FOLD + 1;
pub(super) const ROWS: usize = 25;
/// Metres between two rows.
const DROP: f32 = (HEAD - HEM) / (ROWS - 1) as f32;
/// Steps in a tick, one's seconds, and how often one goes over the lengths.
const STEPS: usize = 2;
const STEP: f32 = DT / STEPS as f32;
const ROUNDS: usize = 3;
const GRAVITY: f32 = 9.8;
/// How much of its speed the cloth loses to the air in a second, and a ring on the rod.
const AIR: f32 = 3.;
const RUB: f32 = 8.;
/// What slows a sliding ring in m/s², and so holds a resting one against the weight below it.
const GRIP: f32 = 60.;
/// Which way each curtain goes from the wall.
const AWAY: [f32; 2] = [1., -1.];
/// The nearest that two rings get.
const TIGHT: f32 = 0.042;
/// How much of a fold's length the gap between its rings takes at most: the head is sewn into
/// pleats, which are never quite flat.
const WIDEST: f32 = 0.86;
/// The nearest that two points of a row get along the rod.
const APART: f32 = 0.0025;
/// How far behind their plane the window's board is, and in front of it the cloth may be.
const BACK: f32 = 0.055;
const FRONT: f32 = 0.7;
/// The player's body, for the cloth.
const BODY: f32 = 0.3;
const TALL: f32 = 1.75;
/// How much cloth a hand takes, and how fast it moves at most.
const FIST: f32 = 0.11;
const SWIFT: f32 = 3.5;
/// How far held cloth leans before it takes its rings along, for each metre that it hangs below them.
const LEAN: f32 = 0.03;
/// How far cloth that is taut stays behind the hand before it slips through it.
const SLIP: f32 = 0.12;
/// Cloth that is slower than this many metres a second for so many ticks is at rest.
const SLOW: f32 = 0.012;
const REST: u32 = 60;

pub(super) type Grid = [[Vec3; COLS]; ROWS];

pub(super) struct Curtain {
    /// Where each point is, was a step ago and was a tick ago, from the head down.
    pub(super) at: Grid,
    was: Grid,
    pub(super) before: Grid,
    /// The rings along the rod, now and a step ago.
    rings: [f32; FOLDS + 1],
    slid: [f32; FOLDS + 1],
    /// The cloth's length between a point and the one before it in its row.
    long: [[f32; COLS]; ROWS],
    /// Ticks since it last moved.
    still: u32,
    /// The column in the middle of what a hand holds. What lies beside it gives way.
    held: Option<usize>,
}

/// What a hand holds: the points of a curtain near where it took it, each with its place
/// around the hand and how firmly it is held.
pub(super) struct Hand {
    pub(super) which: usize,
    pub(super) at: Vec3,
    /// Where the hand wants to be.
    pub(super) to: Vec3,
    held: [[f32; COLS]; ROWS],
    place: Grid,
}

impl Hand {

    pub(super) const NEW: Hand = Hand { which: 0, at: [0.; 3], to: [0.; 3], held: [[0.; COLS]; ROWS], place: [[[0.; 3]; COLS]; ROWS] };

    pub(super) fn take(&mut self, which: usize, cloth: &Curtain, at: Vec3) {
        (self.which, self.to) = (which, at);
        self.close(cloth, at);
    }

    /// Close the fist around the cloth at `at`.
    fn close(&mut self, cloth: &Curtain, at: Vec3) {
        self.at = at;
        for r in 0..ROWS {
            for c in 0..COLS {
                let d = along(cloth.at[r][c], at, -1.);
                let near = 1. - sqr(dot(d, d)) / FIST;
                self.held[r][c] = if r > 0 { sat(near * 3.) } else { 0. };
                // A fist gathers what it takes.
                self.place[r][c] = d.map(|x| x * 0.6);
            }
        }
    }

    /// The column in the middle of what it holds.
    fn middle(&self) -> usize {
        let (mut sum, mut share) = (0., 1e-3);
        for (c, held) in self.held.iter().flat_map(|row| row.iter().enumerate()) {
            sum += c as f32 * held;
            share += held;
        }
        (sum / share) as usize
    }

    /// Take the cloth that is at the hand now if what it held is taut and stays behind on the way to
    /// the middle. The other way it only gathers.
    fn slip(&mut self, cloth: &Curtain) {
        let (mut lag, mut share, mut nearest) = ([0.; 3], 1e-3, (FIST * FIST, false));
        for r in 1..ROWS {
            for c in 0..COLS {
                let to = along(self.at, cloth.at[r][c], -1.);
                let near = dot(to, to);
                if near < nearest.0 {
                    nearest = (near, true);
                }
                lag = along(lag, along(to, self.place[r][c], 1.), self.held[r][c]);
                share += self.held[r][c];
            }
        }
        if nearest.1 && lag[0] * AWAY[self.which] > SLIP * share {
            self.close(cloth, self.at);
        }
    }
}

/// The length of cloth in a fold: no two are alike.
fn fold(which: usize, k: usize) -> f32 {
    CLOTH_WIDE / FOLDS as f32 * (1. + 0.13 * sn(k as f32 * 2.4 + 1.3 + which as f32 * 2.))
}

/// The rings on either side of column `c`, and how much of it each one carries.
fn gap(c: usize) -> [(usize, f32); 2] {
    let k = (c / FOLD).min(FOLDS - 1);
    let t = (c - k * FOLD) as f32 / FOLD as f32;
    [(k, 1. - t), (k + 1, t)]
}

/// Move `x` by what it slid in the last step, less what the rod takes of it.
fn slide(x: f32, was: f32) -> f32 {
    let v = (x - was) * (1. - RUB * STEP);
    let grip = GRIP * STEP * STEP;
    if ab(v) <= grip { x } else { x + v - if v > 0. { grip } else { -grip } }
}

impl Curtain {
    pub(super) const NEW: Curtain = Curtain {
        at: [[[0.; 3]; COLS]; ROWS],
        was: [[[0.; 3]; COLS]; ROWS],
        before: [[[0.; 3]; COLS]; ROWS],
        rings: [0.; FOLDS + 1],
        slid: [0.; FOLDS + 1],
        long: [[0.; COLS]; ROWS],
        still: 0,
        held: None,
    };

    pub(super) fn hang(&mut self, which: usize) {
        let [x0, x1] = DRAWN[which];
        for (k, x) in self.rings.iter_mut().enumerate() {
            *x = lerp(x0, x1, k as f32 / FOLDS as f32);
        }
        self.slid = self.rings;
        self.still = 0;
        for r in 0..ROWS {
            let low = r as f32 / (ROWS - 1) as f32;
            for c in 1..COLS {
                let u = c as f32 / (COLS - 1) as f32;
                // Sewn together at the head, wider and less even below.
                let uneven = 0.12 * sn(u * 31. + 3. * low + 2. * which as f32) + 0.08 * sn(u * 57. - 5. * low);
                self.long[r][c] = fold(which, (c - 1) / FOLD) / FOLD as f32 * (1. + low * (0.1 + uneven));
            }
        }
        self.lay(which);
        for r in 1..ROWS {
            self.at[r] = self.at[0];
            for p in &mut self.at[r] {
                p[2] -= r as f32 * DROP;
            }
        }
        (self.was, self.before) = (self.at, self.at);
    }

    pub(super) fn wake(&mut self) {
        self.still = 0;
    }
    pub(super) fn resting(&self) -> bool {
        self.still > REST
    }

    /// Lay the head between the rings, a fold in each gap.
    fn lay(&mut self, which: usize) {
        for c in 0..COLS {
            let [(k, _), (_, t)] = gap(c);
            let gap = self.rings[k + 1] - self.rings[k];
            let long = fold(which, k);
            // Up a quarter of the way, down for half of it and up again: a triangle's sides.
            let deep = sqr(mx(long * long - gap * gap, 0.)) * 0.25;
            let side = 1. - ab(ab(4. * t - 2.) - 1.);
            self.at[0][c] = [self.rings[k] + gap * t, HANG + if t < 0.5 { deep } else { -deep } * side, HEAD];
        }
    }

    /// Keep every ring in its gap, from the one at the wall on. That one never moves.
    fn string(&mut self, which: usize) {
        let away = AWAY[which];
        if let Some(c) = self.held {
            // The rings that the hand pushes, or pulls by taut cloth, from it to either end: none
            // stops before it is pressed against those at the wall or in the middle.
            let k = (c + FOLD / 2) / FOLD;
            let [low, high] = [[DRAWN[0][0], -SEAM], [SEAM, DRAWN[1][1]]][which];
            for i in (0..k).rev() {
                let taut = self.rings[i + 1] - fold(which, i) * WIDEST;
                self.rings[i] = mx(mx(mn(self.rings[i], self.rings[i + 1] - TIGHT), taut), low + i as f32 * TIGHT);
            }
            for i in k + 1..FOLDS + 1 {
                let taut = self.rings[i - 1] + fold(which, i - 1) * WIDEST;
                self.rings[i] = mn(mn(mx(self.rings[i], self.rings[i - 1] + TIGHT), taut), high - (FOLDS - i) as f32 * TIGHT);
            }
        }
        // Also under a hand's pull: let go off the wall, it would throw the others back.
        self.rings[which * FOLDS] = DRAWN[which][which];
        for _ in 0..4 {
            for i in 0..FOLDS {
                // Pairs from the wall to the middle: `a` is nearer to the wall.
                let (k, a, b) = if which == 0 { (i, i, i + 1) } else { (FOLDS - 1 - i, FOLDS - i, FOLDS - 1 - i) };
                let gap = (self.rings[b] - self.rings[a]) * away;
                let off = gap - mx(TIGHT, mn(gap, fold(which, k) * WIDEST));
                if i == 0 {
                    self.rings[b] -= off * away;
                } else {
                    self.rings[a] += 0.5 * off * away;
                    self.rings[b] -= 0.5 * off * away;
                }
            }
        }
        // Whatever is left goes to the far side, and nothing gets past the middle.
        for i in 0..FOLDS {
            let (k, a, b) = if which == 0 { (i, i, i + 1) } else { (FOLDS - 1 - i, FOLDS - i, FOLDS - 1 - i) };
            let gap = mx(TIGHT, mn((self.rings[b] - self.rings[a]) * away, fold(which, k) * WIDEST));
            let most = -SEAM - (FOLDS - 1 - i) as f32 * TIGHT;
            self.rings[b] = mn((self.rings[a] + gap * away) * away, most) * away;
        }
    }

    /// One tick, with what the hand holds of it and the player's feet. Returns whether
    /// anything moved.
    pub(super) fn tick(&mut self, which: usize, hand: Option<&mut Hand>, body: Vec3) -> bool {
        self.before = self.at;
        let near = body[1] + BODY > HANG - BACK && body[0] + BODY > self.rings[0] && body[0] - BODY < self.rings[FOLDS];
        if hand.is_none() && self.resting() && !near {
            return false;
        }
        let mut hand = hand;
        self.held = hand.as_ref().map(|hand| hand.middle());
        for _ in 0..STEPS {
            self.step(which, hand.as_deref_mut(), body);
        }
        let mut most = 0f32;
        for (a, b) in self.at.iter().flatten().zip(self.before.iter().flatten()) {
            let d = along(*a, *b, -1.);
            most = mx(most, dot(d, d));
        }
        self.still = if most > SLOW * SLOW * DT * DT { 0 } else { self.still + 1 };
        most > 0.
    }

    fn step(&mut self, which: usize, hand: Option<&mut Hand>, body: Vec3) {
        for (x, was) in self.rings.iter_mut().zip(&mut self.slid) {
            let next = slide(*x, *was);
            (*was, *x) = (*x, next);
        }
        for (row, was) in self.at.iter_mut().zip(&mut self.was).skip(1) {
            for (p, was) in row.iter_mut().zip(was) {
                let v = along(*p, *was, -1.);
                *was = *p;
                *p = along(*p, v, 1. - AIR * STEP);
                p[2] -= GRAVITY * STEP * STEP;
            }
        }
        if let Some(hand) = hand {
            self.lead(hand);
            hand.slip(self);
            let to = along(hand.to, hand.at, -1.);
            let far = sqr(dot(to, to));
            hand.at = along(hand.at, to, mn(1., SWIFT * STEP / mx(far, 1e-6)));
            for r in 1..ROWS {
                for c in 0..COLS {
                    let to = along(along(hand.at, hand.place[r][c], 1.), self.at[r][c], -1.);
                    self.at[r][c] = along(self.at[r][c], to, 0.5 * hand.held[r][c]);
                }
            }
        }
        for _ in 0..ROUNDS {
            self.round(which);
        }
        self.keep(which, body);
    }

    /// Slide the rings above what the hand holds and pushes until the cloth between leans no more than
    /// it can.
    fn lead(&mut self, hand: &Hand) {
        let (mut sum, mut share) = ([0f32; FOLDS + 1], [1e-3; FOLDS + 1]);
        for r in 1..ROWS {
            for c in 0..COLS {
                let lean = self.at[r][c][0] - self.at[0][c][0];
                let most = LEAN * r as f32 * DROP;
                let over = lean - mx(-most, mn(lean, most));
                let firm = hand.held[r][c] + 0.03;
                for (k, part) in gap(c) {
                    sum[k] += over * firm * part;
                    share[k] += firm * part;
                }
            }
        }
        for k in 0..FOLDS + 1 {
            self.rings[k] += 0.2 * sum[k] / share[k];
        }
    }

    /// Go over all lengths once.
    fn round(&mut self, which: usize) {
        self.string(which);
        self.lay(which);
        let mut tug = [[0f32; 2]; FOLDS + 1];
        for r in 1..ROWS {
            let (above, below) = self.at.split_at_mut(r);
            let (up, row) = (&mut above[r - 1], &mut below[0]);
            for c in 0..COLS {
                let d = along(row[c], up[c], -1.);
                let far = mx(sqr(dot(d, d)), 1e-5);
                // Cloth holds when pulled and hardly when pushed.
                let off = (far - DROP) / far * if far > DROP { 1. } else { 0.15 };
                if r > 1 {
                    row[c] = along(row[c], d, -0.5 * off);
                    up[c] = along(up[c], d, 0.5 * off);
                } else {
                    // The head goes with its rings, by each one's share.
                    row[c] = along(row[c], d, -0.7 * off);
                    for (k, share) in gap(c) {
                        tug[k][0] += share * d[0] * off;
                        tug[k][1] += share;
                    }
                }
            }
            for c in 1..COLS {
                let d = along(row[c], row[c - 1], -1.);
                let (far, long) = (mx(sqr(dot(d, d)), 1e-5), self.long[r][c]);
                let off = (far - long) / far * 0.5 * if far > long { 1. } else { 0.1 };
                row[c - 1] = along(row[c - 1], d, off);
                row[c] = along(row[c], d, -off);
                let short = 0.5 * mx(APART - (row[c][0] - row[c - 1][0]), 0.);
                row[c - 1][0] -= short;
                row[c][0] += short;
            }
        }
        for (x, [sum, share]) in self.rings.iter_mut().zip(tug) {
            *x += sum / share;
        }
    }

    /// What the cloth cannot do: hang lower than it is long, go through the board, the floor,
    /// the player or the other curtain, or have a row out of order.
    fn keep(&mut self, which: usize, body: Vec3) {
        self.string(which);
        self.lay(which);
        let head = self.at[0];
        for r in 1..ROWS {
            let most = r as f32 * DROP;
            let row = &mut self.at[r];
            for (p, top) in row.iter_mut().zip(&head) {
                let d = along(*p, *top, -1.);
                let far = dot(d, d);
                if far > most * most {
                    *p = along(*top, d, most / sqr(far));
                }
                let (x, y) = (p[0] - body[0], p[1] - body[1]);
                let near = x * x + y * y;
                if near < BODY * BODY && p[2] < TALL {
                    // Towards the window first, then aside.
                    p[1] = mn(body[1] + sqr(BODY * BODY - x * x), HANG + BACK);
                    let y = p[1] - body[1];
                    let aside = sqr(mx(BODY * BODY - y * y, 0.));
                    if ab(x) < aside {
                        p[0] = body[0] + if x < 0. { -aside } else { aside };
                    }
                }
                p[1] = mx(HANG - FRONT, mn(HANG + BACK, p[1]));
                p[2] = mx(p[2], 0.005);
            }
            if let Some(c) = self.held {
                for i in (0..c).rev() {
                    row[i][0] = mn(row[i][0], row[i + 1][0] - APART);
                }
                for i in c + 1..COLS {
                    row[i][0] = mx(row[i][0], row[i - 1][0] + APART);
                }
            }
            // From the wall to the middle, and back from there.
            if which == 0 {
                row[0][0] = mx(row[0][0], DRAWN[0][0] - 0.05);
                for c in 1..COLS {
                    row[c][0] = mx(row[c][0], row[c - 1][0] + APART);
                }
                for c in (0..COLS).rev() {
                    row[c][0] = mn(row[c][0], -SEAM * 0.3 - (COLS - 1 - c) as f32 * APART);
                }
            } else {
                row[COLS - 1][0] = mn(row[COLS - 1][0], DRAWN[1][1] + 0.05);
                for c in (1..COLS).rev() {
                    row[c - 1][0] = mn(row[c - 1][0], row[c][0] - APART);
                }
                for c in 0..COLS {
                    row[c][0] = mx(row[c][0], SEAM * 0.3 + c as f32 * APART);
                }
            }
        }
    }
}
