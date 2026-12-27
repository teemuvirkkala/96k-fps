use super::super::graph::{freight, templates, Budget, Kind};
use super::*;
use std::path::PathBuf;

fn assets() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("assets/maps")
}

fn weapons() -> Vec<Weapon> {
    weapon_table(include_str!(concat!(env!("OUT_DIR"), "/weapons.txt")))
}

fn catalog() -> Catalog {
    let mut c = load(&assets(), "assets/maps").unwrap_or_else(|e| panic!("{e:#?}"));
    c.weapons = weapons();
    c
}

fn compiled(id: &str) -> Compiled {
    let c = catalog();
    c.compile(c.map(id).unwrap()).unwrap_or_else(|e| panic!("{e:#?}"))
}

/// Copy assets/maps to a fresh directory, apply text edits, then load
/// and compile every map. Returns the compiled maps or the diagnostics.
fn build(edits: &[(&str, &str, &str)]) -> Result<Vec<Compiled>, Vec<String>> {
    edited_assets(edits, |dir| {
        load(dir, "maps").and_then(|mut c| {
            c.weapons = weapons();
            let (mut out, mut errors) = (vec![], vec![]);
            for m in &c.maps {
                match c.compile(m) {
                    Ok(g) => out.push(g),
                    Err(e) => errors.extend(e),
                }
            }
            if errors.is_empty() { Ok(out) } else { Err(errors) }
        })
    })
}

/// JSON without the spaces and line ends between its tokens.
fn compact(json: &str) -> String {
    let (mut quoted, mut escaped) = (false, false);
    json.chars()
        .filter(|&c| {
            if !escaped && c == '"' {
                quoted = !quoted;
            }
            escaped = quoted && !escaped && c == '\\';
            quoted || !c.is_ascii_whitespace()
        })
        .collect()
}

/// Load the edited sources without compiling them.
fn loaded(edits: &[(&str, &str, &str)]) -> Result<Catalog, Vec<String>> {
    edited_assets(edits, |dir| load(dir, "maps"))
}

fn edited_assets<T>(edits: &[(&str, &str, &str)], f: impl FnOnce(&Path) -> Result<T, Vec<Diagnostic>>) -> Result<T, Vec<String>> {
    static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let n = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let top = std::env::temp_dir().join(format!("maps-{}-{n}", std::process::id()));
    let dir = top.join("maps");
    let _ = std::fs::remove_dir_all(&top);
    for sub in ["", "rooms", "assemblies", "fixtures", "fixture-templates", "themes", "../enemies", "../meshes"] {
        std::fs::create_dir_all(dir.join(sub)).unwrap();
        for f in std::fs::read_dir(assets().join(sub)).unwrap() {
            let f = f.unwrap();
            if f.file_type().unwrap().is_file() {
                std::fs::copy(f.path(), dir.join(sub).join(f.file_name())).unwrap();
            }
        }
    }
    for (file, from, to) in edits {
        let path = dir.join(file);
        let mut text = std::fs::read_to_string(&path).unwrap();
        // An edit is written without spaces, however the recipe is formatted.
        if !text.contains(from) {
            text = compact(&text);
        }
        assert!(text.contains(from), "`{from}` not in {file}");
        std::fs::write(&path, text.replacen(from, to, 1)).unwrap();
    }
    let result = f(&dir);
    std::fs::remove_dir_all(&top).unwrap();
    result.map_err(|e| e.iter().map(|d| d.to_string()).collect())
}

fn edited(edits: &[(&str, &str, &str)]) -> Vec<String> {
    build(edits).err().unwrap_or_default()
}

fn rejects(edits: &[(&str, &str, &str)], expected: &str) {
    let found = edited(edits);
    assert!(found.iter().any(|e| e.contains(expected)), "expected `{expected}` in {found:#?}");
}

#[test]
fn the_json_freight_map_is_the_worked_example() {
    let c = catalog();
    assert_eq!(c.default, "freight");
    let ids: Vec<_> = c.maps.iter().map(|m| m.map.id.as_str()).collect();
    assert_eq!(ids, ["freight", "depot", "overpass", "gantry", "crossing", "level", "breach", "walker"]);
    // The same typed input as the in-memory fixture of #150.
    let g = compiled("freight").graph;
    let reference = graph::compile(&templates(), &freight()).unwrap();
    assert_eq!(g.records(), reference.records());
    assert_eq!(g.listing(), reference.listing());
    assert_eq!(g.budget, reference.budget);
}

#[test]
fn two_layouts_from_data_alone() {
    let (freight, depot) = (compiled("freight"), compiled("depot"));
    // The depot widens the cargo hall with a template variant and places
    // the upper service route as an assembly instance.
    let hall = |c: &Compiled| c.graph.rooms.iter().find(|r| r.id == "cargo").unwrap().size;
    assert_eq!((hall(&freight), hall(&depot)), ([1000, 1200, 600], [1200, 1200, 600]));
    let ids: Vec<_> = depot.graph.rooms.iter().map(|r| r.id.as_str()).collect();
    assert_eq!(ids, ["fork", "cargo", "join", "service/a", "service/b"]);
    assert_ne!(freight.graph.records(), depot.graph.records());
    // Same openings and connector shapes: both routes still work.
    let shape = |c: &Compiled| c.graph.connectors.iter().map(|k| (k.kind, k.run, k.rise)).collect::<Vec<_>>();
    let mut a = shape(&freight);
    let mut b = shape(&depot);
    a.sort_by_key(|k| (k.1, k.2));
    b.sort_by_key(|k| (k.1, k.2));
    assert_eq!(a, b);
    for c in [&freight, &depot] {
        let g = &c.graph;
        let main: Vec<usize> =
            (0..g.connectors.len()).filter(|&i| g.connectors[i].kind == Kind::Corridor && g.connectors[i].run == 300).collect();
        let service: Vec<usize> = (0..g.connectors.len()).filter(|i| !main.contains(i)).collect();
        assert_eq!((main.len(), service.len()), (2, 3));
        for blocked in [&main, &service] {
            assert!(g.reachable(g.spawn, blocked)[g.exit]);
            assert!(g.reachable(g.exit, blocked)[g.spawn]);
        }
    }
    // Seeds and objects.
    assert_eq!(depot.seeds[1], 11);
    assert_eq!(depot.seeds[0], room_seed(7, "fork"));
    assert_eq!(freight.seeds[0], room_seed(0, "fork"));
    let kinds: Vec<_> = depot.objects.iter().map(|o| (o.id.as_str(), o.kind)).collect();
    assert_eq!(
        kinds,
        [("vault", ObjectKind::Door), ("crate", ObjectKind::Cargo), ("launcher", ObjectKind::Weapon), ("service-boost", ObjectKind::Boost)]
    );
    let door = &depot.objects[0];
    let opening = &depot.graph.openings[door.index];
    assert_eq!((opening.name.as_str(), door.at, door.size, door.durability), ("n", [0, 1800, 0], [300, WALL, 300], Some(Durability { hp: 300, armor: 3 })));
    // The boost sits at the centre of the assembly's second bend.
    let b = depot.graph.rooms.iter().position(|r| r.id == "service/b").unwrap();
    assert_eq!((depot.objects[3].index, depot.objects[3].at), (b, [-1800, 2400, 400]));
    let records = depot.records();
    assert_eq!(records[..3], [2, 5, 4]);
    assert_eq!(records.len(), 3 + 5 + 4 * 11);
    // The door: hit points, armor and no mode.
    assert_eq!(records[3 + 5 + 8..][..3], [300, 3, -1]);
    // The launcher pickup records its mode index in the last word.
    assert_eq!(records[3 + 5 + 2 * 11..][..11], [3, b as i16, -1800, 2600, 400, 0, 0, 0, -1, -1, 2]);
    // It starts with two modes, picks up the launcher in the upper bend
    // and then breaches the reinforced vault door.
    let listing = depot.listing();
    assert!(listing.contains("WEAPON  id=launcher  room=4  at=(-1800,2600,400)  mode=launcher"), "{listing}");
    assert!(listing.contains("STATE   1  opened=vault  weapons=launcher  rooms=fork,cargo,join,service/a,service/b"), "{listing}");
    assert!(listing.contains("ROUTE   loop  branches=2"), "{listing}");
    assert!(depot.listing().contains("DOOR    id=vault  opening="), "{}", depot.listing());
}

/// The depot after edits to its file, not walked on foot.
fn depot(from: &str, to: &str) -> Result<Compiled, Vec<String>> {
    edited_assets(&[("depot.json", from, to)], |dir| {
        let mut c = load(dir, "maps")?;
        c.weapons = weapons();
        c.resolve(c.map("depot").unwrap())
    })
}

// Hit points and armor in the map JSON (#232).
#[test]
fn cargo_and_doors_state_their_durability() {
    const DOOR: &str = "\"reinforced\":true";
    const CRATE: &str = "\"size\":[140,140,140]";
    let of = |from: &str, to: &str| depot(from, to).unwrap().objects.iter().map(|o| o.durability.map(|d| (d.hp, d.armor))).collect::<Vec<_>>();
    assert_eq!(of("", ""), [Some((300, 3)), None, None, None], "door, static cargo, weapon and boost");
    for (fields, expected) in [
        ("\"breakable\":true", (100, 2)),
        ("\"breakable\":true,\"hp\":60,\"armor\":1", (60, 1)),
        ("\"breakable\":true,\"hp\":1000,\"armor\":0", (1000, 0)),
    ] {
        assert_eq!(of(CRATE, &format!("{CRATE},{fields}"))[1], Some(expected), "{fields}");
    }
    for (fields, expected) in [
        ("\"armor\":0", (300, 0)),
        ("\"armor\":3", (300, 3)),
        ("\"reinforced\":false", (300, 2)),
        ("\"hp\":200", (200, 2)),
        ("\"reinforced\":true,\"hp\":1", (1, 3)),
    ] {
        assert_eq!(of(DOOR, fields)[0], Some(expected), "{fields}");
    }
    let fails = |from: &str, to: &str, expected: &str| {
        let errors = depot(from, to).unwrap_err();
        assert!(errors.iter().any(|e| e.starts_with(&format!("maps/depot.json: {expected}"))), "expected `{expected}` in {errors:?}");
    };
    for (fields, expected) in [
        ("\"breakable\":true,\"hp\":0", "objects[1].hp: 0 is outside 1..=1000"),
        ("\"breakable\":true,\"hp\":1001", "objects[1].hp: 1001 is outside 1..=1000"),
        ("\"breakable\":true,\"hp\":\"60\"", "objects[1].hp: expected an integer"),
        ("\"breakable\":true,\"armor\":-1", "objects[1].armor: -1 is outside 0..=15"),
        ("\"breakable\":true,\"armor\":16", "objects[1].armor: 16 is outside 0..=15"),
        ("\"breakable\":1", "objects[1].breakable: expected true or false"),
        ("\"bevel\":1", "objects[1].bevel: 0 or 2 cm"),
        ("\"bevel\":3", "objects[1].bevel: 3 is outside 0..=2"),
        ("\"hp\":60", "objects[1].hp: only breakable cargo has it"),
        ("\"breakable\":false,\"armor\":1", "objects[1].armor: only breakable cargo has it"),
    ] {
        fails(CRATE, &format!("{CRATE},{fields}"), expected);
    }
    fails(DOOR, "\"reinforced\":true,\"armor\":3", "objects[0].armor: give `armor` or `reinforced`, not both");
    fails(DOOR, "\"reinforced\":false,\"armor\":3", "objects[0].armor: give `armor` or `reinforced`, not both");
    fails(DOOR, "\"armor\":16", "objects[0].armor: 16 is outside 0..=15");
    fails(DOOR, "\"hp\":0", "objects[0].hp: 0 is outside 1..=300");
    fails(DOOR, "\"hp\":301", "objects[0].hp: 301 is outside 1..=300");
    fails("\"id\":\"vault\"", "\"id\":\"vault\",\"breakable\":true", "objects[0].breakable: unknown field");
}

#[test]
fn cargo_on_breakable_cargo_breaks_with_it() {
    const CRATE: &str = "\"size\":[140,140,140]}";
    let stack = |base: &str, fields: &str| {
        let to = format!("\"size\":[140,140,140]{base}}},\n    {{\"id\":\"top\",\"kind\":\"cargo\",\"room\":\"cargo\",{fields}}}");
        depot(CRATE, &to)
    };
    let breakable = ",\"breakable\":true";
    let on = |c: Compiled| c.objects[2].on;
    assert_eq!(on(stack(breakable, "\"at\":[320,0,140],\"size\":[100,100,100],\"breakable\":true").unwrap()), Some(1));
    assert_eq!(on(stack("", "\"at\":[320,0,140],\"size\":[100,100,100]").unwrap()), None, "on static cargo");
    assert_eq!(on(stack(breakable, "\"at\":[100,0,0],\"size\":[100,100,100]").unwrap()), None, "beside it");
    for fields in [
        "\"at\":[320,0,140],\"size\":[100,100,100]",
        "\"at\":[330,0,140],\"size\":[100,100,100],\"breakable\":true",
    ] {
        let errors = stack(breakable, fields).unwrap_err();
        assert_eq!(errors, ["maps/depot.json: objects[2].at: `top` stands on breakable `crate`: it must be breakable too and fit on its top"]);
    }
}

#[test]
fn the_gantry_reuses_one_assembly_turned_in_a_second_place() {
    let gantry = compiled("gantry");
    let g = &gantry.graph;
    let room = |id: &str| g.rooms.iter().find(|r| r.id == id).unwrap();
    // The second instance is the first turned a quarter turn clockwise
    // and moved: the same rooms, platforms and connectors.
    for id in ["start", "up", "down", "end"] {
        let (a, b) = (room(&format!("a/{id}")), room(&format!("b/{id}")));
        let [x, y] = graph::rotate([a.origin[0], a.origin[1]], 3);
        assert_eq!(b.origin, [x + 600, y + 5400, a.origin[2]]);
        assert_eq!((b.turn, b.platform, b.size), (3, a.platform, [a.size[1], a.size[0], a.size[2]]));
    }
    assert_eq!(room("a/up").platform, Some(Platform { thickness: 20, railings: true }));
    let (a, b) = (&g.connectors[3..6], &g.connectors[6..9]);
    for (a, b) in a.iter().zip(b) {
        assert_eq!((b.kind, b.width, b.run, b.rise, b.thickness, b.railings), (a.kind, a.width, a.run, a.rise, a.thickness, a.railings));
        assert_eq!(b.dir, graph::rotate(a.dir, 3));
    }
    // Stairs up 400 cm, a catwalk preset, a ramp back down.
    let shape: Vec<_> = a.iter().map(|c| (c.kind, c.width, c.run, c.rise, c.thickness, c.railings)).collect();
    assert_eq!(
        shape,
        [(Kind::Stairs, 200, 1200, 400, WALL, true), (Kind::Bridge, 200, 1600, 0, 10, true), (Kind::Ramp, 200, 1200, -400, WALL, true)]
    );
    // The tunnel to the exit runs under the first catwalk with 100 cm
    // between its clear height and the catwalk's floor.
    let (tunnel, catwalk) = (&g.connectors[2], &g.connectors[4]);
    let (t, c) = (tunnel.volume(), catwalk.volume());
    assert_eq!(tunnel.kind, Kind::Corridor);
    assert!(t[0] < c[0] && c[3] < t[3] && c[1] < t[1] && t[4] < c[4], "{t:?} {c:?}");
    assert_eq!(c[2] - t[5], 100);
    // Only the tunnel reaches the exit; landings have no lamps.
    assert!(g.reachable(g.spawn, &[])[g.exit] && !g.reachable(g.spawn, &[2])[g.exit]);
    assert_eq!(g.budget, Budget { solids: 90, supports: 4, lights: 6, vertices: 4338 });
    assert!(gantry.listing().contains("BRIDGE  from=3.n  to=4.s  start=(0,1900,400)  dir=(0,1)\n        width=200  run=1600  deck=10  railings=true"));
}

