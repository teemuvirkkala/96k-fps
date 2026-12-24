use super::*;

fn map(id: &str) -> maps::Compiled {
    let mut catalog = maps::load(std::path::Path::new("assets/maps"), "assets/maps").unwrap();
    catalog.weapons = maps::weapon_table(include_str!(concat!(env!("OUT_DIR"), "/weapons.txt")));
    catalog.resolve(catalog.map(id).unwrap()).unwrap()
}

fn find(map: &maps::Compiled, id: &str) -> usize {
    map.objects.iter().position(|o| o.id == id).unwrap()
}

// What `level` says when it refuses a map.
fn refusal(map: &maps::Compiled) -> String {
    let error = std::panic::catch_unwind(|| level(map).parts).unwrap_err();
    error.downcast_ref::<String>().cloned().unwrap_or_else(|| error.downcast_ref::<&str>().unwrap().to_string())
}

#[test]
fn the_table_holds_cargo_lamps_the_lift_the_door_and_pickups() {
    let mut map = map("level");
    let crates = |t: &Level| t.entities[..t.lamp].iter().map(|e| (e.at, e.on)).collect::<Vec<_>>();
    let shipped = level(&map);
    // The service bay's, the corridor's and the first bay's, each stack
    // from the floor up.
    assert_eq!(crates(&shipped), [
        ([-265, 1935, 0], -1), ([-265, 1935, 130], 0), ([230, 1630, 0], -1),
        ([260, 640, 0], -1), ([-340, -660, 0], -1), ([-340, -660, 120], 4), ([380, -910, 0], -1),
        ([-265, 2845, 0], -1), ([-265, 2855, 110], 7),
    ]);
    assert!(shipped.entities[..9].iter().all(|e| *e == Spawn { on: e.on, at: e.at, ..Spawn::new(Kind::Cargo, Some(entity::CARGO), [0; 3], -1) }));
    assert!(shipped.entities[9..17].iter().all(|e| e.kind == Kind::Lamp));
    assert_eq!(shipped.entities[17..], [
        Spawn::new(Kind::Lift, Some(entity::DOOR), [0, 1220, 0], -1),
        Spawn { kind: Kind::Slab, hp: 200, armor: 2, at: [0, 2600, 0], on: -1 },
        Spawn { kind: Kind::Lift, hp: 300, armor: entity::IMMUNE, at: [0, 6750, 0], on: -1 },
        Spawn { kind: Kind::Lift, hp: 300, armor: entity::IMMUNE, at: [0, 7450, 0], on: -1 },
        Spawn::new(Kind::Boost, None, [-2200, 4550, 400], -1),
        Spawn::new(Kind::Health, None, [-2000, 5950, 400], -1),
    ]);
    assert_eq!([shipped.parts[0], shipped.parts[1]].map(|p| (p.target, p.mat[0])), [(17, 6), (18, 8)]);
    // crate-a as in #232, crate-b with two crates on it and one on those,
    // and a second boost.
    let (a, b) = (find(&map, "terminal-crate-a"), find(&map, "terminal-crate-b"));
    map.objects[a].durability = Some(entity::Durability { hp: 60, armor: 1 });
    map.objects[b].durability = Some(entity::CARGO);
    let first = map.objects.len();
    for (id, dx, z, on) in [("left", -30, 120, b), ("right", 30, 120, b), ("top", -30, 170, first)] {
        let mut o = map.objects[b].clone();
        (o.id, o.size, o.on) = (id.into(), [50; 3], Some(on));
        (o.at[0], o.at[2]) = (o.at[0] + dx, z);
        map.objects.push(o);
    }
    let mut boost = map.objects[find(&map, "terminal-boost")].clone();
    (boost.id, boost.at) = ("second".into(), [0, 3350, 0]);
    map.objects.push(boost);
    let t = level(&map);
    let crate_at = |x, z| [x, 4650, z];
    assert_eq!(t.entities[9..14], [
        Spawn { kind: Kind::Cargo, hp: 60, armor: 1, at: [-320, 4490, 0], on: -1 },
        Spawn { kind: Kind::Cargo, hp: 100, armor: 2, at: crate_at(-320, 0), on: -1 },
        Spawn { kind: Kind::Cargo, hp: 100, armor: 2, at: crate_at(-350, 120), on: 10 },
        Spawn { kind: Kind::Cargo, hp: 100, armor: 2, at: crate_at(-350, 170), on: 11 },
        Spawn { kind: Kind::Cargo, hp: 100, armor: 2, at: crate_at(-290, 120), on: 10 },
    ]);
    assert_eq!((t.lamp, t.entities.len()), (14, 29));
    assert_eq!(t.entities[26..28], [Spawn::new(Kind::Boost, None, [-2200, 4550, 400], -1), Spawn::new(Kind::Boost, None, [0, 3350, 0], -1)]);
    // Their triangles come in the same order, so a stack is one range.
    let targets: Vec<_> = t.parts.iter().map(|p| p.target).filter(|t| (0..14).contains(t)).collect();
    assert_eq!(targets, (0..14).collect::<Vec<i8>>());
    // The table holds 64.
    for _ in 0..36 {
        map.objects.push(map.objects[a].clone());
    }
    assert!(refusal(&map).starts_with("entity capacity: 65"), "{}", refusal(&map));
}

