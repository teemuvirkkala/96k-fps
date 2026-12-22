//! Enemies (#273, ADR-0088). A crawler is one rigid body on the floor of its
//! room: a position, a heading, and the velocity of both. Tracks push it with
//! limited grip, and walls, crates, the player and bolts push it with impulses.
//! Its lean, lamp and cutter hang on springs that the body's own acceleration
//! drives. They are drawn and nothing else: shots and sight use the recipe's
//! boxes. Everything moves in whole ticks and starts as zeros.
use crate::*;
use entity::Enemy;

/// The most the tracks can accelerate or brake it, in m/s².
const GRIP: f32 = 16.;
/// The same for its turning, in rad/s², and the fastest it turns, in rad/s.
const SKID: f32 = 40.;
const TURN: f32 = 5.;
/// Its speed back to its post.
const PACE: f32 = 1.5;
/// The share of the speed that a collision gives back.
const BOUNCE: f32 = 0.25;
/// Friction of its sides along what it hits.
const SCRAPE: f32 = 0.4;
/// A bolt changes its speed by this times the root of the bolt's damage.
const PUSH: f32 = 0.32;
const GRAVITY: f32 = 9.8;

/// Places in `Body`. First come its position and heading (clockwise from
/// north, as the player's), then the drawn pose: nose up, right side up, the
/// lamp's and the cutter arm's angle up, the blade's turn and the height it
/// has sunk to.
const YAW: usize = 2;
const LEAN: usize = 3;
const ROLL: usize = 4;
const LAMP: usize = 5;
const ARM: usize = 6;
const BLADE: usize = 7;
const SINK: usize = 8;
type Body = [f32; 9];

#[derive(Clone, Copy, PartialEq, Debug)]
#[repr(u8)]
pub(super) enum Mode {
    Repair,
    /// Woken without a line to the player: looks where they were.
    Search,
    Warning,
    Charge,
    Recover,
    Dead,
}

/// Per mode: the angles of the lamp and the cutter arm, the blade's speed in
/// rad/s, the lamp's glow and how red it is.
const POSE: [[f32; 5]; 6] = [
    [-0.5, -0.45, 12., 0.5, 0.],
    [0., 0.2, 0., 0.5, 0.],
    [0.1, 0.8, 45., 0.25, 1.],
    [0., 0.1, 60., 1., 1.],
    [-0.6, -0.25, 0., 0.2, 0.],
    [-0.9, -0.6, 0., 0., 0.],
];

#[derive(Clone, Copy)]
pub(super) struct Crawler {
    pub(super) mode: Mode,
    pub(super) hp: u16,
    /// Ticks in this mode.
    wait: u32,
    /// Where it turns to, as a unit vector.
    aim: [f32; 2],
    /// Metres of the present charge.
    run: f32,
    /// Its velocity a tick ago: the change throws the parts about.
    last: [f32; 2],
    pub(super) at: Body,
    rate: Body,
    /// The body one tick ago. Frames draw between it and the present.
    was: Body,
}

fn dot(a: [f32; 2], b: [f32; 2]) -> f32 {
    a[0] * b[0] + a[1] * b[1]
}

/// `v` as a unit vector, and its length.
fn unit(v: [f32; 2]) -> ([f32; 2], f32) {
    let l = mx(sqr(dot(v, v)), 1e-4);
    ([v[0] / l, v[1] / l], l)
}

fn clamp(v: f32, limit: f32) -> f32 {
    mx(-limit, mn(limit, v))
}

/// The point of a box with half sizes `half` along `axes` that is farthest
/// along `n`. An axis nearly square to `n` counts by its middle, so a face
/// that meets a face does not turn it.
fn support(axes: &[[f32; 2]; 2], half: [f32; 2], n: [f32; 2]) -> [f32; 2] {
    let [a, b] = [0, 1].map(|k| half[k] * clamp(dot(axes[k], n) * 10., 1.));
    [0, 1].map(|k| axes[0][k] * a + axes[1][k] * b)
}

/// How far that box reaches along `n`.
fn extent(axes: &[[f32; 2]; 2], half: [f32; 2], n: [f32; 2]) -> f32 {
    half[0] * ab(dot(axes[0], n)) + half[1] * ab(dot(axes[1], n))
}

impl Crawler {
    pub(super) const NONE: Crawler =
        Crawler { mode: Mode::Repair, hp: 0, wait: 0, aim: [0.; 2], run: 0., last: [0.; 2], at: [0.; 9], rate: [0.; 9], was: [0.; 9] };

    pub(super) fn new(e: &Enemy) -> Crawler {
        let mut at = [0.; 9];
        at[..2].copy_from_slice(&e.at[..2]);
        at[YAW] = home(e);
        at[LAMP] = POSE[0][0];
        at[ARM] = POSE[0][1];
        Crawler { hp: e.recipe.hp, at, was: at, ..Crawler::NONE }
    }

    fn position(&self) -> [f32; 2] {
        [self.at[0], self.at[1]]
    }

    /// Right and ahead.
    fn axes(&self) -> [[f32; 2]; 2] {
        let (s, c) = (sn(self.at[YAW]), cs(self.at[YAW]));
        [[c, -s], [s, c]]
    }

    fn enter(&mut self, mode: Mode) {
        self.mode = mode;
        self.wait = 0;
        self.run = 0.;
    }

