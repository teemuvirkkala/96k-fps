use super::*;

fn freight_graph() -> Graph {
    compile(&templates(), &freight()).unwrap()
}

fn errors(templates: &[Template], map: &Map) -> Vec<String> {
    compile(templates, map).unwrap_err().iter().map(|d| d.to_string()).collect()
}

fn rejects(edit: impl FnOnce(&mut Vec<Template>, &mut Map), expected: &str) {
    let (mut t, mut m) = (templates(), freight());
    edit(&mut t, &mut m);
    let found = errors(&t, &m);
    assert!(found.iter().any(|e| e.contains(expected)), "expected `{expected}` in {found:#?}");
}

fn room(g: &Graph, id: &str) -> usize {
    g.rooms.iter().position(|r| r.id == id).unwrap()
}

#[test]
fn freight_loop_resolves_the_worked_example() {
    let g = freight_graph();
    assert_eq!((g.rooms.len(), g.openings.len(), g.connectors.len(), g.loops()), (5, 20, 5, 1));
    // The hall inherits its ports and recomputes the face centres.
    let cargo = &g.rooms[1];
    let s = &g.openings[cargo.openings[1]];
    assert_eq!((s.name.as_str(), s.center), ("s", [0, 600, 0]));
    let runs: Vec<_> = g.connectors.iter().map(|c| (c.kind, c.run, c.rise)).collect();
    assert_eq!(
        runs,
        [
            (Kind::Corridor, 300, 0),
            (Kind::Corridor, 300, 0),
            (Kind::Stairs, 1200, 400),
            (Kind::Corridor, 1800, 0),
            (Kind::Ramp, 1200, -400),
        ]
    );
    // Ten openings are used, the other ten are sealed.
    assert_eq!(g.openings.iter().filter(|o| o.connector.is_none()).count(), 10);
    let listing = g.listing();
    let stairs = "STAIRS  from=0.w  to=2.e  start=(-300,0,0)  dir=(-1,0)\n        \
                  width=300  count=20  tread=60  risePerStep=20\n        end=(-1500,0,400)";
    assert!(listing.contains(stairs), "{listing}");
    // Counted by expanding the lowered parts: per room a deck, ceiling and
    // lamp, walls, and per doorway a lintel and two jambs; the stairs and
    // ramp each cap their shaft over the lower room, and they
    // are the only sloped supports.
    assert_eq!(g.budget, Budget { solids: 68, supports: 2, lights: 5, vertices: 2814 });
}

#[test]
fn each_route_connects_while_the_other_is_blocked() {
    let g = freight_graph();
    let (fork, join) = (room(&g, "fork"), room(&g, "join"));
    let main = [0, 1];
    let service = [2, 3, 4];
    for blocked in [&main[..], &service[..]] {
        assert!(g.reachable(fork, blocked)[join]);
        assert!(g.reachable(join, blocked)[fork], "backwards");
    }
    // Blocking one edge of each route cuts the loop.
    assert!(!g.reachable(fork, &[1, 3])[join]);
    assert!(!g.reachable(join, &[0, 4])[fork]);
}

#[test]
fn compilation_is_deterministic() {
    let (a, b) = (freight_graph(), freight_graph());
    assert_eq!(a, b);
    assert_eq!(a.records(), b.records());
    assert_eq!(a.records()[..6], [2, 5, 20, 5, 0, 4]);
    assert_eq!(a.records().len(), 6 + 5 * 10 + 20 * 8 + 5 * 17);
}

#[test]
fn rotated_and_translated_maps_keep_their_connections() {
    let base = freight_graph();
    for turn in 0..4 {
        let offset = [700, -1300, 200];
        let g = compile(&templates(), &transformed(&freight(), turn, offset)).unwrap();
        for (a, b) in base.openings.iter().zip(&g.openings) {
            let [x, y] = rotate([a.center[0], a.center[1]], turn);
            assert_eq!(b.center, [x + offset[0], y + offset[1], a.center[2] + offset[2]]);
            assert_eq!((b.face, b.connector), (a.face.turned(turn), a.connector));
        }
        for (a, b) in base.connectors.iter().zip(&g.connectors) {
            assert_eq!((b.run, b.rise, b.dir), (a.run, a.rise, rotate(a.dir, turn)));
        }
        assert_eq!(g.budget, base.budget);
    }
}

