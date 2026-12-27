//! Host only: turns a compiled map (src/maps.rs) into the constants of the
//! page's level, which build.rs writes in OUT_DIR: `level.rs` for the level module
//! (ADR-0109) and `rooms.rs` for the game.
#[allow(dead_code)]
#[path = "recipes/src/lib.rs"]
pub mod recipes;
#[path = "src/graph.rs"]
pub mod graph;
#[path = "src/maps.rs"]
pub mod maps;
#[path = "src/modules/environment/structure.rs"]
pub mod structure;
#[path = "src/modules/level/mesh.rs"]
pub mod mesh;
#[path = "src/modules/environment/scatter.rs"]
pub mod scatter;
#[path = "src/entity.rs"]
pub mod entity;
#[path = "src/modules/lighting/lights.rs"]
pub mod lights;
#[path = "src/modules/lighting/light_pack.rs"]
pub mod light_pack;
#[path = "src/modules/environment/part_pack.rs"]
pub mod part_pack;
#[path = "src/lamps.rs"]
pub mod lamps;
#[path = "src/validate.rs"]
pub mod validate;
#[allow(dead_code)]
#[path = "src/live.rs"]
pub mod live;
#[allow(dead_code)]
#[path = "src/layout.rs"]
mod layout;
use entity::{Enemy, Gait, Kind, Recipe, Spawn};
use maps::{Look, ObjectKind, Scatter};
use part_pack::{PartLook, Reader, MAX_LOOKS};
use scatter::Run;
use structure::{Part, BEVEL, BOX, FIT, SOLID};

/// Lights whose bounce the runtime bakes apart, so that it follows their live
/// power (`BAKE_PARTS` in src/modules/lighting/lighting.rs).
const BAKED_LIGHTS: usize = 4;

/// In place of a door's target, for a way that nothing shuts.
const NO_DOOR: usize = 255;

/// Records that `scatters` runs must save before they make the page smaller:
/// the code that expands them costs as much as 120 records, and each run as
/// much as 3. Measured for #333 with 32 to 288 copies of a panel. ADR-0092 has 40,
/// from when a copy took more bytes than src/modules/environment/part_pack.rs gives it.
const fn break_even(scatters: usize) -> usize {
    120 + 3 * scatters
}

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
    /// Rust source of the level's constants for src/modules/level/level.rs.
    pub level: String,
    /// The same for src/applications/game/world.rs: those that are only the game's.
    pub source: String,
    /// Its packed lights (src/modules/lighting/light_pack.rs).
    #[cfg_attr(test, allow(dead_code))]
    pub lights: Vec<u8>,
    /// The level's far end.
    pub end: i32,
    /// Vertices of its enemies' models, which size their buffer.
    #[cfg_attr(test, allow(dead_code))]
    pub enemies: usize,
    /// The texture layers that it draws.
    #[cfg_attr(test, allow(dead_code))]
    pub live: live::Live,
    /// The streams of its meshes and the operators of all of them.
    #[cfg_attr(test, allow(dead_code))]
    pub meshes: (Vec<Vec<i8>>, u8),
    /// The kinds of its records, a bit for each.
    #[cfg_attr(test, allow(dead_code))]
    pub kinds: u32,
}

/// The parts and entities of a map, with nothing left for the runtime to
/// place.
struct Level {
    entities: Vec<Spawn>,
    /// The crawlers, then the walkers.
    enemies: Vec<Enemy>,
    /// What the crawlers look like, each look once.
    models: Vec<Look>,
    /// What each kind of walker is, and each walker's kind and route.
    kinds: Vec<(Recipe, Gait)>,
    walkers: Vec<(usize, Vec<[f32; 2]>)>,
    /// The entity of lamp 0; the cargo comes before it.
    lamp: usize,
    /// Every record, the copies of `scatters` included.
    parts: Vec<Part>,
    scatters: Vec<Scatter>,
    /// The baked room's shell in `parts`.
    baked: usize,
    /// The two rooms of each connector, and the target that shuts it or NO_DOOR.
    ways: Vec<([usize; 2], usize)>,
    bounds: Bounds,
    table: lamps::Table,
}