    fn face(&mut self, p: [f32; 2]) {
        self.aim = unit([p[0] - self.at[0], p[1] - self.at[1]]).0;
    }

    /// Whether it sees a player: in its room, with a clear line from the back
    /// of its sensor, which no wall it touches can cover, to the eye.
    fn sees(&self, e: &Enemy, world: &Collision, player: &Player) -> bool {
        let (r, p) = (&e.recipe, player.pos);
        let [_, f] = self.axes();
        let k = r.sensor_at[1] - r.sensor_size[1];
        let sensor = [self.at[0] + f[0] * k, self.at[1] + f[1] * k, e.at[2] + r.sensor_at[2] + r.sensor_size[2] / 2.];
        (0..3).all(|k| p[k] >= e.room[k] && p[k] < e.room[k + 3]) && world.clear(sensor, [p[0], p[1], p[2] + EYE_HEIGHT])
    }

    /// Change the velocity by the impulse `j` (over the mass) at `r` from its
    /// middle.
    fn push(&mut self, r: [f32; 2], j: [f32; 2], e: &Enemy) {
        let [w, l, _] = e.recipe.size;
        self.rate[0] += j[0];
        self.rate[1] += j[1];
        // Clockwise, like the heading. The box's mass is even.
        self.rate[YAW] += (r[1] * j[0] - r[0] * j[1]) * 12. / (w * w + l * l);
    }

    /// Meet a surface with normal `n` that the body is `depth` into at `r` from
    /// its middle. Returns how fast the two closed.
    fn bump(&mut self, n: [f32; 2], depth: f32, r: [f32; 2], e: &Enemy) -> f32 {
        self.at[0] += n[0] * depth;
        self.at[1] += n[1] * depth;
        let [w, l, _] = e.recipe.size;
        let spin = self.rate[YAW];
        let v = [self.rate[0] + spin * r[1], self.rate[1] - spin * r[0]];
        let closing = -dot(v, n);
        if closing <= 0. {
            return 0.;
        }
        // The body gives way by turning as well, the more the longer the arm.
        let give = |n: [f32; 2]| {
            let arm = r[1] * n[0] - r[0] * n[1];
            1. + arm * arm * 12. / (w * w + l * l)
        };
        let hit = (1. + BOUNCE) * closing / give(n);
        let along = [-n[1], n[0]];
        let slide = clamp(-dot(v, along) / give(along), SCRAPE * hit);
        self.push(r, [0, 1].map(|k| n[k] * hit + along[k] * slide), e);
        closing
    }

    /// One tick of the body: its tracks, its spin, and what it runs into.
    /// Returns whether something ahead stopped it, and whether it touches the
    /// player.
    fn drive(&mut self, speed: f32, e: &Enemy, world: &Collision, player: Option<&Player>) -> (bool, bool) {
        let axes = self.axes();
        let v = [self.rate[0], self.rate[1]];
        // The tracks pull the ground speed towards the belt's, along and across.
        let slip = [-dot(v, axes[0]), speed - dot(v, axes[1])];
        let k = mn(1., GRIP * DT / unit(slip).1);
        for j in 0..2 {
            self.rate[j] += (axes[0][j] * slip[0] + axes[1][j] * slip[1]) * k;
        }
        let steers = matches!(self.mode, Mode::Repair | Mode::Search | Mode::Warning);
        let (side, ahead) = (dot(self.aim, axes[0]), dot(self.aim, axes[1]));
        let turn = if !steers { 0. } else if ahead > 0. { clamp(side * 7., TURN) } else if side < 0. { -TURN } else { TURN };
        self.rate[YAW] += clamp(turn - self.rate[YAW], SKID * DT);
        for i in 0..3 {
            self.at[i] += self.rate[i] * DT;
        }

        let half = [e.recipe.size[0] / 2., e.recipe.size[1] / 2.];
        let (mut stopped, mut touched) = (false, false);
        // Whether a surface stands in its way, rather than along its side.
        let head_on = |n: [f32; 2], c: &Crawler| dot(n, c.axes()[1]) < -0.5;
        if let Some(p) = player.filter(|p| p.pos[2] < e.at[2] + e.recipe.size[2] && p.pos[2] + BODY_HEIGHT > e.at[2]) {
            let axes = self.axes();
            let d = [p.pos[0] - self.at[0], p.pos[1] - self.at[1]];
            let near = [0, 1].map(|k| clamp(dot(d, axes[k]), half[k]));
            let r = [0, 1].map(|k| axes[0][k] * near[0] + axes[1][k] * near[1]);
            let (n, gap) = unit([r[0] - d[0], r[1] - d[1]]);
            if gap < PLAYER_RADIUS {
                touched = true;
                self.bump(n, PLAYER_RADIUS - gap, r, e);
            }
        }
        for s in &world.solid[..world.nsolid] {
            if s[2] >= e.at[2] + e.recipe.size[2] || s[5] <= e.at[2] + 0.05 {
                continue;
            }
            let axes = self.axes();
            let b = [(s[3] - s[0]) / 2., (s[4] - s[1]) / 2.];
            let d = [self.at[0] - (s[0] + s[3]) / 2., self.at[1] - (s[1] + s[4]) / 2.];
            // The direction in which the two boxes overlap least.
            const WORLD: [[f32; 2]; 2] = [[1., 0.], [0., 1.]];
            let (mut depth, mut n, mut own) = (1e9, [0.; 2], false);
            for (i, a) in WORLD.into_iter().chain(axes).enumerate() {
                let o = extent(&WORLD, b, a) + extent(&axes, half, a) - ab(dot(d, a));
                if o < depth - 1e-4 {
                    let sign = if dot(d, a) < 0. { -1. } else { 1. };
                    (depth, n, own) = (o, a.map(|v| v * sign), i > 1);
                }
            }
            if depth <= 0. {
                continue;
            }
            // Where: its own corner on the box's face, or the box's on its own.
            let r = if own { let q = support(&WORLD, b, n); [q[0] - d[0], q[1] - d[1]] } else { support(&axes, half, n.map(|v| -v)) };
            stopped |= head_on(n, self);
            self.bump(n, depth, r, e);
        }
        // Last, so that nothing ever pushes it out of its room.
        for (n, wall) in [([1., 0.], e.room[0]), ([0., 1.], e.room[1]), ([-1., 0.], -e.room[3]), ([0., -1.], -e.room[4])] {
            let axes = self.axes();
            let depth = wall - dot(self.position(), n) + extent(&axes, half, n);
            if depth > 0. {
                stopped |= head_on(n, self);
                self.bump(n, depth, support(&axes, half, n.map(|v| -v)), e);
            }
        }
        (stopped, touched)
    }