#[test]
fn maps_the_page_cannot_draw_are_refused() {
    let shipped = map("level");
    let edited = |edit: fn(&mut maps::Compiled)| {
        let mut m = shipped.clone();
        edit(&mut m);
        refusal(&m)
    };
    assert_eq!(edited(|m| m.objects.retain(|o| o.kind != ObjectKind::Door)), "the page needs exactly one door, found 0");
    assert_eq!(edited(|m| m.objects.push(m.objects[0].clone())), "the page needs exactly one door, found 2");
    assert_eq!(edited(|m| {
        let i = find(m, "terminal-crate-a");
        m.objects[i].kind = ObjectKind::Weapon;
    }), "the page has no weapon pickups: `terminal-crate-a`");
    assert_eq!(edited(|m| {
        let i = m.graph.openings.iter().position(|o| m.graph.rooms[o.room].id == "terminal/fork" && o.name == "w").unwrap();
        m.objects[0].index = i;
    }), "the page draws damage only on doors across Y: `bay-door`");
    let lift = |m: &maps::Compiled| m.graph.connectors.iter().position(|c| c.kind == graph::Kind::Lift).unwrap();
    assert_eq!(edited(|m| m.graph.connectors.iter_mut().for_each(|c| c.kind = graph::Kind::Join)), "the page needs exactly one lift, and two more for the airlock to an island, found 0");
    let mut m = shipped.clone();
    let k = lift(&m);
    m.graph.connectors[k].dir = [1, 0];
    assert_eq!(refusal(&m), "the page moves only a lift that is written from south to north");
    assert_eq!(edited(|m| m.baked = None), "the page needs one baked room");
    assert_eq!(edited(|m| m.breakable[2] = false), "baked room `start/corridor` needs exactly 4 lights, all breakable");
    // The shader changes ambient light once, at the first room with probes.
    assert_eq!(edited(|m| {
        let h = m.graph.rooms.iter().position(|r| r.id == "terminal/vault").unwrap();
        m.hosts[h].level = lights::NO_LEVEL;
    }), "room `terminal/vault` has no probes: it must lie before every room that has them");
}

#[test]
fn the_breach_map_ends_at_the_first_bay_behind_a_reinforced_door() {
    let (standard, breach) = (generate(&map("level")), generate(&map("breach")));
    // The terminal, the airlock and the porch reach 50 m past the first bay's far doorway.
    assert_eq!((standard.end, breach.end), (-8050, -3050));
    let (a, b) = (level(&map("level")).entities, level(&map("breach")).entities);
    assert_eq!((a[18].hp, a[18].armor, b[18].hp, b[18].armor), (200, 2, 300, 3));
    // Otherwise the same entities, up to the terminal's boost.
    assert_eq!((&a[..18], a[18].at, b.len()), (&b[..18], b[18].at, 19));
    assert!(breach.source.contains("const TERMINAL_START: f32 = -30.5;"), "nowhere has probes");
}

#[test]
fn walkers_come_last_and_share_their_kind() {
    let mut map = map("walker");
    let mut twin = map.objects[find(&map, "strider")].clone();
    (twin.id, twin.route) = ("twin".into(), vec![]);
    map.objects.insert(0, twin);
    let t = level(&map);
    assert_eq!(t.enemies.iter().map(|e| e.recipe.hp).collect::<Vec<_>>(), [45, 60, 60]);
    assert_eq!((t.kinds.len(), t.walkers[0].0, t.walkers[1].0), (1, 0, 0));
    assert!(t.walkers[0].1.is_empty() && t.walkers[1].1.len() > 10);
    let g = generate(&map);
    assert_eq!(g.enemies, 1656 + entity::LIMBS[0] + 2 * (entity::LIMBS[1] + entity::LIMBS[2]));
    assert!(g.source.contains("ENEMY_PARTS: usize = 14;") && g.source.contains("WALKER_VERTEX: usize = 1656;"));
    assert_eq!(generate(&self::map("level")).enemies, 1656);
}

