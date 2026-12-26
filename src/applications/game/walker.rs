//! Enemies with legs (#215, ADR-0093). A walker's body is the crawler's rigid
//! body (src/applications/game/enemy.rs), lifted to the ground below it, so its boxes follow
//! stairs and ramps. It walks its route and nothing else yet.
//!
//! Everything about its legs is drawn and nothing else. A foot stays where it
//! stands until it is too far from below its hip, and then steps ahead while
//! the other groups stand. Two-bone inverse kinematics bend the leg to it.
use super::*;
use crate::entity::{Gait, FOOT, LIMBS, MAX_LEGS};

/// How near it comes to a point of its route before it turns to the next.
const NEAR: f32 = 0.3;
/// The sideways part of the heading it steers for, which limits its turning.
const STEER: f32 = 0.2;
/// The share of the trigger that a foot lands ahead by.
const LEAD: f32 = 0.8;
/// How far above and below the body's ground a foot finds something to stand on.
const REACH: f32 = 0.5;
/// The least distance from a foot's middle to the edge of a step.
const EDGE: f32 = 0.08;
/// The fastest it comes down, in m/s.
const FALL: f32 = 4.;
/// Radius of a foot, whose middle the leg ends in.
const SOLE: f32 = FOOT as f32 / 100.;

#[derive(Clone, Copy)]
pub(super) struct Foot {
    /// Its lowest point, now and a tick ago.
    pub(super) at: Vec3,
    was: Vec3,
    /// Where its step leads, and the ticks left of it. 0 while it stands.
    from: Vec3,
    to: Vec3,
    pub(super) left: u32,
}

#[derive(Clone, Copy)]
pub(super) struct Walk {
    /// Height of the ground below the body. Its boxes stand on it.
    pub(super) z: f32,
    /// The drawn height, which hangs on a spring, its speed, and a tick ago.
    high: f32,
    rise: f32,
    was: f32,
    /// The point of the route it walks to.
    pub(super) stop: usize,
    pub(super) feet: [Foot; MAX_LEGS],
}

impl Walk {
    pub(super) const NONE: Walk = Walk {
        z: 0.,
        high: 0.,
        rise: 0.,
        was: 0.,
        stop: 0,
        feet: [Foot { at: [0.; 3], was: [0.; 3], from: [0.; 3], to: [0.; 3], left: 0 }; MAX_LEGS],
    };

    /// At its post, with every foot below its hip.
    pub(super) fn new(e: &Enemy, gait: &Gait) -> Walk {
        let (mut w, yaw, z) = (Walk::NONE, home(e), e.at[2]);
        (w.z, w.high, w.was) = (z, z, z);
        for (f, leg) in w.feet.iter_mut().zip(&gait.legs) {
            let [x, y] = below(leg.hip, [e.at[0], e.at[1]], yaw);
            (f.at, f.was) = ([x, y, z], [x, y, z]);
        }
        w
    }

    /// `e` where it stands now: its boxes on the ground below it.
    pub(super) fn place(&self, e: &Enemy) -> Enemy {
        Enemy { at: [e.at[0], e.at[1], self.z], ..*e }
    }

