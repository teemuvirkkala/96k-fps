use super::super::graph::Op;
use super::super::maps::{self, Catalog, ObjectDef};
use crate::rooms::entity::Durability;
use super::*;
use std::path::Path;
use std::collections::{HashMap, VecDeque};

fn reference_search(nav: &Nav, start: Node) -> Reach {
    let mut index = HashMap::new();
    let mut r = Reach { nodes: vec![start], parent: vec![u32::MAX], edges: vec![] };
    index.insert(start, 0u32);
    let mut queue = VecDeque::from([0u32]);
    let nx = nav.n[0] as i64;
    let cols = (nav.n[0] * nav.n[1]) as i64;
    while let Some(i) = queue.pop_front() {
        let (c, z) = r.nodes[i as usize];
        let x = c as i64 % nx;
        for (d, ok) in [(1, x + 1 < nx), (-1, x > 0), (nx, true), (-nx, true)] {
            let to = c as i64 + d;
            if !ok || to < 0 || to >= cols { continue; }
            if let Some(fz) = nav.step(z, to as u32) {
                let node = (to as u32, fz);
                if !index.contains_key(&node) {
                    index.insert(node, r.nodes.len() as u32);
                    r.parent.push(i);
                    queue.push_back(r.nodes.len() as u32);
                    r.nodes.push(node);
                }
            }
        }
    }
    r
}

#[test]
fn reverse_proof_uses_edges_outside_the_forward_tree() {
    // The parent tree is spawn -> a -> b; only the extra b -> spawn
    // transition makes every selected room position mutually reachable.
    let mut reach = Reach {
        nodes: vec![(0, 0), (1, 0), (2, 0)], parent: vec![],
        edges: vec![(1, 0), (2, 1), (0, 2)],
    };
    let starts = [Some((0, 0)), Some((1, 0)), Some((2, 0))];
    assert!(reach.returns_to_spawn(&starts));
    reach.edges.pop();
    assert!(!reach.returns_to_spawn(&starts));
}

#[test]
fn indexed_overlay_and_dense_search_match_full_reconstruction() {
    let catalog = catalog();
    for id in ["depot", "overpass", "gantry"] {
        let c = catalog.compile(catalog.map(id).unwrap()).unwrap();
        let g = &c.graph;
        let w = World::new(&c, parts(&c, &[]), bounds(g), [g.rooms[g.spawn].origin[0], g.rooms[g.spawn].origin[1]]);
        for closed in [vec![], vec![0]] {
            let open = vec![true; doors(&c).len()];
            let geo = w.geometry(&open, &closed);
            let mut all = parts(&c, &[]);
            all.extend(closed.iter().map(|&k| plug(g, k)));
            let full = Geometry::of(&all, &open);
            let nav = w.nav(&geo);
            let original = Nav::new(&full, bounds(g), [g.rooms[g.spawn].origin[0], g.rooms[g.spawn].origin[1]]);
            let start = nav.stand(g, g.spawn).unwrap();
            let reached = nav.search_with_path(start);
            let expected = reference_search(&original, start);
            assert_eq!(reached.nodes, expected.nodes, "{id} {closed:?}");
            assert_eq!(reached.parent, expected.parent, "{id} {closed:?}");
            for &(col, z) in &reached.nodes {
                assert_eq!(nav.probe(col, z + STEP), full.probe(nav.point(col), z + STEP), "{id} {closed:?}");
            }
        }
    }
}

fn catalog() -> Catalog {
    let mut c = maps::load(&Path::new(env!("CARGO_MANIFEST_DIR")).join("assets/maps"), "assets/maps").unwrap();
    c.weapons = maps::weapon_table(include_str!(concat!(env!("OUT_DIR"), "/weapons.txt")));
    c
}

fn source(id: &str) -> maps::MapSource {
    catalog().map(id).unwrap().clone()
}

fn compile(src: &maps::MapSource, extra: &[Part]) -> Result<Compiled, Vec<String>> {
    catalog().compile_with(src, extra).map_err(|e| e.iter().map(|d| d.to_string()).collect())
}

fn rejects(src: &maps::MapSource, extra: &[Part], expected: &[&str]) -> Vec<String> {
    let found = compile(src, extra).err().unwrap_or_default();
    for x in expected {
        assert!(found.iter().any(|f| f.contains(x)), "expected `{x}` in {found:#?}");
    }
    found
}

fn connector(g: &Graph, from: &str) -> usize {
    g.connectors.iter().position(|c| port(g, c.from) == from).unwrap()
}

