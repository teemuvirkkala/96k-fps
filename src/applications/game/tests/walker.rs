use super::*;
use crate::rooms::maps;

// The strider and its route in the `walker` map. The host's entity types are
// not the runtime's, so its numbers are copied. The rooms are the level's.
fn strider() -> (Enemy, Gait, Vec<[f32; 2]>) {
    let mut catalog = maps::load(std::path::Path::new("assets/maps"), "assets/maps").unwrap();
    catalog.weapons = maps::weapon_table(include_str!(concat!(env!("OUT_DIR"), "/weapons.txt")));
    let map = catalog.resolve(catalog.map("walker").unwrap()).unwrap();
    let o = map.objects.iter().find(|o| o.id == "strider").unwrap();
    let (r, g) = (o.enemy.unwrap(), o.gait.unwrap());
    let recipe = entity::Recipe { size: r.size, hp: r.hp, armor: r.armor, sensor_at: r.sensor_at, sensor_size: r.sensor_size, sensor_armor: r.sensor_armor, ..E.recipe };
    let e = Enemy { at: o.at.map(|cm| cm as f32 / 100.), turn: 0, room: [-1e4, -1e4, -1e4, 1e4, 1e4, 1e4], recipe, model: 0 };
    let legs = g.legs.map(|l| entity::Leg { hip: l.hip, upper: l.upper, lower: l.lower, group: l.group });
    let gait = Gait { legs, count: g.count, speed: g.speed, trigger: g.trigger, height: g.height, ticks: g.ticks };
    (e, gait, o.route.iter().map(|p| p.map(|cm| cm as f32 / 100.)).collect())
}

const E: &Enemy = &ENEMIES[0];

struct Trip {
    s: Box<State>,
    e: Enemy,
    gait: Gait,
    route: Vec<[f32; 2]>,
    walk: Walk,
    body: Crawler,
}

impl Trip {
    fn new() -> Trip {
        let (e, gait, route) = strider();
        let mut s = State::fresh();
        s.rebuild();
        s.core.player.pos = [0., 0., 0.];
        Trip { s, e, gait, walk: Walk::new(&e, &gait), body: Crawler::new(&e), route }
    }

    fn tick(&mut self) {
        self.walk.tick(&mut self.body, &self.e, &self.gait, &self.route, &self.s.core.collision, &self.s.core.player);
        let w = &self.walk;
        assert!([w.z, w.high, w.rise].iter().chain(&self.body.at).chain(&self.body.rate).all(|v| v.is_finite()));
    }

    fn rows(&self, part: f32) -> Vec<[f32; 16]> {
        let mut out = vec![[0.; 16]; 1 + 2 * self.gait.count];
        self.walk.draw(&self.body, &self.gait, part, 0, &mut out);
        out
    }

    // The heights of all level triangles turned up at (x, y).
    fn surfaces(&self, [x, y]: [f32; 2]) -> Vec<f32> {
        let m = &self.s.core.mesh;
        m.verts[..m.nv].chunks_exact(3).filter(|t| t[0][4] > 0.5).filter_map(|t| {
            let p = [0, 1, 2].map(|i| [t[i][0], -t[i][2], t[i][1]]);
            let area = |a: [f32; 3], b: [f32; 3]| (a[0] - x) * (b[1] - y) - (a[1] - y) * (b[0] - x);
            let w = [area(p[1], p[2]), area(p[2], p[0]), area(p[0], p[1])];
            let sum = w[0] + w[1] + w[2];
            (sum.abs() > 1e-9 && w.iter().all(|v| v / sum >= -1e-4)).then(|| (0..3).map(|i| p[i][2] * w[i]).sum::<f32>() / sum)
        }).collect()
    }
}

fn length(a: &[f32], b: &[f32]) -> f32 {
    unit3([0, 1, 2].map(|k| a[k] - b[k])).1
}

// Where a limb of this length ends.
fn end(m: &[f32], long: f32) -> Vec3 {
    [0, 1, 2].map(|k| m[9 + k] - m[3 + k] * long)
}