    /// Swing the drawn parts: springs towards the mode's pose, thrown by the
    /// body's change of speed. A wreck drops on its belly.
    fn sway(&mut self) {
        let axes = self.axes();
        let kick = [self.rate[0] - self.last[0], self.rate[1] - self.last[1]];
        self.last = [self.rate[0], self.rate[1]];
        let (side, ahead) = (dot(kick, axes[0]), dot(kick, axes[1]));
        let [lamp, arm, blade, ..] = POSE[self.mode as usize];
        let dead = self.mode == Mode::Dead;
        // It cuts for two seconds, then looks for two.
        let working = self.mode != Mode::Repair || self.wait / 240 % 2 == 0;
        let saw = if self.mode == Mode::Repair && working { 0.1 * sn(self.wait as f32 * 0.05) } else { 0. };
        for (i, target, stiff, damp, throw) in [
            (LEAN, if dead { -0.05 } else { 0. }, 180., 8., 0.25 * ahead),
            (ROLL, if dead { 0.12 } else { 0. }, 180., 8., 0.25 * side),
            (LAMP, lamp, 120., 6., -0.5 * ahead),
            (ARM, arm + saw, 90., 7., -0.6 * ahead),
        ] {
            self.rate[i] += throw + (stiff * (target - self.at[i]) - damp * self.rate[i]) * DT;
        }
        self.rate[BLADE] += (if working { blade } else { 0. } - self.rate[BLADE]) * 3. * DT;
        if dead {
            self.rate[SINK] -= GRAVITY * DT;
        }
        for i in 3..9 {
            self.at[i] += self.rate[i] * DT;
        }
        if self.at[SINK] < -0.08 {
            self.at[SINK] = -0.08;
            self.rate[SINK] *= -0.3;
        }
    }

    /// One tick. Returns its CRAWLER_* events and whether it rams the player.
    pub(super) fn tick(&mut self, e: &Enemy, world: &Collision, player: &Player, alive: bool) -> (usize, bool) {
        let r = &e.recipe;
        self.was = self.at;
        self.wait += 1;
        let to_post = unit([e.at[0] - self.at[0], e.at[1] - self.at[1]]);
        let speed = match self.mode {
            Mode::Charge => r.speed,
            // Home first, then face the work.
            Mode::Repair if to_post.1 > 0.1 => {
                self.aim = to_post.0;
                if dot(self.aim, self.axes()[1]) > 0.9 { mn(PACE, 2. * to_post.1) } else { 0. }
            }
            Mode::Repair => {
                self.aim = [sn(home(e)), cs(home(e))];
                0.
            }
            _ => 0.,
        };
        let dead = self.mode == Mode::Dead;
        let (stopped, touched) = self.drive(speed, e, world, if dead { None } else { Some(player) });
        self.sway();
        if dead {
            return (0, false);
        }
        let seen = alive && self.sees(e, world, player);
        let mut event = 0;
        match self.mode {
            Mode::Charge => {
                self.run += r.speed * DT;
                if touched || stopped || self.run >= r.reach {
                    self.enter(Mode::Recover);
                    return (CRAWLER_STOPS, touched);
                }
            }
            Mode::Warning if !seen => self.enter(Mode::Search),
            Mode::Warning if self.wait == r.pulses * r.every => {
                // The tracks bite: a kick to full speed.
                let [_, ahead] = self.axes();
                let kick = r.speed - dot([self.rate[0], self.rate[1]], ahead);
                self.push([0.; 2], ahead.map(|v| v * kick), e);
                self.enter(Mode::Charge);
                event = CRAWLER_CHARGES;
            }
            Mode::Warning => {
                event = if self.wait % r.every == 0 { CRAWLER_WARNS } else { 0 };
                // The last pulse locks the heading.
                if self.wait <= (r.pulses - 1) * r.every {
                    self.face([player.pos[0], player.pos[1]]);
                }
            }
            Mode::Recover if self.wait < r.recover => {}
            _ if seen => {
                self.enter(Mode::Warning);
                self.face([player.pos[0], player.pos[1]]);
                event = CRAWLER_WARNS;
            }
            Mode::Recover => self.enter(Mode::Search),
            Mode::Search if self.wait >= r.forget => self.enter(Mode::Repair),
            _ => {}
        }
        (event, false)
    }