#[test]
fn overpass_crosses_without_connecting_floors() {
    for turn in 0..4 {
        let map = transformed(&overpass(400), turn, [-900, 2500, 100]);
        let g = compile(&templates(), &map).unwrap();
        let (lower, deck) = (&g.connectors[0], &g.connectors[1]);
        let (a, b) = (lower.volume(), deck.volume());
        // The deck passes over the lower passage with room for its slab.
        assert!(b[2] - a[5] >= WALL && a[2] == 100 && b[2] == 500);
        // Blocking the stairs leaves the floors disconnected.
        let (w, n) = (room(&g, "w"), room(&g, "n"));
        assert!(g.reachable(w, &[])[n]);
        assert!(!g.reachable(w, &[2])[n] && !g.reachable(n, &[2])[w]);
    }
    // Lowering the deck by a metre runs it into the passage below.
    let low = errors(&templates(), &overpass(300));
    assert_eq!(low, ["overpass.connections[1]: intersects overpass.connections[0] with less than 20 cm between them: an unintended connection"]);
}

#[test]
fn diagnose_missing_endpoints() {
    rejects(|_, m| m.connections[2].to = "a.x".into(), "freight.connections[2][1]: unknown port `a.x` (room `a` has n, s, e, w)");
    rejects(|_, m| m.connections[0].from = "nowhere.n".into(), "freight.connections[0][0]: unknown room `nowhere`");
    rejects(|_, m| m.connections[0].from = "fork".into(), "is not `room.port`");
    rejects(|_, m| m.connections[1].to = "join.w".into(), "freight.connections[4][1]: `join.w` is already connected by connections[1]");
    rejects(|_, m| m.spawn = "lift".into(), "freight.spawn: unknown room `lift`");
    rejects(|_, m| m.rooms[2].template = "bend".into(), "freight.rooms[2].template: unknown template `bend`");
    rejects(|_, m| m.rooms[3].id = "a".into(), "freight.rooms[3].id: duplicate room ID `a`");
    // A connection still finds the first of the two.
    rejects(|_, m| m.rooms.push(m.rooms[0].clone()), "duplicate room ID");
}

#[test]
fn diagnose_incompatible_joins() {
    // Facing the same way.
    rejects(|_, m| m.rooms[2].turn = 2, "`fork.w` faces -X but `a.e` faces -X");
    // Shift the upper tunnel sideways.
    rejects(|_, m| m.rooms[3].at[0] += 100, "offset");
    rejects(|_, m| m.connections[0].op = Op::Corridor { width: 250 }, "connector width 250 does not match the 300 cm openings");
    rejects(|_, m| m.rooms[3].at[2] = 420, "freight.connections[3][2]: a corridor needs a level gap");
    rejects(
        |_, m| m.connections[2].op = Op::Stairs { width: 300, steps: 10, step_height: 40, step_depth: 120, railings: false },
        "exceed the 30 cm step limit",
    );
    rejects(
        |_, m| m.connections[2].op = Op::Stairs { width: 300, steps: 20, step_height: 20, step_depth: 50, railings: false },
        "freight.connections[2][2]: fork.w → a.e: the openings are 1200 cm apart, but 20 steps of 50 cm cover 1000",
    );
    // Written backwards, the ramp climbs.
    rejects(|_, m| m.connections[4] = Edge::new("join.w", "b.e", m.connections[4].op), "join.w → b.e: a ramp rising -400 cm from Z=0 ends at Z=-400, but `b.e` is at Z=400");
    // One step short of the 4 m climb (#155).
    rejects(
        |_, m| m.connections[2].op = Op::Stairs { width: 300, steps: 19, step_height: 20, step_depth: 60, railings: true },
        "freight.connections[2][2]: fork.w → a.e: expected +400 cm, got +380 from 19 steps of 20 cm",
    );
    rejects(
        |_, m| m.connections[4].op = Op::Ramp { width: 300, length: 1200, rise: 400, railings: true },
        "freight.connections[4][2]: b.e → join.w: a ramp rising +400 cm from Z=400 ends at Z=800, but `join.w` is at Z=0",
    );
    rejects(|t, _| t[0].ports.as_mut().unwrap()[3].width = 280, "opening widths 300 and 280 differ");
}

