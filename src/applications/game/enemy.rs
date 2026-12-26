//! Enemies (#273, ADR-0090). A crawler is one rigid body on the floor of its
//! room: a position, a heading, and the velocity of both. Tracks push it with
//! limited grip, and walls, crates, the player and bolts push it with impulses.
//! Its lean, lamp and cutter hang on springs that the body's own acceleration
//! drives. They are drawn and nothing else: shots and sight use the recipe's
//! boxes. Everything moves in whole ticks and starts as zeros.
use crate::*;
use entity::{Enemy, Model, Pose, Shape, Walker, COPY, DRUM, HULL, MAX_PARTS, MESH, TWIN};
use walker::Walk;

#[path = "walker.rs"]
mod walker;

/// The first enemies are of the crawler's kind and the rest walkers
/// (src/applications/game/walker.rs).
const CRAWLERS: usize = ENEMY_COUNT - WALKERS.len();

/// The most its turning can change, in rad/s².
const SKID: f32 = 40.;
/// Its speed back to its post.
const PACE: f32 = 1.5;
const GRAVITY: f32 = 9.8;
/// Where a wreck comes to lie.
const BELLY: f32 = -0.08;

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
        // A walker's row leads nowhere or to a pose that nobody sees.
        if let Some(m) = MODELS.get(e.model) {
            [at[LAMP], at[ARM], ..] = m.poses[0];
        }
        Crawler { hp: e.recipe.hp, at, was: at, ..Crawler::NONE }
    }

    /// The lean, roll, lamp and arm that its springs pull towards.
    fn stance(&self, pose: &Pose) -> [f32; 4] {
        let [lean, roll] = if self.mode == Mode::Dead { [-0.05, 0.12] } else { [0.; 2] };
        [lean, roll, pose[0], pose[1]]
    }

    /// Put its parts where they come to rest in its mode.
    #[cfg(any(test, feature = "preview-api"))]
    pub(super) fn rest(&mut self, pose: &Pose) {
        let stance = self.stance(pose);
        self.at[LEAN..=ARM].copy_from_slice(&stance);
        if self.mode == Mode::Dead {
            self.at[SINK] = BELLY;
        }
        self.was = self.at;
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
        let hit = (1. + e.recipe.bounce) * closing / give(n);
        let along = [-n[1], n[0]];
        let slide = clamp(-dot(v, along) / give(along), e.recipe.scrape * hit);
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
        let k = mn(1., e.recipe.grip * DT / unit(slip).1);
        for j in 0..2 {
            self.rate[j] += (axes[0][j] * slip[0] + axes[1][j] * slip[1]) * k;
        }
        let steers = matches!(self.mode, Mode::Repair | Mode::Search | Mode::Warning);
        let (side, ahead) = (dot(self.aim, axes[0]), dot(self.aim, axes[1]));
        let turn = if !steers { 0. } else if ahead > 0. { clamp(side * 7., e.recipe.turn) } else if side < 0. { -e.recipe.turn } else { e.recipe.turn };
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

    /// Swing the drawn parts: springs towards `pose`, the mode's, thrown by the
    /// body's change of speed. A wreck drops on its belly.
    fn sway(&mut self, pose: &Pose) {
        let axes = self.axes();
        let kick = [self.rate[0] - self.last[0], self.rate[1] - self.last[1]];
        self.last = [self.rate[0], self.rate[1]];
        let (side, ahead) = (dot(kick, axes[0]), dot(kick, axes[1]));
        let [lean, roll, lamp, arm] = self.stance(pose);
        let dead = self.mode == Mode::Dead;
        // It cuts for two seconds, then looks for two.
        let working = self.mode != Mode::Repair || self.wait / 240 % 2 == 0;
        let saw = if self.mode == Mode::Repair && working { 0.1 * sn(self.wait as f32 * 0.05) } else { 0. };
        for (i, target, stiff, damp, throw) in [
            (LEAN, lean, 180., 8., 0.25 * ahead),
            (ROLL, roll, 180., 8., 0.25 * side),
            (LAMP, lamp, 120., 6., -0.5 * ahead),
            (ARM, arm + saw, 90., 7., -0.6 * ahead),
        ] {
            self.rate[i] += throw + (stiff * (target - self.at[i]) - damp * self.rate[i]) * DT;
        }
        self.rate[BLADE] += (if working { pose[2] } else { 0. } - self.rate[BLADE]) * 3. * DT;
        if dead {
            self.rate[SINK] -= GRAVITY * DT;
        }
        for i in 3..9 {
            self.at[i] += self.rate[i] * DT;
        }
        if self.at[SINK] < BELLY {
            self.at[SINK] = BELLY;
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
        self.sway(&MODELS[e.model].poses[self.mode as usize]);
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
        let push = e.recipe.push * sqr(hit.damage as f32);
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
    pub(super) fn draw(&self, e: &Enemy, model: &Model, part: f32, out: &mut [[f32; 16]]) {
        let mut p = [0.; 9];
        for i in 0..9 {
            p[i] = lerp(self.was[i], self.at[i], part);
        }
        const X: usize = 0;
        let body = turned(&turned(&turned(&UPRIGHT, [p[0], p[1], e.at[2] + p[SINK]], 1, -p[YAW]), [0.; 3], X, p[LEAN]), [0.; 3], 2, p[ROLL]);
        let [.., glow, heat] = model.poses[self.mode as usize];
        let every = e.recipe.every;
        let pulse = if self.mode == Mode::Warning { mx(0., 1. - (self.wait % every) as f32 / (every as f32 * 0.6)) } else { 0. };
        // The body and then the parts. A part is on an earlier one.
        let mut made = [body; MAX_PARTS + 1];
        let mut first = model.first;
        for (i, (row, j)) in out.iter_mut().zip(model.parts).enumerate() {
            let angle = match j.moves { 0 => 0., 1 => p[LAMP], 2 => p[ARM], _ => -p[BLADE] };
            made[i + 1] = turned(&made[j.on as usize], j.at.map(|cm| cm as f32 / 100.), X, angle);
            row[..12].copy_from_slice(&made[i + 1]);
            row[12..].copy_from_slice(&[first as f32, j.vertices as f32, mx(glow, pulse), heat]);
            first += j.vertices as usize;
        }
    }
}

/// Its heading at its post.
fn home(e: &Enemy) -> f32 {
    PI - e.turn as f32 * PI / 2.
}

// ---------------------------------------------------------------- the models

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

pub(super) struct Enemies {
    pub(super) units: [Crawler; ENEMY_COUNT],
    /// The models of every kind (PTR_PART_MESH): MODELS and then the walkers'.
    pub(super) mesh: [[f32; VERTEX_STRIDE]; PART_VERTICES],
    /// Rows of transform, first vertex, vertices, glow and heat (PTR_PARTS): the
    /// parts of each enemy in turn. After them view() puts the room of each part,
    /// by its number among the lists of lamps.
    pub(super) parts: [[f32; 16]; ENEMY_PARTS + ENEMY_PARTS.div_ceil(16)],
    walks: [Walk; WALKERS.len()],
}

impl Enemies {
    pub(super) const NEW: Enemies = Enemies {
        units: [Crawler::NONE; ENEMY_COUNT],
        mesh: [[0.; VERTEX_STRIDE]; PART_VERTICES],
        parts: [[0.; 16]; ENEMY_PARTS + ENEMY_PARTS.div_ceil(16)],
        walks: [Walk::NONE; WALKERS.len()],
    };

    pub(super) fn spawn(&mut self) {
        for (u, e) in self.units.iter_mut().zip(&ENEMIES) {
            *u = Crawler::new(e);
        }
        for (i, w) in self.walks.iter_mut().enumerate() {
            *w = Walk::new(&ENEMIES[CRAWLERS + i], &WALKER_KINDS[WALKERS[i].kind].1);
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
            let walker = if i < CRAWLERS { None } else { self.walks.get(i - CRAWLERS) };
            let e = walker.map_or(ENEMIES[i], |w| w.place(&ENEMIES[i]));
            if u.hp > 0 && let Some((depth, head)) = u.meet(&e, eye, dir, start, end) {
                found = Some((depth, i, head));
            }
        }
        found
    }

    pub(super) fn draw(&mut self, part: f32) {
        let mut row = 0;
        for i in 0..CRAWLERS {
            let model = &MODELS[ENEMIES[i].model];
            self.units[i].draw(&ENEMIES[i], model, part, &mut self.parts[row..]);
            row += model.parts.len();
        }
        for (i, w) in self.walks.iter().enumerate() {
            let kind = WALKERS[i].kind;
            let gait = &WALKER_KINDS[kind].1;
            // The models before its own.
            let first = WALKER_KINDS[..kind].iter().fold(WALKER_VERTEX, |n, k| n + entity::LIMBS[0] + k.1.count * (entity::LIMBS[1] + entity::LIMBS[2]));
            let end = row + 1 + 2 * gait.count;
            w.draw(&self.units[CRAWLERS + i], gait, part, first, &mut self.parts[row..end]);
            row = end;
        }
    }
}

/// The eye and direction of a frame's ray, in gameplay axes.
pub(super) fn ray_of(f: &[f32]) -> (Vec3, Vec3) {
    let e = &f[FRAME_EYE_START..];
    ([e[0], -e[2], e[1]], [f[3], -f[11], f[7]])
}

impl State {
    /// Build the models in the level's buffer, before the level, and keep a copy.
    pub(super) fn model(&mut self) {
        self.core.mesh.nv = 0;
        for m in &MODELS {
            self.shapes(m.shapes, &MESHES);
        }
        for (recipe, gait) in &WALKER_KINDS {
            self.walker_model(recipe, gait);
        }
        self.enemies.mesh.copy_from_slice(&self.core.mesh.verts[..self.core.mesh.nv]);
    }

    /// Build the rows of a model. `meshes` are the streams (src/mesh.rs) that MESH
    /// rows name.
    pub(super) fn shapes(&mut self, rows: &[Shape], meshes: &[&[i8]]) {
        // The page has no code for operators that no mesh in it uses.
        const OPS: u8 = if cfg!(any(test, feature = "preview-api")) { !0 } else { MESH_OPS };
        for row in rows {
            let [op, mat, lengths @ ..] = *row;
            let v = lengths.map(i32::from);
            let copies = op / COPY;
            for i in 0..copies {
                let start = self.core.mesh.nv;
                for side in [1, -1] {
                    if side < 0 && op & TWIN == 0 {
                        continue;
                    }
                    let [x0, x1, y0, y1, z0, .., z1] = v;
                    let (x0, x1) = if side > 0 { (x0, x1) } else { (-x1, -x0) };
                    match op % TWIN {
                        // A hull's row is a stream of one block.
                        o @ (HULL | MESH) if OPS != 0 => {
                            let mut hull = *row;
                            hull[0] = mesh::HULL;
                            let (stream, at) = if o == HULL { (&hull[..], [0; 3]) } else { (meshes[mat as usize], [v[0], v[1], v[2]]) };
                            mesh::build::<OPS>(stream, |c, mat| self.sculpted(c, at, mat, side));
                        }
                        HULL => self.hull(v, mat, side),
                        DRUM => structure::Sink::pipe(&mut self.core, [x0, y0, z0], [x1, y1, z1], true, mat, 2),
                        _ => {
                            let m = |half: i32| half as f32 / 200.;
                            let mat = mat as i32;
                            self.core.cuboid(m(x0), m(z0), m(-y1), m(x1), m(z1), m(-y0), mat, mat, mat, 0);
                        }
                    }
                }
                if copies > 1 {
                    let angle = i as f32 * 2. * PI / copies as f32;
                    let (s, c) = (sn(angle), cs(angle));
                    for v in &mut self.core.mesh.verts[start..self.core.mesh.nv] {
                        for k in [1, 4] {
                            // As a whole matrix would, down to the sign of a zero.
                            let x = v[k - 1] * 0.;
                            (v[k], v[k + 1]) = (x + v[k] * c - v[k + 1] * s, x + v[k] * s + v[k + 1] * c);
                        }
                    }
                }
            }
        }
    }

    /// A block between two level rectangles (`mesh::corner`). With a `side` of -1 it
    /// is mirrored to the left.
    #[inline(always)]
    fn hull(&mut self, v: [i32; 10], mat: i8, side: i32) {
        for f in mesh::SIDES {
            // A twin is a mirror image, so its corners run backwards.
            let f = if side > 0 { f } else { [f[3], f[2], f[1], f[0]] };
            structure::Sink::quad(&mut self.core, f.map(|i| {
                let [x, y, z] = mesh::corner(&v, i);
                [side * x, y, z]
            }), mat);
        }
    }

    /// A face of a mesh with its origin `at` a place in centimetres, mirrored as
    /// `hull` does it.
    #[inline(never)]
    fn sculpted(&mut self, c: &mesh::Corners, at: [i32; 3], mat: i8, side: i32) {
        let mut out = *c;
        for i in 0..4 {
            let from = c[if side > 0 { i } else { i ^ 3 }];
            let to = &mut out[i];
            for k in 0..3 {
                to[k] = from[k] + at[k] as f32;
            }
            if side < 0 {
                // Zero stays positive.
                to[0] = 0. - to[0];
            }
        }
        self.core.mesh.face(out, mat);
    }

    /// One tick of the enemies, after the player's.
    pub(super) fn prowl(&mut self) {
        let s = &mut self.enemies;
        for (i, w) in s.walks.iter_mut().enumerate() {
            let (n, Walker { kind, route }) = (CRAWLERS + i, &WALKERS[i]);
            w.tick(&mut s.units[n], &ENEMIES[n], &WALKER_KINDS[*kind].1, route, &self.core.collision, &self.core.player);
        }
        for i in 0..CRAWLERS {
            let u = &mut self.enemies.units[i];
            let (event, rams) = u.tick(&ENEMIES[i], &self.core.collision, &self.core.player, !self.health.dead());
            let at = u.position();
            self.report(ENEMY_EVENTS, event);
            if rams {
                self.hurt(ENEMIES[i].recipe.damage, at);
            }
        }
    }
}

/// What a preview draws, with the code of the game and in place of the level.
#[cfg(any(test, feature = "preview-api"))]
pub(super) mod portrait {
    use super::*;
    use entity::{Gait, Joint, Recipe, STATES};

    pub const PLAIN: Recipe = Recipe {
        size: [1.; 3], hp: 1, armor: 0, sensor_at: [0.; 3], sensor_size: [0.; 3], sensor_armor: 0, pulses: 1, every: 1, damage: 0,
        speed: 0., reach: 0., recover: 0, forget: 0, grip: 0., turn: 0., bounce: 0., scrape: 0., push: 0.,
    };
    pub const MODES: [Mode; STATES.len()] = [Mode::Repair, Mode::Search, Mode::Warning, Mode::Charge, Mode::Recover, Mode::Dead];

    /// At the origin, facing north.
    fn alone(recipe: Recipe, mode: usize) -> (Enemy, Crawler) {
        let e = Enemy { at: [0.; 3], turn: 2, room: [0.; 6], recipe, model: usize::MAX };
        (e, Crawler { mode: MODES[mode], ..Crawler::new(&e) })
    }

    impl State {
        /// An enemy with these shapes at rest in a state, at the start of it.
        pub fn pose(&mut self, shapes: &[Shape], meshes: &[&[i8]], parts: &[Joint], poses: [Pose; STATES.len()], mode: usize, rows: &mut [[f32; 16]]) {
            self.core.mesh.nv = 0;
            self.shapes(shapes, meshes);
            let (e, mut body) = alone(PLAIN, mode);
            body.rest(&poses[mode]);
            body.draw(&e, &Model { first: 0, shapes, parts, poses }, 1., rows);
        }

        /// A walker with every foot below its hip.
        pub fn stand(&mut self, recipe: Recipe, gait: &Gait, mode: usize, rows: &mut [[f32; 16]]) {
            self.core.mesh.nv = 0;
            self.walker_model(&recipe, gait);
            let (e, mut body) = alone(recipe, mode);
            body.rest(&[0.; 5]);
            let mut walk = Walk::new(&e, gait);
            walk.rest(body.mode, gait);
            walk.draw(&body, gait, 1., 0, rows);
        }
    }
}

#[cfg(test)]
#[path = "tests/enemy.rs"]
mod tests;
