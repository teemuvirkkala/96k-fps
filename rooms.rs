//! Host only: turns a compiled map (src/maps.rs) into the constants of the
//! page's level, which build.rs writes as `rooms.rs` in OUT_DIR.
#[path = "src/graph.rs"]
pub mod graph;
#[path = "src/maps.rs"]
pub mod maps;
#[path = "src/structure.rs"]
pub mod structure;
#[path = "src/entity.rs"]
pub mod entity;
#[path = "src/lights.rs"]
pub mod lights;
#[path = "src/light_pack.rs"]
pub mod light_pack;
#[path = "src/lamps.rs"]
pub mod lamps;
#[path = "src/validate.rs"]
pub mod validate;
#[allow(dead_code)]
#[path = "src/layout.rs"]
mod layout;
use entity::{Enemy, Kind, Spawn};
use maps::ObjectKind;
use structure::{Part, BEVEL, BOX, FIT, SOLID};

/// Lights whose bounce the runtime bakes apart, so that it follows their live
/// power (`BAKE_PARTS` in src/lighting.rs).
const BAKED_LIGHTS: usize = 4;

/// The hosts and lights of a map (#154), for the page's light table.
fn hosted(map: &maps::Compiled) -> lamps::Map {
    lamps::Map {
        id: map.graph.id.clone(),
        hosts: map.hosts.clone(),
        doors: (0..map.hosts.len()).map(|h| maps::neighbours(&map.graph, h)).collect(),
        lights: map.lights.clone(),
        breakable: map.breakable.clone(),
        baked: map.baked,
        levels: map.levels.clone(),
    }
}

/// The light tables of the shipped level and of a second one, the `crossing`
/// map.
#[cfg(test)]
pub fn light_levels() -> [lamps::Table; 2] {
    let catalog = maps::load(std::path::Path::new("assets/maps"), "assets/maps").unwrap();
    ["level", "crossing"].map(|id| lamps::table(&hosted(&catalog.resolve(catalog.map(id).unwrap()).unwrap())))
}

pub struct Generated {
    /// Rust source of the level's constants.
    pub source: String,
    /// Its packed lights (src/light_pack.rs).
    #[cfg_attr(test, allow(dead_code))]
    pub lights: Vec<u8>,
    /// Clip boxes per light, which size the frame buffer.
    #[cfg_attr(test, allow(dead_code))]
    pub boxes: usize,
    /// The level's far end.
    pub end: i32,
}

/// The parts and entities of a map, with nothing left for the runtime to
/// place.
struct Level {
    entities: Vec<Spawn>,
    enemies: Vec<Enemy>,
    /// The entity of lamp 0; the cargo comes before it.
    lamp: usize,
    parts: Vec<Part>,
    /// The baked room's shell in `parts`.
    baked: usize,
    bounds: Bounds,
    table: lamps::Table,
}

/// The rooms and grids that the runtime and the shaders treat apart, in render
/// metres. src/world.rs, src/lighting.rs, light.glsl and room.frag read these,
/// so none of them holds a room's place.
struct Bounds {
    /// The baked room's deck between its end walls' faces: [x0, z0, x1, z1].
    room: [f32; 4],
    /// Its first bounce probe and their spacing.
    probe_at: [f32; 3],
    probe_step: [f32; 3],
    /// The low corner of its contact map.
    contact: [f32; 2],
    /// The lift's doorway: its centre at the top edge, and half the size of
    /// the slot over it that hides the raised slab.
    lift_at: [f32; 3],
    lift_half: [f32; 2],
    /// The side walls of the other rooms without probes, which darken their
    /// floors: [x0, x1].
    sides: [f32; 2],
}