#[test]
fn the_page_holds_each_mesh_in_use_once_and_its_operators() {
    let mut map = map("level");
    assert!(generate(&map).source.contains("MESHES: [&[i8]; 0] = [];") && generate(&map).source.contains("MESH_OPS: u8 = 0;"), "no level uses one yet");
    let first = map.objects.iter().position(|o| o.look.is_some()).unwrap();
    let block = |layer: i8, more: &[i8]| [&[mesh::HULL, layer, 0, 1, 0, 1, 0, 0, 1, 0, 1, 1], more].concat();
    let (plain, edited) = (block(2, &[]), block(3, &[mesh::SELECT, 1, mesh::EXTRUDE, 5]));
    // Two looks that number their meshes the other way round.
    for (meshes, faces) in [([plain.clone(), edited.clone()], [6, 10]), ([edited.clone(), plain.clone()], [10, 6])] {
        let mut object = map.objects[first].clone();
        let look = object.look.as_mut().unwrap();
        look.shapes = (0..2).map(|i| [entity::MESH + entity::COPY, i, 0, 0, 0, faces[i as usize], 0, 0, 0, 0, 0, 0]).collect();
        look.meshes = meshes.to_vec();
        look.parts.truncate(1);
        look.parts[0].vertices = 96;
        map.objects.push(object);
    }
    let g = generate(&map);
    assert!(g.source.contains(&format!("MESHES: [&[i8]; 2] = [&{plain:?}, &{edited:?}];")), "{}", g.source);
    assert!(g.source.contains("MESH_OPS: u8 = 11;"), "HULL, SELECT and EXTRUDE");
    assert!(g.source.contains("shapes: &[[11, 0, 0, 0, 0, 6, ") && g.source.contains("shapes: &[[11, 1, 0, 0, 0, 10, "));
}

#[test]
fn enemies_that_look_alike_share_a_model() {
    let mut map = map("level");
    let first = map.objects.iter().position(|o| o.look.is_some()).unwrap();
    let (mut tough, mut slim) = (map.objects[first].clone(), map.objects[first].clone());
    tough.enemy.as_mut().unwrap().hp = 90;
    let look = slim.look.as_mut().unwrap();
    look.shapes.truncate(8);
    look.parts.truncate(1);
    look.parts[0].vertices = 72;
    map.objects.extend([slim, tough]);
    let t = level(&map);
    assert_eq!((t.models.len(), t.enemies.iter().map(|e| (e.model, e.recipe.hp)).collect::<Vec<_>>()), (2, vec![(0, 45), (1, 45), (0, 90)]));
    let g = generate(&map);
    assert_eq!(g.enemies, 1656 + 72);
    assert!(g.source.contains("ENEMY_PARTS: usize = 9;") && g.source.contains("Model { first: 1656, shapes: "));
}

#[test]
fn copies_become_runs_only_where_they_save_the_page_bytes() {
    // No theme of the page's level scatters, so it keeps the plain loop.
    let mut m = map("level");
    let shipped = level(&m);
    assert_eq!(stored(shipped.parts.clone(), &shipped.scatters), (shipped.parts.clone(), vec![]));
    // The same details with a scatter after them, of more and more copies.
    let run = |count: usize| Run { state: 7, skip: 0, spread: [150, 200, 0], len: 1, draws: count as u8, turn: 1 };
    let mut with = |count: usize| {
        let at = m.structure;
        let panel = Part::new(BOX, [0, 4000, 300], [80, 10, 60], [0; 3], FIT);
        m.parts.splice(at..at, run(count).offsets().map(|d| scatter::moved(&panel, d)));
        m.scatters = vec![Scatter { at, run: run(count) }];
        let t = level(&m);
        m.parts.drain(at..at + count);
        t
    };
    // One copy's record stays, so `n` copies save `n - 1`.
    let n = break_even(1);
    let few = with(n);
    assert_eq!(stored(few.parts.clone(), &few.scatters), (few.parts, vec![]));
    let many = with(n + 1);
    let (parts, runs) = stored(many.parts.clone(), &many.scatters);
    assert_eq!((parts.len(), runs.len()), (many.parts.len() - n, 3));
    // The baked room's shell keeps its place from the end.
    assert_eq!(parts[many.baked - n], many.parts[many.baked]);
    let mut made = vec![];
    scatter::expand(&parts, &runs, |p| made.push(*p));
    assert_eq!(made, many.parts);
}