    /// Where the ray from `eye` along `dir` (gameplay) meets it within
    /// `start..end`, and whether on the sensor. It moves between ticks, so a
    /// bolt that starts inside it hits.
    fn meet(&self, e: &Enemy, eye: Vec3, dir: Vec3, start: f32, end: f32) -> Option<(f32, bool)> {
        let (axes, r) = (self.axes(), &e.recipe);
        let local = |v: [f32; 2], z: f32| [dot(v, axes[0]), dot(v, axes[1]), z];
        let o = local([eye[0] - self.at[0], eye[1] - self.at[1]], eye[2] - e.at[2]);
        let d = local([dir[0], dir[1]], dir[2]);
        let mut found = None;
        let mut end = end;
        for (at, size, head) in [(r.sensor_at, r.sensor_size, true), ([0.; 3], r.size, false)] {
            let (mut from, mut to) = (start, end);
            for k in 0..3 {
                // The recipe gives the middle of the base.
                let low = at[k] - if k < 2 { size[k] / 2. } else { 0. } - o[k];
                let v = if ab(d[k]) < 1e-6 { 1e-6 } else { d[k] };
                let (a, b) = (low / v, (low + size[k]) / v);
                from = mx(from, mn(a, b));
                to = mn(to, mx(a, b));
            }
            if from < to {
                end = from;
                found = Some((from, head));
            }
        }
        found
    }

    /// Take a bolt along the unit vector `dir` at gameplay `at`. Any bolt
    /// pushes and wakes it. Returns its events.
    pub(super) fn shot(&mut self, e: &Enemy, hit: &gameplay::Hit, head: bool, at: [f32; 2], dir: [f32; 2], player: &Player) -> usize {
        let push = PUSH * sqr(hit.damage as f32);
        self.push([at[0] - self.at[0], at[1] - self.at[1]], dir.map(|v| v * push), e);
        if self.mode == Mode::Repair {
            self.enter(Mode::Search);
            self.face([player.pos[0], player.pos[1]]);
        }
        let armor = if head { e.recipe.sensor_armor } else { e.recipe.armor };
        self.hp = (self.hp as u32).saturating_sub(hit.against(armor as u32, head)) as u16;
        if self.hp > 0 {
            return 0;
        }
        self.enter(Mode::Dead);
        CRAWLER_DIES
    }

    /// The parts' transforms, vertices and light, `part` of a tick after the
    /// last but one.
    fn draw(&self, e: &Enemy, part: f32, first: &[usize; PARTS_EACH + 1], out: &mut [[f32; 16]; PARTS_EACH]) {
        let mut p = [0.; 9];
        for i in 0..9 {
            p[i] = lerp(self.was[i], self.at[i], part);
        }
        const X: usize = 0;
        let body = turned(&turned(&turned(&UPRIGHT, [p[0], p[1], e.at[2] + p[SINK]], 1, -p[YAW]), [0.; 3], X, p[LEAN]), [0.; 3], 2, p[ROLL]);
        let arm = turned(&body, JOINTS[1], X, p[ARM]);
        let parts = [body, turned(&body, JOINTS[0], X, p[LAMP]), arm, turned(&arm, JOINTS[2], X, -p[BLADE])];
        let [.., glow, heat] = POSE[self.mode as usize];
        let every = e.recipe.every;
        let pulse = if self.mode == Mode::Warning { mx(0., 1. - (self.wait % every) as f32 / (every as f32 * 0.6)) } else { 0. };
        for (i, row) in out.iter_mut().enumerate() {
            row[..12].copy_from_slice(&parts[i]);
            row[12] = first[i] as f32;
            row[13] = (first[i + 1] - first[i]) as f32;
            row[14] = mx(glow, pulse);
            row[15] = heat;
        }
    }
}

/// Its heading at its post.
fn home(e: &Enemy) -> f32 {
    PI - e.turn as f32 * PI / 2.
}

// ---------------------------------------------------------------- the model
//
// Four rigid parts: the chassis, the lamp head, the cutter arm and its blade.

const PARTS_EACH: usize = 4;
/// Where the lamp head and the arm turn on the chassis, and the blade on the
/// arm: right, ahead and up of the part's own origin, in metres.
const JOINTS: [Vec3; 3] = [[0., 0.58, 0.55], [0.32, 0.26, 0.36], [0., 0.38, 0.]];

/// Columns x, y, z and the origin of a render-space transform.
type Transform = [f32; 12];
const UPRIGHT: Transform = [1., 0., 0., 0., 1., 0., 0., 0., 1., 0., 0., 0.];

/// `m` moved by the gameplay offset `at` and then turned by `angle` about its
/// own render axis: about X it lifts what lies ahead.
fn turned(m: &Transform, at: Vec3, axis: usize, angle: f32) -> Transform {
    let (s, c) = (sn(angle), cs(angle));
    let (i, j) = ((axis + 1) % 3 * 3, (axis + 2) % 3 * 3);
    let at = to_render(at);
    let mut out = *m;
    for k in 0..3 {
        out[i + k] = m[i + k] * c + m[j + k] * s;
        out[j + k] = m[j + k] * c - m[i + k] * s;
        out[9 + k] += at[0] * m[k] + at[1] * m[3 + k] + at[2] * m[6 + k];
    }
    out
}