    pub(super) fn tick(&mut self, body: &mut Crawler, e: &Enemy, gait: &Gait, route: &[[f32; 2]], world: &Collision, player: &Player) {
        body.was = body.at;
        self.was = self.high;
        let dead = body.mode == Mode::Dead;
        let mut speed = 0.;
        if !dead && !route.is_empty() {
            let way = |stop: usize, c: &Crawler| unit([route[stop][0] - c.at[0], route[stop][1] - c.at[1]]);
            if way(self.stop, body).1 < NEAR {
                self.stop = (self.stop + 1) % route.len();
            }
            let (to, axes) = (way(self.stop, body).0, body.axes());
            let (side, ahead) = (dot(to, axes[0]), dot(to, axes[1]));
            // It slows down for a turn, so it cannot circle a point.
            speed = gait.speed * mx(0., ahead) * mx(0., ahead);
            body.aim = to;
            if ahead < 1. - STEER * STEER / 2. {
                let side = if side < 0. { -STEER } else { STEER };
                body.aim = [0, 1].map(|k| axes[1][k] + axes[0][k] * side);
            }
        } else {
            body.aim = body.axes()[1];
        }
        // What is no higher than a step does not stand in its way.
        let mut above = self.place(e);
        above.at[2] += STEP_HEIGHT;
        above.recipe.size[2] -= STEP_HEIGHT;
        body.drive(speed, &above, world, if dead { None } else { Some(player) });
        // It leans into a turn.
        body.rate[ROLL] -= 6. * body.rate[YAW] * speed * DT;
        body.sway(&[0.; 5]);
        let [x, y] = body.position();
        let (solids, supports) = (&world.solid[..world.nsolid], &world.support[..world.nsupport]);
        let (floor, _) = collision::probe(solids, supports, [x, y, self.z], self.z + STEP_HEIGHT);
        self.z = mx(floor, self.z - FALL * DT);

        self.step(body, gait, world);
        self.rise += (180. * (self.z - low(body.mode, gait) - self.high) - 16. * self.rise) * DT;
        self.high += self.rise * DT;
    }

    /// Put the body where it comes to rest.
    #[cfg(any(test, feature = "preview-api"))]
    pub(super) fn rest(&mut self, mode: Mode, gait: &Gait) {
        self.high = self.z - low(mode, gait);
        self.was = self.high;
    }

    fn step(&mut self, body: &Crawler, gait: &Gait, world: &Collision) {
        let v = [body.rate[0], body.rate[1]];
        let (along, pace) = unit(v);
        let time = gait.ticks as f32 * DT;
        for i in 0..gait.count {
            let leg = &gait.legs[i];
            let hip = below(leg.hip, body.position(), body.at[YAW]);
            let others = (0..gait.count).any(|k| gait.legs[k].group != leg.group && self.feet[k].left > 0);
            let f = &mut self.feet[i];
            f.was = f.at;
            if f.left > 0 {
                f.left -= 1;
                let s = 1. - f.left as f32 / gait.ticks as f32;
                for k in 0..3 {
                    f.at[k] = lerp(f.from[k], f.to[k], s);
                }
                // `height` over the higher end.
                f.at[2] += (gait.height + ab(f.to[2] - f.from[2]) / 2.) * 4. * s * (1. - s);
                if f.left == 0 {
                    f.at = f.to;
                    // Its weight comes down.
                    self.rise -= 0.2;
                }
            } else if !others && body.mode != Mode::Dead && unit([f.at[0] - hip[0], f.at[1] - hip[1]]).1 > gait.trigger {
                let ahead = LEAD * gait.trigger * mn(1., pace / gait.speed);
                let at = [0, 1].map(|k| body.at[k] + v[k] * time + along[k] * ahead);
                (f.from, f.left) = (f.at, gait.ticks);
                f.to = footing(world, records(), below(leg.hip, at, body.at[YAW] + body.rate[YAW] * time), self.z);
            }
        }
    }

    /// The rows of its body and then of each leg's limbs, as `Crawler::draw`.
    /// The model starts at vertex `first`.
    pub(super) fn draw(&self, body: &Crawler, gait: &Gait, part: f32, mut first: usize, out: &mut [[f32; 16]]) {
        let p = |i: usize| lerp(body.was[i], body.at[i], part);
        let m = turned(&UPRIGHT, [p(0), p(1), lerp(self.was, self.high, part)], 1, -p(YAW));
        let m = turned(&turned(&m, [0.; 3], 0, p(LEAN)), [0.; 3], 2, p(ROLL));
        let light = if body.mode == Mode::Dead { 0. } else { 0.2 };
        let mut row = |i: usize, m: &Transform, vertices: usize| {
            out[i][..12].copy_from_slice(m);
            out[i][12..].copy_from_slice(&[first as f32, vertices as f32, light, 0.]);
            first += vertices;
        };
        row(0, &m, LIMBS[0]);
        for (i, leg) in gait.legs[..gait.count].iter().enumerate() {
            let hip = turned(&m, leg.hip, 0, 0.);
            let f = &self.feet[i];
            let foot = to_render([0, 1, 2].map(|k| lerp(f.was[k], f.at[k], part) + if k == 2 { SOLE } else { 0. }));
            let [upper, lower] = bend(&hip, foot, leg.upper, leg.lower);
            row(1 + 2 * i, &upper, LIMBS[1]);
            row(2 + 2 * i, &lower, LIMBS[2]);
        }
    }
}