// The rooms a player passes from the spawn to the exit with the listed
// connections closed, and the feet heights on the way.
fn walk(c: &Compiled, closed: &[usize]) -> Option<(Vec<String>, Vec<i32>)> {
    let g = &c.graph;
    let w = World::new(c, parts(c, &[]), bounds(g), [0, 0]);
    let geo = w.geometry(&[true; 8], closed);
    let nav = w.nav(&geo);
    let reach = nav.search_with_path(nav.stand(g, g.spawn).unwrap());
    let path = nav.path(g, &reach, g.exit)?;
    let rooms = nav.rooms_along(g, &path).iter().map(|&r| g.rooms[r].id.clone()).collect();
    Some((rooms, path.iter().map(|n| n.1).collect()))
}

#[test]
fn the_shipped_maps_pass_and_list_what_was_checked() {
    let c = catalog();
    for src in &c.maps {
        let compiled = c.compile(src).unwrap_or_else(|e| panic!("{e:#?}"));
        let v = &compiled.validation;
        let g = &compiled.graph;
        // All but the rooms behind glass, and all connections but the windows.
        assert_eq!(v.states.last().unwrap().rooms, g.reachable(g.spawn, &[]), "{}", src.map.id);
        assert_eq!(v.closed, g.connectors.iter().filter(|c| c.walkable()).count());
        assert!(compiled.listing().contains("CLOSED  "));
    }
    let freight = c.compile(c.map("freight").unwrap()).unwrap();
    assert_eq!(freight.validation.routes, [("loop".to_string(), 2)]);
    // Travel cycles are valid: the loop is a cycle of five connections.
    assert_eq!(freight.graph.loops(), 1);
}

#[test]
fn closing_each_branch_leaves_the_other_walkable() {
    let c = catalog().compile(&source("freight")).unwrap();
    let g = &c.graph;
    let (north, west) = (connector(g, "fork.n"), connector(g, "fork.w"));
    // Close fork.n: up the stairs, through both bends and down the ramp.
    let (rooms, heights) = walk(&c, &[north]).unwrap();
    assert_eq!(rooms, ["fork", "a", "b", "join"]);
    assert_eq!(*heights.iter().max().unwrap(), 400);
    // Close fork.w: through the cargo hall at Z=0.
    let (rooms, heights) = walk(&c, &[west]).unwrap();
    assert_eq!(rooms, ["fork", "cargo", "join"]);
    assert!(heights.iter().all(|&z| z == 0));
    // Close both: the exit is out of reach.
    assert!(walk(&c, &[north, west]).is_none());
}

#[test]
fn a_blocked_tunnel_fails_its_route_although_the_graph_connects() {
    let src = source("freight");
    let g = catalog().resolve(&src).unwrap().graph;
    // A wall across the upper tunnel at its midpoint, Y=1200.
    let blocker = Part::new(BOX, [-1950, 1190, 380], [300, 20, 340], [-1; 3], SOLID);
    assert!(g.reachable(g.spawn, &[connector(&g, "fork.n")])[g.exit], "the graph still connects");
    rejects(
        &src,
        &[blocker],
        &[
            "assets/maps/freight.json: routes[0].branches[1]: route `loop` branch 1 (fork → a → b → join) fails with the other branches closed: \
             `a` → `b` (a.n → b.s) is blocked: clearance 0 cm, needs 180 cm, from (-1800,1160,400) to (-1800,1240,400)",
        ],
    );
}

#[test]
fn a_low_beam_reports_the_obstructed_interval_and_clearance() {
    let mut src = source("freight");
    // A beam 150 cm over bend A's floor, across the head of the stairs.
    src.add_object("beam", ObjectDef::Cargo { room: "a".into(), at: [0, 0, 150], size: [600, 300, 100], breakable: None, bevel: false, mesh: None });
    let found = rejects(&src, &[], &["`fork` → `a` (fork.w → a.e) is blocked: clearance 150 cm, needs 180 cm, from (-1470,0,390) to (-1800,0,400)"]);
    assert!(found.iter().any(|f| f.starts_with("assets/maps/freight.json: routes[0].branches[1]")), "{found:#?}");
}

