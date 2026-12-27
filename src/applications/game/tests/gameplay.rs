use super::*;

#[test]
fn the_boost_is_collected_only_from_its_own_floor() {
    let boost = ENTITIES.iter().find(|s| s.kind == Kind::Boost).map(|s| Entity::new(s).at).unwrap();
    assert!(boost[2] >= 4., "the boost stands in the upper store");
    let touches = |dx: f32, dz: f32| Player { pos: [boost[0] + dx, boost[1], boost[2] + dz], vz: 0., airborne: false, yaw: 0., pitch: 0. }.touches_pickup(boost);
    assert!(touches(0., 0.) && touches(0.7, 0.));
    assert!(!touches(0.9, 0.));
    // Directly below on the lower floor, or above with feet past its top.
    assert!(!touches(0., -boost[2]) && !touches(0., -2.));
    assert!(!touches(0., 1.));
}

#[test]
fn piercing_against_armor_and_head_hits() {
    let normal = RULES[0].hit;
    let charged = RULES[0].charged;
    let sniper = RULES[1].hit;
    let heavy = RULES[2].hit;
    // Doors: armor 2 normal, 3 reinforced.
    for armor in [2, 3] {
        assert_eq!(normal.against(armor, false), 0);
        assert_eq!(sniper.against(armor, true), 0);
        assert_eq!(heavy.against(armor, false), 200);
    }
    assert_eq!(charged.against(2, false), 100);
    assert_eq!(charged.against(3, false), 0, "piercing 2 cannot hurt armor 3");
    // Equal piercing deals full damage; the head value applies only on a head hit.
    assert_eq!(sniper.against(1, false), 10);
    assert_eq!(sniper.against(1, true), 50);
    assert_eq!(sniper.against(0, true), 50);
    assert_eq!(normal.against(0, true), 3, "a mode without a head value keeps its damage");
}

/// Body hits that use up `hp` behind `armor`, if they ever do.
fn hits_to_break(hit: Hit, mut hp: u32, armor: u32) -> Option<u32> {
    for n in 1..=20 {
        hp = hp.saturating_sub(hit.against(armor, false));
        if hp == 0 {
            return Some(n);
        }
    }
    None
}

// The two tables of #232.
#[test]
fn every_damageable_entity_has_its_hit_points_and_armor() {
    for (i, s) in ENTITIES.iter().enumerate() {
        let expected = match s.kind {
            Kind::Cargo | Kind::Lamp => (100, 2),
            // No shot opens the exit to the island.
            Kind::Lift if i > FIXED_DOOR => (300, entity::IMMUNE),
            Kind::Lift => (300, 2),
            // The page's bay door starts damaged; BREACH=1 reinforces a
            // fresh one.
            Kind::Slab if s.armor == 3 => (300, 3),
            Kind::Slab => (200, 2),
            Kind::Boost | Kind::Health => (0, entity::IMMUNE),
        };
        assert_eq!((s.hp, s.armor), expected, "entity {i}: {s:?}");
        // The table's order: a crate directly follows what carries it.
        assert!(s.on < i as i8 && (s.on < 0 || ENTITIES[i - 1].on >= s.on || i as i8 == s.on + 1), "entity {i}: {s:?}");
    }
    let count = |k: Kind| ENTITIES.iter().filter(|s| s.kind == k).count();
    assert_eq!((count(Kind::Lamp), count(Kind::Lift), count(Kind::Slab)), (BREAKABLE, DOORS, 1));
    assert_eq!((ENTITIES[LIGHT].kind, ENTITIES[LIFT].kind, ENTITIES[FIXED_DOOR].kind), (Kind::Lamp, Kind::Lift, Kind::Slab));
    for shot in RULES.iter().flat_map(|r| [r.hit, r.charged]) {
        assert_eq!(hits_to_break(shot, 1, entity::IMMUNE as u32), None);
    }
}

#[test]
fn hits_to_break_a_crate() {
    let shots = [RULES[0].hit, RULES[1].hit, RULES[0].charged, RULES[2].hit];
    let hits = |hp, armor| shots.map(|s| hits_to_break(s, hp, armor));
    assert_eq!(hits(60, 1), [None, Some(6), Some(1), Some(1)], "crate-a");
    assert_eq!(hits(100, 2), [None, None, Some(1), Some(1)], "a default crate");
    assert_eq!(hits(60, 0)[0], Some(20), "crate-a without armor");
}