#[test]
fn diagnose_templates_and_volumes() {
    rejects(|t, _| t[0].extends = Some("hall".into()), "templates.junction.extends: inheritance cycle junction → hall → junction");
    rejects(|t, _| t[1].extends = Some("bend".into()), "templates.hall.extends: unknown template `bend`");
    rejects(|t, _| t[0].ports.as_mut().unwrap()[1].name = "n".into(), "templates.junction.ports.n: duplicate port name");
    rejects(|t, _| t[0].ports.as_mut().unwrap()[0].offset = 200, "templates.junction.ports.n.width");
    rejects(|t, _| t[0].ports.as_mut().unwrap()[0].height = 460, "templates.junction.ports.n.height");
    rejects(|t, _| t[1].size = Some([1000, 1201, 600]), "templates.hall.size");
    // A hall wide enough to reach the upper tunnel would open a lateral
    // shortcut between the routes.
    rejects(
        |_, m| m.rooms[1].size = Some([3400, 1200, 600]),
        "freight.connections[3]: intersects freight.rooms[1] with less than 20 cm",
    );
    // A dead end with no connection is unreachable.
    rejects(|_, m| m.rooms.push(RoomDef::new("store", "junction", [-4000, 0, 400])), "room `store` is unreachable from the spawn");
    let errors = compile_within(&templates(), &freight(), Budget { lights: 4, ..Budget::CAPACITY }).unwrap_err();
    assert_eq!(errors[0].to_string(), "freight: 5 lights exceed the capacity of 4");
    // Counts come from the generated parts, so one solid too many fails the build.
    let errors = compile_within(&templates(), &freight(), Budget { solids: 67, ..Budget::CAPACITY }).unwrap_err();
    assert_eq!(errors[0].to_string(), "freight: 68 solids exceed the capacity of 67");
}

#[test]
fn decks_keep_their_slab_clear_of_paths_below() {
    // At 360 cm the deck clears the 300 cm passage by 60 cm: room for a
    // 50 cm girder but not a 70 cm one.
    let with = |thickness| {
        let mut map = overpass(360);
        map.connections[1].op = Op::Bridge { width: 300, railings: true, thickness };
        compile(&templates(), &map)
    };
    assert!(with(WALL).is_ok() && with(50).is_ok());
    let errors: Vec<_> = with(70).unwrap_err().iter().map(|d| d.to_string()).collect();
    assert_eq!(errors, ["overpass.connections[1]: intersects overpass.connections[0] with less than 20 cm between them: an unintended connection"]);
    let errors = with(0).unwrap_err();
    assert!(errors[0].to_string().contains("deck 0 cm thick is outside 5..=100 cm"), "{errors:?}");
    // The deck hangs from the walking surface, so the listing and the
    // part both carry the depth.
    let g = with(50).unwrap();
    assert!(g.listing().contains("BRIDGE  from=2.n  to=3.s  start=(0,-1200,360)  dir=(0,1)\n        width=300  run=2400  deck=50  railings=true"));
    assert!(g.parts().iter().any(|p| p.at[2] == 310 && p.size[2] == 50));
}

#[test]
fn platforms_are_open_decks_with_railings_around_their_openings() {
    let mut t = templates();
    let port = |name, face| PortDef::new(name, face, 300, 300);
    t.push(Template {
        id: "landing".into(),
        size: Some([600, 600, 300]),
        ports: Some(vec![port("n", Face::North), port("s", Face::South), port("e", Face::East)]),
        platform: Some(Platform { thickness: 30, railings: true }),
        ..Template::default()
    });
    // Bend B of the freight loop as an open landing: the tunnel arrives
    // from the south, the ramp leaves east, and the north stays railed.
    let mut map = freight();
    map.rooms[3].template = "landing".into();
    let g = compile(&t, &map).unwrap();
    let b = &g.rooms[3];
    assert_eq!(b.platform, Some(Platform { thickness: 30, railings: true }));
    assert!(g.listing().contains("size=(600,600,300)  platform deck=30 railings=true"));
    let [x0, y0, z0, x1, y1, _] = b.volume();
    let inside = |p: &Part| (x0 - 5..=x1 + 5).contains(&(p.at[0] as i32)) && (y0 - 5..=y1 + 5).contains(&(p.at[1] as i32)) && p.at[2] as i32 >= z0 - 30 && (p.at[2] as i32) <= z0;
    let mine: Vec<_> = g.parts().into_iter().filter(|p| inside(p) && p.kind == BOX && p.turn == 0).collect();
    // A deck 30 cm deep and five railings: the full west side, the
    // north side, the east side either side of the ramp and the south
    // side either side of the tunnel. No walls, ceiling or lamp.
    let sizes: Vec<_> = mine.iter().map(|p| (p.at.map(i32::from), p.size.map(i32::from))).collect();
    assert_eq!(
        sizes,
        [
            ([-2100, 2100, 370], [600, 600, 30]),
            ([-1500, 2095, 400], [5, 155, 100]),
            ([-1500, 2550, 400], [5, 155, 100]),
            ([-2100, 2700, 400], [600, 5, 100]),
            ([-2105, 2095, 400], [5, 610, 100]),
            ([-2100, 2095, 400], [150, 5, 100]),
            ([-1650, 2095, 400], [150, 5, 100]),
        ]
    );
    assert!(mine.iter().all(|p| p.flags & SOLID != 0 && p.flags & LIGHT == 0));
    assert_eq!(g.budget.lights, 4);
    // A platform's openings are at deck level, and its deck is bounded.
    let n = &mut t[2].ports.as_mut().unwrap()[0];
    (n.sill, n.height) = (20, 280);
    t[2].platform = Some(Platform { thickness: 120, railings: false });
    let errors: Vec<_> = compile(&t, &map).unwrap_err().iter().map(|d| d.to_string()).collect();
    assert_eq!(
        errors,
        [
            "templates.landing.platform.thickness: deck 120 cm thick is outside 5..=100 cm",
            "templates.landing.ports.n.sill: a platform's openings are at deck level",
        ]
    );
}