/// How far the body hangs below its height: a wreck folds its legs.
fn low(mode: Mode, gait: &Gait) -> f32 {
    if mode == Mode::Dead { 0.7 * gait.legs[0].hip[2] } else { 0. }
}

/// Where a hip of a body at `at` with heading `yaw` is, seen from above.
fn below(hip: Vec3, at: [f32; 2], yaw: f32) -> [f32; 2] {
    let (s, c) = (sn(yaw), cs(yaw));
    [at[0] + c * hip[0] + s * hip[1], at[1] - s * hip[0] + c * hip[1]]
}

/// Where a foot comes to stand at about `p`, near the body's ground `z`. The
/// supports of stairs are smooth, so it looks for the drawn steps itself. That
/// unpacks all of the level's records: 30 µs in Node, once for each step a foot takes.
pub(super) fn footing(world: &Collision, parts: impl Iterator<Item = structure::Part>, mut p: [f32; 2], z: f32) -> Vec3 {
    let mut floor = z - REACH;
    let mut on = |h: f32| if h <= z + REACH { floor = mx(floor, h) };
    let mut stairs = None;
    for s in parts.filter(|s| s.kind == structure::STAIRS) {
        let [run, width, rise] = s.size.map(|cm| cm as f32 / 100.);
        let ([dx, dy], at) = (structure::rotate([1, 0], s.turn).map(|v| v as f32), s.at.map(|cm| cm as f32 / 100.));
        let d = [p[0] - at[0], p[1] - at[1]];
        let (t, across) = (d[0] * dx + d[1] * dy, d[1] * dx - d[0] * dy);
        let tread = run / s.arg[0] as f32;
        let i = (t / tread) as i32 as f32;
        let h = at[2] + (i + 1.) * rise / s.arg[0] as f32;
        if t >= 0. && t < run && across >= 0. && across <= width && ab(h - z) < REACH {
            // The whole foot fits on the step.
            let shift = clamp(t - (i + 0.5) * tread, mx(0., tread / 2. - EDGE)) + (i + 0.5) * tread - t;
            stairs = Some((h, [dx * shift, dy * shift]));
        }
    }
    if let Some((h, shift)) = stairs {
        p = [p[0] + shift[0], p[1] + shift[1]];
        on(h);
    }
    let inside = |x0: f32, y0: f32, x1: f32, y1: f32| p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1;
    for s in &world.solid[..world.nsolid] {
        if inside(s[0], s[1], s[3], s[4]) {
            on(s[5]);
        }
    }
    for s in &world.support[..world.nsupport] {
        if inside(s[0], s[1], s[2], s[3]) {
            let a = s[6] as usize;
            on(lerp(s[4], s[5], sat((p[a] - s[a]) / (s[a + 2] - s[a]))));
        }
    }
    [p[0], p[1], floor]
}

fn dot3(a: &[f32], b: &[f32]) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// `v` as a unit vector, and its length.
fn unit3(v: Vec3) -> (Vec3, f32) {
    let l = mx(sqr(dot3(&v, &v)), 1e-6);
    (v.map(|x| x / l), l)
}