#[test]
fn repeated_assemblies_step_by_a_turned_offset_and_link() {
    let repeat = r#"{"id":"a","assembly":"gantry","at":[0,-6600,0],"repeat":{"count":2,"offset":[0,6600,0],"link":["end.n","start.s",{"op":"corridor","width":200}]}},"#;
    let edits = [
        ("gantry.json", r#"{"id":"a","assembly":"gantry","at":[0,0,0]},"#, repeat),
        ("gantry.json", r#""spawn":"a/start""#, r#""spawn":"a-0/start""#),
        ("gantry.json", r#"["a/end.e""#, r#"["a-1/end.e""#),
    ];
    let c = loaded(&edits).unwrap();
    let src = c.map("gantry").unwrap();
    let at = |id: &str| src.map.rooms.iter().find(|r| r.id == id).map(|r| r.at);
    assert_eq!((at("a-0/start"), at("a-1/start"), at("a/start")), (Some([0, -6600, 0]), Some([0, 0, 0]), None));
    let links: Vec<_> = src.map.connections.iter().filter(|e| e.from.starts_with("a-0")).map(|e| (e.from.as_str(), e.to.as_str())).collect();
    assert_eq!(links, [("a-0/start.n", "a-0/up.s"), ("a-0/up.n", "a-0/down.s"), ("a-0/down.n", "a-0/end.s"), ("a-0/end.n", "a-1/start.s")]);
    // Over a 96-solid budget the build refuses it; with room to spare
    // the copies connect.
    let errors = graph::compile_within(&c.templates, &src.map, graph::Budget { solids: 96, ..graph::Budget::CAPACITY }).unwrap_err();
    assert_eq!(errors[0].to_string(), "gantry: 129 solids exceed the capacity of 96");
    let g = graph::compile_within(&c.templates, &src.map, graph::Budget { solids: 200, ..graph::Budget::CAPACITY }).unwrap();
    let k = g.connectors.iter().find(|k| k.start == [0, -900, 0]).unwrap();
    assert_eq!((k.kind, k.run), (Kind::Corridor, 600));
    // A turned instance steps along its own turned axis.
    let turned = r#"{"id":"b","assembly":"gantry","at":[600,5400,0],"turn":3,"repeat":{"count":3,"offset":[0,6600,0]}}"#;
    let c = loaded(&[("gantry.json", r#"{"id":"b","assembly":"gantry","at":[600,5400,0],"turn":3}"#, turned)]).unwrap();
    let rooms = &c.map("gantry").unwrap().map.rooms;
    let starts: Vec<_> = rooms.iter().filter(|r| r.id.ends_with("/start") && r.id.starts_with('b')).map(|r| (r.id.as_str(), r.at)).collect();
    assert_eq!(starts, [("b-0/start", [600, 5400, 0]), ("b-1/start", [7200, 5400, 0]), ("b-2/start", [13800, 5400, 0])]);
    // Copies are bounded before any is made, and links name their source.
    let count = |n: &str| [("gantry.json", r#""at":[0,0,0]}"#, format!(r#""at":[0,0,0],"repeat":{{"count":{n},"offset":[0,6600,0]}}}}"#))];
    let count9 = count("9");
    let found = loaded(&[(count9[0].0, count9[0].1, count9[0].2.as_str())]).unwrap_err();
    assert_eq!(found, ["maps/gantry.json: assemblies[0].repeat.count: 9 copies of 4 rooms exceed 32 rooms"]);
    let count40 = count("40");
    let found = loaded(&[(count40[0].0, count40[0].1, count40[0].2.as_str())]).unwrap_err();
    assert_eq!(found, ["maps/gantry.json: assemblies[0].repeat.count: 40 is outside 1..=32"]);
    let broken = repeat.replace("end.n", "end.x");
    rejects(
        &[("gantry.json", edits[0].1, &broken), edits[1], edits[2]],
        "maps/gantry.json: assemblies[0].repeat.link[0]: unknown port `a-0/end.x`",
    );
}

#[test]
fn catwalks_and_platforms_are_checked_presets() {
    let catwalk = r#"{"op":"catwalk","width":200}"#;
    rejects(&[("assemblies/gantry.json", catwalk, r#"{"op":"catwalk","width":300}"#)], "maps/assemblies/gantry.json: connections[1][2].width: a catwalk is at most 200 cm wide; use a bridge");
    rejects(&[("assemblies/gantry.json", catwalk, r#"{"op":"catwalk","width":200,"railings":false}"#)], "maps/assemblies/gantry.json: connections[1][2].railings: unknown field");
    rejects(
        &[("assemblies/gantry.json", catwalk, r#"{"op":"catwalk","width":200,"thickness":150}"#)],
        "maps/gantry.json: assemblies[0] → maps/assemblies/gantry.json: connections[1][2]: deck 150 cm thick is outside 5..=100 cm",
    );
    // A bridge of the same width is the general form of the preset.
    let maps = build(&[("assemblies/gantry.json", catwalk, r#"{"op":"bridge","width":200,"railings":true,"thickness":10}"#)]).unwrap();
    assert_eq!(maps[3], compiled("gantry"));
    rejects(&[("rooms/landing.json", r#""thickness":20"#, r#""thickness":200"#)], "maps/rooms/landing.json: platform.thickness: deck 200 cm thick is outside 5..=100 cm");
    rejects(&[("rooms/landing.json", r#""railings":true}"#, r#""railings":true,"rails":1}"#)], "maps/rooms/landing.json: platform.rails: unknown field");
    rejects(
        &[("rooms/landing.json", r#""n":{"face":"+Y","width":200,"height":300}"#, r#""n":{"face":"+Y","width":200,"height":280,"sill":20}"#)],
        "maps/rooms/landing.json: ports.n.sill: a platform's openings are at deck level",
    );
}

#[test]
fn compilation_is_deterministic() {
    for id in ["freight", "depot", "overpass", "gantry", "crossing"] {
        let (a, b) = (compiled(id), compiled(id));
        assert_eq!(a, b);
        assert_eq!(a.graph.records(), b.graph.records());
        assert_eq!(a.records(), b.records());
        assert_eq!(a.decor_records(), b.decor_records());
        assert_eq!(a.parts, b.parts);
    }
    assert!(edited(&[]).is_empty());
}

#[test]
fn a_template_edit_changes_every_map_that_uses_it() {
    // Only the hall template changes. Freight's cargo hall follows it; the
    // depot's variant sets its own size and keeps its records.
    let maps = build(&[("rooms/hall.json", "[1000,1200,600]", "[1000,1200,500]")]).unwrap();
    let cargo = |c: &Compiled| c.graph.rooms[1].size;
    assert_eq!((cargo(&maps[0]), cargo(&maps[1])), ([1000, 1200, 500], [1200, 1200, 600]));
    assert_ne!(maps[0].graph.records(), compiled("freight").graph.records());
    assert_eq!(maps[1].graph.records(), compiled("depot").graph.records());
    // A hall this long closes the gaps the corridors need.
    rejects(
        &[("rooms/hall.json", "[1000,1200,600]", "[1000,1800,600]")],
        "maps/freight.json: connections[0][2]: a corridor needs a level gap, found run 0",
    );
}

#[test]
fn diagnose_versions_ids_and_fields() {
    rejects(&[("catalog.json", "\"version\": 1", "\"version\": 2")], "maps/catalog.json: version: unsupported version 2; this build reads version 1");
    rejects(&[("rooms/hall.json", "\"version\":1", "\"version\":0")], "maps/rooms/hall.json: version: unsupported version 0");
    rejects(&[("catalog.json", "\"default\": \"freight\"", "\"default\": \"vault\"")], "maps/catalog.json: default: `vault` is not listed in maps");
    rejects(&[("catalog.json", "\"maps\": [\"freight\",", "\"maps\": [\"freight\",\"freight\",")], "maps/catalog.json: maps[1]: duplicate ID `freight`");
    rejects(&[("catalog.json", "\"depot\",", "\"depot\",\"missing\",")], "maps/missing.json: cannot read");
    rejects(&[("rooms/hall.json", "\"id\":\"hall\"", "\"id\":\"halls\"")], "maps/rooms/hall.json: id: `halls` does not match the file name `hall`");
    rejects(&[("freight.json", "\"spawn\"", "\"spawns\":\"x\",\"spawn\"")], "maps/freight.json: spawns: unknown field");
    rejects(&[("rooms/junction.json", "\"face\":\"+Y\"", "\"face\":\"north\"")], "maps/rooms/junction.json: ports.n.face: `north` is not one of +X, +Y, -X, -Y");
    rejects(&[("rooms/junction.json", "\"height\":300}", "\"height\":300,\"depth\":5}")], "maps/rooms/junction.json: ports.n.depth: unknown field");
    rejects(&[("freight.json", "\"at\":[0,0,0]", "\"at\":[0,0]")], "maps/freight.json: rooms[0].at: expected [x, y, z]");
    rejects(&[("freight.json", "\"at\":[0,0,0]", "\"at\":[0,0,0],\"turn\":4")], "maps/freight.json: rooms[0].turn: 4 is outside 0..=3");
    rejects(&[("freight.json", "{\"op\":\"corridor\",\"width\":300}", "{\"op\":\"tunnel\"}")], "maps/freight.json: connections[0][2].op: unknown operator `tunnel`");
    rejects(&[("freight.json", "\"stepHeight\":20", "\"stepHeight\":\"20\"")], "maps/freight.json: connections[2][2].stepHeight: expected an integer, found a string");
    rejects(&[("freight.json", "\"rise\":-400", "\"rise\":-400.5")], "maps/freight.json: connections[4][2].rise: expected an integer, found a fraction");
    rejects(&[("freight.json", "{\"id\":\"a\",", "{\"id\":\"Bend A\",")], "maps/freight.json: rooms[2].id: `Bend A` is not an ID");
}

#[test]
fn mutations_of_the_worked_example_name_their_source() {
    // #155: one step short of the 4 m climb, and a ramp that climbs.
    rejects(
        &[("freight.json", "\"steps\":20", "\"steps\":19")],
        "maps/freight.json: connections[2][2]: fork.w → a.e: expected +400 cm, got +380 from 19 steps of 20 cm",
    );
    rejects(
        &[("freight.json", "\"rise\":-400", "\"rise\":400")],
        "maps/freight.json: connections[4][2]: b.e → join.w: a ramp rising +400 cm from Z=400 ends at Z=800, but `join.w` is at Z=0",
    );
    rejects(
        &[("rooms/junction.json", "\"width\":300,\"height\":300}", "\"width\":300,\"height\":170}")],
        "maps/rooms/junction.json: ports.n.height: opening clearance 170 cm is below the 180 cm body height",
    );
    // Validation inputs: weapons, loadouts, routes and secrets.
    rejects(
        &[("depot.json", "\"weapon\":\"launcher\"", "\"weapon\":\"railgun\"")],
        "maps/depot.json: objects[2].weapon: unknown weapon `railgun` (modes: splitrail, longrail, launcher)",
    );
    rejects(&[("depot.json", "\"longrail\"]", "\"scope\"]")], "maps/depot.json: loadout[1]: unknown weapon `scope`");
    rejects(&[("freight.json", "[\"fork\",\"a\",\"b\"", "[\"fork\",\"a\",\"c\"")], "maps/freight.json: routes[0].branches[1][2]: unknown room `c`");
    rejects(
        &[("freight.json", "{\"id\":\"a\",", "{\"id\":\"a\",\"secret\":true,")],
        "maps/freight.json: routes[0].branches[1]: passes secret room `a`",
    );
    rejects(&[("freight.json", "{\"id\":\"a\",", "{\"id\":\"a\",\"secret\":1,")], "maps/freight.json: rooms[2].secret: expected true or false");
    rejects(&[("freight.json", "\"id\":\"loop\"", "\"id\":\"loop\",\"via\":1")], "maps/freight.json: routes[0].via: unknown field");
    // A pickup must stand inside its room, as other objects.
    rejects(
        &[("depot.json", "\"weapon\":\"launcher\",\"room\":\"service/b\",\"at\":[0,200,0]", "\"weapon\":\"launcher\",\"room\":\"service/b\",\"at\":[0,400,0]")],
        "maps/depot.json: objects[2].at: [0, 400, 0] is outside room `service/b`",
    );
    // The body on a health pickup or a boost needs a clear metre.
    let health = |at: &str| format!("\"objects\":[{{\"id\":\"health\",\"kind\":\"health\",\"room\":\"cargo\",\"at\":{at}}},");
    let rejected = |at: &str, expected: &str| rejects(&[("depot.json", "\"objects\":[", &health(at))], &format!("maps/depot.json: objects[0]{expected}"));
    rejected("[-560,0,0]", ".at: [-560, 0, 0] is outside room `cargo`");
    rejected("[0,520,0]", ".at: `health` blocks the doorway `n`: it needs 100 × 100 × 180 cm");
    rejected("[300,100,0]", ".at: `health` overlaps object `crate`: it needs 100 × 100 × 180 cm");
    rejected("[0,0]", ".at: expected [x, y, z] in centimetres");
    rejected("[0,0,0],\"hp\":50", ".hp: unknown field");
}

#[test]
fn walkers_state_sound_legs_and_a_route_that_connects() {
    let map = compiled("walker");
    let o = map.objects.iter().find(|o| o.id == "strider").unwrap();
    let g = o.gait.unwrap();
    assert_eq!((g.count, g.speed, g.trigger, g.height, g.ticks), (2, 1.2, 0.3, 0.12, 27));
    assert_eq!((g.legs[1].hip, g.legs[1].upper, g.legs[1].lower, g.legs[1].group), ([0.25, 0., 0.7], 0.45, 0.5, 1));
    // West out of the fork, up the stairs, and in the end north into it again.
    assert_eq!(o.route[..3], [[-300, 3350], [-1500, 3350], [-1800, 3350]]);
    assert_eq!(o.route[o.route.len() - 3..], [[0, 3950], [0, 3650], [0, 3450]]);
    assert!(compiled("level").objects.iter().all(|o| o.gait.is_none() && o.route.is_empty()));

    let recipe = |from, to, expected: &str| {
        let found = loaded(&[("../enemies/strider.json", from, to)]).err().unwrap_or_default();
        assert!(found.iter().any(|e| e.contains(expected)), "expected `{expected}` in {found:#?}");
    };
    recipe("\"group\":1", "\"group\":0", "enemies/strider.json: legs: all are of one group");
    recipe("\"upper\":45", "\"upper\":20", "enemies/strider.json: legs[0]: the limbs reach 70 cm, and a step of 30 cm from this hip needs 72");
    recipe("\"trigger\":30", "\"trigger\":80", "enemies/strider.json: legs[0]: the limbs reach 95 cm, and a step of 80 cm from this hip needs 104");
    recipe("\"upper\":45", "\"upper\":145", "enemies/strider.json: legs[0].hip: too low");
    recipe("\"upper\":45", "\"upper\":4", "enemies/strider.json: legs[0].upper: 4 is outside 5..=150");
    recipe("\"ms\":225", "\"ms\":400", "enemies/strider.json: step.ms: 400 ms is too slow for 2 groups at 120 cm/s");
    recipe("\"ms\":225", "\"ms\":230", "enemies/strider.json: step.ms: 230 ms is not a multiple of 25 ms");
    recipe("\"legs\"", "\"poses\":{},\"legs\"", "enemies/strider.json: poses: unknown field");
    recipe("\"height\":12,", "", "enemies/strider.json: step.height: missing field");
    recipe("\"height\":12", "\"height\":12,\"hop\":1", "enemies/strider.json: step.hop: unknown field");
    recipe("\"hp\":60", "\"hp\":60,\"recover\":1500", "enemies/strider.json: recover: unknown field");
    let found = loaded(&[("../enemies/crawler.json", "\"hp\":45", "\"hp\":45,\"step\":{}")]).err().unwrap_or_default();
    assert!(found.iter().any(|e| e.contains("enemies/crawler.json: step: unknown field")), "{found:#?}");

    rejects(&[("walker.json", "\"terminal/a\",", "\"terminal/x\",")], "maps/walker.json: objects[0].route[0]: unknown room `terminal/x`");
    rejects(&[("walker.json", "\"terminal/node\",", "")], "maps/walker.json: objects[0].route[1]: no connection leads from `terminal/a` to `terminal/b`");
    rejects(&[("walker.json", ",\"terminal/cargo\"", "")], "maps/walker.json: objects[0].route[3]: no connection leads from `terminal/join` to `terminal/fork`");
    rejects(&[("walker.json", "\"enemy\":\"strider\"", "\"enemy\":\"crawler\"")], "maps/walker.json: objects[0].route: `crawler` has no legs to walk it");
}

#[test]
fn a_map_extends_another_with_objects_and_a_start() {
    let (level, walker) = (compiled("level"), compiled("walker"));
    assert_eq!(walker.objects[..level.objects.len()], level.objects);
    assert_eq!((walker.objects.len(), &walker.parts), (level.objects.len() + 1, &level.parts));
    assert_eq!(walker.start, [150, 3200, 0]);
    let from = "\"extends\":\"level\"";
    rejects(&[("walker.json", from, "\"extends\":\"leval\"")], "maps/walker.json: extends: the catalog lists no map `leval` before this one");
    rejects(&[("catalog.json", "\"level\", \"breach\", \"walker\"", "\"walker\",\"level\",\"breach\"")], "maps/walker.json: extends: the catalog lists no map `level` before this one");
    rejects(&[("walker.json", from, "\"extends\":\"level\",\"rooms\":[]")], "maps/walker.json: rooms: unknown field in a map that extends another");
    rejects(&[("walker.json", "\"id\":\"strider\"", "\"id\":\"bay-door\"")], "maps/walker.json: objects[0].id: duplicate object ID `bay-door`");
    // Moving the level moves both.
    let moved = build(&[("level.json", "\"seed\":156", "\"seed\":157")]).unwrap();
    let seeds = |id: &str| moved.iter().find(|m| m.graph.id == id).unwrap().seeds.clone();
    assert_eq!(seeds("walker"), seeds("level"));
    assert_ne!(seeds("walker"), walker.seeds);
}

#[test]
fn enemies_state_a_sound_recipe_and_stand_clear() {
    let c = catalog();
    let map = c.compile(c.map("level").unwrap()).unwrap();
    let o = map.objects.iter().find(|o| o.kind == ObjectKind::Enemy).unwrap();
    assert_eq!((o.id.as_str(), o.size, o.durability), ("terminal-crawler", [80, 140, 60], Some(Durability { hp: 45, armor: 1 })));
    let r = o.enemy.unwrap();
    assert_eq!((r.pulses, r.every, r.recover, r.forget), (3, 60, 180, 360), "times in ticks");
    assert_eq!((r.speed, r.reach, r.damage), (7., 8., 25));

    let recipe = |from: &str, to: &str, expected: &str| {
        let found = loaded(&[("../enemies/crawler.json", from, to)]).err().unwrap_or_default();
        assert!(found.iter().any(|e| e.contains(expected)), "expected `{expected}` in {found:#?}");
    };
    recipe("\"hp\":45", "\"hp\":0", "enemies/crawler.json: hp: ");
    recipe("\"hp\":45,", "", "enemies/crawler.json: hp: missing field");
    recipe("\"id\":\"crawler\"", "\"id\":\"runner\"", "enemies/crawler.json: id: ");
    recipe("\"recover\":1500", "\"recover\":1510", "enemies/crawler.json: recover: 1510 ms is not a multiple of 25 ms");
    recipe("\"reach\":800", "\"reach\":800,\"jump\":1", "enemies/crawler.json: attack.jump: unknown field");
    recipe("\"speed\":700", "\"speed\":7000", "enemies/crawler.json: attack.speed: ");
    recipe("[80,140,60]", "[80,1400,60]", "enemies/crawler.json: size: [80, 1400, 60] is outside 1..=300 cm");
    recipe("[0,70,45]", "[0,0,20]", "enemies/crawler.json: sensor.at: the sensor must stand partly out of the body, not inside it");
    recipe("[0,70,45]", "[0,90,45]", "enemies/crawler.json: sensor.at: the sensor must stand partly out of the body, not apart from it");

    let enemy = |at: &str| format!("\"objects\":[{{\"id\":\"foe\",\"kind\":\"enemy\",\"enemy\":\"crawler\",\"room\":\"cargo\",\"at\":{at}}},");
    let rejected = |at: &str, expected: &str| rejects(&[("depot.json", "\"objects\":[", &enemy(at))], &format!("maps/depot.json: objects[0]{expected}"));
    rejected("[-570,0,0]", ".at: [-570, 0, 0] is outside room `cargo`");
    rejected("[0,520,0]", ".at: `foe` blocks the doorway `n`: it needs 80 × 140 × 60 cm");
    rejected("[300,100,0]", ".at: `foe` overlaps object `crate`: it needs 80 × 140 × 60 cm");
    rejects(&[("depot.json", "\"objects\":[", &enemy("[0,0,0]").replace("\"crawler\"", "\"runner\""))], "maps/depot.json: objects[0].enemy: unknown enemy `runner` (assets/enemies: crawler, strider)");
    assert_eq!(edited(&[("depot.json", "\"objects\":[", &enemy("[0,0,0]"))]), Vec::<String>::new());
}

#[test]
fn enemies_state_a_sound_body() {
    let c = catalog();
    let look = c.enemies.iter().find(|s| s.id == "crawler").unwrap().look.clone().unwrap();
    assert_eq!(look.parts.iter().map(|p| (p.on, p.moves, p.vertices)).collect::<Vec<_>>(), [(0, 0, 1188), (0, 1, 180), (0, 2, 72), (3, 3, 216)]);
    assert_eq!((look.shapes.len(), look.shapes[0], look.shapes[19]), (20, [12, 3, 25, 38, -52, 50, 0, 25, 38, -68, 66, 15], [26, 2, -3, 3, -7, 7, 20, -3, 3, -7, 7, 31]));
    assert!(c.enemies.iter().find(|s| s.id == "strider").unwrap().look.is_none());

    let recipe = |from: &str, to: &str, expected: &str| {
        let found = loaded(&[("../enemies/crawler.json", from, to)]).err().unwrap_or_default();
        assert!(found.iter().any(|e| e.starts_with(&format!("enemies/crawler.json: {expected}"))), "expected `{expected}` in {found:#?}");
    };
    // How it drives.
    recipe("\"grip\":1600,", "", "body.grip: missing field");
    recipe("\"turn\":286", "\"turn\":0", "body.turn: 0 is outside 10..=720");
    recipe("\"push\":32", "\"push\":32,\"skid\":1", "body.skid: unknown field");
    // Its parts.
    let lamp = "{\"id\":\"lamp\",\"moves\":\"lamp\",\"at\":[0,58,55]}";
    recipe(lamp, "{\"id\":\"lamp\",\"moves\":\"lamp\"}", "parts[1].at: missing field");
    recipe(lamp, "{\"id\":\"lamp\",\"moves\":\"wing\",\"at\":[0,58,55]}", "parts[1].moves: unknown motion `wing`: fixed, lamp, arm, spin");
    recipe("[0,58,55]", "[0,158,55]", "parts[1].at: outside -127..=127 cm");
    recipe("\"on\":\"arm\"", "\"on\":\"blade\"", "parts[3].on: unknown earlier part `blade`: chassis, lamp, arm");
    recipe("\"id\":\"arm\"", "\"id\":\"lamp\"", "parts[2].id: duplicate part `lamp`");
    recipe("\"parts\":[", "\"parts\":[{\"id\":\"tail\",\"moves\":\"fixed\"},", "parts[0]: no shape belongs to `tail`");
    let many: String = (0..5).map(|i| format!("{{\"id\":\"p{i}\",\"moves\":\"fixed\"}},")).collect();
    recipe("\"parts\":[", &format!("\"parts\":[{many}"), "parts: 9 parts: it needs 1 to 8");
    recipe("\"parts\"", "\"limbs\"", "parts: missing field");
    // How much of the rooms' detail map each keeps: all of it by default.
    assert_eq!(look.detail, [100; 4]);
    let detail = |fields: &str| lamp.replace("}", &format!(",\"detail\":{{{fields}}}}}"));
    for strength in [0, 35, 100] {
        let c = loaded(&[("../enemies/crawler.json", lamp, &detail(&format!("\"source\":\"room-detail\",\"strength\":{strength}")))]).unwrap();
        let kept = c.enemies.iter().find(|s| s.id == "crawler").unwrap().look.as_ref().unwrap();
        assert_eq!(kept.detail, [100, strength, 100, 100]);
        assert_eq!((&kept.parts, &kept.shapes), (&look.parts, &look.shapes), "nothing else changes");
    }
    recipe(lamp, &detail("\"source\":\"rust\",\"strength\":35"), "parts[1].detail.source: unknown detail map `rust`: room-detail");
    recipe(lamp, &detail("\"strength\":35"), "parts[1].detail.source: missing field");
    recipe(lamp, &detail("\"source\":\"room-detail\""), "parts[1].detail.strength: missing field");
    recipe(lamp, &detail("\"source\":\"room-detail\",\"strength\":101"), "parts[1].detail.strength: 101 is outside 0..=100");
    recipe(lamp, &detail("\"source\":\"room-detail\",\"strength\":-1"), "parts[1].detail.strength: -1 is outside 0..=100");
    recipe(lamp, &detail("\"source\":\"room-detail\",\"strength\":35,\"scale\":2"), "parts[1].detail.scale: unknown field");
    // Its shapes.
    recipe("\"top\":[25,38,-68,66,15]", "\"top\":[25,38,-68,66,-15]", "shapes[0].top: the top must be above the bottom");
    recipe("\"top\":[25,38,-68,66,15]", "\"top\":[38,25,-68,66,15]", "shapes[0].top: x1 and y1 must be more than x0 and y0");
    recipe("\"top\":[25,38,-68,66,15]", "\"top\":[25,38,-68,66]", "shapes[0].top: expected [x0, x1, y0, y1, z] in centimetres");
    recipe("\"top\":[25,38,-68,66,15]", "\"top\":[25,38,-68,66.2,15]", "shapes[0].top[3]: expected whole or half centimetres in -127..=127");
    recipe("\"top\":[25,38,-68,66,15]", "\"top\":[25,38,-68,166,15]", "shapes[0].top[3]: expected whole or half centimetres in -127..=127");
    recipe("\"top\":[25,38,-68,66,15]", "\"top\":[25,38,-68,66.5,15]", "shapes[0]: only a hull with vertical sides");
    recipe("\"bottom\":[25,38,-52,50,0]", "\"bottom\":[-25,38,-52,50,0]", "shapes[0].mirror: a mirrored shape must lie on the right");
    recipe("\"op\":\"hull\"", "\"op\":\"ball\"", "shapes[0].op: unknown operator `ball`: hull, drum, mesh");
    recipe("\"part\":\"chassis\"", "\"part\":\"tail\"", "shapes[0].part: unknown part `tail`: chassis, lamp, arm, blade");
    recipe("\"material\":\"pipe\"", "\"material\":\"gold\"", "shapes[0].material: unknown material `gold`: dark-metal, pipe, cargo-container, lens");
    recipe("\"radius\":9", "\"radius\":90", "shapes[8]: outside -127..=127 cm");
    recipe("\"radius\":9", "\"radius\":9,\"top\":1", "shapes[8].top: unknown field");
    recipe("\"across\":[-17,17]", "\"across\":[17,-17]", "shapes[8].across: x1 must be more than x0");
    recipe("\"repeat\":3", "\"repeat\":13", "shapes[19].repeat: 13 is outside 2..=12");
    let more: String = (0..21).map(|_| "{\"op\":\"hull\",\"part\":\"lamp\",\"material\":\"pipe\",\"bottom\":[0,1,0,1,0],\"top\":[0,1,0,1,1]},").collect();
    recipe("\"shapes\":[", &format!("\"shapes\":[{more}"), "shapes: 2412 vertices exceed 2400");
    // A mesh of assets/meshes in place of its shell.
    let shell = "{\"op\":\"hull\",\"part\":\"chassis\",\"material\":\"cargo-container\",\"bottom\":[-25,25,-62,62,24],\"top\":[-21,21,-56,22,44]}";
    let cover = |more: &str| format!("{{\"op\":\"mesh\",\"part\":\"chassis\",\"mesh\":\"cover\"{more}}}");
    let sculpted = loaded(&[("../enemies/crawler.json", shell, &cover(",\"at\":[0,0,24]"))]).unwrap();
    let [plain, sculpted] = [&c, &sculpted].map(|c| c.enemies.iter().find(|s| s.id == "crawler").unwrap());
    assert_eq!(plain.recipe, sculpted.recipe, "shots meet the same boxes");
    let own = sculpted.look.as_ref().unwrap();
    let faces = c.meshes.iter().find(|m| m.id == "cover").unwrap().faces;
    assert_eq!((own.shapes[4], own.meshes.len()), ([entity::MESH + entity::COPY, 0, 0, 0, 24, faces as i8, 0, 0, 0, 0, 0, 0], 1));
    assert_eq!(own.parts[0].vertices as usize, 1188 - 36 + 6 * faces);
    recipe(shell, &cover("").replace("cover", "lid"), "shapes[4].mesh: unknown mesh `lid`: cover, crate");
    recipe(shell, &cover(",\"material\":\"pipe\""), "shapes[4].material: unknown field");
    recipe(shell, &cover(",\"at\":[0,0,128]"), "shapes[4].at: outside -127..=127 cm");
    recipe(shell, &cover(",\"at\":[24,0,0],\"mirror\":true"), "shapes[4].mirror: a mirrored shape must lie on the right: the mesh reaches below 0");
    assert!(loaded(&[("../enemies/crawler.json", shell, &cover(",\"at\":[25,0,0],\"mirror\":true"))]).is_ok());
    let found = loaded(&[("../meshes/crate.json", "\"by\":10", "\"by\":100")]).err().unwrap();
    assert_eq!(found, ["meshes/crate.json: rows[2].by: 100 cm leaves nothing of the back face"]);
    // Its poses.
    recipe("\"warning\":{\"lamp\"", "\"alarm\":{\"lamp\"", "poses.warning: missing field");
    recipe("\"warning\":{\"lamp\"", "\"alarm\":{\"lamp\"", "poses.alarm: unknown field");
    recipe("\"lamp\":6,", "", "poses.warning.lamp: missing field");
    recipe("\"blade\":430", "\"blade\":4300", "poses.warning.blade: 4300 is outside -1200..=1200");
}

#[test]
fn diagnose_references_with_source_paths() {
    rejects(&[("freight.json", "\"template\":\"hall\"", "\"template\":\"crypt\"")], "maps/freight.json: rooms[1].template: unknown template `crypt`");
    rejects(&[("rooms/hall.json", "\"extends\":\"junction\"", "\"extends\":\"bend\"")], "maps/rooms/hall.json: extends: unknown template `bend`");
    rejects(&[("rooms/junction.json", "\"version\":1,", "\"version\":1,\"extends\":\"hall\",")], "maps/rooms/junction.json: extends: inheritance cycle junction → hall → junction");
    rejects(&[("freight.json", "[\"a.n\",\"b.s\"", "[\"a.x\",\"b.s\"")], "maps/freight.json: connections[3][0]: unknown port `a.x` (room `a` has n, s, e, w)");
    rejects(&[("freight.json", "\"spawn\":\"fork\"", "\"spawn\":\"lift\"")], "maps/freight.json: spawn: unknown room `lift`");
    rejects(&[("freight.json", "{\"id\":\"b\",", "{\"id\":\"a\",")], "maps/freight.json: rooms[3].id: duplicate room ID `a`");
    rejects(&[("rooms/junction.json", "\"width\":300,\"height\":300}", "\"width\":300,\"height\":500}")], "maps/rooms/junction.json: ports.n.height");
    // Errors inside an assembly name the instance and the assembly file.
    rejects(
        &[("assemblies/service.json", "[\"a.n\",\"b.s\"", "[\"a.n\",\"c.s\"")],
        "maps/depot.json: assemblies[0] → maps/assemblies/service.json: connections[0][1]: unknown room `service/c`",
    );
    rejects(&[("depot.json", "\"assembly\":\"service\"", "\"assembly\":\"tunnel\"")], "maps/depot.json: assemblies[0].assembly: unknown assembly `tunnel`");
    rejects(&[("depot.json", "\"port\":\"cargo.n\"", "\"port\":\"join.n\"")], "maps/depot.json: objects[0].port: `join.n` is sealed");
    rejects(&[("depot.json", "\"port\":\"cargo.n\"", "\"port\":\"cargo.x\"")], "maps/depot.json: objects[0].port: unknown port `cargo.x`");
    rejects(&[("depot.json", "\"at\":[300,0,0]", "\"at\":[600,0,0]")], "maps/depot.json: objects[1].at: [600, 0, 0] is outside room `cargo`");
    rejects(&[("depot.json", "\"kind\":\"cargo\"", "\"kind\":\"crate\"")], "maps/depot.json: objects[1].kind: unknown kind `crate`");
    // Volume errors point at both source locations.
    rejects(
        &[("freight.json", "\"template\":\"hall\",\"at\":[0,1200,0]", "\"template\":\"hall\",\"at\":[0,1200,0],\"size\":[3400,1200,600]")],
        "maps/freight.json: connections[3]: intersects maps/freight.json: rooms[1] with less than 20 cm",
    );
}

fn host(c: &Compiled, name: &str) -> usize {
    (0..c.hosts.len()).find(|&h| c.host_name(h) == name).unwrap_or_else(|| panic!("no host {name}"))
}

#[test]
fn themes_place_details_and_lights_from_data() {
    let c = catalog();
    let ids = |v: Vec<&str>| v.join(" ");
    assert_eq!(ids(c.fixtures.iter().map(|f| f.id.as_str()).collect()), "strip flood pipe support panel service-sign rib beam wall-strip lamp pipe-run door-lamp spot buttress buttress-open hung-lamp cable-tray cut-face chevrons depth-840 depth-836 observation instruments vent-5 vent-3 rack-pipes pipe-bracket pipe-collar sealed-door bay-rib slope-strip lab-bench lab-cabinets lab-lamp");
    assert_eq!(ids(c.themes.iter().map(|t| t.id.as_str()).collect()), "maintenance cargo duct service-lamp echo-base echo-cargo echo-hall echo-service echo-upper echo-slope echo-junction echo-vault echo-lock echo-corridor service-bay lab");
    let depot = compiled("depot");
    let (cargo, tunnel) = (host(&depot, "cargo"), host(&depot, "service/a.n>service/b.s"));
    assert_eq!(depot.themed, [(cargo, "cargo".into(), 11), (tunnel, "maintenance".into(), room_seed(7, "service/a.n>service/b.s"))]);
    // The cargo hall: two amber floods (the theme overrides the fixture's
    // colour), four solid supports against the walls, two panels.
    let in_host = |h: usize, f: &str| depot.placements.iter().filter(|p| p.host == h && p.fixture == f).collect::<Vec<_>>();
    assert_eq!(in_host(cargo, "flood").len(), 2);
    assert!(in_host(cargo, "support").iter().all(|p| p.solid));
    assert!(in_host(cargo, "panel").iter().all(|p| !p.solid));
    assert_eq!(in_host(cargo, "support").len(), 4);
    assert_eq!(in_host(cargo, "panel").len(), 2);
    let amber: Vec<_> = depot.lights.iter().filter(|l| l.host as usize == cargo).collect();
    assert!(amber.iter().all(|l| l.colour == lights::colour([255, 170, 80]) && l.shadow && l.radius == 900));
    // The issue's layout, anchored to the ceiling: strips every 4 m along
    // the tunnel, 10 cm under its 700 cm ceiling.
    let strips: Vec<[i32; 3]> = depot.lights.iter().filter(|l| l.host as usize == tunnel).map(|l| l.at).collect();
    assert_eq!(strips, [[-1800, 800, 690], [-1800, 1200, 690], [-1800, 1600, 690]]);
    // A room with its own lights loses the default lamp; the others keep it.
    let lamps = |c: &Compiled| c.parts.iter().filter(|p| p.size == [140, 70, 20]).count();
    assert_eq!((lamps(&depot), lamps(&compiled("freight"))), (4, 5));
    assert_eq!(depot.lights.len(), 2 + 3 + 4);
    // The budget counts the decorated parts with the runtime's expansion.
    let n = Count::of(&depot.parts);
    assert_eq!((depot.budget.solids, depot.budget.vertices, depot.budget.lights), (n.solids, n.vertices, 9));
    // Two solid boxes per support, three for the pipe and its collars.
    assert_eq!(depot.budget.solids, depot.graph.budget.solids + 4 * 2 + 3);
    // Records: header, levels, one level per host, 14 words per light.
    let r = depot.decor_records();
    assert_eq!(r[..4], [DECOR_VERSION, 2, 10, 9]);
    assert_eq!(r[4..6], [0, 400]);
    assert_eq!(r.len(), 4 + 2 + 10 + 9 * 14);
    // The undecorated maps keep their graph parts and budget.
    let freight = compiled("freight");
    assert_eq!((freight.parts.clone(), freight.budget), (freight.graph.parts(), freight.graph.budget));
}

/// Each themed host with its theme, in host order.
fn themes_of(c: &Compiled) -> Vec<String> {
    c.themed.iter().map(|(h, theme, _)| format!("{}={}", c.host_name(*h), theme)).collect()
}

#[test]
fn the_nearest_theme_wins() {
    let theme = |t: &str| format!("\"seed\":7, \"theme\":\"{t}\",");
    let of = |map: usize, edits: &[(&str, &str, &str)]| themes_of(&build(edits).unwrap_or_else(|e| panic!("{e:#?}"))[map]);
    let warm = "echo-cargo<echo-base";
    // The map's theme takes the rooms, corridors, stairs and ramps that name
    // none, also those of an assembly.
    let mut expected = [
        ("fork", warm), ("cargo", "cargo"), ("join", warm), ("service/a", warm), ("service/b", warm),
        ("fork.n>cargo.s", warm), ("cargo.n>join.s", warm), ("fork.w>service/a.e", warm), ("service/b.e>join.w", warm), ("service/a.n>service/b.s", "maintenance"),
    ];
    let names = |e: &[(&str, &str)]| e.iter().map(|(h, t)| format!("{h}={t}")).collect::<Vec<_>>();
    let map = ("depot.json", "\"seed\":7,", theme("echo-cargo"));
    let map = (map.0, map.1, map.2.as_str());
    assert_eq!(of(1, &[map]), names(&expected));
    // The room's own theme over its template's, and that over the map's.
    let bay = "\"template\":\"bay\",\"at\":[0,1200,0],\"seed\":11,\"theme\":\"cargo\"";
    assert_eq!(of(1, &[map, ("depot.json", bay, "\"template\":\"service-hall\",\"at\":[0,1200,0],\"theme\":\"cargo\"")]), names(&expected));
    expected[1].1 = "maintenance";
    assert_eq!(of(1, &[map, ("depot.json", bay, "\"template\":\"service-hall\",\"at\":[0,1200,0]")]), names(&expected));
    // Platforms have no walls or ceiling to dress.
    let gantry = ("gantry.json", "\"exit\":\"l\",", "\"exit\":\"l\", \"theme\":\"duct\",");
    let lamp = ("themes/duct.json", ",\n    {\"op\":\"prefab\",\"id\":\"pipe\",\"anchor\":[1,0,1],\"at\":[-30,0,-60]}", "");
    assert_eq!(of(3, &[gantry, lamp]), names(&[
        "r", "l", "a/start", "a/end", "b/start", "b/end", "r.w>l.e", "a/start.n>a/up.s", "a/down.n>a/end.s", "b/start.n>b/up.s", "b/down.n>b/end.s",
    ].map(|h| (h, "duct"))));
    rejects(&[("depot.json", "\"seed\":7,", &theme("echo"))], "maps/depot.json: theme: unknown theme `echo`");
    rejects(&[("depot.json", "\"seed\":7,", "\"seed\":7, \"theme\":3,")], "maps/depot.json: theme: ");
}

#[test]
fn the_terminal_is_dressed_throughout() {
    let c = compiled("level");
    let (cargo, service, junction) = ("echo-cargo<echo-base", "echo-service<echo-base", "echo-junction<echo-base");
    let slope = "echo-slope<echo-service<echo-base";
    // The level's default theme stays out of the rooms that have their own.
    let themes = themes_of(&c);
    assert_eq!(themes[..2], ["start/corridor=echo-corridor", "start/service-bay=service-bay"]);
    assert_eq!(themes[2..5], ["passage-a", "passage-b", "first-bay"].map(|h| format!("start/{h}=service-lamp")));
    let inside = |h: &str| h.split('>').map(|h| format!("terminal/{h}")).collect::<Vec<_>>().join(">");
    assert_eq!(themes[13], "airlock/lock=echo-lock<echo-base");
    // The rooms behind the windows come after the airlock.
    assert_eq!(themes[14..16], ["labs/bay=lab", "labs/cargo=lab"]);
    assert_eq!([&themes[5..13], &themes[16..]].concat(), [
        ("fork", junction), ("cargo", "echo-hall<echo-cargo<echo-base"), ("join", junction), ("vault", "echo-vault<echo-cargo<echo-base"),
        ("a", service), ("node", service), ("store", service), ("b", "echo-upper<echo-service<echo-base"),
        ("fork.n>cargo.s", cargo), ("cargo.n>join.s", cargo), ("fork.w>a.e", slope), ("a.n>node.s", service), ("node.n>b.s", service), ("b.e>join.w", slope),
    ].map(|(h, t)| format!("{}={t}", inside(h))));
    let count = |h: &str, f: &str| c.placements.iter().filter(|p| c.host_name(p.host) == inside(h) && p.fixture == f).count();
    assert_eq!(["observation", "chevrons", "depth-840"].map(|f| count("cargo", f)), [1; 3]);
    assert_eq!((count("b", "depth-836"), count("vault", "instruments")), (1, 1));
    // Lamp faces occupy 16..80. A finish must never index the light buffer.
    assert!(MATERIALS.iter().flat_map(|(_, m)| m).all(|&m| !(16..16 + lights::MAX_LIGHTS as i8).contains(&m)));
    assert_eq!(["flood", "rib", "beam", "wall-strip", "pipe-run"].map(|f| count("cargo", f)), [2, 5, 3, 11, 2], "the window takes the place of a rib");
    for h in ["fork.w>a.e", "b.e>join.w"] {
        assert_eq!(["slope-strip", "rib", "beam", "wall-strip", "pipe-run"].map(|f| count(h, f)), [1, 6, 2, 8, 0], "{h}");
    }
    let colours = |h: &str| c.lights.iter().filter(|l| c.host_name(l.host as usize) == inside(h)).map(|l| l.colour).collect::<Vec<_>>();
    let (cyan, orange) = (lights::colour([9, 124, 126]), lights::colour([210, 90, 22]));
    assert_eq!(colours("cargo"), [cyan, orange]);
    // The lamp, then the lamps over the doorways west, north and south.
    for h in ["fork", "join"] {
        assert_eq!(colours(h), [cyan, lights::colour([12, 72, 180]), orange, orange], "{h}");
    }
    assert_eq!(colours("vault"), [orange, cyan]);
    assert!(["a", "node", "store", "b", "a.n>node.s", "node.n>b.s", "fork.w>a.e", "b.e>join.w"].iter().all(|h| colours(h) == [lights::colour([8, 84, 150])]));
    // Only the ribs, against the walls, join the collision.
    assert!(c.placements.iter().filter(|p| c.host_name(p.host).starts_with("terminal")).all(|p| p.solid == (p.fixture == "rib")));
}

#[test]
fn two_themes_on_one_hall_keep_its_connectivity() {
    // The issue's service hall and a warm cargo variant with the same
    // structure, in place of the depot's themed bay.
    let room = "{\"id\":\"cargo\",\"template\":\"bay\",\"at\":[0,1200,0],\"seed\":11,\"theme\":\"cargo\"}";
    let with = |template: &str, seed: &str| {
        let r = format!("{{\"id\":\"cargo\",\"template\":\"{template}\",\"at\":[0,1200,0]{seed}}}");
        build(&[("depot.json", room, &r)]).unwrap().remove(1)
    };
    let (service, cargo) = (with("service-hall", ""), with("cargo-hall", ""));
    // Only the template index differs: the same rooms, openings and connectors.
    let depot = compiled("depot");
    for c in [&service, &cargo] {
        let volumes = |c: &Compiled| c.graph.rooms.iter().map(|r| r.volume()).collect::<Vec<_>>();
        assert_eq!((volumes(c), &c.graph.openings, &c.graph.connectors), (volumes(&depot), &depot.graph.openings, &depot.graph.connectors));
    }
    let h = host(&service, "cargo");
    // cargo-hall inherits size and seed and overrides the theme.
    assert_eq!((service.seeds[h], cargo.seeds[h]), (42, 42));
    let themes = |c: &Compiled| c.themed.iter().filter(|t| t.0 == h).map(|t| t.1.clone()).collect::<Vec<_>>();
    assert_eq!((themes(&service), themes(&cargo)), (vec!["maintenance".to_string()], vec!["cargo".to_string()]));
    let colours = |c: &Compiled| c.lights.iter().filter(|l| l.host as usize == h).map(|l| l.colour).collect::<Vec<_>>();
    assert_eq!(colours(&service), [lights::colour([100, 180, 255]); 3]);
    assert_eq!(colours(&cargo), [lights::colour([255, 170, 80]); 2]);
    // Both routes still connect fork and join with either theme.
    for c in [&service, &cargo] {
        assert!(c.graph.reachable(c.graph.spawn, &[2, 3])[c.graph.exit]);
        assert!(c.graph.reachable(c.graph.spawn, &[0, 1])[c.graph.exit]);
    }
    // The same seed rebuilds the same placements; another seed moves only
    // the scattered panels.
    assert_eq!(with("cargo-hall", "").placements, cargo.placements);
    let other = with("cargo-hall", ",\"seed\":5");
    let moved: Vec<_> = other.placements.iter().zip(&cargo.placements).filter(|(a, b)| a != b).map(|(a, _)| a.fixture.as_str()).collect();
    assert!(!moved.is_empty() && moved.iter().all(|f| *f == "panel"), "{moved:?}");
}

#[test]
fn placements_turn_and_move_with_their_host() {
    let c = catalog();
    turns_with_its_host(&c, c.map("crossing").unwrap());
    let (c, src) = dressed(FRAMES);
    turns_with_its_host(&c, &src);
}

// The lists that the page lights each room by (ADR-0106). The level's baked room
// cannot turn, so its hosts and lights do.
#[test]
fn a_turned_level_has_the_same_lamps_in_each_room() {
    let c = catalog();
    let base = crate::rooms::hosted(&c.resolve(c.map("level").unwrap()).unwrap());
    let lists = |map: &crate::rooms::lamps::Map| {
        let t = crate::rooms::lamps::table(map);
        (0..map.hosts.len()).map(|h| t.list(h)).collect::<Vec<_>>()
    };
    let expected = lists(&base);
    assert!(expected.iter().filter(|&&l| l != 0).count() > 15);
    for turn in 1..4 {
        let mut map = base.clone();
        for h in &mut map.hosts {
            let v = h.volume;
            let ([a, b], [c, d]) = (graph::rotate([v[0], v[1]], turn), graph::rotate([v[3], v[4]], turn));
            h.volume = [a.min(c), b.min(d), v[2], a.max(c), b.max(d), v[5]];
        }
        for l in &mut map.lights {
            let [x, y] = graph::rotate([l.at[0], l.at[1]], turn);
            l.at = [x, y, l.at[2]];
        }
        assert_eq!(lists(&map), expected, "turn {turn}");
    }
}

// More than a phone shaded before: a warning, and every one is in the list.
#[test]
fn eight_lamps_in_a_room_build_with_a_warning() {
    let item = "\"offset\":[0,600,0],\n     \"item\":{\"op\":\"light\"";
    let (from, to) = (format!("\"count\":2,{item}"), format!("\"count\":8,{}", item.replace("600", "90")));
    let maps = build(&[("themes/cargo.json", &from, &to)]).unwrap_or_else(|e| panic!("{e:#?}"));
    let c = maps.iter().find(|c| c.graph.id == "depot").unwrap();
    let h = host(c, "cargo");
    let t = crate::rooms::lamps::table(&crate::rooms::hosted(c));
    let own = (0..t.lights.len()).filter(|&i| t.lights[i].host as usize == h).fold(0u64, |m, i| m | 1 << i);
    assert_eq!((own.count_ones(), t.list(h) & own), (8, own));
    // The page's unpacker gives each a shadow map of its own.
    let layers: Vec<_> = (0..64).filter(|i| own >> i & 1 != 0).map(|i| t.layer(i)).collect();
    assert!(!t.pack().is_empty() && layers.iter().all(|&l| l >= 0) && layers.windows(2).all(|w| w[0] < w[1]), "{layers:?}");
    let n = t.list(h).count_ones();
    assert!(c.listing().contains(&format!("\nLAMPS   cargo  lamps={n}  shadow maps={n}\nWARNING cargo: {n} lamps shine in it")), "{}", c.listing());
}

fn turns_with_its_host(c: &Catalog, src: &MapSource) {
    let base = c.compile(src).unwrap();
    for turn in 0..4 {
        let offset = [700, -300, 100];
        let mut moved = src.clone();
        moved.map = graph::transformed(&src.map, turn, offset);
        let m = c.compile(&moved).unwrap();
        let place = |p: [i32; 3]| {
            let [x, y] = graph::rotate([p[0], p[1]], turn);
            [x + offset[0], y + offset[1], p[2] + offset[2]]
        };
        assert_eq!(m.placements.len(), base.placements.len());
        for (a, b) in base.placements.iter().zip(&m.placements) {
            assert_eq!((&a.fixture, a.solid), (&b.fixture, b.solid));
            for (ba, bb) in a.boxes.iter().zip(&b.boxes) {
                let (p, q) = (place([ba[0], ba[1], ba[2]]), place([ba[3], ba[4], ba[5]]));
                let expect = [p[0].min(q[0]), p[1].min(q[1]), p[2], p[0].max(q[0]), p[1].max(q[1]), q[2]];
                assert_eq!(*bb, expect, "turn {turn}: {}", a.fixture);
            }
        }
        for (a, b) in base.lights.iter().zip(&m.lights) {
            assert_eq!((place(a.at), a.cover), (b.at, b.cover));
        }
    }
}

/// The theme of #219: rib and beam frames with strips between them.
pub(crate) const FRAMES: &str = r#"[
        {"op":"fill","along":"sides","every":400,"skip":"blocked","item":{"op":"prefab","id":"rib"}},
        {"op":"fill","along":"ceiling","every":400,"skip":"blocked","item":{"op":"prefab","id":"beam","at":[0,0,-40]}},
        {"op":"fill","along":"walls","between":"rib","item":{"op":"prefab","id":"wall-strip","at":[0,0,112]}}
    ]"#;

/// Pipes 60 cm off a wall, 12 cm in radius, as #221 plans them.
const RUN: &str = r#"{"version":1,"id":"run","boxes":[{"at":[60,0,252],"size":[24,"span",24],"material":"pipe"}]}"#;

/// The example of #218: two round pipes in front of a bevelled plate.
const PAIR: &str = r#"{"version":1,"id":"pipe-pair",
        "boxes":[{"at":[0,0,0],"size":[30,14,90],"material":"trim","bevel":2}],
        "pipes":[{"at":[0,0,20],"radius":12,"length":360,"material":"pipe"},{"at":[0,0,65],"radius":14,"length":360,"material":"pipe"}]}"#;

/// A solid box with no underside, then three copies of a box that is not drawn.
const RACK: &str = r#"{"version":1,"id":"rack","boxes":[
        {"at":[0,0,0],"size":[100,20,30],"material":"trim","solid":true,"rest":true,"hide":["bottom"]},
        {"at":[0,0,300],"size":[4,4,10],"material":"none","tile":true,"repeat":{"count":3,"offset":[10,50,0]}}]}"#;

/// Every part a fixture can have, all of them solid.
const PARTS: &str = r#"{"version":1,"id":"parts","solid":true,
        "boxes":[
            {"at":[30,0,0],"size":[20,"span",20],"material":"strip"},
            {"at":[30,0,30],"size":[20,40,20],"material":"wall","bevel":2},
            {"at":[30,0,60],"size":[20,40,20],"material":"trim","bevel":4}],
        "pipes":[{"at":[30,0,140],"radius":10,"length":"span","material":"pipe"},{"at":[30,4,180],"radius":6,"length":{"span":-20},"material":"trim","caps":true}]}"#;

/// The example of #272: a mesh that blocks with the box around it.
const CRATE_PANEL: &str = r#"{"version":1,"id":"crate-panel","mesh":"crate","solid":true}"#;

/// A mesh that lies to one side of its origin and has odd extents, and the box that
/// blocks for it. Only that box rests on the floor.
const WEDGE_MESH: &str = r#"{"version":1,"id":"wedge","rows":[
        {"op":"hull","material":"pipe","bottom":[-3,30,-12,55,2],"top":[4,21,0,41,43]},
        {"op":"select","faces":"front"},{"op":"extrude","by":6}]}"#;
const WEDGE: &str = r#"{"version":1,"id":"wedge","mesh":"wedge",
        "boxes":[{"at":[14,20,0],"size":[34,60,40],"material":"none","solid":true,"rest":true}]}"#;

/// The terminal assembly as a map of its own, at its own origin.
fn terminal(c: &Catalog) -> MapSource {
    let text = compact(&std::fs::read_to_string(assets().join("assemblies/terminal.json")).unwrap());
    let head = r#""id":"terminal","spawn":"fork","exit":"vault","seed":156,
            "routes":[{"id":"terminal","branches":[["fork","cargo","join"],["fork","a","node","b","join"]]}],"#;
    let v = parse(&text.replacen("\"id\":\"terminal\",", head, 1)).unwrap();
    let mut e = Errors::default();
    let src = map("assets/maps/assemblies/terminal.json", &v, "terminal", &c.assemblies, &c.maps, &mut e);
    assert!(e.0.is_empty(), "{:#?}", e.0);
    src.unwrap()
}

/// The catalog with a theme `test` of these items, and the terminal with
/// that theme on every room and corridor.
pub(crate) fn dressed(items: &str) -> (Catalog, MapSource) {
    let mut c = catalog();
    let mut e = Errors::default();
    c.meshes.push(mesh_source::sculpture("wedge.json", &parse(WEDGE_MESH).unwrap(), "wedge", &mut e).unwrap());
    for (id, text) in [("run", RUN), ("pipe-pair", PAIR), ("parts", PARTS), ("rack", RACK), ("crate-panel", CRATE_PANEL), ("wedge", WEDGE)] {
        c.fixtures.push(fixture(&format!("{id}.json"), &parse(text).unwrap(), id, &[], &c.meshes, &mut e).unwrap());
    }
    let v = parse(&format!("{{\"version\":1,\"id\":\"test\",\"items\":{items}}}")).unwrap();
    let t = theme("test.json", &v, "test", &c.fixtures, &mut e).and_then(|t| resolve_theme(&t, &[], &[], &c.fixtures, &mut e));
    assert!(e.0.is_empty(), "{:#?}", e.0);
    c.themes.push(t.unwrap());
    let mut src = terminal(&c);
    src.themes.iter_mut().for_each(|t| *t = Some("test".into()));
    for (t, edge) in src.connection_themes.iter_mut().zip(&src.map.connections) {
        *t = matches!(edge.op, Op::Corridor { .. }).then(|| "test".into());
    }
    (c, src)
}

/// The same map with the theme left on one room.
pub(crate) fn only(mut src: MapSource, room: &str) -> MapSource {
    src.theme = None;
    src.connection_themes.iter_mut().for_each(|t| *t = None);
    for (t, r) in src.themes.iter_mut().zip(&src.map.rooms) {
        *t = t.take().filter(|_| r.id == room);
    }
    src
}

/// The terminal with a theme of these items on its stairs and ramp alone.
/// With `back` both are written from their other end.
pub(crate) fn sloped(items: &str, back: bool) -> (Catalog, MapSource) {
    let (c, src) = dressed(items);
    let mut src = only(src, "");
    for (t, edge) in src.connection_themes.iter_mut().zip(&mut src.map.connections) {
        if !matches!(edge.op, Op::Stairs { .. } | Op::Ramp { .. }) {
            continue;
        }
        *t = Some("test".into());
        if back {
            std::mem::swap(&mut edge.from, &mut edge.to);
            if let Op::Ramp { rise, .. } = &mut edge.op {
                *rise = -*rise;
            }
        }
    }
    (c, src)
}

/// The stretches of a wall that a fixture's copies take, in order and
/// from the wall's centre. `wall` is the index of the bound it lies on:
/// 0 west, 1 south, 3 east, 4 north.
fn along(c: &Compiled, h: usize, fixture: &str, wall: usize) -> Vec<[i32; 2]> {
    let (v, y) = (c.hosts[h].volume, 1 - wall % 3);
    let mid = (v[y] + v[y + 3]) / 2;
    let mut out: Vec<[i32; 2]> = c
        .placements
        .iter()
        // A strip on another wall may end at this one: it reaches further out.
        .filter(|p| p.host == h && p.fixture == fixture && p.boxes[0][wall] == v[wall] && p.boxes.iter().all(|b| b[wall % 3 + 3] - b[wall % 3] <= BAND))
        .map(|p| [p.boxes.iter().map(|b| b[y]).min().unwrap() - mid, p.boxes.iter().map(|b| b[y + 3]).max().unwrap() - mid])
        .collect();
    out.sort();
    out
}

#[test]
fn a_fill_fits_every_room_size() {
    let (c, src) = dressed(FRAMES);
    let m = c.compile(&src).unwrap_or_else(|e| panic!("{e:#?}"));
    let ribs = |h: &str, wall| along(&m, host(&m, h), "rib", wall).iter().map(|r| (r[0] + r[1]) / 2).collect::<Vec<_>>();
    let strips = |h: &str, wall| along(&m, host(&m, h), "wall-strip", wall).iter().map(|r| r[1] - r[0]).collect::<Vec<_>>();
    let (west, south, east, north) = (0, 1, 3, 4);
    for wall in [west, east] {
        assert_eq!((ribs("cargo", wall), strips("cargo", wall)), (vec![-400, 0, 400], vec![160, 320, 320, 160]));
        // A 600 cm corridor keeps 100 cm clear at each end.
        assert_eq!((ribs("a.n>node.s", wall), strips("a.n>node.s", wall)), (vec![0], vec![160, 160]));
    }
    for wall in [south, north] {
        assert_eq!((ribs("cargo", wall), strips("cargo", wall)), (vec![], vec![344, 344]));
    }
    assert_eq!((ribs("fork", east), strips("fork", east)), (vec![-200, 200], vec![60, 320, 60]));
    // The 10 cm gaps beside the doorway stay empty.
    assert_eq!((ribs("fork", west), strips("fork", west)), (vec![-200, 200], vec![60, 60]));
    assert_eq!((ribs("store", east), strips("store", east)), (vec![], vec![100, 100]));
    // The hall's 21 details, with beams that span between the ribs.
    let hall = host(&m, "cargo");
    assert_eq!(m.placements.iter().filter(|p| p.host == hall).count(), 21);
    let beams: Vec<_> = m.placements.iter().filter(|p| p.host == hall && p.fixture == "beam").map(|p| p.boxes[0]).collect();
    assert_eq!(beams.iter().map(|b| (b[1] + b[4]) / 2 - 1500).collect::<Vec<_>>(), [-400, 0, 400]);
    assert!(beams.iter().all(|b| b[3] - b[0] == 908 && b[5] == 600));
}

#[test]
fn filled_frames_line_up_and_leave_doorways_clear() {
    let (c, src) = dressed(FRAMES);
    // Compiling also walks every dressed room and both routes.
    let m = c.compile(&src).unwrap_or_else(|e| panic!("{e:#?}"));
    let grid = |h: &str| match h {
        "cargo" => vec![-400, 0, 400],
        "store" | "fork.n>cargo.s" | "cargo.n>join.s" | "a.n>node.s" | "node.n>b.s" => vec![0],
        _ => vec![-200, 200],
    };
    let mut framed = 0;
    for &(h, _, _) in &m.themed {
        let name = m.host_name(h);
        let v = m.hosts[h].volume;
        let mid = (v[1] + v[4]) / 2;
        let y = |b: &[i32; 6]| (b[1] + b[4]) / 2 - mid;
        let of = |f: &str| m.placements.iter().filter(|p| p.host == h && p.fixture == f).map(|p| p.boxes[0]).collect::<Vec<_>>();
        let (ribs, beams) = (of("rib"), of("beam"));
        assert!(ribs.iter().chain(&beams).all(|b| grid(&name).contains(&y(b))), "{name}");
        // Where a rib meets a beam, it reaches the ceiling and the
        // beam ends at its inner face.
        for r in &ribs {
            assert_eq!((r[2], r[5]), (v[2], v[5]), "{name}");
            for b in beams.iter().filter(|b| y(b) == y(r)) {
                assert!(r[3] == b[0] || r[0] == b[3], "{name}: {r:?} {b:?}");
                framed += 1;
            }
        }
        for p in m.placements.iter().filter(|p| p.host == h) {
            for k in &c.frame(&m.graph, &m.objects, h).keep {
                assert!(!p.boxes.iter().any(|b| overlaps(&k.space, b)), "{name}: {} {}", p.fixture, k.why);
            }
        }
    }
    assert_eq!(m.themed.len(), 12);
    assert!(framed > 20, "{framed}");
    // Nothing disappears silently.
    let listing = m.listing();
    for line in [
        "SKIPPED store  test.json: items[0]: `rib` at [200, 0, 0] blocks the doorway `e`",
        "SKIPPED fork  test.json: items[2]: `wall-strip` at [-300, -155, 112] has 10 cm, under 20 cm",
    ] {
        assert!(listing.contains(line), "`{line}` not in {listing}");
    }
}

#[test]
fn ribs_stand_and_strips_climb_on_stairs_and_ramps() {
    for (back, turn) in (0..8).map(|i| (i > 3, i % 4)) {
        let (c, mut src) = sloped(FRAMES, back);
        src.map = graph::transformed(&src.map, turn, [700, -1300, 200]);
        // Compiling also walks both slopes, both ways.
        let m = c.compile(&src).unwrap_or_else(|e| panic!("{e:#?}"));
        assert_eq!(m.themed.len(), 2);
        for &(h, _, _) in &m.themed {
            let name = format!("{} turn {turn}", m.host_name(h));
            let k = &m.graph.connectors[h - m.graph.rooms.len()];
            let (low, up) = if k.rise > 0 { (k.start, k.dir) } else { (k.end(), k.dir.map(|d| -d)) };
            // From the middle of the slope's low end: up it, to the left, above.
            let local = |p: [i32; 3]| {
                let (x, y) = (p[0] - low[0], p[1] - low[1]);
                [x * up[0] + y * up[1], y * up[0] - x * up[1], p[2] - low[2]]
            };
            let of = |f: &str| {
                let boxes = m.placements.iter().filter(|p| p.host == h && p.fixture == f).flat_map(|p| &p.boxes);
                let mut out: Vec<_> = boxes.map(|b| bounds(local([b[0], b[1], b[2]]), local([b[3], b[4], b[5]]))).collect();
                out.sort_by_key(|b| (b[1] > 0, b[0]));
                out
            };
            // Each rib has a foot 80 cm wide and a post 60 cm wide.
            let ribs = of("rib");
            for wall in [&ribs[..6], &ribs[6..]] {
                let feet: Vec<_> = wall.iter().filter(|b| b[3] - b[0] == 80).map(|b| ((b[0] + b[3]) / 2 - 600, b[2], b[5] - b[2])).collect();
                let posts: Vec<_> = wall.iter().filter(|b| b[3] - b[0] == 60).map(|b| ((b[0] + b[3]) / 2 - 600, b[2], b[5] - b[2])).collect();
                assert_eq!(feet, [(-400, 53, 110), (0, 186, 110), (400, 320, 110)], "{name}");
                assert_eq!(posts, [(-400, 53, 647), (0, 186, 514), (400, 320, 380)], "{name}");
                // None floats: the slope rises 1 cm in 3.
                assert!(wall.iter().all(|b| 3 * b[2] <= b[0]), "{name}");
            }
            let beams = of("beam");
            assert_eq!(beams.iter().map(|b| ((b[0] + b[3]) / 2 - 600, b[2], b[5])).collect::<Vec<_>>(), [(-400, 660, 700), (0, 660, 700), (400, 660, 700)], "{name}");
            // The strips, in the records that draw them.
            let v = m.hosts[h].volume;
            let mut strips: Vec<_> = m.parts[m.structure..].iter().filter(|p| {
                let at = p.at.map(i32::from);
                p.kind == RAIL && (0..3).all(|k| v[k] <= at[k] && at[k] <= v[k + 3])
            }).map(|p| {
                assert_eq!((p.arg, p.mat, p.flags, p.size[1]), ([112, 12, 0, 0], [7, -1, -1], 0, 0), "{name}");
                let ends = [[0; 3], [p.size[0], 0, p.size[2]]].map(|q| local(p.point(q.map(i32::from))));
                // At the slope to the nearest centimetre.
                assert!(ends.iter().all(|e| (3 * e[2] - e[0]).abs() <= 1), "{name}: {ends:?}");
                (ends[0][1], ends[0][0], ends[1][0])
            }).collect();
            strips.sort();
            let run = [(100, 160), (240, 560), (640, 960), (1040, 1100)];
            assert_eq!(strips, [-144, 144].map(|x| run.map(|(a, b)| (x, a, b))).concat(), "{name}");
        }
    }
    let (c, src) = sloped(FRAMES, false);
    turns_with_its_host(&c, &src);
}

#[test]
fn parts_keep_clear_of_the_floor_and_each_other_on_a_slope() {
    let found = |items: &str| {
        let (c, src) = sloped(items, false);
        c.compile(&src).map_err(|e| e.iter().map(|d| d.to_string()).collect::<Vec<_>>())
    };
    let fails = |items: &str, expected: &str| {
        let e = found(items).unwrap_err();
        assert!(e.iter().any(|e| e.contains(expected)), "expected `{expected}` in {e:#?}");
    };
    let builds = |items: &str| found(items).unwrap_or_else(|e| panic!("{items}: {e:#?}"));
    // 200 cm above the highest floor under a part, 347 cm here on the stairs.
    let hung = |z: i32| format!(r#"[{{"op":"prefab","id":"panel","solid":true,"anchor":[0,0,1],"at":[0,400,{}]}}]"#, z - 700);
    builds(&hung(547));
    fails(&hung(546), "test.json: items[0]: `panel` at [0, 400, 546] is solid in the walking space: keep it within 60 cm of a wall or 200 cm above the floor in stairs `fork.w` → `a.e` (assets/maps/assemblies/terminal.json: connections[3][2].theme)");
    fails(r#"[{"op":"prefab","id":"rib","at":[0,0,0]}]"#, "`rib` at [0, 0, 186] ");
    fails(r#"[{"op":"prefab","id":"panel","at":[0,0,-1]}]"#, "`panel` at [0, 0, 185] leaves the clear volume");
    fails(r#"[{"op":"prefab","id":"panel","at":[0,520,0]}]"#, "blocks the stairs' end in stairs");
    fails(r#"[{"op":"prefab","id":"panel","at":[0,520,0]}]"#, "blocks the ramp's end in ramp `b.e` → `join.w`");
    // A strip blocks nothing, so it cannot be asked to.
    let strip = |rest: &str, z: i32| format!(r#"{{"op":"fill","along":"sides","item":{{"op":"prefab","id":"wall-strip"{rest},"at":[0,0,{z}]}}}}"#);
    fails(&format!("[{}]", strip(r#","solid":true"#, 112)), "is solid and climbs with the floor: boxes[0] is drawn as a flat strip, which blocks nothing in stairs");
    // A strip is in the way only where it is: 299 to 337 cm up behind this panel,
    // although its ends are at 145 and 491.
    let sign = |z: i32| format!(r#"[{},{{"op":"prefab","id":"panel","anchor":[-1,0,-1],"at":[5,0,{z}]}}]"#, strip("", 112));
    builds(&sign(160));
    fails(&sign(130), "`panel` at [-145, 0, 316] overlaps `wall-strip` from items[0].item");
    builds(&format!("[{},{}]", strip("", 112), strip("", 124)));
    fails(&format!("[{},{}]", strip("", 112), strip("", 123)), "overlaps `wall-strip` from items[0].item");
    // Pipes along a wall wait for a floor that is level, those under the ceiling do not.
    let pipes = |along: &str, at: i32| format!(r#"[{{"op":"fill","along":"{along}","item":{{"op":"prefab","id":"pipe-run","at":[0,0,{at}]}}}}]"#);
    let m = builds(&pipes("sides", 0));
    assert_eq!((m.placements.len(), m.skipped.len()), (0, 2));
    assert!(m.listing().contains("SKIPPED fork.w>a.e  test.json: items[0]: `pipe-run` has pipes along the wall, and pipes do not climb with the floor"), "{}", m.listing());
    assert_eq!(builds(&pipes("ceiling", -300)).placements.len(), 2);
}

#[test]
fn a_fill_without_spacing_covers_each_free_stretch() {
    let pipes = r#"[{"op":"fill","along":"sides","item":{"op":"prefab","id":"run"}}]"#;
    let (c, src) = dressed(pipes);
    let m = c.compile(&src).unwrap_or_else(|e| panic!("{e:#?}"));
    let runs = |h: &str| {
        let h = host(&m, h);
        let v = m.hosts[h].volume;
        let mut out: Vec<_> = m.placements.iter().filter(|p| p.host == h).map(|p| p.boxes[0]).map(|b| [b[0] - v[0], b[1] - v[1], b[4] - v[1]]).collect();
        out.sort();
        out
    };
    // The west doorway of the fork cuts the run in two.
    assert_eq!(runs("fork"), [[48, 0, 150], [48, 450, 600], [528, 0, 600]]);
    // The node is so narrow that its end doorways' clear space reaches
    // the pipes, so they stop 100 cm short.
    assert_eq!(runs("node"), [[48, 100, 200], [48, 400, 500], [328, 100, 500]]);
    assert_eq!(runs("cargo"), [[48, 0, 1200], [928, 0, 1200]]);
    // Ends stop short of the corner by the pipe's reach, and of the doorway.
    let (c, src) = dressed(&pipes.replace("sides", "walls"));
    let src = only(src, "vault");
    let m = c.compile(&src).unwrap_or_else(|e| panic!("{e:#?}"));
    let north = m.placements.last().unwrap().boxes[0];
    assert_eq!(north[3] - north[0], 800 - 2 * 72);
    assert_eq!(stretches([0, 100], &[[40, 60], [50, 70], [-10, 5], [90, 200]]), [[5, 40], [70, 90]]);
    assert_eq!(stretches([0, 100], &[[-10, 200]]), [[0; 2]; 0]);
}

/// The terminal with a theme of these items in its cargo hall, which is a
/// vault of the starting corridor's size (#222).
fn vaulted(items: &str) -> (Catalog, MapSource) {
    let (c, src) = dressed(items);
    let mut src = only(src, "cargo");
    src.map.rooms.iter_mut().find(|r| r.id == "cargo").unwrap().template = "vault-hall".into();
    (c, src)
}

#[test]
fn decoration_ends_at_a_vaults_arch() {
    // Ribs stand on the deck's edge and reach up to the arch at their
    // inner face, 46 cm in: 320 + 300 × sqrt(1 - (454 / 600)²).
    let items = r#"[
            {"op":"light","fixture":"flood","anchor":[0,0,1],"at":[0,0,-20]},
            {"op":"fill","along":"sides","every":400,"item":{"op":"prefab","id":"rib"}},
            {"op":"fill","along":"ends","every":360,"skip":"blocked","item":{"op":"prefab","id":"rib"}},
            {"op":"fill","along":"ceiling","every":400,"skip":"blocked","item":{"op":"prefab","id":"beam","at":[0,0,-40]}}]"#;
    let (c, src) = vaulted(items);
    for turn in 0..4 {
        let mut src = src.clone();
        src.map = graph::transformed(&src.map, turn, [700, -1300, 200]);
        let m = c.compile(&src).unwrap_or_else(|e| panic!("{e:#?}"));
        let r = &m.graph.rooms[host(&m, "cargo")];
        let k = turn as usize % 2;
        let tops = |side: bool| -> Vec<(i32, i32)> {
            let mut out: Vec<_> = m.placements.iter().filter(|p| p.fixture == "rib").filter_map(|p| {
                let b = p.boxes[0];
                let x = (b[k] - r.origin[k]).max(r.origin[k] - b[k + 3]).max(0);
                (side == (b[k + 3] - b[k] == 46)).then_some((x, b[5] - r.origin[2]))
            }).collect();
            out.sort();
            out
        };
        assert_eq!(tops(true), [(454, 516); 6], "turn {turn}");
        // On the end walls, beside the doorways: 60 cm wide, 360 cm off the centre.
        assert_eq!(tops(false), [(330, 570); 4], "turn {turn}");
        // The beams' ends disappear in the arch.
        let beams: Vec<_> = m.placements.iter().filter(|p| p.fixture == "beam").collect();
        assert!(beams.len() >= 2 && beams.iter().all(|p| p.boxes[0][k + 3] - p.boxes[0][k] == 908 && p.boxes[0][5] == r.origin[2] + 620));
        // Lights take the room as its box, flared walls included.
        let v = m.hosts[host(&m, "cargo")].volume;
        assert_eq!((v[k + 3] - v[k], v[4 - k] - v[1 - k], v[5] - v[2]), (1200, 1200, 620));
    }
    let fails = |items: &str, expected: &str| {
        let (c, src) = vaulted(items);
        let found: Vec<_> = c.compile(&src).unwrap_err().iter().map(|d| d.to_string()).collect();
        assert!(found.iter().any(|e| e.contains(expected)), "expected `{expected}` in {found:#?}");
    };
    // The box's own corners are above the arch.
    fails(r#"[{"op":"prefab","id":"panel","anchor":[1,0,-1],"at":[-5,0,440]}]"#,
        "test.json: items[0]: `panel` at [495, 0, 440] passes the arch: it reaches 500 cm where the arch is 493 cm high, 490 cm from the centre line in room `cargo`");
    fails(r#"[{"op":"prefab","id":"panel","at":[0,0,570]}]"#, "leaves the clear volume");
    // The same panel fits lower down.
    let (c, src) = vaulted(r#"[{"op":"prefab","id":"panel","anchor":[1,0,-1],"at":[-5,0,420]}]"#);
    c.compile(&src).unwrap();
    // 500 cm short of the peak is above the arch out there.
    let (mut c, src) = vaulted(r#"[{"op":"prefab","id":"panel","anchor":[1,0,-1],"at":[-5,0,0]}]"#);
    c.fixtures.iter_mut().find(|f| f.id == "panel").unwrap().boxes[0].size[2] = Extent::Span(-500);
    let found = c.compile(&src).unwrap_err()[0].message.clone();
    assert!(found.starts_with("`panel` at [495, 0, 0] has no Z span left for boxes[0]: the arch is 493 cm high there"), "{found}");
}

#[test]
fn cargo_stays_under_a_vaults_arch() {
    let place = |x: i32, height: i32| {
        let c = catalog();
        let mut src = c.map("freight").unwrap().clone();
        src.map.rooms[1].template = "vault-hall".into();
        src.add_object("tower", ObjectDef::Cargo { room: "cargo".into(), at: [x, 0, 0], size: [100, 100, height], breakable: None, bevel: false, mesh: None });
        c.resolve(&src).map(|_| ()).map_err(|e| e[0].message.clone())
    };
    assert_eq!([place(450, 485), place(-450, 485), place(0, 618)], [Ok(()), Ok(()), Ok(())]);
    for (x, height) in [(450, 487), (-450, 487), (0, 620)] {
        assert_eq!(place(x, height), Err(format!("[{x}, 0, 0] is outside room `cargo`")));
    }
}

#[test]
fn diagnose_shells() {
    let hall = |from: &str, to: &str, expected: &str| rejects(&[("rooms/vault-hall.json", from, to)], &format!("maps/rooms/vault-hall.json: {expected}"));
    hall("\"spring\":320", "\"spring\":620", "shell.spring: the arch starts at 620 cm, not below its 620 cm peak");
    hall("\"spring\":320,", "", "shell.spring: missing");
    hall("\"flare\":100", "\"flare\":-1", "shell.flare: -1 is outside 0..=30000");
    hall("\"vault\"", "\"dome\"", "shell.profile: unknown profile `dome` (vault)");
    hall("\"strip\":true", "\"strip\":true,\"beams\":3", "shell.beams: unknown field");
    let ribs = |ribs: &str, expected: &str| hall("\"strip\":true", &format!("\"strip\":true,\"ribs\":{{{ribs}}}"), &format!("shell.ribs{expected}"));
    ribs("\"first\":-400,\"count\":2,\"every\":800,\"width\":61,\"depth\":35", ".width: must be even");
    ribs("\"first\":-400,\"count\":3,\"every\":800,\"width\":60,\"depth\":35", ": ribs centred at -400 to 1200 cm do not fit a 1200 cm long room");
    ribs("\"first\":-400,\"count\":3,\"every\":50,\"width\":60,\"depth\":35", ".every: 50 cm apart, but each rib is 60 cm wide");
    ribs("\"first\":0,\"count\":1,\"width\":60,\"depth\":135", ".depth: 135 cm deep ribs stand over the deck: at most the 100 cm flare");
    hall("\"ports\"", "\"platform\":{},\n  \"ports\"", "shell: a platform has no walls to shape");
    // The hall's ports, on all four faces: the curved ones cannot connect.
    let sides = ("rooms/hall.json", "\"size\"", "\"shell\":{\"profile\":\"vault\",\"spring\":320,\"flare\":100},\"size\"");
    let east = ("freight.json", "\"cargo.s\"", "\"cargo.e\"");
    rejects(&[sides, east], "maps/freight.json: connections[0][1]: `cargo.e` is in a curved side of the vault: only its two ends, +Y and -Y, can have connected ports");
}

#[test]
fn diagnose_fills_and_spans() {
    let fails = |items: &str, expected: &str| {
        let (c, src) = dressed(items);
        let found: Vec<_> = c.compile(&src).unwrap_err().iter().map(|d| d.to_string()).collect();
        assert!(found.iter().any(|e| e.contains(expected)), "expected `{expected}` in {found:#?}");
    };
    let fill = |rest: &str, item: &str| format!("[{{\"op\":\"fill\",{rest},\"item\":{{\"op\":\"prefab\",{item}}}}}]");
    let hall = "in room `cargo` (assets/maps/assemblies/terminal.json: rooms[1].theme)";
    fails(&fill("\"along\":\"walls\",\"between\":\"rib\"", "\"id\":\"wall-strip\""), &format!("test.json: items[0]: no earlier fill places `rib` along the walls {hall}"));
    // Ribs on the sides leave no gaps on the ceiling.
    let ceiling = FRAMES.replace("\"along\":\"walls\"", "\"along\":\"ceiling\"");
    fails(&ceiling, &format!("test.json: items[2]: no earlier fill places `rib` along the ceiling {hall}"));
    // Spans with nothing to define them: X on a wall, Y between evenly
    // spaced copies, and Y outside a fill.
    fails(&fill("\"along\":\"sides\",\"every\":400", "\"id\":\"beam\""), &format!("test.json: items[0].item: `beam`: nothing defines the X span of boxes[0] {hall}"));
    fails(&fill("\"along\":\"sides\",\"every\":400", "\"id\":\"wall-strip\""), "`wall-strip`: nothing defines the Y span of boxes[0]");
    fails("[{\"op\":\"prefab\",\"id\":\"wall-strip\",\"at\":[0,0,0]}]", &format!("test.json: items[0]: `wall-strip`: nothing defines the Y span of boxes[0] {hall}"));
    fails(&fill("\"along\":\"sides\",\"every\":70", "\"id\":\"rib\""), &format!("test.json: items[0]: `rib` is 80 cm long: `every` 70 is less {hall}"));
    // Without `skip` a blocked copy is an error, as for any other item.
    fails(&fill("\"along\":\"sides\",\"every\":400", "\"id\":\"rib\""), "test.json: items[0].item: `rib` at [200, 0, 0] blocks the doorway `e` in room `store`");
    fails(&fill("\"along\":\"ends\"", "\"id\":\"wall-strip\""), "test.json: items[0]: a corridor has no end walls: use `sides` or `walls` in corridor `fork.n` → `cargo.s`");
    fails(&fill("\"along\":\"sides\",\"every\":20", "\"id\":\"service-sign\",\"at\":[5,0,0]"), "`service-sign` is 120 cm long");
    fails(&fill("\"along\":\"sides\"", "\"id\":\"service-sign\",\"at\":[5,0,0]"), "test.json: items[0]: `service-sign` at [195, 150, 0] is 120 cm long, in 100 cm in room `store`");
    // `skip` never hides a mistake in the theme itself.
    fails(&fill("\"along\":\"sides\",\"every\":400,\"skip\":\"blocked\"", "\"id\":\"rib\",\"at\":[-10,0,0]"), "leaves the clear volume");
    fails(&fill("\"along\":\"ceiling\",\"every\":20", "\"id\":\"panel\",\"turn\":1,\"at\":[0,0,-60]"), "is one too many: a theme places at most 48 details in a host");
    // Other items count together with what a fill placed: 30 panels under
    // the hall's ceiling leave room for 18 of these 30.
    let mixed = r#"[{"op":"fill","along":"ceiling","every":40,"item":{"op":"prefab","id":"panel","turn":1,"at":[0,0,-60]}},
            {"op":"repeat","count":30,"offset":[20,0,0],"item":{"op":"prefab","id":"panel","at":[-290,0,200]}}]"#;
    fails(mixed, &format!("test.json: items[1].item: `panel` at [70, 0, 200] is one too many: a theme places at most 48 details in a host {hall}"));
    // A span that its own offset uses up.
    rejects(&[("assemblies/terminal.json", "\"width\":300,\"theme\":\"echo-service\"", "\"width\":300,\"theme\":\"duct\""), ("fixtures/wall-strip.json", "\"span\"", "{\"span\":-400}"), ("themes/duct.json", "{\"op\":\"prefab\"", "{\"op\":\"fill\",\"along\":\"sides\",\"item\":{\"op\":\"prefab\",\"id\":\"wall-strip\"}},\n    {\"op\":\"prefab\"")],
        "maps/themes/duct.json: items[1].item: `wall-strip`: the Y span of boxes[0] is 0 cm, 400-400 in corridor `terminal/a.n` → `terminal/node.s` (maps/level.json: assemblies[1] → maps/assemblies/terminal.json: connections[4][2].theme)");

    // Mistakes in the sources, found before any host is known.
    let duct = |to: &str, expected: &str| rejects(&[("themes/duct.json", "{\"op\":\"prefab\",\"id\":\"pipe\",\"anchor\":[1,0,1],\"at\":[-30,0,-60]}", to)], &format!("maps/themes/duct.json: items[1]{expected}"));
    duct("{\"op\":\"fill\",\"along\":\"floor\",\"item\":{\"op\":\"prefab\",\"id\":\"rib\"}}", ".along: unknown surface `floor`");
    duct("{\"op\":\"fill\",\"along\":\"sides\",\"every\":400,\"between\":\"rib\",\"item\":{\"op\":\"prefab\",\"id\":\"rib\"}}", ".between: use `every` or `between`, not both");
    duct("{\"op\":\"fill\",\"along\":\"sides\",\"skip\":true,\"item\":{\"op\":\"prefab\",\"id\":\"rib\"}}", ".skip: expected \"blocked\"");
    duct("{\"op\":\"fill\",\"along\":\"sides\",\"item\":{\"op\":\"prefab\",\"id\":\"rib\",\"at\":[0,10,0]}}", ".item.at: the fill sets the position along the surface");
    duct("{\"op\":\"fill\",\"along\":\"sides\",\"item\":{\"op\":\"prefab\",\"id\":\"rib\",\"anchor\":[0,0,1]}}", ".item.anchor: a fill places its item on the surface");
    duct("{\"op\":\"fill\",\"along\":\"sides\",\"item\":{\"op\":\"repeat\",\"count\":2,\"offset\":[0,0,100],\"item\":{\"op\":\"prefab\",\"id\":\"rib\",\"at\":[0,0,0]}}}", ".item: a fill copies one `light` or `prefab`");
    duct("{\"op\":\"repeat\",\"count\":2,\"offset\":[0,0,100],\"item\":{\"op\":\"fill\",\"along\":\"sides\",\"item\":{\"op\":\"prefab\",\"id\":\"rib\"}}}", ".item.op: `fill` stands on its own");
    rejects(&[("fixtures/wall-strip.json", "\"span\"", "{\"span\":-41}")], "maps/fixtures/wall-strip.json: boxes[0].size: [6, span-41, 12]: positive, with even X and Y extents");
    rejects(&[("fixtures/wall-strip.json", "\"span\"", "\"full\"")], "maps/fixtures/wall-strip.json: boxes[0].size[1]: expected centimetres, \"span\" or {\"span\":n}");
}

#[test]
fn fixtures_have_round_pipes_and_bevels() {
    let (c, src) = dressed(r#"[{"op":"prefab","id":"pipe-pair","at":[0,0,210]}]"#);
    let src = only(src, "cargo");
    let m = c.compile(&src).unwrap_or_else(|e| panic!("{e:#?}"));
    let details = &m.parts[m.graph.parts().len()..];
    let n = Count::of(details);
    assert_eq!((details.len(), n.vertices, n.solids), (3, 60 + 60 + 84, 0));
    // The pipes run along Y around their centres.
    let p = &m.placements[0];
    assert_eq!(p.boxes[1..], [[-12, 1320, 218, 12, 1680, 242], [-14, 1320, 261, 14, 1680, 289]]);
    // A pipe takes the length of the stretch it fills.
    let (c, src) = dressed(r#"[{"op":"fill","along":"sides","item":{"op":"prefab","id":"parts"}}]"#);
    let m = c.compile(&only(src, "cargo")).unwrap_or_else(|e| panic!("{e:#?}"));
    let p = &m.placements[0];
    assert_eq!(p.boxes.iter().map(|b| b[4] - b[1]).collect::<Vec<_>>(), [1200, 40, 40, 1200, 1180]);
}

/// Copies, faces, solidity and placement past the deck, as the starting
/// corridor uses them (#234).
#[test]
fn a_fixture_box_repeats_hides_faces_and_has_its_own_collision() {
    let (mut c, src) = vaulted(r#"[{"op":"prefab","id":"rack","anchor":[1,0,-1],"at":[50,0,0],"turn":2}]"#);
    let m = c.compile(&src).unwrap_or_else(|e| panic!("{e:#?}"));
    let parts = &m.parts[m.parts.len() - 2..];
    assert_eq!((parts[0].mat, parts[0].flags, parts[0].arg), ([2, -1, 2], FIT | SOLID, [0; 4]), "only a baked room has contacts");
    // The step turns with the fixture.
    assert_eq!((parts[1].mat, parts[1].flags, parts[1].arg), ([-1; 3], 0, [2, -10, -50, 0]));
    let n = Count::of(parts);
    assert_eq!((n.vertices, n.solids), (30, 1));
    // The copies are checked like the box itself.
    c.fixtures.iter_mut().find(|f| f.id == "rack").unwrap().boxes[1].step = [0, 400, 0];
    assert!(c.compile(&src).unwrap_err()[0].message.contains("leaves the clear volume"));
    let panel = |to: &str, expected: &str| rejects(&[("fixtures/panel.json", "\"material\":\"wall\"}]", &format!("\"material\":\"wall\",{to}}}]"))], &format!("maps/fixtures/panel.json: {expected}"));
    panel("\"hide\":[\"back\"]", "boxes[0].hide[0]: unknown face `back`: sides, bottom, top");
    panel("\"repeat\":{\"count\":1,\"offset\":[0,0,1]}", "boxes[0].repeat.count: 1 is outside 2..=100");
    panel("\"repeat\":{\"count\":2}", "boxes[0].repeat.offset: missing");
}

/// The vents as they were written before they shared a template (#393).
const VENTS: [(&str, &str); 2] = [("vent-3", r#"{"at":[6,0,145],"size":[12,78,7],"material":"pipe","tile":true,"repeat":{"count":3,"offset":[0,0,17]}}"#),
    ("vent-5", r#"{"at":[6,0,143],"size":[12,78,4],"material":"pipe","tile":true,"repeat":{"count":5,"offset":[0,0,10]}}"#)];
const VENT_FRAME: &str = r#"{"at":[2,0,135],"size":[4,84,62],"material":"trim","tile":true},
    {"at":[9,0,132],"size":[18,96,8],"material":"trim","tile":true,"repeat":{"count":2,"offset":[0,0,60]}},
    {"at":[8,-42,138],"size":[16,8,56],"material":"trim","tile":true,"repeat":{"count":2,"offset":[0,84,0]}}"#;

/// A fixture `it`, made with these templates.
fn made(templates: &[(&str, &str)], fields: &str) -> Result<Fixture, Vec<String>> {
    let mut e = Errors::default();
    let read = |fields: &str, id: &str| parse(&format!(r#"{{"version":1,"id":"{id}",{fields}}}"#)).unwrap();
    let sources: Vec<_> = templates.iter().filter_map(|(id, fields)| fixture_template(&format!("{id}.json"), &read(fields, id), id, &mut e)).collect();
    let ids: Vec<_> = templates.iter().map(|t| t.0.to_string()).collect();
    let all = resolve_fixture_templates(&sources, &ids, &mut e);
    let found = fixture("it.json", &read(fields, "it"), "it", &all, &[], &mut e);
    if e.0.is_empty() { Ok(found.unwrap()) } else { Err(e.0.iter().map(|d| d.to_string()).collect()) }
}

#[test]
fn a_fixture_template_makes_the_vents_as_they_were_written_out() {
    for turn in 0..4 {
        for (id, slats) in VENTS {
            let (mut c, src) = dressed(&format!(r#"[{{"op":"prefab","id":"{id}","anchor":[-1,0,-1],"at":[60,0,0],"turn":{turn}}}]"#));
            let src = only(src, "cargo");
            let old = Fixture { id: id.into(), ..made(&[], &format!(r#""boxes":[{VENT_FRAME},{slats}]"#)).unwrap() };
            assert_eq!(*c.fixture(id).unwrap(), old);
            let new = c.compile(&src).unwrap_or_else(|e| panic!("{e:#?}"));
            *c.fixtures.iter_mut().find(|f| f.id == id).unwrap() = old;
            assert_eq!(new.placements[0].fixture, id);
            assert_eq!(new, c.compile(&src).unwrap(), "{id}, turn {turn}");
        }
    }
}

#[test]
fn fixture_templates_inherit_and_keep_solid_and_light() {
    let base = ("base", r#""parameters":{"less":"integer","high":"integer"},"boxes":[{"at":[0,0,0],"size":[20,{"span":"$less"},"$high"],"material":"lamp","solid":false}],"solid":true,
        "light":{"rgb":["$high",0,0],"intensity":60,"radius":700}"#);
    let pipes = ("pipes", r#""extends":"base","parameters":{"r":"integer","glow":"integer"},"pipes":[{"at":[0,0,9],"radius":"$r","length":40,"material":"pipe"}],"light":{"rgb":"key","intensity":"$glow","radius":300}"#);
    let same = |templates: &[(&str, &str)], variant: &str, plain: &str| assert_eq!(made(templates, variant).unwrap(), made(&[], plain).unwrap());
    let lamp = r#""boxes":[{"at":[0,0,0],"size":[20,{"span":-40},12],"material":"lamp","solid":false}]"#;
    same(&[base], r#""template":"base","args":{"less":-40,"high":12}"#, &format!(r#"{lamp},"solid":true,"light":{{"rgb":[12,0,0],"intensity":60,"radius":700}}"#));
    // The nearest of each field wins, whole. `glow` belongs to a light that the last one replaces.
    let own = r#""light":{"rgb":[1,2,3],"intensity":5,"radius":900}"#;
    let pipe = r#""pipes":[{"at":[0,0,9],"radius":4,"length":40,"material":"pipe"}]"#;
    let args = r#""args":{"less":-40,"high":12,"r":4,"glow":80}"#;
    same(&[pipes, base], &format!(r#""template":"pipes",{args}"#), &format!(r#"{lamp},{pipe},"solid":true,"light":{{"rgb":"key","intensity":80,"radius":300}}"#));
    same(&[base, pipes], &format!(r#""template":"pipes",{args},"solid":false,{own}"#), &format!(r#"{lamp},{pipe},"solid":false,{own}"#));
    same(&[("plain", &format!(r#""parameters":{{}},{lamp}"#))], r#""template":"plain""#, lamp);
}

#[test]
fn diagnose_fixture_templates() {
    let vent = |from: &str, to: &str, expected: &str| rejects(&[("fixtures/vent-3.json", from, to)], &format!("maps/fixtures/vent-3.json: {expected}"));
    vent("\"template\": \"vent\"", "\"template\": \"vint\"", "template: unknown fixture template `vint`: vent");
    vent("\"z\": 145", "\"y\": 145", "args.y: unknown parameter `y`: z, thickness, count, spacing");
    vent("\"z\": 145", "\"y\": 145", "args.z: missing field");
    vent("\"z\": 145", "\"z\": 14.5", "args.z: expected an integer");
    vent("\"z\": 145", "\"z\": \"2*70\"", "args.z: expected an integer, found a string");
    vent("\"z\": 145", "\"z\": 99999", "args.z: 99999 is outside");
    vent("\"thickness\": 7", "\"thickness\": 0", "template → maps/fixture-templates/vent.json: boxes[3].size: [12, 78, 0]: positive");
    for count in [1, 101, -3] {
        vent("\"count\": 3", &format!("\"count\": {count}"), &format!("args.count: {count} is outside 2..=100"));
    }
    vent("\"args\"", "\"boxes\": [], \"args\"", "boxes: unknown field");
    rejects(&[("fixtures/panel.json", "\"boxes\"", "\"args\":{},\"boxes\"")], "maps/fixtures/panel.json: args: unknown field");
    rejects(&[("fixtures/panel.json", "[10,80,60]", "[10,80,\"$z\"]")], "maps/fixtures/panel.json: boxes[0].size[2]: expected centimetres");
    // A mistake of the template names the variant that leads to it.
    let template = |from: &str, to: &str, expected: &str| rejects(&[("fixture-templates/vent.json", from, to)], expected);
    let through = |field: &str| format!("maps/fixtures/vent-5.json: template → maps/fixture-templates/vent.json: {field}");
    template("\"trim\"", "\"tin\"", &through("boxes[0].material: unknown material `tin`"));
    template("\"trim\"", "\"$z\"", &through("boxes[0].material: expected a string, found an integer"));
    for wrong in ["y", "z + 1", ""] {
        template("\"$z\"", &format!("\"${wrong}\""), &format!("maps/fixture-templates/vent.json: boxes[3].at[2]: unknown parameter `${wrong}`: z, thickness, count, spacing"));
    }
    template("\"z\": \"integer\"", "\"z\": \"number\"", "maps/fixture-templates/vent.json: parameters.z: unknown type `number`: integer");
    template("\"z\": \"integer\"", "\"Z\": \"integer\"", "maps/fixture-templates/vent.json: parameters.Z: `Z` is not an ID");
    template("\"parameters\"", "\"params\"", "maps/fixture-templates/vent.json: parameters: missing field");
    template("\"boxes\"", "\"extends\": \"gone\", \"boxes\"", "maps/fixture-templates/vent.json: extends: unknown fixture template `gone`");
    template("\"boxes\"", "\"extends\": \"vent\", \"boxes\"", "maps/fixture-templates/vent.json: extends: inheritance cycle vent → vent");
    rejects(&[("catalog.json", "\"fixtureTemplates\": [\"vent\"]", "\"fixtureTemplates\": [\"vent\", \"gone\"]")], "maps/fixture-templates/gone.json: cannot read");

    // Each mistake once, in the file that makes it, and nothing about what it breaks.
    let boxes = |high: &str| format!(r#""parameters":{{}},"boxes":[{{"at":[0,0,0],"size":[20,20,{high}],"material":"trim"}}]"#);
    let (a, b) = (r#""parameters":{},"extends":"b""#, r#""parameters":{},"extends":"a""#);
    assert_eq!(made(&[("a", a), ("b", b)], r#""template":"a""#).unwrap_err(), ["a.json: extends: inheritance cycle a → b → a", "b.json: extends: inheritance cycle b → a → b"]);
    assert_eq!(made(&[("a", a), ("b", &boxes("0"))], r#""template":"a""#).unwrap_err(), ["it.json: template → b.json: boxes[0].size: [20, 20, 0]: positive, with even X and Y extents"]);
    assert_eq!(made(&[("b", &boxes("9"))], r#""template":"b","light":{"rgb":[1,2,3],"radius":700}"#).unwrap_err(), ["it.json: light.intensity: missing field"]);
    assert_eq!(made(&[("b", &boxes("9"))], r#""template":"b","args":{"z":1}"#).unwrap_err(), ["it.json: args.z: unknown parameter `z`: there are none"]);
    // An argument too many hides no other mistake.
    assert_eq!(made(&[("b", r#""parameters":{},"boxes":null"#)], r#""template":"b","args":{"z":1}"#).unwrap_err()[..2], ["it.json: args.z: unknown parameter `z`: there are none", "it.json: template → b.json: boxes: expected an array, found null"]);
    assert_eq!(made(&[("b", r#""parameters":{},"solid":true"#)], r#""template":"b""#).unwrap_err(), ["it.json: template → b.json: boxes: missing field"]);
}

#[test]
fn a_fixture_places_a_mesh_as_one_record_with_a_box_around_it() {
    let place = |item: &str| {
        let (c, src) = dressed(&format!(r#"[{{"op":"prefab",{item}}}]"#));
        c.compile(&only(src, "cargo"))
    };
    let details = |m: &Compiled| m.parts[m.graph.parts().len()..].iter().filter(|p| p.mat != [5, -1, 5]).copied().collect::<Vec<_>>();
    let (plain, m) = (place(r#""id":"panel","anchor":[1,0,-1],"at":[-10,0,230]"#).unwrap(), place(r#""id":"crate-panel","at":[200,0,230]"#).unwrap());
    let part = details(&m);
    let n = Count::of(&part);
    assert_eq!((part.len(), n.vertices, n.solids), (1, 228, 1));
    assert_eq!((part[0].kind, part[0].size, part[0].flags), (structure::MESH, [120; 3], SOLID));
    let p = &m.placements[0];
    assert_eq!((p.boxes.clone(), p.solid), (vec![[140, 1440, 230, 260, 1560, 350]], true));
    // The budget line has it: a panel is a box of 36 vertices or fewer.
    assert_eq!(m.budget.vertices, plain.budget.vertices - Count::of(&details(&plain)).vertices + 228);
    assert!(m.listing().contains(&format!("number={}  vertices=228  stream=0,5,", part[0].arg[0])), "{}", m.listing());
    assert!(!plain.listing().contains("MESH    "));
    // The box is rounded outward, to even widths. `none` boxes can block in its place.
    let m = place(r#""id":"wedge","anchor":[-1,0,-1],"at":[20,0,0]"#).unwrap();
    let part = details(&m);
    let n = Count::of(&part);
    assert_eq!((part.len(), n.vertices, n.solids), (2, 60, 1), "the box is not drawn, and the mesh does not block");
    assert_eq!((part[0].kind, part[1].kind, part[1].size, part[1].flags), (BOX, structure::MESH, [34, 74, 43], 0));
    assert_eq!(m.placements[0].boxes[1], [-483, 1488, 2, -449, 1562, 45]);

    // Every placement rule is the box's, with the file and the item.
    for (item, why) in [
        (r#""id":"crate-panel","anchor":[0,0,-1],"at":[0,0,0]"#, "`crate-panel` at [0, 0, 0] is solid in the walking space: keep it within 60 cm of a wall or 200 cm above the floor"),
        (r#""id":"crate-panel","anchor":[0,-1,-1],"at":[0,70,0]"#, "`crate-panel` at [0, -530, 0] blocks the doorway `s`"),
        (r#""id":"wedge","anchor":[-1,0,-1],"at":[2,0,0]"#, "`wedge` at [-498, 0, 0] leaves the clear volume"),
    ] {
        let errors = place(item).unwrap_err();
        assert!(errors.len() == 1 && errors[0].path == "test.json: items[0]" && errors[0].message.starts_with(&format!("{why} in room `cargo`")), "{errors:?}");
    }
}

#[test]
fn diagnose_meshes_in_maps() {
    let fixture = |fields: &str| edited(&[("fixtures/panel.json", "\"boxes\":", &format!("{fields},\"boxes\":"))]);
    let known = "(assets/meshes: ";
    let wrong = fixture(r#""mesh":"crat""#);
    assert!(wrong[0].starts_with("maps/fixtures/panel.json: mesh: unknown mesh `crat`"), "{wrong:?}");
    // A map without meshes is as it was, and nothing else needs `boxes` less.
    rejects(&[("fixtures/panel.json", "\"boxes\"", "\"boxen\"")], "maps/fixtures/panel.json: boxes: missing");
    let cargo = |to: &str| depot("\"size\":[140,140,140]", to);
    let refused = |to: &str, expected: &str| {
        let errors = cargo(to).unwrap_err();
        assert!(errors.iter().any(|e| e.starts_with(expected)), "{errors:?}");
    };
    refused("\"mesh\":\"crat\"", &format!("maps/depot.json: objects[1].mesh: unknown mesh `crat` {known}"));
    refused("\"mesh\":\"crate\",\"size\":[140,140,140]", "maps/depot.json: objects[1].mesh: give `mesh` or `size`, not both");
    refused("\"mesh\":\"crate\",\"bevel\":2", "maps/depot.json: objects[1].mesh: give `mesh` or `bevel`, not both");
    refused("\"breakable\":true", "maps/depot.json: objects[1].size: missing");
    // Cargo in a doorway, and on another object, is refused as a box of its size.
    let at = |at: &str| depot("\"at\":[300,0,0],\"size\":[140,140,140]", &format!("\"at\":{at},\"mesh\":\"crate\"")).map(|_| ());
    assert_eq!(at("[300,0,0]"), Ok(()));
    for place in ["[0,-560,0]", "[560,0,0]"] {
        let boxed = depot("\"at\":[300,0,0],\"size\":[140,140,140]", &format!("\"at\":{place},\"size\":[120,120,120]")).map(|_| ());
        assert!(boxed.is_err());
        assert_eq!(at(place), boxed, "{place}");
    }
}

/// A room and what is in it may have so many vertices of meshes, whatever places them.
#[test]
fn a_room_holds_only_so_many_vertices_of_meshes() {
    let hall = |copies: i32, cargo: usize| {
        let (c, src) = dressed(&format!(r#"[{{"op":"repeat","count":{copies},"offset":[0,130,0],"item":{{"op":"prefab","id":"crate-panel","at":[-200,-360,230]}}}}]"#));
        let mut src = only(src, "cargo");
        for i in 0..cargo {
            src.add_object(&format!("box-{i}"), ObjectDef::Cargo { room: "cargo".into(), at: [300, -350 + 130 * i as i32, 0], size: [0; 3], breakable: None, bevel: false, mesh: Some("crate".into()) });
        }
        c.resolve(&src).map(|_| ()).map_err(|e| e.iter().map(|d| d.message.clone()).collect::<Vec<_>>())
    };
    assert!(10 * 228 <= MESH_VERTICES && 11 * 228 > MESH_VERTICES);
    assert_eq!(hall(6, 4), Ok(()));
    assert_eq!(hall(6, 5), Err(vec!["the meshes in room `cargo` have 2508 vertices, more than 2400: use fewer of them, or boxes".to_string()]));
}

#[test]
fn a_lift_joins_two_rooms_and_never_blocks_the_way() {
    let lift = |c: &Catalog, op: Op| {
        let mut src = c.map("breach").unwrap().clone();
        let k = src.map.connections.iter().position(|e| e.from.ends_with("passage-a.n")).unwrap();
        src.map.connections[k].op = op;
        src
    };
    let c = catalog();
    let m = c.compile(&lift(&c, Op::Lift)).unwrap_or_else(|e| panic!("{e:#?}"));
    let k = m.graph.connectors.iter().rposition(|k| k.kind == Kind::Lift).unwrap();
    let slab = m.graph.lift(k, 5);
    let corners = [slab.point([0; 3]), slab.point(slab.size.map(i32::from))];
    assert_eq!(bounds(corners[0], corners[1]), [-150, 2340, 0, 150, 2360, 370]);
    assert_eq!((slab.mat, slab.target), ([6; 3], 5));
    assert!(m.listing().contains("LIFT    from="));
    // Its frame is centred on the shared plane, and leaves the doorway open.
    let frame: Vec<_> = m.parts.iter().filter(|p| p.kind == BOX && p.at[1] < 2350 && p.at[1] + p.size[1] > 2350 && p.flags & SOLID != 0).collect();
    assert_eq!(frame.len(), 4, "two walls and two jambs");
    assert!(frame.iter().all(|p| 2 * p.at[1] + p.size[1] == 4700 && (p.at[0] >= 150 || p.at[0] + p.size[0] <= -150)));
    // No door object fits there as well.
    let mut src = lift(&c, Op::Lift);
    let port = src.map.connections.iter().rfind(|e| e.op == Op::Lift).unwrap().from.clone();
    src.add_object("second", ObjectDef::Door { port: port.clone(), durability: super::super::entity::DOOR });
    assert_eq!(c.resolve(&src).unwrap_err()[0].message, format!("`{port}` already has a lift"));
    rejects(&[("assemblies/start.json", "\"kind\":\"lift\"", "\"kind\":\"hatch\"")], "unknown door `hatch`: lift. A door that breaks is an object");
}

#[test]
fn a_lintel_can_differ_from_the_wall_beside_it() {
    let bay = ("rooms/first-bay.json", "\"size\"", "\"ports\":{\"n\":{\"face\":\"+Y\",\"width\":300,\"height\":370},\"s\":{\"face\":\"-Y\",\"width\":300,\"height\":370,\"wall\":\"wall\",\"lintel\":\"trim\"}},\"size\"");
    let mut maps = edited_assets(&[bay], |p| load(p, "maps")).unwrap();
    maps.weapons = weapons();
    let m = maps.resolve(maps.map("breach").unwrap()).unwrap_or_else(|e| panic!("{e:#?}"));
    // Panels beside the doorway, and one box of trim over it.
    let r = m.graph.rooms.iter().find(|r| r.id.ends_with("first-bay")).unwrap();
    let south = r.volume()[1];
    let over: Vec<_> = m.parts.iter().filter(|p| p.kind == BOX && p.at[2] == 370 && p.at[1] as i32 <= south && (p.at[1] + p.size[1]) as i32 >= south && p.size[0] == 300 && p.mat == [2, 2, -1]).collect();
    assert!(!over.is_empty(), "no lintel at {south}");
    rejects(&[("rooms/first-bay.json", bay.1, &bay.2.replace(",\"lintel\":\"trim\"", ""))], "a shared doorway needs one lintel, found `trim` and `wall`");
}

#[test]
fn diagnose_pipes_and_bevels() {
    let panel = |to: &str, expected: &str| rejects(&[("fixtures/panel.json", "\"material\":\"wall\"}]", to)], &format!("maps/fixtures/panel.json: {expected}"));
    panel("\"material\":\"steel\"}]", "boxes[0].material: unknown material `steel`: trim, lamp, wall, strip, pipe, alarm, concrete, rock, hazard, depth-840, depth-836, none");
    panel("\"material\":\"wall\",\"bevel\":3}]", "boxes[0].bevel: 3: 0, 2 or 4 cm");
    panel("\"material\":\"wall\",\"bevel\":6}]", "boxes[0].bevel: 6 is outside 0..=4");
    let pipe = |to: &str, expected: &str| panel(&format!("\"material\":\"wall\"}}],\"pipes\":[{to}]"), expected);
    pipe("", "pipes: list 1–8 pipes");
    pipe("{\"at\":[0,0,9],\"radius\":0,\"length\":10,\"material\":\"pipe\"}", "pipes[0].radius: 0 is outside 1..=100");
    pipe("{\"at\":[0,0,9],\"radius\":5,\"length\":0,\"material\":\"pipe\"}", "pipes[0].length: 0: positive and even");
    pipe("{\"at\":[0,0,9],\"radius\":5,\"length\":{\"span\":-3},\"material\":\"pipe\"}", "pipes[0].length: -3: positive and even");
    pipe("{\"at\":[0,0,9],\"radius\":5,\"length\":\"all\",\"material\":\"pipe\"}", "pipes[0].length: expected centimetres, \"span\" or {\"span\":n}");
    pipe("{\"at\":[0,0,9],\"radius\":5,\"length\":10,\"material\":\"copper\"}", "pipes[0].material: unknown material `copper`");
    pipe("{\"at\":[0,0,9],\"radius\":5,\"length\":10,\"material\":\"lamp\"}", "pipes[0].material: a `lamp` glows underneath");
    pipe("{\"at\":[0,0,9],\"radius\":5,\"length\":10,\"material\":\"pipe\",\"caps\":1}", "pipes[0].caps: ");
    pipe("{\"at\":[0,0,9],\"radius\":5,\"length\":10,\"material\":\"pipe\",\"bevel\":2}", "pipes[0].bevel: unknown field");
    rejects(&[("fixtures/strip.json", "\"boxes\":[{\"at\":[0,0,0],\"size\":[30,180,10],\"material\":\"lamp\"}]", "\"pipes\":[{\"at\":[0,0,9],\"radius\":5,\"length\":10,\"material\":\"strip\"}]")],
        "maps/fixtures/strip.json: light: a light needs a box for its diffuser");
    let fails = |items: &str, expected: &str| {
        let (c, src) = dressed(items);
        let found: Vec<_> = c.compile(&src).unwrap_err().iter().map(|d| d.to_string()).collect();
        assert!(found.iter().any(|e| e.contains(expected)), "expected `{expected}` in {found:#?}");
    };
    // The plate is 30 cm wide and the pipes reach 180 cm either way.
    fails("[{\"op\":\"prefab\",\"id\":\"pipe-pair\",\"at\":[0,250,210]}]", "test.json: items[0]: `pipe-pair` at [0, 250, 210] leaves the clear volume in room `store`");
    fails("[{\"op\":\"prefab\",\"id\":\"parts\",\"at\":[0,0,0]}]", "test.json: items[0]: `parts`: nothing defines the Y span of boxes[0]");
}

/// The shipped catalog with these theme files in place of its own, or
/// the errors. A file is named after its ID.
fn with_themes(themes: &[(&str, &str)]) -> Result<Catalog, Vec<String>> {
    let (mut c, mut e) = (catalog(), Errors::default());
    let ids: Vec<_> = themes.iter().map(|t| t.0.to_string()).collect();
    let sources: Vec<_> = themes
        .iter()
        .filter_map(|(id, rest)| {
            let v = parse(&format!("{{\"version\":1,\"id\":\"{id}\",{rest}}}")).unwrap();
            theme(&format!("{id}.json"), &v, id, &c.fixtures, &mut e)
        })
        .collect();
    c.themes = sources.iter().filter_map(|t| resolve_theme(t, &sources, &ids, &c.fixtures, &mut e)).collect();
    if e.0.is_empty() { Ok(c) } else { Err(e.0.iter().map(|d| d.to_string()).collect()) }
}

/// The terminal with one theme, on its cargo hall alone.
fn hall_with(c: &Catalog, theme: &str) -> Result<Compiled, Vec<Diagnostic>> {
    let mut src = terminal(c);
    src.themes.iter_mut().for_each(|t| *t = Some(theme.into()));
    c.compile(&only(src, "cargo"))
}

// The example of #220.
const BASE: (&str, &str) = ("base", r#""key":[9,124,126],"accent":[180,31,11],"items":[
        {"name":"lamp","op":"light","fixture":"flood","anchor":[0,0,1],"at":[0,0,-20],"rgb":"key"},
        {"name":"sign","op":"prefab","id":"service-sign","anchor":[-1,0,-1],"at":[20,0,230]}]"#);
const SERVICE: (&str, &str) = ("service", r#""extends":"base","accent":[20,60,200],"items":[
        {"name":"lamp","op":"light","fixture":"strip","anchor":[0,0,1],"at":[0,0,-10],"rgb":"accent"},
        {"op":"prefab","id":"pipe","anchor":[1,0,1],"at":[-30,0,-60]}]"#);

#[test]
fn a_theme_extends_another_and_recolours_it() {
    let written = ("written", r#""items":[
            {"op":"light","fixture":"strip","anchor":[0,0,1],"at":[0,0,-10],"rgb":[20,60,200]},
            {"op":"prefab","id":"service-sign","anchor":[-1,0,-1],"at":[20,0,230]},
            {"op":"prefab","id":"pipe","anchor":[1,0,1],"at":[-30,0,-60]}]"#);
    // Only the colours change, and an inherited item goes.
    let recoloured = ("recoloured", r#""extends":"service","accent":[1,2,3],"items":[{"name":"sign","op":"none"}]"#);
    let tinted = ("tinted", r#""extends":"base","key":[4,5,6]"#);
    // Order in the catalog does not matter.
    let c = with_themes(&[recoloured, tinted, SERVICE, BASE, written]).unwrap_or_else(|e| panic!("{e:#?}"));
    let service = hall_with(&c, "service").unwrap();
    assert_eq!(service.placements.iter().map(|p| (p.fixture.as_str(), p.source.as_str())).collect::<Vec<_>>(), [
        ("strip", "service.json: items[0]"),
        ("service-sign", "base.json: items[1]"),
        ("pipe", "service.json: items[1]"),
    ]);
    let written = hall_with(&c, "written").unwrap();
    assert_eq!((&service.parts, &service.lights, service.decor_records()), (&written.parts, &written.lights, written.decor_records()));
    assert!(service.listing().contains("THEME   cargo  theme=service<base  seed="));
    let look = |theme: &str| {
        let m = hall_with(&c, theme).unwrap();
        let l = m.lights.iter().find(|l| m.host_name(l.host as usize) == "cargo").unwrap();
        (m.placements.iter().map(|p| p.fixture.clone()).collect::<Vec<_>>().join(" "), l.colour)
    };
    assert_eq!(look("base"), ("flood service-sign".into(), lights::colour([9, 124, 126])));
    assert_eq!(look("tinted"), ("flood service-sign".into(), lights::colour([4, 5, 6])));
    assert_eq!(look("recoloured"), ("strip pipe".into(), lights::colour([1, 2, 3])));
}

#[test]
fn diagnose_theme_inheritance() {
    let fails = |themes: &[(&str, &str)], expected: &[&str]| assert_eq!(with_themes(themes).err().unwrap_or_default(), expected);
    let sign = r#"{"op":"prefab","id":"service-sign","anchor":[-1,0,-1],"at":[20,0,230]}"#;
    let named = |name: &str| sign.replace("{\"op\"", &format!("{{\"name\":\"{name}\",\"op\""));
    fails(&[("a", r#""extends":"b""#), ("b", r#""extends":"a""#), ("c", r#""extends":"a""#)], &[
        "a.json: extends: inheritance cycle a → b → a",
        "b.json: extends: inheritance cycle b → a → b",
    ]);
    fails(&[("a", r#""extends":"bass""#), ("b", r#""extends":"a""#)], &["a.json: extends: unknown theme `bass`"]);
    fails(&[BASE, ("a", r#""extends":"base","items":[{"name":"lamps","op":"none"}]"#)], &["a.json: items[0].name: `lamps` matches no inherited item"]);
    fails(&[("a", r#""items":[{"op":"none"}]"#)], &["a.json: items[0].name: `none` removes an inherited item by its name"]);
    fails(&[("a", &format!("\"items\":[{},{}]", named("x"), named("x")))], &["a.json: items[1].name: duplicate name `x`"]);
    fails(&[("a", r#""items":[{"op":"light","fixture":"flood","at":[0,0,300],"rgb":"accent"}]"#)], &["a.json: items[0].rgb: neither theme `a` nor one it extends defines `accent`"]);
    fails(&[("a", r#""items":[{"op":"light","fixture":"flood","at":[0,0,300],"rgb":"red"}]"#)], &["a.json: items[0].rgb: unknown colour `red`: key, accent or [red, green, blue]"]);
    fails(&[("a", &format!("\"items\":[{{\"op\":\"repeat\",\"count\":2,\"offset\":[0,0,0],\"item\":{}}}]", named("x")))], &["a.json: items[0].item.name: unknown field"]);
    fails(&[("a", r#""items":[]"#)], &["a.json: items: list 1–20 items"]);
    fails(&[BASE, ("a", r#""extends":"base","items":[{"name":"lamp","op":"none"},{"name":"sign","op":"none"}]"#)], &["a.json: items: 0 items with the inherited ones; 1–20 fit"]);
    // Limits count what is inherited.
    let many = format!("\"extends\":\"base\",\"items\":[{}]", vec![sign; 19].join(","));
    fails(&[BASE, ("a", &many)], &["a.json: items: 21 items with the inherited ones; 1–20 fit"]);
    let repeat = |n: i32| format!("{{\"op\":\"repeat\",\"count\":{n},\"offset\":[0,0,1],\"item\":{sign}}}");
    fails(&[("a", &format!("\"items\":[{}]", repeat(30))), ("b", &format!("\"extends\":\"a\",\"items\":[{}]", repeat(19)))], &["b.json: items: expands to 49 details; at most 48"]);
    // A fixture may leave its colour to the theme as well.
    rejects(&[("fixtures/strip.json", "\"rgb\":[100,180,255]", "\"rgb\":\"key\"")], "maps/themes/maintenance.json: items[0].item.fixture: neither theme `maintenance` nor one it extends defines `key`");
    assert!(build(&[("fixtures/strip.json", "\"rgb\":[100,180,255]", "\"rgb\":\"key\""), ("themes/maintenance.json", "\"items\"", "\"key\":[1,2,3],\"items\""), ("themes/duct.json", "\"items\"", "\"key\":[1,2,3],\"items\"")]).is_ok());
    // An inherited item that does not fit is the base's, in the host it was used in.
    let far = (BASE.0, BASE.1.replace("[20,0,230]", "[0,0,230]"));
    let c = with_themes(&[(far.0, &far.1), SERVICE]).unwrap();
    let e = hall_with(&c, "service").unwrap_err();
    assert_eq!(e[0].to_string(), "base.json: items[1]: `service-sign` at [-500, 0, 230] leaves the clear volume in room `cargo` (assets/maps/assemblies/terminal.json: rooms[1].theme)");
}

#[test]
fn stacked_corridors_do_not_share_light() {
    let c = compiled("crossing");
    let (low, high) = (host(&c, "w.e>e.w"), host(&c, "s.n>n.s"));
    assert_eq!((c.hosts[low].level, c.hosts[high].level), (0, 1));
    // Each corridor's lights are within reach of the other through its
    // floor or ceiling, and reach only their own corridor.
    for (i, l) in c.lights.iter().enumerate() {
        let other = match l.host as usize {
            h if h == low => high,
            h if h == high => low,
            _ => continue,
        };
        assert_eq!(c.blocked(i), [other], "light {i}");
        assert_eq!(l.cover, 1 << l.host);
    }
    // Probes under the crossing take amber light and none of the blue
    // strips 5.7 m above; those above take blue and no amber.
    let mut seen = [false; 2];
    lights::bake(&c.hosts, &c.lights, c.levels.len(), |level, _, _, h, p, rgb| {
        if p[0].abs() <= 150 && p[1].abs() <= 150 {
            assert_eq!(h, [low, high][level]);
            let ratio = rgb[2] / rgb[0];
            assert!(if level == 0 { ratio < 0.4 } else { ratio > 1.5 }, "level {level}: {rgb:?}");
            seen[level] = true;
        }
    });
    assert_eq!(seen, [true, true]);
    // Without the coverage mask the floods 2.4 m below would light the
    // upper corridor's floor through the slab.
    let amber: Vec<_> = c.lights.iter().filter(|l| l.host as usize == low).copied().collect();
    let mut leaky = amber.clone();
    leaky.iter_mut().for_each(|l| l.cover = !0);
    let probe = [0, 0, 400 + lights::PROBE_HEIGHT];
    assert!(lights::direct(&leaky, high, probe)[0] > 0.5);
    assert_eq!(lights::direct(&amber, high, probe), [0.; 3]);
    assert!(!c.listing().contains("WARNING"));
    assert!(c.listing().contains("LEVEL   1  z=400"));
}

// The whole level as data (#234).
#[test]
fn the_level_joins_the_first_rooms_to_the_terminal() {
    let c = compiled("level");
    let names = |i: std::ops::Range<usize>| i.map(|h| c.host_name(h)).collect::<Vec<_>>();
    assert_eq!(names(0..6), ["start/corridor", "start/service-bay", "start/passage-a", "start/passage-b", "start/first-bay", "terminal/fork"]);
    // Two rooms lie behind the windows, which close no loop.
    assert_eq!((c.graph.rooms.len(), c.graph.loops()), (17, 1));
    assert_eq!((c.start, c.baked), ([0, -1000, 0], Some(0)));
    // Four joins cut each wall once, in steel; the service bay keeps
    // panels beside its doorway and puts steel over it.
    let frames = |mat: [i8; 3], height: i16| c.parts.iter().filter(|p| p.kind == crate::rooms::structure::WALL && p.arg[1] == 300 && p.arg[3] == height && p.mat == mat).count();
    assert_eq!((frames([2, 2, -1], 390), frames([1, 2, -1], 500)), (7, 1));
    assert!(c.parts.iter().any(|p| (p.at, p.size, p.mat) == ([-150, 2080, 370], [300, 20, 110], [2, 2, -1])) || c.parts.iter().any(|p| p.mat == [2, 2, -1] && p.size == [300, 20, 110]));
    // The passage's side walls end at the doorway's plane, inside the
    // bay's wall, so nothing stands in the wider room.
    assert!(c.parts.iter().any(|p| (p.at, p.size, p.turn) == ([170, 2350, -20], [250, 20, 500], 1)));
    // Only the lamps up to the first bay break, and those rooms take no
    // probes; the doorway into the fork does.
    assert_eq!(c.breakable, [&[true; 8][..], &[false; 25]].concat());
    assert!(c.hosts[..5].iter().all(|h| h.level == lights::NO_LEVEL));
    // Nor do the platform outside, in the sky's light, and the room behind the service bay's window.
    let inside = |h: usize| if c.graph.rooms[h].platform.is_some() || c.graph.rooms[h].id == "labs/bay" { lights::NO_LEVEL..=lights::NO_LEVEL } else { 0..=1 };
    assert!((5..c.graph.rooms.len()).all(|h| inside(h).contains(&c.hosts[h].level)));
    assert_eq!(c.levels, [0, 400]);
    let listing = c.listing();
    assert_eq!(listing.matches("  breakable=1").count(), 8, "{listing}");
    assert!(listing.contains("ROUTE   terminal  branches=2"), "{listing}");
    // The bay door opens with High Power; then every room is in reach.
    // The lift never closes the way.
    assert!(listing.contains("opened=bay-door"), "{listing}");
    assert_eq!(c.validation.states[0].rooms.iter().filter(|r| **r).count(), 4);
    // The same first rooms, closed by a door only the launcher pierces.
    let b = compiled("breach");
    assert_eq!(b.hosts[..5], c.hosts[..5]);
    assert_eq!(b.objects[0].durability, Some(Durability { hp: 300, armor: 3 }));
    assert!(b.levels.is_empty());
}

/// The issue's own check: the bay moves 50 cm north with everything in it,
/// from JSON alone.
#[test]
fn moving_the_service_bay_moves_its_mesh_collision_lamp_and_lift() {
    // The corridor is 50 cm longer and the first passage as much shorter.
    let moved = edited_assets(
        &[
            ("assemblies/start.json", "\"at\":[0,10,0]", "\"at\":[0,35,0],\"size\":[1000,2470,620]"),
            ("assemblies/start.json", "\"at\":[0,1660,0]", "\"at\":[0,1710,0]"),
            ("assemblies/start.json", "\"at\":[0,2225,0]", "\"at\":[0,2250,0],\"size\":[300,200,460]"),
            ("assemblies/labs.json", "\"at\":[550,1660,0]", "\"at\":[550,1710,0]"),
        ],
        |p| {
            let mut c = load(p, "maps")?;
            c.weapons = weapons();
            // On foot as well: still walkable both ways.
            c.compile(c.map("level").unwrap())
        },
    )
    .unwrap();
    let c = compiled("level");
    // The first bay's, not the airlock's.
    let lift = |c: &Compiled| {
        let k = c.graph.connectors.iter().position(|k| k.kind == Kind::Lift && k.start[1] < 6000).unwrap();
        c.graph.lift(k, 0)
    };
    let shift = |mut p: Part| {
        p.at[1] += 50;
        p
    };
    assert_eq!(lift(&moved), shift(lift(&c)));
    // Every record in the bay, from the bulkhead to the far doorway.
    let bay = |c: &Compiled, from: i32| {
        let inside = |p: &&Part| (0..2).all(|k| (from..=from + 925).contains(&(if k == 0 { p.at[1] as i32 } else { p.point(p.size.map(i32::from))[1] })));
        c.parts.iter().filter(inside).copied().collect::<Vec<_>>()
    };
    let (was, now) = (bay(&c, 1185), bay(&moved, 1235));
    let solids = was.iter().filter(|p| p.flags & SOLID != 0).count();
    assert!(was.len() >= 15 && solids >= 10, "{} records, {solids} solid", was.len());
    assert_eq!(now.iter().map(|p| (p.at, p.size)).collect::<Vec<_>>(), was.iter().map(|p| (shift(*p).at, p.size)).collect::<Vec<_>>());
    assert_eq!(moved.lights[4], Light { at: [0, 1750, 438], ..c.lights[4] });
    for (a, b) in moved.objects.iter().zip(&c.objects).filter(|(a, _)| a.id.starts_with("start-service")) {
        assert_eq!(a.at, [b.at[0], b.at[1] + 50, b.at[2]], "{}", a.id);
    }
}

#[test]
fn diagnose_the_fields_of_the_first_rooms() {
    let passage = |from: &'static str, to: &'static str, expected: &str| rejects(&[("rooms/passage.json", from, to)], expected);
    passage("\"wall\":\"trim\"", "\"wall\":\"glass\"", "maps/rooms/passage.json: ports.n.wall: ");
    passage(",\"wall\":\"trim\"", "", "a shared doorway needs one wall, found `wall` and `trim`");
    passage("\"probes\":false", "\"probes\":0", "maps/rooms/passage.json: probes: expected true or false");
    rejects(&[("fixtures/lamp.json", "\"breakable\":true", "\"breakable\":1")], "maps/fixtures/lamp.json: light.breakable: expected true or false");
    rejects(&[("fixtures/panel.json", "\"boxes\"", "\"breakable\":true,\"boxes\"")], "maps/fixtures/panel.json: breakable: unknown field");
}

// The five lights the page had before they became a recipe (#227), at the power of 0.60.0-alpha.
#[test]
fn the_first_five_lights_keep_their_places_and_colours() {
    let c = compiled("level");
    let start = &c.lights[..5];
    let expected: [([i32; 3], [f32; 3], u16, u8); 5] = [
        ([-300, 400, 438], [0.03375, 0.4875, 0.495], 400, 0),
        ([300, 400, 438], [0.82, 0.35, 0.085], 200, 0),
        ([-300, -400, 438], [0.1575, 0.345, 0.405], 350, 0),
        ([300, -400, 438], [0.01875, 0.36, 0.3075], 250, 0),
        ([0, 1700, 438], [0.045, 0.3975, 0.435], 180, 1),
    ];
    assert_eq!(start.iter().map(|l| (l.at, l.tint(), l.intensity, l.host)).collect::<Vec<_>>(), expected);
    assert!(start.iter().all(|l| l.radius == 1200 && l.shadow));
    assert_eq!(start.iter().map(|l| l.flicker).collect::<Vec<_>>(), [false, false, false, true, false]);
    // Both colour forms give the float their author would write.
    for c in 0..=255 {
        assert_eq!(Light { colour: lights::colour([c; 3]), ..start[0] }.tint(), [c as f32 / 255.; 3]);
    }
    assert_eq!((written(start[0].colour), written(lights::colour([80, 255, 120]))), ("tint=(0.03375,0.4875,0.495)".into(), "rgb=(80,255,120)".into()));
}

#[test]
fn a_tint_recolours_one_light() {
    let c = loaded(&[("themes/echo-corridor.json", "[0.82,0.35,0.085]", "[1,0,0.00125]")]).unwrap();
    let (ours, shipped) = (c.resolve(c.map("level").unwrap()).unwrap().lights, compiled("level").lights);
    assert_eq!(ours[1].colour, [40800, 0, 51]);
    assert_eq!(Light { colour: shipped[1].colour, ..ours[1] }, shipped[1]);
    assert!((0..ours.len()).all(|i| i == 1 || ours[i] == shipped[i]));
    // Fixtures take tints too, and a theme's `rgb` still replaces them.
    let strip = [("fixtures/strip.json", "\"rgb\":[100,180,255]", "\"tint\":[0.5,0.25,0.00125]")];
    let maps = build(&strip).unwrap();
    let depot = maps.iter().find(|m| m.graph.id == "depot").unwrap();
    assert!(depot.lights.iter().any(|l| l.colour == [20400, 10200, 51]));
    assert!(depot.listing().contains("  tint=(0.5,0.25,0.00125)  "));
}

#[test]
fn diagnose_tints_and_the_baked_room() {
    let fails = |from: &str, to: &str, expected: &str| rejects(&[("themes/echo-corridor.json", from, to)], &format!("maps/themes/echo-corridor.json: {expected}"));
    fails("0.82", "0.7051", "items[3].tint[0]: 0.7051 is not a multiple of 0.00125");
    fails("0.82", "0.7050001", "items[3].tint[0]: 0.7050001 is not a multiple of 0.00125");
    fails("0.82", "1.00125", "items[3].tint[0]: 1.00125 is outside 0..=1");
    fails("0.82", "-0.5", "items[3].tint[0]: -0.5 is outside 0..=1");
    fails("0.82", "\"red\"", "items[3].tint[0]: expected a number, found a string");
    fails("[0.82,0.35,0.085]", "[0.82,0.35]", "items[3].tint: expected linear [red, green, blue] in 0–1");
    fails("\"tint\":[0.1575", "\"rgb\":[1,2,3],\"tint\":[0.1575", "items[4]: give `rgb` or `tint`, not both");
    rejects(&[("fixtures/strip.json", "\"radius\":700", "\"radius\":700,\"flicker\":true")], "maps/fixtures/strip.json: light.flicker: unknown field");
    rejects(&[("fixtures/strip.json", "\"rgb\"", "\"tint\":[0,0,1],\"rgb\"")], "maps/fixtures/strip.json: light: give `rgb` or `tint`, not both");
    // A failing tube needs the bounce light that follows its power.
    rejects(&[("themes/service-bay.json", "\"tint\"", "\"flicker\":true,\"tint\"")], "only a baked room's lights can flicker, not one in room `start/service-bay`");
    let corridor = |from: &str, to: &str, expected: &str| rejects(&[("rooms/start-corridor.json", from, to)], &format!("baked room `start/corridor` {expected}"));
    corridor("\"probes\":false,", "", "needs `\"probes\":false`");
    rejects(&[("rooms/service-bay.json", "\"probes\":false", "\"probes\":false,\"baked\":true")], "baked room `start/service-bay` is one too many: a map has one, and `start/corridor` is baked too");
    rejects(&[("rooms/service-bay.json", "\"probes\":false", "\"probes\":false,\"baked\":true")], "baked room `start/service-bay` must be a vault without a turn");
    rejects(&[("level.json", "[0,-1010,0]", "[0,-1310,0]")], "maps/level.json: spawnAt: [0, -1310, 0] is outside room `start/corridor`");
}

#[test]
fn diagnose_themes_and_fixtures() {
    let theme = |from: &str, to: &str| ("themes/cargo.json", from.to_string(), to.to_string());
    let check = |edits: &[(&str, String, String)], expected: &str| {
        let e: Vec<(&str, &str, &str)> = edits.iter().map(|(f, a, b)| (*f, a.as_str(), b.as_str())).collect();
        rejects(&e, expected);
    };
    rejects(&[("depot.json", "\"theme\":\"cargo\"", "\"theme\":\"cargoes\"")], "maps/depot.json: rooms[1].theme: unknown theme `cargoes`");
    rejects(&[("rooms/service-hall.json", "\"theme\":\"maintenance\"", "\"theme\":\"blue\"")], "maps/rooms/service-hall.json: theme: unknown theme `blue`");
    rejects(
        &[("freight.json", "\"railings\":true}],\n    [\"a.n\"", "\"railings\":true,\"theme\":\"cargoes\"}],\n    [\"a.n\"")],
        "maps/freight.json: connections[2][2].theme: unknown theme `cargoes`",
    );
    // An open deck has no walls to dress.
    let decks = [
        ("overpass.json", "\"op\":\"bridge\",", "maps/overpass.json: connections["),
        ("assemblies/gantry.json", "\"op\":\"catwalk\",", "maps/assemblies/gantry.json: connections[1][2].theme: "),
    ];
    for (file, op, at) in decks {
        let found = edited(&[(file, op, &format!("{op}\"theme\":\"cargo\","))]);
        assert!(found.iter().any(|e| e.starts_with(at) && e.ends_with("[2].theme: themes apply to rooms, corridors, stairs and ramps")), "{found:#?}");
    }
    rejects(&[("catalog.json", "\"themes\": [", "\"themes\": [\"tunnel\",")], "maps/themes/tunnel.json: cannot read");
    rejects(&[("themes/maintenance.json", "\"version\":1", "\"version\":2")], "maps/themes/maintenance.json: version: unsupported version 2");
    check(&[theme("\"id\":\"panel\"", "\"id\":\"crate\"")], "maps/themes/cargo.json: items[3].item.id: unknown fixture `crate`");
    check(&[theme("\"fixture\":\"flood\"", "\"fixture\":\"panel\"")], "items[0].item.fixture: fixture `panel` has no light: place it with `prefab`");
    check(&[theme("\"id\":\"panel\"", "\"id\":\"flood\"")], "items[3].item.id: fixture `flood` is a light: place it with `light`");
    check(&[theme("\"op\":\"scatter\"", "\"op\":\"sprinkle\"")], "items[3].op: unknown operation `sprinkle`");
    check(&[theme("\"spread\":[0,400,0]", "\"spread\":[0,405,0]")], "items[3].spread: [0, 405, 0]: whole multiples of 10 cm");
    check(&[theme("\"anchor\":[0,0,1]", "\"anchor\":[0,0,2]")], "items[0].item.anchor: expected [x, y, z], each −1, 0 or 1");
    check(&[theme("\"turn\":2", "\"turn\":2,\"tilt\":1")], "items[2].item.tilt: unknown field");
    let supports = "\"count\":2,\"offset\":[0,600,0],\n     \"item\":{\"op\":\"prefab\",\"id\":\"support\",\"anchor\":[";
    let more = supports.replace("\"count\":2", "\"count\":32");
    check(&[theme(&format!("{supports}-1"), &format!("{more}-1")), theme(&format!("{supports}1"), &format!("{more}1"))], "maps/themes/cargo.json: items: expands to 68 details; at most 48");
    rejects(&[("fixtures/panel.json", "\"material\":\"wall\"", "\"material\":\"glass\"")], "maps/fixtures/panel.json: boxes[0].material: unknown material `glass`");
    rejects(&[("fixtures/panel.json", "[10,80,60]", "[10,81,60]")], "maps/fixtures/panel.json: boxes[0].size: [10, 81, 60]: positive, with even X and Y extents");
    rejects(&[("fixtures/strip.json", "\"radius\":700", "\"radius\":7000")], "maps/fixtures/strip.json: light.radius: 7000 is outside 100..=3000");
    // Placement rules, each naming the theme item and where it was applied.
    check(
        &[theme("\"anchor\":[-1,0,-1],\"at\":[20,-300,0]", "\"anchor\":[0,0,-1],\"at\":[0,-300,0]")],
        "maps/themes/cargo.json: items[1].item: `support` at [0, -300, 0] is solid in the walking space: keep it within 60 cm of a wall or 200 cm above the floor in room `cargo` (maps/depot.json: rooms[1].theme)",
    );
    check(
        &[theme("\"anchor\":[-1,0,-1],\"at\":[20,-300,0]", "\"anchor\":[-1,0,-1],\"at\":[0,-300,0]")],
        "items[1].item: `support` at [-600, -300, 0] leaves the clear volume in room `cargo`",
    );
    check(
        &[theme("\"anchor\":[-1,0,-1],\"at\":[20,-300,0]", "\"anchor\":[0,-1,-1],\"at\":[0,100,0]")],
        "items[1].item: `support` at [0, -500, 0] blocks the doorway `s` in room `cargo`",
    );
    check(
        &[theme("\"anchor\":[1,0,-1],\"at\":[-20,-300,0]", "\"anchor\":[1,0,-1],\"at\":[-300,0,0]")],
        "items[2].item: `support` at [300, 0, 0] overlaps object `crate` in room `cargo`",
    );
    check(
        &[theme("\"offset\":[0,600,0],\n     \"item\":{\"op\":\"prefab\",\"id\":\"support\",\"anchor\":[-1", "\"offset\":[0,20,0],\n     \"item\":{\"op\":\"prefab\",\"id\":\"support\",\"anchor\":[-1")],
        "items[1].item: `support` at [-580, -280, 0] overlaps `support` from items[1].item",
    );
    // A themed corridor keeps both ends clear.
    rejects(
        &[("themes/maintenance.json", "\"at\":[0,-400,-10]", "\"at\":[0,-1050,-10]")],
        "maps/themes/maintenance.json: items[0].item: `strip` at [0, -1050, 290] blocks the corridor's end in corridor `s.n` → `n.s` (maps/crossing.json: connections[1][2].theme)",
    );
    check(&[theme("{\"op\":\"scatter\",\"count\":2", "{\"op\":\"scatter\",\"count\":12")], "items[3]: copy");
}

/// What the runtime makes of the packed form of `c`.
fn unpacked(c: &Compiled) -> (usize, Vec<Part>) {
    let (parts, runs) = pack(&c.parts, &c.scatters);
    let mut made = vec![];
    scatter::expand(&parts, &runs, |p| made.push(*p));
    (parts.len(), made)
}

#[test]
fn a_scatter_is_stored_once_and_expands_to_the_same_records() {
    // The issue's 24 copies, at a height where a panel fits under the ceiling.
    let item = |count: i32, embed: bool| format!(r#"[{{"op":"prefab","id":"service-sign","anchor":[-1,0,-1],"at":[20,0,230],"solid":false}},
        {{"op":"scatter","count":{count},"spread":[250,200,0],"item":{{"op":"prefab","id":"panel","anchor":[0,0,1],"at":[0,0,-70],"embed":{embed}}}}}]"#);
    let (c, src) = dressed(&item(24, true));
    let hall = only(src, "cargo");
    // At every quarter turn, since a turned host turns the offsets.
    for turn in 0..4 {
        let mut moved = hall.clone();
        moved.map = graph::transformed(&hall.map, turn, [700, -300, 100]);
        let m = c.compile(&moved).unwrap();
        let [s] = m.scatters[..] else { panic!("{:?}", m.scatters) };
        assert_eq!((s.at, s.run.len, s.run.draws.into(), s.run.turn), (m.structure + 1, 1, 24 + s.run.skip.count_ones(), turn));
        let (stored, made) = unpacked(&m);
        assert_eq!((stored, made), (m.parts.len() - 23, m.parts.clone()), "turn {turn}");
    }
    // Without `embed` copies must not overlap, so some draws have no room.
    let (c, src) = dressed(&item(12, false));
    let m = c.compile(&only(src, "cargo")).unwrap();
    let run = m.scatters[0].run;
    assert!(run.skip != 0 && run.draws as u32 == 12 + run.skip.count_ones(), "{run:?}");
    assert_eq!(unpacked(&m).1, m.parts);
}

#[test]
fn nested_scatters_and_every_catalog_map_expand_to_the_same_records() {
    let nested = r#"[{"op":"repeat","count":2,"offset":[0,200,0],"item":{"op":"scatter","count":3,"spread":[100,50,0],"item":
            {"op":"repeat","count":2,"offset":[0,0,-70],"item":{"op":"prefab","id":"panel","anchor":[0,0,1],"at":[0,-100,-70],"embed":true}}}},
        {"op":"scatter","count":2,"spread":[50,50,0],"item":{"op":"scatter","count":2,"spread":[50,50,0],"item":
            {"op":"prefab","id":"panel","anchor":[0,0,1],"at":[0,0,-220],"embed":true}}},
        {"op":"scatter","count":2,"spread":[0,100,0],"item":{"op":"light","fixture":"strip","anchor":[0,0,1],"at":[0,0,-10],"embed":true}}]"#;
    let (c, src) = dressed(nested);
    let m = c.compile(&only(src, "cargo")).unwrap();
    // Two runs of three pairs and, inside the outer scatter, two of two. The
    // lights keep their records: each names its own lamp.
    assert_eq!(m.scatters.iter().map(|s| (s.run.len, s.run.offsets().count())).collect::<Vec<_>>(), [(2, 3), (2, 3), (1, 2), (1, 2)]);
    assert_eq!(unpacked(&m), (m.parts.len() - 10, m.parts.clone()));
    let c = catalog();
    let mut runs = 0;
    for source in &c.maps {
        let m = c.resolve(source).unwrap();
        runs += m.scatters.len();
        assert_eq!(unpacked(&m).1, m.parts, "{}", m.graph.id);
    }
    assert!(runs > 0);
}

#[test]
fn a_seed_moves_only_its_own_host() {
    let (c, mut src) = dressed(r#"[{"op":"scatter","count":6,"spread":[50,50,0],"item":{"op":"prefab","id":"panel","anchor":[0,0,1],"at":[0,0,-70],"embed":true}}]"#);
    // Rooms only: a corridor may lie within the space kept at its ends.
    src.connection_themes.iter_mut().for_each(|t| *t = None);
    let base = c.compile(&src).unwrap();
    assert_eq!(c.compile(&src).unwrap(), base, "the same seed gives the same records");
    let mut other = src.clone();
    other.seeds[1] = Some(5);
    let m = c.compile(&other).unwrap();
    let moved: Vec<_> = base.placements.iter().zip(&m.placements).filter(|(a, b)| a != b).map(|(a, _)| a.host).collect();
    assert!(!moved.is_empty() && moved.iter().all(|&h| h == 1), "{moved:?}");
}

#[test]
fn rooms_behind_glass_hold_nothing_to_reach() {
    let c = compiled("level");
    let booth = host(&c, "labs/bay");
    assert!(!c.graph.reachable(c.graph.spawn, &[])[booth]);
    // The validator closes every connection but the two windows.
    assert_eq!(c.validation.closed, c.graph.connectors.len() - 2);
    let level = |from: &'static str, to: &'static str, expected: &str| {
        let found = edited_assets(&[("level.json", from, to)], |p| {
            let mut c = load(p, "maps")?;
            c.weapons = weapons();
            c.compile(c.map("level").unwrap()).map(drop)
        })
        .err()
        .unwrap_or_default();
        assert!(found.iter().any(|e| e.contains(expected)), "expected `{expected}` in {found:#?}");
    };
    let door = "{\"id\":\"bay-door\",";
    level(door, "{\"id\":\"pack\",\"kind\":\"health\",\"room\":\"labs/bay\",\"at\":[-60,180,0]},{\"id\":\"bay-door\",", "`pack` lies behind glass in `labs/bay`, out of reach");
    level("\"exit\":\"airlock/porch\"", "\"exit\":\"labs/bay\"", "the exit `labs/bay` lies behind glass");
    level("\"port\":\"start/passage-b.n\"", "\"port\":\"labs/bay.w\"", "`labs/bay.w` is a window: a door needs a doorway");
    level("[\"terminal/cargo.e\",\"labs/cargo.w\",{\"op\":\"window\"}]", "[\"terminal/cargo.e\",\"labs/cargo.w\",{\"op\":\"join\"}]", "only a window can be lower");
}