#[test]
fn destroying_an_entity_takes_what_stands_on_it() {
    // 0 carries 1, which carries 2; 0 also carries 3. 4 stands alone.
    let table = [-1, 0, 1, 0, -1].map(|on| Entity { hp: 9, on, ..Entity::NONE });
    for (id, last) in [(0, 3), (1, 2), (2, 2), (3, 3), (4, 4)] {
        let mut e = table;
        assert_eq!(entity::destroy(&mut e, id), last);
        for (i, e) in e.iter().enumerate() {
            assert_eq!(e.hp == 0, (id..=last).contains(&i), "{id}: {i}");
        }
    }
}

#[test]
fn fresh_doors_take_three_charged_or_two_heavy_hits() {
    let hits = |hit: Hit, armor: u32| hits_to_break(hit, 300, armor);
    assert_eq!(hits(RULES[0].charged, 2), Some(3));
    assert_eq!(hits(RULES[0].charged, 3), None);
    assert_eq!(hits(RULES[2].hit, 2), Some(2));
    assert_eq!(hits(RULES[2].hit, 3), Some(2));
    assert_eq!(hits(RULES[0].hit, 2), None);
    assert_eq!(hits(RULES[1].hit, 2), None);
}

// Longrail is slot 1: scope accessory, 10x, 700 ms equip.
fn longrail() -> Weapon {
    let mut w = Weapon::new();
    assert!(w.select(1, 0.));
    w
}

#[test]
fn scope_waits_for_equip_and_rises_in_a_seventh_of_a_second() {
    let mut w = longrail();
    assert_eq!((RULES[1].zoom, RULES[1].equip), (10., 700.));
    w.event(3, 100.);
    assert_eq!(w.scope(700.), 0., "interrupted equip keeps the scope down");
    assert!((w.scope(750.) - 0.35).abs() < 1e-6);
    assert_eq!(w.scope(843.), 1.);
    assert_eq!(w.zoom(900.), 10.);
    assert!((w.zoom(750.) - (1. + 9. * 0.35 * 0.35)).abs() < 1e-5, "zoom eases in by progress squared");
    w.event(2, 1000.);
    assert!((w.scope(1050.) - 0.65).abs() < 1e-6);
    assert_eq!(w.zoom(2000.), 1., "release restores 1x");
}

#[test]
fn scope_depends_on_actions_not_on_when_it_is_read() {
    // Rapid toggles of the Scope switch, read at two different schedules.
    let script = [(800., 128), (850., 128), (870., 128), (930., 256), (960., 512)];
    let run = |reads: &[f64]| {
        let mut w = longrail();
        let mut out = [0.; 8];
        let (mut i, mut k) = (0, 0);
        for t in (700..1200).step_by(10) {
            let t = t as f64;
            while i < script.len() && script[i].0 <= t { w.event(script[i].1, script[i].0); i += 1; }
            if reads.contains(&t) { let _ = w.scope(t); }
            if t % 100. == 0. { out[k] = w.zoom(t); k += 1; }
        }
        out
    };
    let sparse = run(&[]);
    let dense = run(&(700..1200).step_by(10).map(|t| t as f64).collect::<Vec<_>>());
    assert_eq!(sparse, dense, "exact: reads never move the scope");
    let mut w = longrail();
    for (t, k) in script { w.event(k, t); }
    assert!(w.scope(960.) > 0. && w.scope(960.) < 1., "inspect lowered it mid-rise");
}

#[test]
fn scope_needs_the_accessory_and_switching_or_reset_lowers_it() {
    let mut w = Weapon::new();
    w.event(128, 0.);
    w.event(3, 0.);
    assert_eq!(w.scope(1000.), 0., "Splitrail has no scope");
    w.event(6, 1000.);
    let mut w = longrail();
    w.event(128, 700.);
    assert_eq!(w.scope(900.), 1.);
    assert!(w.select(2, 900.));
    assert!(w.scope(950.) < 1. && w.scope(1100.) == 0., "a switch drops the latch");
    let mut w = longrail();
    w.event(3, 700.);
    w.event(8, 800.);
    assert_eq!(w.scope(1000.), 0., "focus loss releases a held scope");
    let (answer, shot) = w.event(3, 1000.);
    assert!(answer == ANSWER_IGNORED && shot.is_none(), "the scope never fires");
    assert_eq!(w.update(1000.) & 1 << 21, 0);
}

#[test]
fn muzzle_follows_layout_but_not_frame_state() {
    let wide = muzzle(0, 16. / 9., false, 0.);
    assert_eq!(wide, muzzle(0, 16. / 9., false, 0.));
    assert!(wide.0 > 0. && wide.1 > 0., "right of and below the crosshair");
    assert_ne!(muzzle(0, 16. / 9., true, 0.), wide);
    assert_eq!(muzzle(2, 1., false, 1.), (0., 0.));
}