#[test]
fn limbs_keep_their_length_and_an_unreachable_foot_gets_a_straight_leg() {
    let hip = turned(&turned(&UPRIGHT, [1., 2., 3.], 1, 0.7), [0.; 3], 0, 0.2);
    let o = [hip[9], hip[10], hip[11]];
    let mut n = 0;
    for i in 0..20000 {
        let r = |k| 4. * rnd(i, k, 215) - 2.;
        // Some feet are at the hip, or straight behind it.
        let d = match i { 0 => [0.; 3], 1 => [6, 7, 8].map(|k| hip[k] * 0.8), 2 => [6, 7, 8].map(|k| -hip[k] * 3.), _ => [r(0), r(1), r(2)] };
        let foot = [0, 1, 2].map(|k| o[k] + d[k]);
        let [upper, lower] = bend(&hip, foot, 0.45, 0.5);
        for m in [&upper, &lower] {
            assert!(m.iter().all(|v| v.is_finite()), "{d:?}: {m:?}");
            let (x, y, z) = (&m[0..3], &m[3..6], &m[6..9]);
            for (a, b, v) in [(x, x, 1.), (y, y, 1.), (z, z, 1.), (x, y, 0.), (y, z, 0.), (z, x, 0.)] {
                assert!((dot3(a, b) - v).abs() < 1e-3, "{d:?}: not a rotation: {m:?}");
            }
            let turn = x[0] * (y[1] * z[2] - y[2] * z[1]) + x[1] * (y[2] * z[0] - y[0] * z[2]) + x[2] * (y[0] * z[1] - y[1] * z[0]);
            assert!(turn > 0.99, "a mirror image");
        }
        assert_eq!(upper[9..], o);
        assert!(length(&end(&upper, 0.45), &lower[9..]) < 1e-3, "{d:?}: the knee comes apart");
        let far = length(&foot, &o);
        if far < 0.94 && far > 0.06 {
            assert!(length(&end(&lower, 0.5), &foot) < 2e-3, "{d:?}: misses the foot");
            n += 1;
        } else if far > 0.95 {
            assert!(dot3(&upper[3..6], &lower[3..6]) > 0.99, "{d:?}: the leg is not straight");
            assert!(dot3(&upper[3..6], &unit3(d).0) < -0.99, "{d:?}: it points elsewhere");
        }
    }
    assert!(n > 500);
}

#[test]
fn feet_stand_on_the_drawn_floor_stairs_and_ramp_all_the_way_round() {
    let mut t = Trip::new();
    let (mut stood, mut steps, mut highest, mut round) = ([0; 3], [0; 2], 0f32, false);
    let mut before = t.walk;
    for n in 0.. {
        t.tick();
        let (w, at) = (&t.walk, t.body.at);
        highest = highest.max(w.z);
        for i in 0..2 {
            let (f, old) = (&w.feet[i], &before.feet[i]);
            if f.left > 0 {
                assert_eq!(w.feet[1 - i].left, 0, "tick {n}: one foot always stands");
                steps[i] += (old.left == 0) as usize;
                continue;
            }
            if old.left == 0 {
                assert_eq!(f.at, old.at, "tick {n}: a planted foot slides");
                continue;
            }
            // It has just come down: on something drawn, and not on an edge.
            for (dx, dy) in [(0., 0.), (0.05, 0.), (-0.05, 0.), (0., 0.05), (0., -0.05)] {
                let near = t.surfaces([f.at[0] + dx, f.at[1] + dy]).into_iter().map(|h| (h - f.at[2]).abs()).fold(9., f32::min);
                // A ramp rises under the sole.
                assert!(near < if dx == 0. && dy == 0. { 0.01 } else { 0.03 }, "tick {n}: a foot is {near} m off at {:?}", f.at);
            }
            let slope = w.z > 0.01 && w.z < 3.99;
            stood[if !slope { 0 } else if at[1] < 45. { 1 } else { 2 }] += 1;
        }
        // The legs reach their feet.
        for (i, leg) in t.gait.legs[..2].iter().enumerate() {
            let rows = t.rows(1.);
            let sole = to_render([w.feet[i].at[0], w.feet[i].at[1], w.feet[i].at[2] + SOLE]);
            let miss = length(&end(&rows[2 + 2 * i], leg.lower), &sole);
            assert!(miss < 0.01, "tick {n}: leg {i} ends {miss} m from its foot, body at {at:?}, z {}", w.z);
        }
        before = t.walk;
        round |= w.stop == t.route.len() - 1;
        if round && w.stop == 0 {
            // 1.2 m/s, less where it turns.
            assert!(n < 120 * 100, "{n} ticks");
            break;
        }
        assert!(n < 120 * 200, "stuck at {at:?}, on its way to {:?}", t.route[w.stop]);
    }
    assert!((highest - 4.).abs() < 1e-3, "{highest}");
    assert!(stood.iter().all(|&n| n > 20), "floor, stairs, ramp: {stood:?}");
    assert!(steps[0].abs_diff(steps[1]) < 8, "{steps:?}");
}

