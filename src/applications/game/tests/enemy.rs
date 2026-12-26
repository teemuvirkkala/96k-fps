use super::*;

const E: &Enemy = &ENEMIES[0];

// The level with its crawler, and the player at gameplay (x, y).
fn hall(x: f32, y: f32) -> Box<State> {
    let mut s = State::fresh();
    s.enemies.spawn();
    s.rebuild();
    s.core.player.pos = [x, y, 0.];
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
        for b in s.core.collision.solid[..s.core.collision.nsolid].iter().filter(|b| b[2] < 0.6 && b[5] > 0.05) {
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
    s.core.player.pos = [0., 41., 0.];
    let n = s.core.collision.nsolid;
    s.core.collision.solid[n] = [-2., 43., 0., 4., 44., 2.];
    s.core.collision.nsolid += 1;
    s.prowl();
    assert_eq!(mode(&s), Mode::Repair, "a tall crate hides the player");
    s.core.collision.nsolid = n;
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
        s.core.player.pos = [4., 41. + 9. * (y < 46.) as u8 as f32, 0.];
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
        s.enemies.units[0].shot(E, &hit, false, [at[0] - 0.4, at[1] - 0.6], [1., 0.], &s.core.player);
        assert_eq!(mode(&s), Mode::Charge);
        s.core.player.pos = [-4., 41., 0.];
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
        let shoot = |c: &mut Crawler, head| c.shot(E, &hit, head, [2.5, 48.3], [0., 1.], &s.core.player);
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
    s.core.player.pos = [0., 33.5, 0.];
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
    assert_eq!(s.enemies.units[0].shot(E, &all, false, [2.5, 49.], [1., 0.], &s.core.player), CRAWLER_DIES);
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
fn recipes_name_the_states_and_poses_in_the_order_of_the_code() {
    let modes = portrait::MODES;
    assert_eq!(modes.map(|m| format!("{m:?}").to_lowercase()), entity::STATES);
    assert_eq!(modes.map(|m| m as usize), [0, 1, 2, 3, 4, 5]);
    // Whole degrees and turns per minute, near the constants of #273.
    for (new, old) in MODELS[E.model].poses.iter().zip([
        [-0.5, -0.45, 12., 0.5, 0.], [0., 0.2, 0., 0.5, 0.], [0.1, 0.8, 45., 0.25, 1.],
        [0., 0.1, 60., 1., 1.], [-0.6, -0.25, 0., 0.2, 0.], [-0.9, -0.6, 0., 0., 0.],
    ]) {
        for (k, near) in [(0, 0.5 * PI / 180.), (1, 0.5 * PI / 180.), (2, 0.1), (3, 1e-6), (4, 1e-6)] {
            assert!(ab(new[k] - old[k]) <= near, "{new:?} against {old:?}");
        }
    }
}

#[test]
fn a_row_can_be_mirrored_repeated_and_in_half_centimetres() {
    let mut s = State::fresh();
    let mut points = |row: Shape| {
        s.core.mesh.nv = 0;
        s.shapes(&[row], &[]);
        s.core.mesh.verts[..s.core.mesh.nv].iter().map(|v| [v[0], -v[2], v[1]].map(|m| (m * 200.).round() as i32)).collect::<Vec<_>>()
    };
    let bounds = |p: &[[i32; 3]]| [0, 1, 2].map(|k| (p.iter().map(|p| p[k]).min().unwrap(), p.iter().map(|p| p[k]).max().unwrap()));
    // In half centimetres: right, ahead and up.
    let hull = points([HULL + COPY, 2, 10, 20, 0, 6, 0, 10, 15, 0, 6, 4]);
    assert_eq!((hull.len(), bounds(&hull)), (36, [(20, 40), (0, 12), (0, 8)]));
    let twin = points([HULL + TWIN + COPY, 2, 10, 20, 0, 6, 0, 10, 15, 0, 6, 4]);
    assert_eq!((&twin[..36], bounds(&twin[36..])), (&hull[..], [(-40, -20), (0, 12), (0, 8)]));
    let drum = points([DRUM + TWIN + COPY, 2, 10, 12, -4, 4, 6, 0, 0, 0, 0, 14]);
    assert_eq!((drum.len(), bounds(&drum[..108])[0], bounds(&drum[108..])[0]), (216, (20, 24), (-24, -20)));
    let block = points([entity::BLOCK + 4 * COPY, 2, -3, 3, -7, 7, 20, 0, 0, 0, 0, 31]);
    assert_eq!((block.len(), bounds(&block[..36])), (144, [(-3, 3), (-7, 7), (20, 31)]));
    // A quarter turn about the joint takes up to behind it, and then below.
    assert_eq!([1, 2, 3].map(|i| bounds(&block[36 * i..][..36])), [
        [(-3, 3), (-31, -20), (-7, 7)], [(-3, 3), (-7, 7), (-31, -20)], [(-3, 3), (20, 31), (-7, 7)],
    ]);
}

#[test]
fn nothing_pushes_it_out_of_its_room() {
    for i in 0..40 {
        let r = |k| rnd(i, k, 273);
        let mut s = hall(E.room[0] + 10. * r(0), E.room[1] + 12. * r(1));
        for n in 0..900 {
            // The player runs about and into it, and shoots.
            let a = 7. * rnd(i, 10 + n / 40, 273);
            let p = &mut s.core.player.pos;
            p[0] = mx(E.room[0] + 0.35, mn(E.room[3] - 0.35, p[0] + 0.056 * sn(a)));
            p[1] = mx(E.room[1] + 0.35, mn(E.room[4] - 0.35, p[1] + 0.056 * cs(a)));
            if n % 30 == 0 {
                let hit = gameplay::Hit { damage: (r(n) * 200.) as u32, piercing: 0, head: 0 };
                let at = s.enemies.units[0].position();
                s.enemies.units[0].shot(E, &hit, false, [at[0] + r(n + 1) - 0.5, at[1] + r(n + 2) - 0.5], [sn(a), cs(a)], &s.core.player);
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
    let (model, mesh) = (&MODELS[E.model], &s.enemies.mesh);
    // The host counts what the generator makes, part by part.
    assert_eq!(model.parts.iter().map(|p| p.vertices).collect::<Vec<_>>(), [1188, 180, 72, 216]);
    assert_eq!((model.first, s.core.mesh.nv, PART_VERTICES), (0, 1656, 1656));
    let body = &mesh[..1188];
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

#[test]
fn the_mesh_builder_makes_the_same_hulls() {
    // Tests and previews build a hull's row as a mesh of one block, and a page
    // without meshes as it always did.
    for row in MODELS[E.model].shapes.iter().filter(|row| row[0] % TWIN == HULL) {
        let [mut a, mut b] = [0, 1].map(|_| State::fresh());
        a.core.mesh.nv = 0;
        b.core.mesh.nv = 0;
        a.shapes(&[*row], &[]);
        for side in if row[0] & TWIN != 0 { &[1, -1][..] } else { &[1] } {
            b.hull(core::array::from_fn(|k| row[2 + k] as i32), row[1], *side);
        }
        let bits = |s: &State| s.core.mesh.verts[..s.core.mesh.nv].iter().flatten().map(|v| v.to_bits()).collect::<Vec<_>>();
        assert!(!bits(&a).is_empty() && bits(&a) == bits(&b), "{row:?}");
    }
}

// Each part takes the lamps of the room its origin is in (ADR-0106). In every
// state, all over the room it keeps to, no other lamp may shine on it.
#[test]
fn every_part_lists_the_lamps_that_light_it() {
    use crate::lighting_level::{most, unlisted, FAINT};
    let mut s = hall(0., 39.4);
    let mut parts = 0;
    for mode in portrait::MODES {
        for n in 0..6 * 6 * 4 {
            let share = |k: usize| E.room[k] + (E.room[k + 3] - E.room[k]) * [n / 24, n / 4 % 6][k] as f32 / 5.;
            let c = &mut s.enemies.units[0];
            c.mode = mode;
            [c.at[0], c.at[1], c.at[YAW]] = [share(0), share(1), (n % 4) as f32 * PI / 2.];
            c.was = c.at;
            s.view(0., 1.);
            for (i, row) in s.enemies.parts[..ENEMY_PARTS].iter().enumerate().filter(|(_, row)| row[13] > 0.) {
                let room = s.enemies.parts[ENEMY_PARTS + i / 16][i % 16] as usize;
                let (first, count) = (row[12] as usize, row[13] as usize);
                // The sides of the box around it, turned with it.
                let mut b = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9f32];
                for v in &s.enemies.mesh[first..first + count] {
                    for k in 0..3 {
                        (b[k], b[k + 3]) = (mn(b[k], v[k]), mx(b[k + 3], v[k]));
                    }
                }
                let corner = |x: usize, y: usize, z: usize| [0, 1, 2].map(|k| b[3 * x] * row[k] + b[1 + 3 * y] * row[3 + k] + b[2 + 3 * z] * row[6 + k] + row[9 + k]);
                for side in 0..6 {
                    let shape = [[0, 0], [0, 1], [1, 1], [1, 0]].map(|[u, v]| match side / 2 {
                        0 => corner(side % 2, u, v),
                        1 => corner(u, side % 2, v),
                        _ => corner(u, v, side % 2),
                    });
                    for i in unlisted(&[room]) {
                        let power = most(i, &shape);
                        assert!(power < FAINT, "lamp {i} gives {power} to a part at {shape:?} in host {room}, {mode:?}");
                    }
                }
                parts += 1;
            }
        }
    }
    assert!(parts > 1000, "{parts} parts");
}