/// Two-bone inverse kinematics: the transforms of the limbs that take a leg
/// from the origin of `hip` to `foot`, in render space, with the knee to the
/// back. Each limb hangs down from its origin. What is out of reach gets a leg
/// that is straight, or folded, in its direction.
pub(super) fn bend(hip: &Transform, foot: Vec3, upper: f32, lower: f32) -> [Transform; 2] {
    // A hair lower, so that a foot at the hip has a direction too.
    let (n, far) = unit3([foot[0] - hip[9], foot[1] - hip[10] - 1e-5, foot[2] - hip[11]]);
    let far = mx(ab(upper - lower) + 1e-3, mn(upper + lower - 1e-3, far));
    let cos = clamp((upper * upper + far * far - lower * lower) / (2. * upper * far), 1.);
    let sin = sqr(1. - cos * cos);
    // The knee's side: the body's back (render z), or up when the leg lies
    // along that, without its part along the leg.
    let off = |pole: &[f32]| unit3([0, 1, 2].map(|k| pole[k] - n[k] * dot3(pole, &n)));
    let back = off(&hip[6..9]);
    let (q, _) = if back.1 > 0.1 { back } else { off(&hip[3..6]) };
    let along = [0, 1, 2].map(|k| n[k] * cos + q[k] * sin);
    let knee = [0, 1, 2].map(|k| hip[9 + k] + along[k] * upper);
    let down = [0, 1, 2].map(|k| (hip[9 + k] + n[k] * far - knee[k]) / lower);
    // Across the plane of the leg: the axis both joints turn about.
    let x = [q[1] * n[2] - q[2] * n[1], q[2] * n[0] - q[0] * n[2], q[0] * n[1] - q[1] * n[0]];
    [(along, [hip[9], hip[10], hip[11]]), (down, knee)].map(|(d, o)| {
        let y = d.map(|v| -v);
        let z = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
        [x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2], o[0], o[1], o[2]]
    })
}

impl State {
    /// Build a walker from the numbers of its recipe, as LIMBS counts it: the
    /// body with its sensor, then each leg's upper and lower limb.
    pub(super) fn walker_model(&mut self, r: &entity::Recipe, gait: &Gait) {
        let cm = |m: f32| (m * 100. + if m < 0. { -0.5 } else { 0.5 }) as i32;
        let [w, l, h] = r.size.map(|m| cm(m) / 2);
        let (h, hip) = (2 * h, cm(gait.legs[0].hip[2]));
        // Narrow between the legs, widest at the belt and sloped to the top.
        let belt = hip + (h - hip) / 2;
        self.hull([-w * 3 / 5, w * 3 / 5, -l * 3 / 5, l * 3 / 5, hip - 8, -w * 3 / 5, w * 3 / 5, -l * 3 / 5, l * 3 / 5, hip + 8], 2, 1);
        self.hull([-w / 2, w / 2, -l * 3 / 5, l * 3 / 5, hip + 8, -w * 5 / 6, w * 5 / 6, -l * 4 / 5, l, belt], 5, 1);
        self.hull([-w * 5 / 6, w * 5 / 6, -l * 4 / 5, l, belt, -w / 2, w / 2, -l, l / 4, h], 5, 1);
        let ([x, y, z], [sw, sl, sh]) = (r.sensor_at.map(cm), r.sensor_size.map(cm));
        let [x0, x1, y0, y1] = [x - sw / 2, x + sw / 2, y - sl / 2, y + sl / 2];
        self.hull([x0, x1, y0, y1, z, x0, x1, y0, y1, z + sh], 14, 1);
        for leg in &gait.legs[..gait.count] {
            let [a, b] = [leg.upper, leg.lower].map(|v| -cm(v));
            self.hull([-4, 4, -5, 5, a, -5, 5, -7, 7, 0], 5, 1);
            self.joint(0, 9);
            self.hull([-3, 3, -3, 3, b, -4, 4, -5, 5, 0], 3, 1);
            self.joint(0, 7);
            self.joint(b, FOOT);
        }
    }

    /// A drum across a limb at height `z`.
    fn joint(&mut self, z: i32, r: i32) {
        structure::Sink::pipe(&mut self.core, [-6, -r, z - r], [6, r, z + r], true, 2, 2);
    }
}

#[cfg(test)]
#[path = "tests/walker.rs"]
mod tests;