// The ribs on the stairs and the ramp leave 188 cm between them.
#[test]
fn it_climbs_and_descends_both_slopes_between_the_ribs() {
    for back in [false, true] {
        let mut t = Trip::new();
        if back {
            t.route.reverse();
        }
        let (mut beside, mut round) = ([0; 2], false);
        for n in 0.. {
            assert!(n < 120 * 200, "back {back}: stuck at {:?}", t.body.at);
            t.tick();
            let [x, y] = t.body.position();
            let z = t.walk.z;
            if z > 0.01 && z < 3.99 {
                // 60 cm wide, and clear of what is higher than a step.
                let within = |b: &Solid, p: [f32; 2], r: f32| (0..2).all(|k| p[k] + r > b[k] && p[k] - r < b[k + 3]);
                for b in &t.s.core.collision.solid[..t.s.core.collision.nsolid] {
                    if b[2] < z + 1.25 && b[5] > z + STEP_HEIGHT {
                        assert!(!within(b, [x, y], 0.3), "back {back}: in {b:?} at {x}, {y}, {z}");
                        // The foot of a rib is 80 cm long and 56 cm deep.
                        let foot = ab(b[3] - b[0] - 0.8) < 0.001 && ab(b[4] - b[1] - 0.56) < 0.001;
                        beside[(y > 45.) as usize] += (foot && x > b[0] && x < b[3]) as usize;
                    }
                    let inside = |f: &Foot| within(b, [f.at[0], f.at[1]], 0.) && f.at[2] > b[2] && f.at[2] < b[5];
                    assert!(!t.walk.feet[..t.gait.count].iter().any(inside), "back {back}: a foot in {b:?}");
                }
            }
            round |= t.walk.stop == t.route.len() - 1;
            if round && t.walk.stop == 0 {
                break;
            }
        }
        assert!(beside.iter().all(|&n| n > 100), "back {back}: stairs, ramp: {beside:?}");
    }
}

#[test]
fn on_a_level_floor_the_groups_take_turns_at_full_speed() {
    let mut t = Trip::new();
    // North through the fork, the corridor and the hall.
    t.route = vec![[0., 60.]];
    let mut last = None;
    for n in 0..1400 {
        t.tick();
        // It turns about first.
        if n < 400 {
            continue;
        }
        let pace = unit([t.body.rate[0], t.body.rate[1]]).1;
        assert!((pace - 1.2).abs() < 0.01, "{pace} m/s");
        if let Some(i) = (0..2).find(|&i| t.walk.feet[i].left == t.gait.ticks) {
            assert_ne!(last, Some(i), "tick {n}: the same foot steps twice");
            last = Some(i);
        }
    }
    assert!(last.is_some());
}

#[test]
fn its_boxes_follow_the_ground() {
    let mut t = Trip::new();
    let meets = |t: &Trip, z: f32| {
        let at = t.body.position();
        t.body.meet(&t.walk.place(&t.e), [at[0], at[1] + 3., z], [0., -1., 0.], 0., 9.).is_some()
    };
    for _ in 0..120 * 200 {
        t.tick();
        let z = t.walk.z;
        assert!(meets(&t, z + 0.1) && meets(&t, z + 1.2) && !meets(&t, z - 0.02) && !meets(&t, z + 1.27), "at {z}");
        if z == 4. {
            return;
        }
    }
    panic!("it never climbed");
}