#[test]
fn the_overpass_crosses_with_no_automatic_transfer() {
    let c = catalog().compile(&source("overpass")).unwrap();
    let g = &c.graph;
    let stairs = connector(g, "e.n");
    // Lower floor and deck pass each other; only the stairs join them.
    let w = World::new(&c, parts(&c, &[]), bounds(g), [0, 0]);
    let geo = w.geometry(&[], &[stairs]);
    let nav = w.nav(&geo);
    for (from, to, other) in [("w", "e", "n"), ("s", "n", "w")] {
        let r = |id: &str| g.rooms.iter().position(|r| r.id == id).unwrap();
        let reached = nav.rooms(g, &nav.search(nav.stand(g, r(from)).unwrap()));
        assert!(reached[r(to)] && !reached[r(other)], "{from} → {to}");
    }
}

#[test]
fn a_deck_without_railings_leaks_onto_the_path_below() {
    let src = source("overpass");
    let compiled = catalog().resolve(&src).unwrap();
    let mut world = compiled.parts.clone();
    // Drop the deck's two railings: 5 cm wide, 100 cm tall, at Z=400.
    let before = world.len();
    world.retain(|p| !(p.size[2] == 100 && p.at[2] == 400 && p.flags & SOLID != 0));
    assert_eq!(before - world.len(), 2);
    let mut c = compiled.clone();
    c.objects.clear();
    let w = World::new(&c, world, bounds(&c.graph), [0, 0]);
    let g = &c.graph;
    let stairs = connector(g, "e.n");
    let geo = w.geometry(&[], &[stairs]);
    let nav = w.nav(&geo);
    let s = g.rooms.iter().position(|r| r.id == "s").unwrap();
    let reached = nav.rooms(g, &nav.search(nav.stand(g, s).unwrap()));
    assert!(reached[0], "walking off the deck lands on the lower bridge");
    // The validator names it as a leak through the closed stairs.
    let mut parts = c.parts.clone();
    parts.retain(|p| !(p.size[2] == 100 && p.at[2] == 400 && p.flags & SOLID != 0));
    let errors = check_world(&c, parts).unwrap_err();
    let text: Vec<_> = errors.iter().map(|d| d.to_string()).collect();
    assert!(
        text.iter().any(|t| t == "overpass.connections[2]: with e.n → ne.s closed, room `w` is still reachable from `s` at (-190,-180,100): an unintended connection"),
        "{text:#?}"
    );
}

#[test]
fn gates_open_in_states_and_need_a_weapon_in_reach() {
    // Both routes leave the fork through reinforced doors.
    let mut src = source("freight");
    for (id, port) in [("north", "fork.n"), ("west", "fork.w")] {
        src.add_object(id, ObjectDef::Door { port: port.into(), durability: Durability { hp: 300, armor: 3 } });
    }
    src.loadout = Some(vec!["splitrail".into(), "longrail".into()]);
    // The launcher lies at the spawn: breach both, then reach everything.
    let mut at_spawn = src.clone();
    at_spawn.add_object("launcher", ObjectDef::Weapon { weapon: "launcher".into(), room: "fork".into(), at: [100, 0, 0] });
    let c = catalog().compile(&at_spawn).unwrap();
    let states = &c.validation.states;
    assert_eq!(states.len(), 2);
    assert_eq!(states[0].rooms, [true, false, false, false, false]);
    // State 1 picked up the launcher and breached both doors with it.
    assert_eq!((states[0].weapons.clone(), states[1].weapons.clone(), states[1].opened.clone()), (vec![0, 1], vec![2], vec![0, 1]));
    assert!(states[1].rooms.iter().all(|&r| r));
    let listing = c.listing();
    assert!(listing.contains("STATE   0  opened=-  weapons=splitrail,longrail  rooms=fork\n"), "{listing}");
    assert!(listing.contains("STATE   1  opened=north,west  weapons=launcher  rooms=fork,cargo,a,b,join"), "{listing}");
    // The launcher only beyond its own gate: the exit is out of reach.
    let mut beyond = src.clone();
    beyond.add_object("launcher", ObjectDef::Weapon { weapon: "launcher".into(), room: "cargo".into(), at: [0, 0, 0] });
    rejects(
        &beyond,
        &[],
        &[
            "door `north` (armor 3) stays shut: the weapons in reach pierce at most 2; the launcher that pierces it lies beyond, in room `cargo`",
            "assets/maps/freight.json: exit: exit `join` is unreachable from spawn `fork`",
        ],
    );
    // A plain door opens with High Power shots.
    let mut plain = beyond.clone();
    for o in &mut plain.objects {
        if let ObjectDef::Door { durability, .. } = &mut o.1 {
            durability.armor = 2;
        }
    }
    assert!(catalog().compile(&plain).is_ok());
}