#[test]
fn stairs_stay_within_the_walkable_slope() {
    rejects(
        |_, m| {
            m.rooms[2].at[0] = -600;
            m.rooms[3].at[0] = -600;
            m.connections[2].op = Op::Stairs { width: 300, steps: 20, step_height: 20, step_depth: 0, railings: false };
        },
        "20 steps of 20 × 0 cm exceed the 30 cm step limit or are empty",
    );
    // 15 cm treads under 20 cm risers climb at 53 degrees.
    let mut map = freight();
    for r in &mut map.rooms[2..4] {
        r.at[0] = -600;
    }
    map.connections[2].op = Op::Stairs { width: 300, steps: 20, step_height: 20, step_depth: 15, railings: false };
    let found = errors(&templates(), &map);
    assert!(found.contains(&"freight.connections[2][2]: 20 cm steps on 15 cm treads are steeper than the walkable limit".into()), "{found:#?}");
}

#[test]
fn optional_dead_end_and_join_rooms() {
    let mut map = freight();
    // A store off the upper tunnel's bend, sharing a doorway with it.
    map.rooms.push(RoomDef::new("store", "junction", [-2400, 0, 400]));
    map.connections.push(Edge::new("a.w", "store.e", Op::Join));
    let g = compile(&templates(), &map).unwrap();
    assert_eq!((g.connectors[5].kind, g.connectors[5].run, g.loops()), (Kind::Join, 0, 1));
    assert!(g.listing().contains("JOIN    from=2.w  to=5.e  at=(-2100,0,400)"));
    // The store hangs off the service route only.
    assert!(!g.reachable(room(&g, "store"), &[2, 3])[0]);
}

/// The freight loop with its cargo hall as a vault of the corridor's size.
fn vaulted() -> (Vec<Template>, Map) {
    let (mut t, m) = (templates(), freight());
    t[1].size = Some([1000, 1200, 620]);
    t[1].shell = Some(Shell { spring: 320, flare: 100, strip: true, ribs: None });
    (t, m)
}

