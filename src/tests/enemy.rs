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