fn bounds(map: &maps::Compiled, baked: usize, lift: usize) -> Bounds {
    let id = &map.graph.rooms[baked].id;
    let m = |cm: i32| cm as f32 / 100.;
    let (deck, clear) = (map.graph.rooms[baked].volume(), map.hosts[baked].volume);
    let lift = &map.graph.connectors[lift];
    // The wall around the lift stands on the shared plane, half in the room.
    assert!(lift.start[1] == deck[4], "baked room `{id}` must hold the lift in its north wall");
    let far = deck[4] - graph::WALL;
    let others = || map.hosts.iter().take(map.graph.rooms.len()).enumerate().filter(move |(h, _)| *h != baked).map(|(_, h)| h);
    assert!(others().all(|h| h.volume[1] >= deck[4]), "baked room `{id}` must lie south of every other room");
    let texels = [layout::CONTACT_W, layout::CONTACT_H].map(|n| n as i32 * 5);
    let span = [deck[3] - deck[0], far - deck[1]];
    assert!((0..2).all(|k| span[k] <= texels[k]), "the contact map covers {} × {} cm, less than the deck of baked room `{id}`: {} × {}", texels[0], texels[1], span[0], span[1]);
    let count = [layout::PROBE_X, layout::PROBE_Y, layout::PROBE_Z].map(|n| n as f32 - 1.);
    // The lowest probes float over the deck.
    let lo = [clear[0], deck[2] + 30, -far];
    let hi = [clear[3], deck[5], -deck[1]];
    let dark = || others().filter(|h| h.level == lights::NO_LEVEL);
    Bounds {
        room: [deck[0], -far, deck[3], -deck[1]].map(m),
        probe_at: lo.map(m),
        probe_step: std::array::from_fn(|k| (hi[k] - lo[k]) as f32 / count[k] / 100.),
        contact: [(deck[0] + deck[3] - texels[0]) / 2, -(deck[1] + far + texels[1]) / 2].map(m),
        lift_at: [lift.start[0], lift.start[2] + lift.clearance, -lift.start[1]].map(m),
        lift_half: [lift.width / 2, graph::LIFT_SLOT].map(m),
        sides: [dark().map(|h| h.volume[0]).min().unwrap(), dark().map(|h| h.volume[3]).max().unwrap()].map(m),
    }
}