/// The rooms and grids that the runtime and the shaders treat apart, in render
/// metres. src/modules/level/level.rs, src/modules/lighting/lighting.rs, light.glsl and room.frag read these,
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

fn bounds(map: &maps::Compiled, baked: usize, lift: Option<usize>) -> Bounds {
    let id = &map.graph.rooms[baked].id;
    let m = |cm: i32| cm as f32 / 100.;
    let (deck, clear) = (map.graph.rooms[baked].volume(), map.hosts[baked].volume);
    let lift = lift.map(|lift| &map.graph.connectors[lift]);
    // The wall around the lift stands on the shared plane, half in the room.
    assert!(lift.is_none_or(|lift| lift.start[1] == deck[4]), "baked room `{id}` must hold the lift in its north wall");
    let far = deck[4] - lift.map_or(0, |_| graph::WALL);
    let others = || map.hosts.iter().take(map.graph.rooms.len()).enumerate().filter(move |(h, _)| *h != baked).map(|(_, h)| h);
    assert!(others().all(|h| h.volume[1] >= deck[4]), "baked room `{id}` must lie south of every other room");
    let texels = [layout::CONTACT_W, layout::CONTACT_H].map(|n| n as i32 * 5);
    let span = [deck[3] - deck[0], far - deck[1]];
    assert!((0..2).all(|k| span[k] <= texels[k]), "the contact map covers {} × {} cm, less than the deck of baked room `{id}`: {} × {}", texels[0], texels[1], span[0], span[1]);
    let count = [layout::PROBE_X, layout::PROBE_Y, layout::PROBE_Z].map(|n| n as f32 - 1.);
    // The lowest probes float over the deck.
    let lo = [clear[0], deck[2] + 30, -far];
    let hi = [clear[3], deck[5], -deck[1]];
    let open = |h: &lights::Host| map.graph.rooms.iter().any(|r| r.platform.is_some() && r.volume() == h.volume);
    let dark = || others().filter(|h| h.level == lights::NO_LEVEL && !open(h));
    Bounds {
        room: [deck[0], -far, deck[3], -deck[1]].map(m),
        probe_at: lo.map(m),
        probe_step: std::array::from_fn(|k| (hi[k] - lo[k]) as f32 / count[k] / 100.),
        contact: [(deck[0] + deck[3] - texels[0]) / 2, -(deck[1] + far + texels[1]) / 2].map(m),
        // Without a lift the slot is above everything.
        lift_at: lift.map_or([0, 100_000, 0], |lift| [lift.start[0], lift.start[2] + lift.clearance, -lift.start[1]]).map(m),
        lift_half: [lift.map_or(0, |lift| lift.width / 2), graph::LIFT_SLOT].map(m),
        sides: [dark().map(|h| h.volume[0]).min().unwrap_or(0), dark().map(|h| h.volume[3]).max().unwrap_or(0)].map(m),
    }
}