#[test]
fn a_pose_changes_no_hit() {
    let mut t = Trip::new();
    t.route = vec![[0., 60.]];
    for _ in 0..600 {
        t.tick();
    }
    let hits = |t: &Trip| (0..200).map(|i| {
        let at = t.body.position();
        t.body.meet(&t.walk.place(&t.e), [at[0] + 2. * rnd(i, 0, 1) - 1., at[1] + 3., 1.4 * rnd(i, 1, 1)], [0., -1., 0.], 0., 9.)
    }).collect::<Vec<_>>();
    let before = hits(&t);
    assert!(before.iter().any(|h| h.is_some_and(|h| h.1)) && before.iter().any(|h| h.is_some_and(|h| !h.1)) && before.iter().any(|h| h.is_none()));
    t.walk.feet = [Foot { at: [9.; 3], ..t.walk.feet[0] }; MAX_LEGS];
    (t.walk.high, t.body.at[LEAN], t.body.at[ROLL]) = (3., 1., 1.);
    assert_eq!(hits(&t), before);
}

#[test]
fn shots_push_it_and_it_walks_on_until_they_kill_it() {
    let mut t = Trip::new();
    for i in 0..40 {
        let a = 7. * rnd(i, 0, 9);
        let hit = gameplay::Hit { damage: 200, piercing: 0, head: 0 };
        let p = t.body.position();
        t.body.shot(&t.e, &hit, false, [p[0] + 0.2, p[1] - 0.3], [sn(a), cs(a)], &t.s.core.player);
        assert!(t.body.hp > 0, "armor holds");
        for _ in 0..200 {
            t.tick();
            let p = t.body.position();
            assert!(t.surfaces(p).iter().any(|h| (h - t.walk.z).abs() < 0.25), "push {i}: in the air at {p:?}, {}", t.walk.z);
        }
    }
    // It still gets round.
    let stop = t.walk.stop;
    for _ in 0..120 * 40 {
        t.tick();
    }
    assert_ne!(t.walk.stop, stop);
    let all = gameplay::Hit { damage: 200, piercing: 3, head: 200 };
    let p = t.body.position();
    assert_eq!(t.body.shot(&t.e, &all, true, p, [1., 0.], &t.s.core.player), CRAWLER_DIES);
    for _ in 0..240 {
        t.tick();
    }
    let at = t.body.position();
    t.tick();
    assert!(length(&[at[0], at[1], 0.], &[t.body.at[0], t.body.at[1], 0.]) < 1e-3, "a wreck lies still");
    assert!(t.walk.z - t.walk.high > 0.4, "it folds its legs");
}

#[test]
fn it_stops_at_the_player_and_harms_nobody() {
    let mut t = Trip::new();
    t.route = vec![[0., 60.]];
    t.s.core.player.pos = [0., 36., 0.];
    for _ in 0..1200 {
        t.tick();
    }
    let gap = 36. - t.body.at[1] - t.e.recipe.size[1] / 2.;
    assert!((gap - PLAYER_RADIUS).abs() < 0.05, "{gap}");
}

#[test]
fn the_model_is_as_long_as_its_limbs_and_inside_its_box() {
    let (e, gait, _) = strider();
    let mut s = State::fresh();
    s.core.mesh.nv = 0;
    s.walker_model(&e.recipe, &gait);
    let limbs = LIMBS[1] + LIMBS[2];
    assert_eq!(s.core.mesh.nv, LIMBS[0] + gait.count * limbs, "LIMBS in src/entity.rs");
    let verts = &s.core.mesh.verts[..s.core.mesh.nv];
    let span = |v: &[[f32; VERTEX_STRIDE]], k: usize| v.iter().fold((9f32, -9f32), |(a, b), v| (a.min(v[k]), b.max(v[k])));
    let (low, high) = span(&verts[..LIMBS[0]], 1);
    assert!(low > 0.5 && (high - e.recipe.size[2]).abs() < 0.011, "{low}..{high}");
    assert!(span(&verts[..LIMBS[0]], 0).1 <= e.recipe.size[0] / 2. + 0.01);
    for (i, leg) in gait.legs[..gait.count].iter().enumerate() {
        let from = LIMBS[0] + i * limbs;
        assert!((span(&verts[from..from + LIMBS[1]], 1).0 + leg.upper).abs() < 0.01);
        assert!((span(&verts[from + LIMBS[1]..from + limbs], 1).0 + leg.lower + SOLE).abs() < 0.01);
    }
    for t in verts.chunks_exact(3) {
        let [u, v] = [1, 2].map(|i| [0, 1, 2].map(|k| t[i][k] - t[0][k]));
        let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        assert!(dot3(&n, &t[0][3..6]) > 0., "{t:?}");
    }
}