/// Lay out the page's level. What the page cannot draw or play is refused,
/// with the object's or room's name.
fn level(map: &maps::Compiled) -> Level {
    let g = &map.graph;
    let kinds = |kind| map.objects.iter().filter(move |o| o.kind == kind);
    if let Some(o) = kinds(ObjectKind::Weapon).next() {
        panic!("the page has no weapon pickups: `{}`", o.id);
    }
    let doors: Vec<_> = kinds(ObjectKind::Door).collect();
    let [door] = doors[..] else { panic!("the page needs exactly one door, found {}", doors.len()) };
    assert!(g.openings[door.index].face.normal()[0] == 0, "the page draws damage only on doors across Y: `{}`", door.id);
    let lifts: Vec<_> = (0..g.connectors.len()).filter(|&c| g.connectors[c].kind == graph::Kind::Lift).collect();
    let [lift] = lifts[..] else { panic!("the page needs exactly one lift, found {}", lifts.len()) };
    assert!(g.connectors[lift].dir == [0, 1], "the page moves only a lift that is written from south to north");
    let baked = map.baked.expect("the page needs one baked room");
    let lit = |breakable: bool| map.lights.iter().zip(&map.breakable).filter(|(l, b)| l.host as usize == baked && **b == breakable).count();
    assert!((lit(true), lit(false)) == (BAKED_LIGHTS, 0), "baked room `{}` needs exactly {BAKED_LIGHTS} lights, all breakable", g.rooms[baked].id);
    // The shader changes from the baked room's bounce light to the map's
    // probes across one plane.
    if let Some(start) = map.hosts.iter().filter(|h| h.level != lights::NO_LEVEL).map(|h| h.volume[1]).min() {
        for (r, h) in g.rooms.iter().zip(&map.hosts) {
            assert!(h.level != lights::NO_LEVEL || h.volume[4] <= start, "room `{}` has no probes: it must lie before every room that has them", r.id);
        }
    }

    let crate_part = |o: &maps::Object| {
        let lo = [o.at[0] - o.size[0] / 2, o.at[1] - o.size[1] / 2, o.at[2]];
        let flags = FIT | SOLID | if o.bevel { BEVEL } else { 0 } | if o.index == baked { structure::REST } else { 0 };
        Part::new(BOX, lo, o.size, [5, -1, 5], flags)
    };
    // Cargo is static, solid but no entity, unless the map makes it breakable.
    let mut crates: Vec<Part> = kinds(ObjectKind::Cargo).filter(|o| o.durability.is_none()).map(crate_part).collect();
    let mut entities = vec![];
    // The table's order (src/entity.rs): each crate, then whatever stands on it.
    let mut next: Vec<_> = map.roots().into_iter().rev().map(|o| (o, -1)).collect();
    while let Some((i, on)) = next.pop() {
        let o = &map.objects[i];
        let id = i8::try_from(entities.len()).expect("entity capacity");
        entities.push(Spawn::new(Kind::Cargo, o.durability, o.at, on));
        crates.push(Part { target: id, ..crate_part(o) });
        next.extend(map.carried(i).into_iter().rev().map(|o| (o, id)));
    }
    let lamp = entities.len();
    // Entities after the cargo: the breakable lamps, the lift, the map's door
    // and its pickups.
    let table = lamps::table(&hosted(map));
    entities.extend(table.lights[..table.breakable].iter().map(|l| Spawn::new(Kind::Lamp, Some(entity::LAMP), l.at, -1)));
    entities.push(Spawn::new(Kind::Lift, Some(entity::DOOR), g.connectors[lift].start, -1));
    entities.push(Spawn::new(Kind::Slab, door.durability, door.at, -1));
    let slab = entities.len() - 1;
    for (object, entity) in [(ObjectKind::Boost, Kind::Boost), (ObjectKind::Health, Kind::Health)] {
        entities.extend(kinds(object).map(|o| Spawn::new(entity, None, o.at, -1)));
    }
    assert!(entities.len() <= entity::MAX, "entity capacity: {} entities", entities.len());

    let enemies = kinds(ObjectKind::Enemy)
        .map(|o| Enemy {
            at: o.at.map(|cm| cm as f32 / 100.),
            turn: g.rooms[o.index].turn,
            room: map.hosts[o.index].volume.map(|cm| cm as f32 / 100.),
            recipe: o.enemy.unwrap(),
        })
        .collect();

    let mut parts = vec![g.lift(lift, slab as i8 - 1), g.door(door.index, slab as i8)];
    // The door's status lamp over its frame, red once the door is damaged.
    let (w, d) = (140, door.size[1] + 4);
    parts.push(Part::new(BOX, [door.at[0] - w / 2, door.at[1] - d / 2, door.at[2] + door.size[2] + 3], [w, d, 14], [10; 3], FIT));
    // Objects before the shells: depth testing then skips hidden fragments.
    let (shells, details) = map.parts.split_at(map.structure);
    parts.extend(details);
    parts.extend(crates);
    let first = parts.len();
    parts.extend(shells);
    let floor = g.rooms[baked].volume();
    let shell = parts[first..].iter().position(|p| p.kind == structure::VAULT && p.arg[3] == 0 && [0, 1, 2].map(|k| p.at[k] as i32) == [floor[0], floor[1], floor[2]]);
    table.number(&mut parts, lamp);
    Level { entities, enemies, lamp, parts, baked: first + shell.expect("a baked room is a vault"), bounds: bounds(map, baked, lift), table }
}