#[test]
fn a_vault_lowers_to_a_deck_a_shell_and_two_wide_end_walls() {
    let (t, m) = vaulted();
    let box_hall = Shell { spring: 320, flare: 0, strip: false, ribs: None };
    assert_eq!([0, 300, 500, 600, 601, -500].map(|x| clear_height(t[1].shell, [1000, 1200, 620], x)), [620, 579, 485, 320, 0, 485]);
    assert_eq!(clear_height(None, [1000, 1200, 620], 700), 620);
    for turn in 0..4 {
        let g = compile(&t, &transformed(&m, turn, [700, -1300, 200])).unwrap();
        let r = &g.rooms[1];
        // The clear volume stays the box over the deck; other rooms and
        // the lights see the flared walls too.
        let (v, o) = (r.volume(), r.outer());
        let k = turn as usize % 2;
        assert_eq!((v[k + 3] - v[k], v[4 - k] - v[1 - k]), (1000, 1200));
        assert_eq!((o[k + 3] - o[k], o[4 - k] - o[1 - k], o[5]), (1200, 1200, v[5]));
        let mine: Vec<_> = g.parts().into_iter().filter(|p| {
            let far = p.point(p.size.map(i32::from));
            (0..2).all(|k| p.at[k] as i32 + far[k] > 2 * v[k] - 40 && p.at[k] as i32 + far[k] < 2 * v[k + 3] + 40)
        }).collect();
        let kinds: Vec<_> = mine.iter().map(|p| (p.kind, p.size.map(i32::from))).collect();
        let deck = if k == 0 { [1000, 1200, 20] } else { [1200, 1000, 20] };
        let end = (WALL_KIND, [1200, 20, 660]);
        assert_eq!(kinds, [(BOX, deck), (VAULT, [1000, 1200, 620]), (BOX, [140, 70, 20]), end, end], "turn {turn}");
        assert_eq!((mine[1].arg, mine[1].turn), ([320, 100, 20, 0], turn));
        // Two boxes stand beside the deck, each 100 cm of slope and a wall wide.
        let c = Count::of(&mine[1..2]);
        assert_eq!((c.vertices, c.solids), (6 * 31, 2));
        assert!(g.listing().contains("  shell=vault spring=320 flare=100 strip=true\n"));
    }
    // Without strips there are two quads less. Without a flare the boxes
    // still stand a wall thick.
    let (mut t, m) = vaulted();
    t[1].shell = Some(box_hall);
    let g = compile(&t, &m).unwrap();
    let c = Count::of(&g.parts().into_iter().filter(|p| p.kind == VAULT).collect::<Vec<_>>());
    assert_eq!((c.vertices, c.solids), (6 * 29, 2));
}

#[test]
fn flared_walls_keep_clear_of_other_rooms() {
    // A store beside the hall, as far as a wall allows, then 2 cm closer.
    let near = |shell: bool, x: i32| {
        let (mut t, mut m) = vaulted();
        if !shell {
            t[1].shell = None;
        }
        m.rooms.push(RoomDef::new("store", "junction", [x, 1200, 0]));
        errors(&t, &m).iter().any(|e| e == "freight.rooms[5]: intersects freight.rooms[1] with less than 20 cm between them: an unintended connection")
    };
    let clear = 600 + WALL + 300;
    assert_eq!([near(true, clear), near(true, clear - 2), near(true, -clear), near(true, 2 - clear)], [false, true, false, true]);
    // Only the flared walls touch: the box hall leaves room there.
    assert!(!near(false, clear - 2));
    // In front of its ends the vault is as long as its deck.
    let (t, mut m) = vaulted();
    m.connections.remove(0);
    m.connections[0].from = "cargo.n".into();
    m.rooms[0].at = [0, 1200 - 600 - WALL - 300, 0];
    assert!(!errors(&t, &m).iter().any(|e| e.contains("freight.rooms[1]: intersects freight.rooms[0]")));
}

#[test]
fn diagnose_vaults() {
    let fails = |edit: &dyn Fn(&mut Vec<Template>, &mut Map), expected: &str| {
        let (mut t, mut m) = vaulted();
        edit(&mut t, &mut m);
        let found = errors(&t, &m);
        assert!(found.iter().any(|e| e.contains(expected)), "expected `{expected}` in {found:#?}");
    };
    let shell = |spring, flare| Some(Shell { spring, flare, strip: true, ribs: None });
    fails(&|t, _| t[1].shell = shell(620, 100), "templates.hall.shell.spring: the arch starts at 620 cm, not below its 620 cm peak");
    fails(&|t, _| t[1].shell = shell(112, 100), "templates.hall.shell.spring: the arch starts at 112 cm, not above the 112 cm");
    fails(&|t, _| (t[1].size, t[1].shell) = (Some([1000, 1200, 200]), shell(120, 0)), "templates.hall.shell.spring: the arch is 120 cm high at the deck's edge, below the 180 cm body height");
    fails(&|_, m| m.rooms[1].size = Some([1000, 1200, 300]), "freight.rooms[1].size (shell.spring): the arch starts at 320 cm, not below its 300 cm peak");
    fails(&|t, _| t[1].platform = Some(Platform { thickness: 20, railings: true }), "templates.hall.shell: a platform has no walls to shape");
    // A doorway must fit under the arch, not only under the peak.
    let tall = |t: &mut Vec<Template>, width, height| t[1].ports = Some(vec![PortDef::new("n", Face::North, width, height), PortDef::new("s", Face::South, 300, 300)]);
    fails(&|t, _| tall(t, 1000, 490), "templates.hall.ports.n.height: opening up to 490 cm passes the arch, 485 cm high at its corner 500 cm");
    fails(&|t, m| (t[1].shell, m.rooms[1].size) = (shell(200, 100), Some([400, 1200, 310])), "freight.rooms[1].size (port n.height): opening up to 300 cm passes the arch, 295 cm high at its corner 150 cm");
    // The curved sides take no connection, also in a turned room.
    for turn in 0..4 {
        let (t, mut m) = vaulted();
        m.rooms.push(RoomDef::new("store", "junction", [1300, 1200, 0]));
        m.connections.push(Edge::new("cargo.e", "store.w", Op::Corridor { width: 300 }));
        let found = errors(&t, &transformed(&m, turn, [0; 3]));
        assert_eq!(found, ["freight.connections[5][0]: `cargo.e` is in a curved side of the vault: only its two ends, +Y and -Y, can have connected ports"]);
    }
}