/// A block between two level rectangles, in centimetres right, ahead and up:
/// part and its twin on the left (+8), layer, then x0, x1, y0, y1, z of the
/// bottom and of the top.
type Hull = [i8; 12];
const TWIN: i8 = 8;
const HULLS: [Hull; 14] = [
    // Tracks, wide in the middle of their height.
    [TWIN, 3, 25, 38, -52, 50, 0, 25, 38, -68, 66, 15],
    [TWIN, 3, 25, 38, -68, 66, 15, 25, 38, -58, 52, 30],
    // Guards over them, the hull with its sloped nose, and its lid.
    [TWIN, 5, 23, 40, -62, 40, 31, 24, 39, -60, 34, 36],
    [0, 2, -25, 25, -62, 56, 10, -25, 25, -62, 62, 24],
    [0, 5, -25, 25, -62, 62, 24, -21, 21, -56, 22, 44],
    [0, 2, -14, 14, -14, 18, 44, -11, 11, -12, 12, 50],
    // The neck, and the cheeks of the cable drum.
    [0, 2, -4, 4, 12, 20, 40, -4, 4, 48, 57, 52],
    [TWIN, 2, 17, 20, -52, -22, 40, 17, 20, -44, -30, 60],
    // The lamp head: housing, visor and the sensor's glass.
    [1, 5, -16, 16, -6, 11, -11, -14, 14, -4, 12, 11],
    [1, 2, -17, 17, -5, 19, 11, -15, 15, -4, 15, 13],
    [1, 14, -13, 13, 10, 14, -9, -13, 13, 11, 15, 9],
    [TWIN | 1, 2, 4, 6, 10, 16, -10, 4, 6, 11, 17, 10],
    // The cutter arm and the blade's guard.
    [2, 5, -4, 4, -6, 38, -4, -3, 3, -6, 36, 4],
    [2, 2, -6, 6, 24, 40, 3, -5, 5, 22, 48, 12],
];
/// Cylinders across: part (and twin), layer, x0, x1, the axis's y and z, radius.
const DRUMS: [[i8; 7]; 5] = [
    [0, 3, -17, 17, -37, 49, 9],
    [TWIN, 2, 38, 40, -46, 15, 12],
    [TWIN, 2, 38, 40, 0, 13, 11],
    [TWIN, 2, 38, 40, 44, 15, 12],
    [3, 2, -1, 1, 0, 0, 13],
];
/// Teeth, so that the blade is seen to turn.
const TEETH: i32 = 3;

const fn count() -> usize {
    let mut n = TEETH as usize * 36;
    let mut i = 0;
    while i < HULLS.len() {
        n += if HULLS[i][0] & TWIN != 0 { 72 } else { 36 };
        i += 1;
    }
    let drum = 6 * (structure::PIPE_SIDES + 2 * structure::PIPE_CAP) as usize;
    i = 0;
    while i < DRUMS.len() {
        n += if DRUMS[i][0] & TWIN != 0 { 2 * drum } else { drum };
        i += 1;
    }
    n
}
const _: () = assert!(count() == ENEMY_VERTICES, "ENEMY_VERTICES in src/layout.rs is not the model's vertex count");

pub(super) struct Enemies {
    pub(super) units: [Crawler; ENEMY_COUNT],
    /// The model that all of them share (PTR_ENEMY_MESH), and where each part
    /// starts in it.
    pub(super) mesh: [[f32; VERTEX_STRIDE]; ENEMY_VERTICES],
    first: [usize; PARTS_EACH + 1],
    /// Rows of transform, first vertex, vertices, glow and heat (PTR_ENEMIES).
    pub(super) parts: [[[f32; 16]; PARTS_EACH]; ENEMY_COUNT],
}

impl Enemies {
    pub(super) const NEW: Enemies = Enemies {
        units: [Crawler::NONE; ENEMY_COUNT],
        mesh: [[0.; VERTEX_STRIDE]; ENEMY_VERTICES],
        first: [0; PARTS_EACH + 1],
        parts: [[[0.; 16]; PARTS_EACH]; ENEMY_COUNT],
    };

    pub(super) fn spawn(&mut self) {
        for (u, e) in self.units.iter_mut().zip(&ENEMIES) {
            *u = Crawler::new(e);
        }
    }

    /// The nearest of them on the ray of view-projection `f`, as `intersect`:
    /// the depth, which one, and whether it hits the sensor.
    pub(super) fn meet(&self, f: &[f32], start: f32, end: f32) -> Option<(f32, usize, bool)> {
        let (eye, dir) = ray_of(f);
        let mut found: Option<(f32, usize, bool)> = None;
        for (i, u) in self.units.iter().enumerate() {
            let end = found.map_or(end, |f| f.0);
            // A wreck stops nothing.
            if u.hp > 0 && let Some((depth, head)) = u.meet(&ENEMIES[i], eye, dir, start, end) {
                found = Some((depth, i, head));
            }
        }
        found
    }

    pub(super) fn draw(&mut self, part: f32) {
        for (i, u) in self.units.iter().enumerate() {
            u.draw(&ENEMIES[i], part, &self.first, &mut self.parts[i]);
        }
    }
}