/// The level source of `map`.
pub fn generate(map: &maps::Compiled) -> Generated {
    let Level { entities, enemies, lamp, parts, baked, bounds: b, table } = level(map);
    // The lift's slab and the door's are the page's own; the map's budget
    // (src/graph.rs) leaves room for them.
    let budget = structure::Count::of(&parts);
    let cap = graph::Budget::CAPACITY;
    assert!(budget.solids <= cap.solids, "collision capacity: {} solids", budget.solids);
    assert!(budget.supports <= cap.supports, "support capacity");
    // A pickup is one box without its bottom, or three (src/world.rs).
    let boxes = |e: &Spawn| match e.kind { Kind::Boost => 1, Kind::Health => 3, _ => 0 };
    let vertices = budget.vertices + 30 * entities.iter().map(boxes).sum::<usize>();
    let end = -table.hosts.iter().map(|h| h.volume[4]).max().unwrap();
    // Where the map's own probes light it. Without any, past its end.
    let probed = table.probed().unwrap_or([0, -end, 0, -end]);
    let bounds = probed.map(|cm| cm as f32 / 100.);
    let spawn = map.start.map(|cm| cm as f32 / 100.);
    let source = format!(
        "/// Every entity as a new game starts it (src/entity.rs).
        pub(super) const ENTITIES: [Spawn; {}] = {entities:?};
        /// Every enemy at its post (src/enemy.rs).
        pub(super) const ENEMIES: [Enemy; {}] = {enemies:?};
        pub(super) const ENEMY_COUNT: usize = {};
        /// The entity of lamp 0; the cargo comes before it.
        pub(super) const LIGHT: usize = {lamp};
        /// Where the player's feet start, in gameplay metres.
        pub(super) const SPAWN: [f32; 3] = {spawn:?};
        /// Where the map's own probes take over from the baked room's.
        #[allow(dead_code)]
        pub(super) const TERMINAL_START: f32 = {:?};
        /// Gameplay metres: [x0, y0, x1, y1] of the rooms and connectors with
        /// probes.
        #[allow(dead_code)]
        pub(super) const TERMINAL_BOUNDS: [f32; 4] = {bounds:?};
        {}        /// Vertices with every target intact.
        pub(super) const LEVEL_VERTICES: usize = {vertices};
        /// The baked room's shell in `PARTS`.
        pub(super) const BAKED: usize = {baked};
        /// Its deck between the end walls, in render metres: [x0, z0, x1, z1].
        pub(super) const BAKED_ROOM: [f32; 4] = {:?};
        /// Its first bounce probe and their spacing.
        pub(super) const PROBE_AT: [f32; 3] = {:?};
        pub(super) const PROBE_STEP: [f32; 3] = {:?};
        /// The low corner of its contact map.
        pub(super) const CONTACT_AT: [f32; 2] = {:?};
        /// For room.frag: the lift's doorway at its top edge, half the size
        /// of the slot over it, and the side walls of the other rooms without
        /// probes.
        #[allow(dead_code)]
        pub(super) const LIFT_AT: [f32; 3] = {:?};
        #[allow(dead_code)]
        pub(super) const LIFT_HALF: [f32; 2] = {:?};
        #[allow(dead_code)]
        pub(super) const DARK_SIDES: [f32; 2] = {:?};
        pub(super) const PARTS: [Part; {}] = {parts:?};
        ",
        entities.len(),
        enemies.len(),
        enemies.len(),
        -probed[1] as f32 / 100.,
        lamps::source(&[&table]),
        b.room,
        b.probe_at,
        b.probe_step,
        b.contact,
        b.lift_at,
        b.lift_half,
        b.sides,
        parts.len(),
    );
    Generated { source, lights: table.pack(), boxes: table.boxes(), end }
}

#[cfg(test)]
mod tests {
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
        assert_eq!((t.lamp, t.entities.len()), (14, 27));
        assert_eq!(t.entities[24..26], [Spawn::new(Kind::Boost, None, [-2200, 4550, 400], -1), Spawn::new(Kind::Boost, None, [0, 3350, 0], -1)]);
        // Their triangles come in the same order, so a stack is one range.
        let targets: Vec<_> = t.parts.iter().map(|p| p.target).filter(|t| (0..14).contains(t)).collect();
        assert_eq!(targets, (0..14).collect::<Vec<i8>>());
        // The table holds 64.
        for _ in 0..38 {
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
        assert_eq!(edited(|m| m.graph.connectors.iter_mut().for_each(|c| c.kind = graph::Kind::Join)), "the page needs exactly one lift, found 0");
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
        // The terminal reaches 37 m past the first bay's far doorway.
        assert_eq!((standard.end, breach.end), (-6750, -3050));
        let (a, b) = (level(&map("level")).entities, level(&map("breach")).entities);
        assert_eq!((a[18].hp, a[18].armor, b[18].hp, b[18].armor), (200, 2, 300, 3));
        // Otherwise the same entities, up to the terminal's boost.
        assert_eq!((&a[..18], a[18].at, b.len()), (&b[..18], b[18].at, 19));
        assert!(breach.source.contains("const TERMINAL_START: f32 = -30.5;"), "nowhere has probes");
    }
}
