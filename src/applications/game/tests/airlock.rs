use super::*;

const SILL: f32 = LOCK as f32 / 100.;

fn game() -> Box<State> {
    let mut s = State::fresh();
    s.island.plan(ISLAND_SEED);
    s.start();
    s
}

/// Take `n` ticks, walking north or standing.
fn ticks(s: &mut State, n: usize, walk: bool) {
    s.core.keys = (walk as u32) << 2;
    for _ in 0..n {
        s.step();
    }
    s.core.keys = 0;
}

/// Open the inner door from the vault and walk in until it shuts.
fn enter(s: &mut State) {
    s.core.player.pos = [0., SILL - 1.5, 0.];
    s.core.player.yaw = 0.;
    s.step();
    assert_eq!(s.core.near, INNER);
    s.core.doors[INNER].opening = true;
    ticks(s, 300, false);
    for _ in 0..2000 {
        ticks(s, 1, s.core.player.pos[1] < SILL + 3.);
        if s.place != PLACE_LEVEL {
            return;
        }
        assert!(s.core.mesh.nv > 25000 && s.core.doors[OUTER].lift == 0.);
    }
    panic!("the inner door never shut behind {:?}", s.core.player.pos);
}

#[test]
fn the_level_goes_and_the_island_comes_behind_shut_doors() {
    let mut s = game();
    let (all, solids) = (s.core.mesh.nv, s.core.collision.nsolid);
    enter(&mut s);
    assert_eq!((s.place, s.core.near), (PLACE_SEALED, INNER));
    assert!(s.core.doors.iter().skip(1).all(|d| d.lift == 0. && !d.opening));
    println!("{} of {all} vertices and {} of {solids} solids stay", s.core.mesh.nv, s.core.collision.nsolid);
    assert!(s.core.mesh.nv * 5 < all && s.core.collision.nsolid * 5 < solids);
    // Nothing of the level is left, and what is left has no moving slab.
    for v in &s.core.mesh.verts[..s.core.mesh.nv] {
        assert!(-v[2] > SILL - 0.5 && ![6, 9].contains(&lighting::layer(v)), "{v:?}");
    }
    // The room still stands all round.
    let mut n = 0;
    while s.place == PLACE_SEALED {
        s.core.keys = 1 << (n / 60 % 4);
        s.step();
        n += 1;
        assert!(s.core.player.pos[1] > SILL && s.core.player.pos[1] < EXIT[1] && s.core.player.pos[2] == 0., "{:?}", s.core.player.pos);
    }
    println!("grown in {n} ticks");
    // The page loads for another 3 to 4 s.
    assert!((6. ..7.5).contains(&(n as f32 / clock::TICKS as f32)));
    assert_eq!(s.place, PLACE_GROWN);
    // The door waits for the lock and for the page, in either order.
    for order in [[true, false], [false, true]] {
        s.hack.solved = order[0];
        if order[1] {
            s.outside.loaded(LOAD_SHOW);
        }
        ticks(&mut s, 100, false);
        assert_eq!((s.place, s.core.doors[OUTER].lift), (PLACE_GROWN, 0.));
    }
    s.hack.solved = true;
    ticks(&mut s, 1, false);
    assert_eq!(s.place, PLACE_OPEN);
    let slabs: Vec<f32> = s.core.mesh.verts[..s.core.mesh.nv].iter().filter(|v| lighting::layer(v) == 6).map(|v| -v[2]).collect();
    assert!(!slabs.is_empty() && slabs.iter().all(|y| (y - EXIT[1]).abs() < 0.5));
    // And out on foot.
    s.core.player.pos[0] = 0.;
    s.core.player.yaw = 0.;
    ticks(&mut s, 900, true);
    assert!(s.core.player.pos[1] > EXIT[1] + 5., "{:?}", s.core.player.pos);
}

#[test]
fn a_restart_brings_the_level_back_and_keeps_the_island() {
    let mut s = game();
    let level: Vec<_> = s.core.mesh.verts[..s.core.mesh.nv].iter().flatten().map(|v| v.to_bits()).collect();
    enter(&mut s);
    ticks(&mut s, 1000, false);
    s.outside.loaded(LOAD_SHOW);
    s.hack.solved = true;
    ticks(&mut s, 1, false);
    assert_eq!(s.place, PLACE_OPEN);
    s.start();
    assert_eq!((s.place, s.hack.solved, s.outside.shown()), (PLACE_LEVEL, false, true));
    assert!(level == s.core.mesh.verts[..s.core.mesh.nv].iter().flatten().map(|v| v.to_bits()).collect::<Vec<_>>());
    enter(&mut s);
    ticks(&mut s, 1, false);
    assert_eq!(s.place, PLACE_GROWN, "grown once");
}

#[test]
fn a_player_in_the_doorway_keeps_the_inner_door_open() {
    let mut s = game();
    s.core.player.pos = [0., SILL, 0.];
    (s.core.doors[INNER].opening, s.core.doors[INNER].lift) = (true, 1.);
    ticks(&mut s, 600, false);
    assert!(s.core.doors[INNER].lift > 0. && s.place == PLACE_LEVEL);
    s.core.player.pos[1] = SILL - 1.;
    ticks(&mut s, 600, false);
    assert!(s.core.doors[INNER].lift > 0. && s.place == PLACE_LEVEL);
}