/// The freight map with a window from the fork into a booth that nothing else joins.
pub(crate) fn windowed() -> (Vec<Template>, Map) {
    let (mut t, mut m) = (templates(), freight());
    let window = |name, face| PortDef { sill: 124, ..PortDef::new(name, face, 200, 108) };
    let mut fork = t[0].clone();
    fork.id = "fork".into();
    fork.ports.as_mut().unwrap()[2] = window("e", Face::East);
    t.push(fork);
    t.push(Template { id: "booth".into(), size: Some([300, 500, 300]), ports: Some(vec![window("w", Face::West)]), ..Template::default() });
    m.rooms[0].template = "fork".into();
    m.rooms.push(RoomDef::new("booth", "booth", [450, 0, 0]));
    m.connections.push(Edge::new("fork.e", "booth.w", Op::Window));
    (t, m)
}

#[test]
fn a_window_shows_a_room_and_closes_its_opening_with_glass() {
    let (t, m) = windowed();
    let g = compile(&t, &m).unwrap_or_else(|e| panic!("{e:#?}"));
    let booth = room(&g, "booth");
    // Nobody gets there, and it closes no loop.
    assert_eq!((g.reachable(g.spawn, &[])[booth], g.loops()), (false, 1));
    let glass: Vec<_> = g.parts().into_iter().filter(|p| p.mat[0] == GLASS).collect();
    assert_eq!(glass.len(), 1);
    assert_eq!((glass[0].at, glass[0].size, glass[0].mat, glass[0].flags & SOLID, glass[0].target), ([299, -100, 124], [2, 200, 108], [GLASS, -1, -1], SOLID, -1));
    // Each room builds its half of the wall around it, so no two faces share a place.
    let walls: Vec<_> = g.parts().into_iter().filter(|p| p.kind == WALL_KIND && p.arg[1] == 200).map(|p| (p.at[0], p.size[1])).collect();
    assert_eq!(walls, [(300, 10), (300, 10)]);
    assert!(g.listing().contains("WINDOW  from=0.e  to=5.w  at=(300,0,124)  size=(200,108)"), "{}", g.listing());
    // Any turn of the map keeps the pane in its opening.
    for turn in 1..4 {
        assert!(compile(&t, &transformed(&m, turn, [700, -1300, 200])).is_ok(), "turn {turn}");
    }
}

#[test]
fn diagnose_windows() {
    let refuses = |edit: &dyn Fn(&mut Vec<Template>, &mut Map), expected: &str| {
        let (mut t, mut m) = windowed();
        edit(&mut t, &mut m);
        let found = errors(&t, &m);
        assert!(found.iter().any(|e| e.contains(expected)), "expected `{expected}` in {found:#?}");
    };
    // A doorway needs a body's height, and an opening near the floor always does.
    refuses(&|_, m| m.connections[5].op = Op::Join, "opening clearance 108 cm is below the 180 cm body height: only a window can be lower");
    refuses(&|t, _| t[3].ports.as_mut().unwrap()[0].sill = 20, "booth.ports.w.height: opening clearance 108 cm is below the 180 cm body height");
    refuses(&|_, m| m.rooms[5].at[0] += 100, "a join needs coincident openings, found a 100 cm gap");
    // A room that no window or doorway joins is still a mistake.
    refuses(&|_, m| drop(m.connections.pop()), "booth");
}