/// The connectors of the inner and the outer lift of the airlock to the island
/// (src/applications/game/airlock.rs). Behind the inner one the page drops all that lies south of it.
fn airlock(map: &maps::Compiled) -> [usize; 2] {
    let g = &map.graph;
    let into = |room: usize| (0..g.connectors.len()).find(|&c| g.connectors[c].kind == graph::Kind::Lift && g.openings[g.connectors[c].to].room == room);
    let outer = into(g.exit).expect("the lift to an island must lead to the map's exit");
    let lock = g.openings[g.connectors[outer].from].room;
    let id = &g.rooms[lock].id;
    let inner = into(lock).unwrap_or_else(|| panic!("the airlock `{id}` needs a lift that leads into it"));
    assert!(g.connectors[outer].start[2] == 0 && g.connectors[inner].start[2] == 0, "the airlock `{id}` must lie at Z = 0");
    assert!(g.openings.iter().filter(|o| o.room == lock && o.connector.is_some()).count() == 2, "the airlock `{id}` may have no way out but its two lifts");
    for (h, host) in map.hosts.iter().enumerate().filter(|(h, _)| ![lock, g.exit, g.rooms.len() + outer].contains(h)) {
        let south = host.volume[4] <= g.connectors[inner].start[1];
        assert!(south, "`{}` must lie south of the airlock `{id}`", g.rooms.get(h).map_or("a connector", |r| &r.id));
    }
    [inner, outer]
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
    let lifts: Vec<_> = (0..g.connectors.len()).filter(|&c| g.connectors[c].kind == graph::Kind::Lift).collect();
    // One room alone has no doors, and nothing whose place follows theirs in the table.
    let closed = g.rooms.len() == 1 && doors.is_empty() && lifts.is_empty();
    assert!(!closed || map.objects.is_empty(), "a page of one room without doors holds no objects: `{}`", map.objects[0].id);
    assert!(closed || doors.len() == 1, "the page needs exactly one door, found {}", doors.len());
    let door = doors.first().copied();
    if let Some(door) = door {
        assert!(g.openings[door.index].face.normal()[0] == 0, "the page draws damage only on doors across Y: `{}`", door.id);
    }
    assert!(closed || lifts.len() == 1 + 2 * map.island.is_some() as usize, "the page needs exactly one lift, and two more for the airlock to an island, found {}", lifts.len());
    assert!(lifts.iter().all(|&l| g.connectors[l].dir == [0, 1]), "the page moves only a lift that is written from south to north");
    let baked = map.baked.expect("the page needs one baked room");
    let airlock = map.island.map(|_| airlock(map));
    let exits: Vec<usize> = airlock.iter().flatten().copied().collect();
    let lift = lifts.into_iter().find(|l| !exits.contains(l));
    let lit = |breakable: bool| map.lights.iter().zip(&map.breakable).filter(|(l, b)| l.host as usize == baked && **b == breakable).count();
    assert!((lit(true), lit(false)) == (BAKED_LIGHTS, 0), "baked room `{}` needs exactly {BAKED_LIGHTS} lights, all breakable", g.rooms[baked].id);
    // The shader changes from the baked room's bounce light to the map's
    // probes across one plane. The sky lights the exit to an island.
    if let Some(start) = map.hosts.iter().filter(|h| h.level != lights::NO_LEVEL).map(|h| h.volume[1]).min() {
        for (r, h) in g.rooms.iter().zip(&map.hosts) {
            assert!(h.level != lights::NO_LEVEL || r.platform.is_some() || h.volume[4] <= start, "room `{}` has no probes: it must lie before every room that has them", r.id);
        }
    }

    let crate_part = |o: &maps::Object| {
        let lo = [o.at[0] - o.size[0] / 2, o.at[1] - o.size[1] / 2, o.at[2]];
        let rest = if o.index == baked { structure::REST } else { 0 };
        if let Some(part) = map.sculpted(o, SOLID | rest) {
            return part;
        }
        let flags = FIT | SOLID | if o.bevel { BEVEL } else { 0 } | rest;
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
    let slab = entities.len() + 1;
    let ways = (0..g.connectors.len())
        .map(|c| {
            let ends = [g.connectors[c].from, g.connectors[c].to];
            let door = if Some(c) == lift {
                slab - 1
            } else if door.is_some_and(|d| ends.contains(&d.index)) {
                slab
            } else {
                exits.iter().position(|&e| e == c).map_or(NO_DOOR, |n| slab + 1 + n)
            };
            (ends.map(|o| g.openings[o].room), door)
        })
        .collect();
    if let (Some(lift), Some(door)) = (lift, door) {
        entities.push(Spawn::new(Kind::Lift, Some(entity::DOOR), g.connectors[lift].start, -1));
        entities.push(Spawn::new(Kind::Slab, door.durability, door.at, -1));
    }
    entities.extend(exits.iter().map(|&l| Spawn::new(Kind::Lift, Some(entity::Durability { hp: entity::DOOR.hp, armor: entity::IMMUNE }), g.connectors[l].start, -1)));
    for (object, entity) in [(ObjectKind::Boost, Kind::Boost), (ObjectKind::Health, Kind::Health)] {
        entities.extend(kinds(object).map(|o| Spawn::new(entity, None, o.at, -1)));
    }
    assert!(entities.len() <= entity::MAX, "entity capacity: {} entities", entities.len());

    let (standing, walking): (Vec<_>, Vec<_>) = kinds(ObjectKind::Enemy).partition(|o| o.gait.is_none());
    let mut models: Vec<Look> = vec![];
    let enemies = standing
        .iter()
        .chain(&walking)
        .map(|o| Enemy {
            at: o.at.map(|cm| cm as f32 / 100.),
            turn: g.rooms[o.index].turn,
            room: if o.gait.is_some() { [-1e4, -1e4, -1e4, 1e4, 1e4, 1e4] } else { map.hosts[o.index].volume.map(|cm| cm as f32 / 100.) },
            recipe: o.enemy.unwrap(),
            model: o.look.as_ref().map_or(0, |look| {
                models.iter().position(|m| m == look).unwrap_or_else(|| {
                    models.push(look.clone());
                    models.len() - 1
                })
            }),
        })
        .collect();
    let mut species = vec![];
    let walkers = walking
        .iter()
        .map(|o| {
            let kind = (o.enemy.unwrap(), o.gait.unwrap());
            let at = species.iter().position(|k| *k == kind).unwrap_or_else(|| {
                species.push(kind);
                species.len() - 1
            });
            (at, o.route.iter().map(|p| p.map(|cm| cm as f32 / 100.)).collect())
        })
        .collect();

    let mut parts = vec![];
    if let (Some(lift), Some(door)) = (lift, door) {
        parts.extend([g.lift(lift, slab as i8 - 1), g.door(door.index, slab as i8)]);
        parts.extend((1..).zip(&exits).map(|(n, &l)| g.lift(l, slab as i8 + n)));
        // The door's status lamp over its frame, red once the door is damaged.
        let (w, d) = (140, door.size[1] + 4);
        parts.push(Part::new(BOX, [door.at[0] - w / 2, door.at[1] - d / 2, door.at[2] + door.size[2] + 3], [w, d, 14], [10; 3], FIT));
    }
    // Objects before the shells: depth testing then skips hidden fragments.
    let (shells, details) = map.parts.split_at(map.structure);
    // The windows' glass comes before all: the page draws the triangles behind it as the
    // level, and the glass over that (src/applications/game/passes.js).
    const _: () = assert!(structure::GLASS as usize == layout::GLASS);
    let (glass, shells): (Vec<Part>, Vec<Part>) = shells.iter().partition(|p| p.mat[0] == structure::GLASS);
    parts.splice(0..0, glass);
    let scatters = map.scatters.iter().map(|s| Scatter { at: s.at - map.structure + parts.len(), ..*s }).collect();
    parts.extend(details);
    parts.extend(crates);
    let first = parts.len();
    parts.extend(shells);
    let floor = g.rooms[baked].volume();
    let shell = parts[first..].iter().position(|p| p.kind == structure::VAULT && p.arg[3] == 0 && [0, 1, 2].map(|k| p.at[k] as i32) == [floor[0], floor[1], floor[2]]);
    table.number(&mut parts, lamp);
    Level { entities, enemies, models, kinds: species, walkers, lamp, parts, scatters, baked: first + shell.expect("a baked room is a vault"), ways, bounds: bounds(map, baked, lift), table }
}

/// The records and runs the page stores: each copy on its own unless runs
/// save enough of them.
fn stored(parts: Vec<Part>, scatters: &[Scatter]) -> (Vec<Part>, Vec<Run>) {
    let (packed, runs) = maps::pack(&parts, scatters);
    if parts.len() - packed.len() < break_even(scatters.len()) { (parts, vec![]) } else { (packed, runs) }
}

/// Write a number as src/modules/environment/part_pack.rs reads it.
fn number(out: &mut Vec<u8>, v: i32) {
    let w = if v % 5 == 0 { v / 5 * 2 } else { v * 2 + 1 };
    let mut z = (w << 1 ^ w >> 31) as u32;
    while z > 127 {
        out.push(z as u8 | 128);
        z >>= 7;
    }
    out.push(z as u8);
}

/// The table and the stream of src/modules/environment/part_pack.rs that unpack to `parts`.
fn packed(parts: &[Part]) -> (Vec<PartLook>, Vec<u8>) {
    let (mut looks, mut stream, mut last) = (vec![], vec![], [0; 3]);
    for p in parts {
        let [side, bottom, top] = p.mat.map(|m| m as u8);
        let look = [p.kind, p.turn, side, bottom, top, p.flags, (p.target >= 0) as u8];
        let i = looks.iter().position(|l| *l == look).unwrap_or_else(|| {
            looks.push(look);
            looks.len() - 1
        });
        let more = p.arg != [0; 4];
        stream.push((i << 1) as u8 | more as u8);
        for (v, was) in p.at.iter().zip(last) {
            number(&mut stream, *v as i32 - was as i32);
        }
        last = p.at;
        for v in p.size.iter().chain(p.arg.iter().filter(|_| more)) {
            number(&mut stream, *v as i32);
        }
        if p.target >= 0 {
            stream.push(p.target as u8);
        }
    }
    assert!(looks.len() <= MAX_LOOKS, "the level's records have {} looks (kind, turn, layers and flags), more than the {MAX_LOOKS} that src/modules/environment/part_pack.rs can number", looks.len());
    assert!(Reader::new(&looks, &stream).eq(parts.iter().copied()), "the level's records do not unpack to themselves (src/modules/environment/part_pack.rs)");
    (looks, stream)
}

/// The level source of `map`.
pub fn generate(map: &maps::Compiled) -> Generated {
    let Level { entities, enemies, models, kinds, walkers, lamp, mut parts, scatters, baked, ways, bounds: b, table } = level(map);
    // The lift's slab and the door's are the page's own; the map's budget
    // (src/graph.rs) leaves room for them.
    let [lock, exit] = map.island.map_or([[0; 3]; 2], |_| airlock(map).map(|l| map.graph.connectors[l].start));
    let exit = exit.map(|cm| cm as f32 / 100.);
    let budget = structure::Count::of(&parts);
    let cap = graph::Budget::CAPACITY;
    assert!(budget.solids <= cap.solids, "collision capacity: {} solids", budget.solids);
    assert!(budget.supports <= cap.supports, "support capacity");
    // A pickup is one box without its bottom, or three (src/applications/game/world.rs).
    let boxes = |e: &Spawn| match e.kind { Kind::Boost => 1, Kind::Health => 3, _ => 0 };
    let vertices = budget.vertices + 30 * entities.iter().map(boxes).sum::<usize>();
    let end = -table.hosts.iter().map(|h| h.volume[4]).max().unwrap();
    // Where the map's own probes light it. Without any, past its end.
    let probed = table.probed().unwrap_or([0, -end, 0, -end]);
    let bounds = probed.map(|cm| cm as f32 / 100.);
    let spawn = map.start.map(|cm| cm as f32 / 100.);
    let model = |(_, g): &(Recipe, Gait)| entity::LIMBS[0] + g.count * (entity::LIMBS[1] + entity::LIMBS[2]);
    let mut tracked = 0;
    // The meshes of all looks and records, each once. `number` gives one its place.
    let mut meshes: Vec<&[i8]> = vec![];
    fn number<'a>(meshes: &mut Vec<&'a [i8]>, stream: &'a [i8]) -> usize {
        meshes.iter().position(|m| *m == stream).unwrap_or_else(|| {
            meshes.push(stream);
            meshes.len() - 1
        })
    }
    let looks: Vec<_> = models
        .iter()
        .map(|Look { shapes, meshes: own, parts, poses, .. }| {
            let mut shapes = shapes.clone();
            for row in shapes.iter_mut().filter(|row| row[0] % entity::TWIN == entity::MESH) {
                row[1] = i8::try_from(number(&mut meshes, &own[row[1] as usize])).expect("mesh capacity");
            }
            let first = tracked;
            tracked += parts.iter().map(|p| p.vertices as usize).sum::<usize>();
            format!("Model {{ first: {first}, shapes: &{shapes:?}, parts: &{parts:?}, poses: {poses:?} }}")
        })
        .collect();
    let model_vertices = tracked + kinds.iter().map(model).sum::<usize>();
    assert!(model_vertices <= layout::MAX_VERTICES, "the enemies' models have {model_vertices} vertices, more than the buffer they are built in");
    let limbs: usize = walkers.iter().map(|w| 1 + 2 * kinds[w.0].1.count).sum();
    let routes: Vec<_> = walkers.iter().map(|(kind, route)| format!("Walker {{ kind: {kind}, route: &{route:?} }}")).collect();
    for p in parts.iter_mut().filter(|p| p.kind == structure::MESH) {
        p.arg[0] = number(&mut meshes, &map.meshes[p.arg[0] as usize].stream) as i16;
    }
    let live = live::Live::of(&parts, &meshes, &models);
    let (parts, runs) = stored(parts, &scatters);
    let (records, all_kinds) = (parts.len(), structure::kinds(&parts));
    let (part_looks, stream) = packed(&parts);
    let lift = lamp + table.breakable;
    // The baked room's lift is followed by the map's door, and that by the airlock's lifts.
    let lifts: Vec<_> = [lift, lift + 2, lift + 3].into_iter().take(if map.island.is_some() { 3 } else { 1 }).collect();
    let all: Vec<_> = meshes.iter().copied().chain(map.meshes.iter().map(|m| &m.stream[..])).collect();
    let streams = |all: &[&[i8]]| all.iter().map(|m| format!("&{m:?}")).collect::<Vec<_>>().join(", ");
    let mesh_ops = meshes.iter().fold(0, |ops, m| ops | mesh::operators(m).unwrap());
    let core = format!(
        "/// Where the player's feet start, in gameplay metres.
        pub(super) const SPAWN: [f32; 3] = {spawn:?};
        /// The farthest that is drawn, in metres.
        pub(super) const FAR: f32 = {:?};
        /// Runs of triangles that can leave the level, by the number in their records.
        pub(super) const TARGETS: usize = {};
        /// Those of them that are doors which lift. A level without any still has one
        /// here, and LIFTED is false.
        pub(super) const DOORS: usize = {};
        pub(super) const LIFTS: [usize; DOORS] = {lifts:?};
        pub(super) const LIFTED: bool = {};
        {}        /// How many of the hosts are rooms. The others are the ways between them: the two
        /// rooms of each, and the target that shuts it or NO_DOOR.
        #[allow(dead_code)]
        pub(super) const ROOMS: usize = {};
        #[allow(dead_code)]
        pub(super) const NO_DOOR: usize = {NO_DOOR};
        #[allow(dead_code)]
        pub(super) const WAYS: [([u8; 2], u8); {}] = {ways:?};
        /// Vertices with every target intact.
        pub(super) const LEVEL_VERTICES: usize = {vertices};
        /// The baked room's shell among the records, copies included.
        pub(super) const BAKED: usize = {baked};
        /// Its deck between the end walls, in render metres: [x0, z0, x1, z1].
        pub(super) const BAKED_ROOM: [f32; 4] = {:?};
        /// Its first bounce probe and their spacing.
        pub(super) const PROBE_AT: [f32; 3] = {:?};
        pub(super) const PROBE_STEP: [f32; 3] = {:?};
        /// The low corner of its contact map.
        pub(super) const CONTACT_AT: [f32; 2] = {:?};
        /// The {records} structural records (src/modules/environment/part_pack.rs), and what they are made of
        /// (`Sink::KINDS`).
        pub(super) const LOOKS: [PartLook; {}] = {part_looks:?};
        pub(super) const STREAM: [u8; {}] = {stream:?};
        #[allow(dead_code)]
        pub(super) const PART_KINDS: u32 = {all_kinds};
        /// How many copies they stand for. None: one each.
        pub(super) const RUNS: [Run; {}] = {runs:?};
        /// The meshes in use (src/modules/level/mesh.rs), and a bit for each operator in
        /// them. The tests and tools have all of `assets/meshes` after the level's own.
        pub(super) const LEVEL_MESHES: usize = {};
        #[cfg(not(any(test, feature = \"map-walk\")))]
        pub(super) const MESHES: [&[i8]; LEVEL_MESHES] = [{}];
        #[cfg(any(test, feature = \"map-walk\"))]
        pub(super) const MESHES: [&[i8]; {}] = [{}];
        pub(super) const MESH_OPS: u8 = {};
        /// Where the map's own probes take over from the baked room's.
        #[allow(dead_code)]
        pub(super) const TERMINAL_START: f32 = {:?};
        /// Gameplay metres: [x0, y0, x1, y1] of the rooms and connectors with
        /// probes.
        #[allow(dead_code)]
        pub(super) const TERMINAL_BOUNDS: [f32; 4] = {bounds:?};
        /// For room.frag: the lift's doorway at its top edge, half the size
        /// of the slot over it, and the side walls of the other rooms without
        /// probes.
        #[allow(dead_code)]
        pub(super) const LIFT_AT: [f32; 3] = {:?};
        #[allow(dead_code)]
        pub(super) const LIFT_HALF: [f32; 2] = {:?};
        #[allow(dead_code)]
        pub(super) const DARK_SIDES: [f32; 2] = {:?};
        ",
        if map.island.is_some() { 5000. } else { 60. },
        entities.len(),
        lifts.len(),
        entities.len() > lift,
        lamps::source(&[&table]),
        map.graph.rooms.len(),
        ways.len(),
        b.room,
        b.probe_at,
        b.probe_step,
        b.contact,
        part_looks.len(),
        stream.len(),
        runs.len(),
        meshes.len(),
        streams(&meshes),
        meshes.len() + map.meshes.len(),
        streams(&all),
        mesh_ops,
        -probed[1] as f32 / 100.,
        b.lift_at,
        b.lift_half,
        b.sides,
    );
    // The light of a part is at most 1, so room.vert finds twice the percent of the detail map
    // that it lacks above that.
    let mut lacks: Vec<_> = enemies[..enemies.len() - walkers.len()].iter().flat_map(|e| models[e.model].parts.iter().zip(&models[e.model].detail)).map(|(_, &kept)| 2 * (maps::DETAIL_STRENGTH.1 as u8 - kept)).collect();
    if lacks.iter().all(|&n| n == 0) {
        lacks.clear();
    }
    let details = &maps::DETAIL_SOURCES[..!lacks.is_empty() as usize];
    let source = format!(
        "/// Every entity as a new game starts it (src/entity.rs).
        pub(super) const ENTITIES: [Spawn; {}] = {entities:?};
        /// Every enemy at its post (src/applications/game/enemy.rs).
        pub(super) const ENEMIES: [Enemy; {}] = {enemies:?};
        pub(super) const ENEMY_COUNT: usize = {};
        /// What those without legs look like.
        pub(super) const MODELS: [Model; {}] = [{}];
        /// The last enemies walk (src/applications/game/walker.rs). Their models start here.
        pub(super) const WALKERS: [Walker; {}] = [{}];
        pub(super) const WALKER_KINDS: [(Recipe, Gait); {}] = {kinds:?};
        pub(super) const WALKER_VERTEX: usize = {tracked};
        /// Drawn parts of all enemies.
        pub(super) const ENEMY_PARTS: usize = {};
        /// What to add to the light of the first parts, and the detail maps they name
        /// (tools/detail.mjs). None if every part keeps all of its detail.
        pub(super) const PART_DETAIL: [u8; {}] = {lacks:?};
        #[allow(dead_code)]
        pub(super) const DETAIL_MAPS: [&str; {}] = {details:?};
        /// The entity of lamp 0; the cargo comes before it.
        pub(super) const LIGHT: usize = {lamp};
        /// Whether an island lies outside (src/applications/game/island.rs), its seed, the
        /// middle of the exit's sill and the airlock's south end in centimetres.
        pub(super) const ISLAND: bool = {};
        pub(super) const ISLAND_SEED: u32 = {};
        pub(super) const EXIT: [f32; 3] = {exit:?};
        pub(super) const LOCK: i16 = {};
        ",
        entities.len(),
        enemies.len(),
        enemies.len(),
        models.len(),
        looks.join(", "),
        walkers.len(),
        routes.join(", "),
        kinds.len(),
        enemies[..enemies.len() - walkers.len()].iter().map(|e| models[e.model].parts.len()).sum::<usize>() + limbs,
        lacks.len(),
        details.len(),
        map.island.is_some(),
        map.island.unwrap_or(0),
        lock[1],
    );
    let meshes = (meshes.iter().map(|m| m.to_vec()).collect(), mesh_ops);
    Generated { level: core, source, lights: table.pack(), end, enemies: model_vertices, live, meshes, kinds: all_kinds }
}

#[cfg(test)]
#[path = "src/tests/rooms.rs"]
mod tests;