#[test]
fn breakable_cargo_needs_a_weapon_that_pierces_it() {
    let crate_with = |armor| ObjectDef::Cargo {
        room: "cargo".into(),
        at: [-320, 0, 0],
        size: [120; 3],
        breakable: Some(Durability { hp: 60, armor }),
        bevel: false,
        mesh: None,
    };
    // The launcher pierces 3, High Power 2.
    for (armor, launcher, best) in [(2, false, None), (3, true, None), (3, false, Some(2)), (4, true, Some(3))] {
        let mut src = source("freight");
        src.loadout = Some(vec!["splitrail".into(), "longrail".into()]);
        src.add_object("crate", crate_with(armor));
        if launcher {
            // A pickup in reach counts, as it does for doors.
            src.add_object("launcher", ObjectDef::Weapon { weapon: "launcher".into(), room: "b".into(), at: [0, 0, 0] });
        }
        match best {
            None => assert_eq!(super::armor(&compile(&src, &[]).unwrap(), 0), armor as u32),
            Some(best) => {
                rejects(&src, &[], &[&format!(
                    "assets/maps/freight.json: objects[0].armor: breakable cargo `crate` (armor {armor}) never breaks: the weapons in reach pierce at most {best}"
                )]);
            }
        }
    }
}

#[test]
fn secrets_are_optional_and_required_rooms_are_not_behind_them() {
    // Bend A and B as secrets: the exit and the hall need neither, but
    // the declared route may not pass them.
    let mut src = source("freight");
    src.secret[2] = true;
    src.secret[3] = true;
    rejects(&src, &[], &["routes[0].branches[1]: passes secret room `a`"]);
    src.routes.clear();
    let c = catalog().compile(&src).unwrap();
    assert!(c.validation.states[0].rooms[2] && c.validation.states[0].rooms[3], "secrets are still reached");
    // The cargo hall as a secret: the route through it is required.
    let mut src = source("freight");
    src.routes.clear();
    src.secret[1] = true;
    assert!(catalog().compile(&src).is_ok(), "join is still reachable by the service route");
    src.secret[2] = true;
    rejects(&src, &[], &["room `b` is reachable only through secret rooms"]);
    let mut src = source("freight");
    src.secret[0] = true;
    rejects(&src, &[], &["assets/maps/freight.json: spawn: the spawn `fork` cannot be secret"]);
}

#[test]
fn spawns_landings_and_routes_are_checked() {
    // A crate on the spawn.
    let mut src = source("freight");
    src.add_object("crate", ObjectDef::Cargo { room: "fork".into(), at: [0, 0, 0], size: [140, 140, 140], breakable: None, bevel: false, mesh: None });
    rejects(&src, &[], &["assets/maps/freight.json: spawn: the spawn in `fork` at (0,0,0) is obstructed: clearance 0 cm, needs 180 cm"]);
    // Branches must be independent and connected.
    let mut src = source("freight");
    src.routes[0].branches[1] = vec!["fork".into(), "cargo".into(), "join".into()];
    rejects(&src, &[], &["routes[0].branches[1]: shares room `cargo` with branch 0: branches must be independent"]);
    src.routes[0].branches[1] = vec!["fork".into(), "b".into(), "join".into()];
    rejects(&src, &[], &["routes[0].branches[1][1]: no connection joins `fork` and `b`"]);
    src.routes[0].branches[1] = vec!["fork".into(), "a".into(), "b".into()];
    rejects(&src, &[], &["every branch starts and ends in the same rooms as branch 0"]);
}

#[test]
fn a_doorway_above_the_floor_needs_a_landing() {
    // Bend A gets a 100 cm sill under its east doorway and sinks 100 cm,
    // so the stairs still meet it at Z=400 but stop above its floor. The
    // upper route follows it down; the ramp loses 300 cm instead.
    let mut cat = catalog();
    let mut ledge = cat.templates[0].clone();
    ledge.id = "ledge".into();
    ledge.size = Some([600, 600, 500]);
    ledge.ports.as_mut().unwrap()[2].sill = 100;
    cat.templates.push(ledge);
    let mut src = source("freight");
    src.map.rooms[2].template = "ledge".into();
    for r in [2, 3] {
        src.map.rooms[r].at[2] = 300;
    }
    src.map.connections[4].op = Op::Ramp { width: 300, length: 1200, rise: -300, railings: true };
    let found: Vec<String> = cat.compile(&src).unwrap_err().iter().map(|d| d.to_string()).collect();
    assert_eq!(found, ["assets/maps/freight.json: connections[2]: `a.e` opens 100 cm above the floor of `a` with no landing or steps: a one-way drop"]);
}