/// The eye and direction of a frame's ray, in gameplay axes.
pub(super) fn ray_of(f: &[f32]) -> (Vec3, Vec3) {
    let e = &f[FRAME_EYE_START..];
    ([e[0], -e[2], e[1]], [f[3], -f[11], f[7]])
}

impl State {
    /// Build the model in the level's buffer, before the level, and keep a copy.
    pub(super) fn model(&mut self) {
        use structure::Sink;
        self.mesh.nv = 0;
        for part in 0..PARTS_EACH {
            self.enemies.first[part] = self.mesh.nv;
            for h in &HULLS {
                let v = h.map(i32::from);
                for side in [1, -1] {
                    if v[0] & 7 != part as i32 || side < 0 && h[0] & TWIN == 0 {
                        continue;
                    }
                    let corner = |i: usize| {
                        let b = if i < 4 { &v[2..7] } else { &v[7..12] };
                        [side * b[(i + 1) / 2 % 2], b[2 + i / 2 % 2], b[4]]
                    };
                    for f in [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]] {
                        // A twin is a mirror image, so its corners run backwards.
                        let f = if side > 0 { f } else { [f[3], f[2], f[1], f[0]] };
                        Sink::quad(self, f.map(corner), h[1]);
                    }
                }
            }
            for d in &DRUMS {
                let [p, mat, x0, x1, y, z, r] = d.map(i32::from);
                for side in [1, -1] {
                    if p & 7 == part as i32 && (side > 0 || p & TWIN as i32 != 0) {
                        let (a, b) = if side > 0 { (x0, x1) } else { (-x1, -x0) };
                        self.pipe([a, y - r, z - r], [b, y + r, z + r], true, mat as i8, 2);
                    }
                }
            }
        }
        for i in 0..TEETH {
            let start = self.mesh.nv;
            self.cuboid(-0.015, 0.1, -0.035, 0.015, 0.155, 0.035, 2, 2, 2, 0);
            let m = turned(&UPRIGHT, [0.; 3], 0, i as f32 * 2. * PI / TEETH as f32);
            for v in &mut self.mesh.verts[start..self.mesh.nv] {
                for k in [0, 3] {
                    let p = [v[k], v[k + 1], v[k + 2]];
                    for j in 0..3 {
                        v[k + j] = p[0] * m[j] + p[1] * m[3 + j] + p[2] * m[6 + j];
                    }
                }
            }
        }
        self.enemies.first[PARTS_EACH] = self.mesh.nv;
        self.enemies.mesh.copy_from_slice(&self.mesh.verts[..self.mesh.nv]);
    }

    /// One tick of the enemies, after the player's.
    pub(super) fn prowl(&mut self) {
        for i in 0..ENEMY_COUNT {
            let u = &mut self.enemies.units[i];
            let (event, rams) = u.tick(&ENEMIES[i], &self.collision, &self.player, !self.health.dead());
            let at = u.position();
            self.report(ENEMY_EVENTS, event);
            if rams {
                self.hurt(ENEMIES[i].recipe.damage, at);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const E: &Enemy = &ENEMIES[0];

    // The level with its crawler, and the player at gameplay (x, y).
    fn hall(x: f32, y: f32) -> Box<State> {
        let mut s = State::fresh();
        s.enemies.spawn();
        s.rebuild();
        s.player.pos = [x, y, 0.];
        s
    }

    // Tick until `done`, and return the ticks.
    fn until(s: &mut State, what: &str, mut done: impl FnMut(&State) -> bool) -> u32 {
        for n in 0..2400 {
            if done(s) {
                return n;
            }
            s.prowl();
        }
        panic!("{what}: {:?} at {:?}", s.enemies.units[0].mode, s.enemies.units[0].at);
    }

    fn mode(s: &State) -> Mode {
        s.enemies.units[0].mode
    }

    // The four corners of its body.
    fn corners(c: &Crawler) -> [[f32; 2]; 4] {
        let axes = c.axes();
        [[1., 1.], [1., -1.], [-1., -1.], [-1., 1.]].map(|q| {
            [0, 1].map(|k| c.at[k] + axes[0][k] * q[0] * E.recipe.size[0] / 2. + axes[1][k] * q[1] * E.recipe.size[1] / 2.)
        })
    }

    // Nothing of it is in a wall, a crate or a doorway.
    fn check(s: &State, what: &str) {
        let c = &s.enemies.units[0];
        for p in corners(c) {
            let inside = (0..2).all(|k| p[k] > E.room[k] - 0.002 && p[k] < E.room[k + 3] + 0.002);
            assert!(inside, "{what}: {p:?} is outside the room {:?}", E.room);
            let depth = |b: &Solid| (0..2).fold(1e9, |d: f32, k| d.min(p[k] - b[k]).min(b[k + 3] - p[k]));
            for b in s.collision.solid[..s.collision.nsolid].iter().filter(|b| b[2] < 0.6 && b[5] > 0.05) {
                assert!(depth(b) < 0.01, "{what}: {p:?} is {} m inside {b:?}", depth(b));
            }
        }
        assert!(c.at.iter().chain(&c.rate).all(|v| v.is_finite()), "{what}");
    }

    #[test]
    fn it_works_at_its_post_until_it_sees_the_player() {
        let mut s = hall(0., 39.4);
        for _ in 0..1200 {
            s.prowl();
        }
        let c = &s.enemies.units[0];
        assert_eq!((c.mode, c.position()), (Mode::Repair, [E.at[0], E.at[1]]), "from the doorway it sees nobody");
        check(&s, "at its post");
        // Behind something tall it does not see them either.
        s.player.pos = [0., 41., 0.];
        let n = s.collision.nsolid;
        s.collision.solid[n] = [-2., 43., 0., 4., 44., 2.];
        s.collision.nsolid += 1;
        s.prowl();
        assert_eq!(mode(&s), Mode::Repair, "a tall crate hides the player");
        s.collision.nsolid = n;
        s.prowl();
        assert_eq!(mode(&s), Mode::Warning);
    }

    #[test]
    fn it_turns_to_the_player_from_any_side_before_it_charges() {
        for (x, y) in [(2.5, 43.), (-4., 41.), (0., 49.), (4., 50.5), (2.5, 51.), (4.5, 47.)] {
            let mut s = hall(x, y);
            until(&mut s, "a charge", |s| mode(s) == Mode::Charge);
            let c = &s.enemies.units[0];
            let to = unit([x - c.at[0], y - c.at[1]]).0;
            assert!(dot(c.axes()[1], to) > 0.999, "({x}, {y}): {:?} against {to:?}", c.axes()[1]);
        }
    }

    #[test]
    fn a_charge_ends_at_a_wall_or_a_crate_and_it_scrapes_to_a_stop() {
        // Sidestep once the heading is locked. A crate stands at (-3.2, 44.9).
        for (x, y, what) in [(2.5, 43., "south wall"), (-3.2, 42.8, "crate"), (4.4, 45., "corner"), (-4., 50., "west wall")] {
            let mut s = hall(x, y);
            until(&mut s, "a charge", |s| mode(s) == Mode::Charge);
            s.player.pos = [4., 41. + 9. * (y < 46.) as u8 as f32, 0.];
            let start = s.enemies.units[0].position();
            let mut fastest = 0f32;
            until(&mut s, what, |s| {
                check(s, what);
                fastest = fastest.max(sqr(s.enemies.units[0].rate[0].powi(2) + s.enemies.units[0].rate[1].powi(2)));
                mode(s) == Mode::Recover
            });
            assert!((fastest - 7.).abs() < 0.01, "{what}: {fastest} m/s");
            assert_eq!(s.health.shield(), 1., "{what}: it missed");
            for _ in 0..90 {
                s.prowl();
                check(&s, what);
            }
            let c = &s.enemies.units[0];
            assert!(ab(c.rate[0]) + ab(c.rate[1]) + ab(c.rate[YAW]) < 0.01, "{what}: it still moves, {:?}", c.rate);
            let run = unit([c.at[0] - start[0], c.at[1] - start[1]]).1;
            assert!(run < E.recipe.reach + 1.6, "{what}: {run} m");
        }
    }

    #[test]
    fn a_heavy_hit_on_its_flank_turns_a_charge_and_a_light_one_does_not() {
        let end = |damage: u32| {
            let mut s = hall(2.5, 41.);
            until(&mut s, "a charge", |s| mode(s) == Mode::Charge);
            for _ in 0..12 {
                s.prowl();
            }
            let hit = gameplay::Hit { damage, piercing: 0, head: damage };
            let at = s.enemies.units[0].position();
            s.enemies.units[0].shot(E, &hit, false, [at[0] - 0.4, at[1] - 0.6], [1., 0.], &s.player);
            assert_eq!(mode(&s), Mode::Charge);
            s.player.pos = [-4., 41., 0.];
            until(&mut s, "its end", |s| mode(s) == Mode::Recover);
            s.enemies.units[0].at[0] - 2.5
        };
        let [none, normal, longrail] = [0, 3, 10].map(end);
        assert!(ab(none) < 0.01, "{none}");
        assert!(normal > none && normal < 0.3, "{normal}");
        assert!(longrail > 2. * normal && longrail > 0.3, "{longrail}");
    }

    #[test]
    fn shots_meet_the_sensor_before_the_body_and_only_there() {
        let s = hall(2.5, 43.);
        let meet = |eye: Vec3, to: Vec3| {
            let d = [0, 1, 2].map(|k| to[k] - eye[k]);
            let l = sqr(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
            s.enemies.units[0].meet(E, eye, d.map(|v| v / l), 0., 60.)
        };
        // It faces south, so its sensor's face is at y = 49 - 0.75.
        let (depth, head) = meet([2.5, 43., 0.55], [2.5, 49., 0.55]).unwrap();
        assert!(head && (depth - 5.25).abs() < 1e-3, "{depth}");
        let (depth, head) = meet([2.5, 43., 0.2], [2.5, 49., 0.2]).unwrap();
        assert!(!head && (depth - 5.3).abs() < 1e-3, "{depth}");
        assert!(meet([2.7, 43., 0.55], [2.7, 49., 0.55]).is_some_and(|m| !m.1), "beside the sensor");
        assert!(meet([2.5, 51., 0.55], [2.5, 49., 0.55]).is_some_and(|m| !m.1), "from behind");
        assert!(meet([2.5, 43., 0.7], [2.5, 49., 0.7]).is_none(), "over it");
        assert!(meet([2.95, 43., 0.3], [2.95, 49., 0.3]).is_none(), "past it");
        // A bolt that it moved into still hits it.
        assert!(s.enemies.units[0].meet(E, [2.5, 48.9, 0.3], [0., 1., 0.], 0.05, 0.1).is_some());
    }

    #[test]
    fn each_shot_does_the_damage_of_the_table_in_273() {
        let s = hall(2.5, 43.);
        let [splitrail, longrail, launcher] = [0, 1, 2].map(|i| &gameplay::RULES[i]);
        for (name, hit, chassis, sensor, kills) in [
            ("Normal", splitrail.hit, 0, 3, 15),
            ("Longrail", longrail.hit, 10, 50, 1),
            ("High Power", splitrail.charged, 100, 100, 1),
            ("Launcher", launcher.hit, 200, 200, 1),
        ] {
            let shoot = |c: &mut Crawler, head| c.shot(E, &hit, head, [2.5, 48.3], [0., 1.], &s.player);
            for (head, damage) in [(false, chassis), (true, sensor)] {
                let mut c = Crawler { hp: 1000, ..s.enemies.units[0] };
                shoot(&mut c, head);
                assert_eq!(1000 - c.hp, damage, "{name}, sensor {head}");
            }
            let mut c = s.enemies.units[0];
            for n in 1..=kills {
                assert_eq!(shoot(&mut c, true) == CRAWLER_DIES, n == kills, "{name} {n}");
            }
        }
    }

    #[test]
    fn it_forgets_and_goes_back_to_its_post() {
        let mut s = hall(-2., 48.);
        until(&mut s, "a charge", |s| mode(s) == Mode::Recover);
        s.player.pos = [0., 33.5, 0.];
        assert!(until(&mut s, "to forget", |s| mode(s) == Mode::Repair) <= 180 + 360);
        until(&mut s, "home", |s| {
            check(s, "on its way");
            let c = &s.enemies.units[0];
            unit([c.at[0] - E.at[0], c.at[1] - E.at[1]]).1 < 0.15 && dot(c.axes()[1], [0., -1.]) > 0.999
        });
    }

    #[test]
    fn a_wreck_slides_drops_and_hurts_nobody() {
        let mut s = hall(2.5, 43.);
        until(&mut s, "a charge", |s| mode(s) == Mode::Charge);
        let all = gameplay::Hit { damage: 200, piercing: 3, head: 200 };
        assert_eq!(s.enemies.units[0].shot(E, &all, false, [2.5, 49.], [1., 0.], &s.player), CRAWLER_DIES);
        for _ in 0..600 {
            s.prowl();
            check(&s, "the wreck");
        }
        let c = &s.enemies.units[0];
        assert_eq!((c.mode, s.health.shield()), (Mode::Dead, 1.));
        assert!(c.at[1] < 48.2 && c.at[0] > 2.8 && ab(c.rate[1]) < 1e-3, "it slid on: {:?}", c.at);
        assert!(c.at[SINK] < -0.07 && c.at[LAMP] < -0.8, "it dropped: {:?}", c.at);
        assert!(s.enemies.meet(&[0.; FRAME_EYE_START + 3], 0., 60.).is_none());
    }

    #[test]
    fn nothing_pushes_it_out_of_its_room() {
        for i in 0..40 {
            let r = |k| rnd(i, k, 273);
            let mut s = hall(E.room[0] + 10. * r(0), E.room[1] + 12. * r(1));
            for n in 0..900 {
                // The player runs about and into it, and shoots.
                let a = 7. * rnd(i, 10 + n / 40, 273);
                let p = &mut s.player.pos;
                p[0] = mx(E.room[0] + 0.35, mn(E.room[3] - 0.35, p[0] + 0.056 * sn(a)));
                p[1] = mx(E.room[1] + 0.35, mn(E.room[4] - 0.35, p[1] + 0.056 * cs(a)));
                if n % 30 == 0 {
                    let hit = gameplay::Hit { damage: (r(n) * 200.) as u32, piercing: 0, head: 0 };
                    let at = s.enemies.units[0].position();
                    s.enemies.units[0].shot(E, &hit, false, [at[0] + r(n + 1) - 0.5, at[1] + r(n + 2) - 0.5], [sn(a), cs(a)], &s.player);
                }
                s.prowl();
                check(&s, &format!("run {i}, tick {n}"));
            }
        }
    }

    #[test]
    fn the_model_fills_the_recipes_box() {
        let mut s = hall(0., 0.);
        s.model();
        let (first, mesh) = (s.enemies.first, &s.enemies.mesh);
        assert_eq!(first[PARTS_EACH], ENEMY_VERTICES);
        let body = &mesh[..first[1]];
        for (k, low, high) in [(0, -0.4, 0.4), (1, 0., 0.6), (2, -0.7, 0.7)] {
            let (a, b) = body.iter().fold((9f32, -9f32), |(a, b), v| (a.min(v[k]), b.max(v[k])));
            assert!(a >= low - 0.01 && b <= high + 0.01, "axis {k}: {a}..{b}");
        }
        // Every face turns outward: normals agree with the winding.
        for t in mesh.chunks_exact(3) {
            let [u, v] = [1, 2].map(|i| [0, 1, 2].map(|k| t[i][k] - t[0][k]));
            let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
            assert!((0..3).map(|k| n[k] * t[0][3 + k]).sum::<f32>() > 0., "{t:?}");
        }
    }
}
