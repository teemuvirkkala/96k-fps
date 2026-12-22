#[path = "src/prefabs.rs"]
pub(crate) mod prefabs;
// Host-only authoring. Centimetres from the section's centre line and low Z end.
use std::fmt::Write;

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
use entity::{Kind, Spawn};

#[derive(Clone)]
pub struct Section {
    bay: bool,
    origin: [i32; 2],
    half_width: i32,
    length: i32,
    height: i32,
    // Half-width, height and depth of the clear opening at each end.
    opening: [i32; 3],
    cargo: Vec<Cargo>,
    panels: Vec<Panel>,
}

#[derive(Clone)]
pub struct Cargo {
    id: usize,
    low: [i32; 3],
    size: [i32; 3],
    material: i32,
    support: Option<usize>,
}

#[derive(Clone)]
struct Panel {
    side: i32,
    z: i32,
    fins: u8,
}

// Fixed counts preserve the collision and OTHER_VERTICES budgets.
// World Z in cm. Each rib is mirrored by the bay's side loop.
struct Placements {
    bay_ribs: [i32; 2],
    support_start: i32,
    support_step: i32,
}

const PLACEMENTS: Placements = Placements {
    bay_ribs: [-1900, -1500],
    support_start: -1000,
    support_step: 400,
};

const SUPPORT_COUNT: usize = 6;

impl Placements {
    fn compile(&self, sections: &[Section]) -> (String, String) {
        let [a, b] = self.bay_ribs;
        assert!((sections[0].origin[1]..=-1275).contains(&a) && (a + 35..=-1275).contains(&b));
        for s in sections.iter().filter(|s| s.bay) {
            for c in &s.cargo {
                let x = s.origin[0] + c.low[0];
                let z = s.origin[1] + c.low[2];
                for rib in [a, b] {
                    assert!(
                        (x >= -375 && x + c.size[0] <= 375)
                            || z + c.size[2] <= rib
                            || z >= rib + 35,
                        "cargo intersects bay rib"
                    );
                }
            }
        }
        let start = self.support_start;
        let step = self.support_step;
        assert!((-1195..0).contains(&start) && (16..=2400).contains(&step));
        for i in 0..SUPPORT_COUNT {
            let z = start + i as i32 * step;
            // Bracket extends 5 cm each way, odd collars reach 11 cm forward.
            let end = z + if i % 2 == 1 { 11 } else { 5 };
            assert!(end <= 1200);
            for rib in [-800, 0, 800] {
                assert!(
                    end <= rib - 30 || z - 5 >= rib + 30,
                    "support intersects rib"
                );
            }
        }
        let metres = |cm: i32| format!("{:.2}", cm as f64 / 100.);
        let ribs = format!(
            "for z in [{}, {}] {{
                $s.cuboid($x, 0., z, $right, 4.6, z + 0.35, 2, -1, -1, SOLID);
            }}",
            metres(a),
            metres(b)
        );
        let supports = format!(
            "for i in 0..{SUPPORT_COUNT} {{ let z = i as f32 * {} + {}; $s.pipe_support(z, i & 1 == 1); }}",
            metres(step),
            metres(start)
        );
        (ribs, supports)
    }
}

pub fn level() -> Vec<Section> {
    let cube = |id, low, edge, support| Cargo {
        id,
        low,
        size: [edge; 3],
        material: 5,
        support,
    };
    vec![
        Section {
            bay: true,
            origin: [0, -2100],
            half_width: 400,
            length: 900,
            height: 460,
            opening: [150, 370, 60],
            cargo: vec![
                cube(0, [-330, 0, 100], 130, None),
                cube(1, [-320, 130, 110], 110, Some(0)),
                cube(2, [160, 0, 400], 140, None),
            ],
            panels: vec![],
        },
        Section {
            bay: false,
            origin: [0, -1200],
            half_width: 500,
            length: 2400,
            height: 630,
            opening: [150, 370, 60],
            cargo: vec![
                cube(3, [200, 0, 500], 120, None),
                cube(4, [-400, 0, 1800], 120, None),
                cube(5, [-385, 120, 1815], 90, Some(4)),
                cube(6, [330, 0, 2060], 100, None),
            ],
            panels: vec![
                Panel {
                    side: 1,
                    z: 1600,
                    fins: 5,
                },
                Panel {
                    side: -1,
                    z: 800,
                    fins: 3,
                },
            ],
        },
    ]
}

#[cfg(test)]
fn compile(sections: &[Section]) -> String {
    generate(sections).source
}

/// The runtime's collision capacity (`SOLIDS` and the support array in
/// src/lib.rs): the handwritten corridor and service bay, then the map.
const SOLIDS: usize = 256;
const SUPPORTS: usize = 8;
/// Solids of the corridor, the exit behind the spawn, the lift and the
/// service bay in src/world.rs, floor cargo included.
const FIXED_SOLIDS: usize = 29;
/// Length of the reinforced exit behind the spawn.
const REAR: i32 = 350;
/// Half width and height of the lift's opening and of the service bay's far
/// doorway, where the map attaches.
const DOORWAY: (i32, i32) = (150, 370);

/// A compiled map attached at the service bay's far doorway: its parts,
/// entities and lights turned and moved so its entry meets the doorway.
struct Attached {
    /// The bay door first, which takes its target once the lamps are counted.
    /// Breakable cargo's parts target its entities.
    parts: Vec<structure::Part>,
    slab: Spawn,
    /// Breakable cargo, each crate followed by those on it.
    cargo: Vec<Spawn>,
    boosts: Vec<Spawn>,
    lamps: lamps::Map,
}

/// The hosts and lights of the map's records (#154), each point moved by
/// `place`, which raises them by `lift`.
fn moved_lamps(map: &maps::Compiled, entry: usize, lift: i32, place: impl Fn([i32; 3]) -> [i32; 3]) -> lamps::Map {
    let host = |h: &lights::Host| {
        let v = h.volume;
        let (a, b) = (place([v[0], v[1], v[2]]), place([v[3], v[4], v[5]]));
        let (lo, hi) = ([0, 1, 2].map(|k| a[k].min(b[k])), [0, 1, 2].map(|k| a[k].max(b[k])));
        lights::Host { volume: [lo[0], lo[1], lo[2], hi[0], hi[1], hi[2]], level: h.level }
    };
    lamps::Map {
        id: map.graph.id.clone(),
        hosts: map.hosts.iter().map(host).collect(),
        doors: (0..map.hosts.len()).map(|h| maps::neighbours(&map.graph, h)).collect(),
        lights: map.lights.iter().map(|l| lights::Light { at: place(l.at), ..*l }).collect(),
        breakable: map.breakable.clone(),
        entry,
        levels: map.levels.iter().map(|z| z + lift).collect(),
    }
}

/// The light tables of the shipped level and of a second one: the `crossing`
/// map past the service bay, which it does not fit well enough to play.
#[cfg(test)]
pub fn light_levels() -> [lamps::Table; 2] {
    let catalog = maps::load(std::path::Path::new("assets/maps"), "assets/maps").unwrap();
    ["level", "crossing"].map(|id| {
        let map = catalog.resolve(catalog.map(id).unwrap()).unwrap();
        let south = map.hosts.iter().map(|h| h.volume[1]).min().unwrap();
        let entry = map.hosts.iter().position(|h| h.volume[1] == south).unwrap();
        let moved = moved_lamps(&map, entry, 0, |p| [p[0], p[1] + 2100 - south, p[2]]);
        lamps::table([-600, -1550, 0, 600, 1220, 630], [-400, 1220, 0, 400, 2100, 460], &catalog.start, &moved)
    })
}

/// `first` is the entity of the map's first crate.
fn attach(map: &maps::Compiled, exit: [i32; 3], first: usize) -> Attached {
    use graph::Face;
    use maps::ObjectKind;
    use structure::{Part, BEVEL, BOX, FIT, SOLID};
    let g = &map.graph;
    let entry = &g.openings[g.entry.expect("the level's map needs an `entry` port")];
    // Turn the entry to face -Y, back toward the lift, then move its centre
    // onto the doorway's floor centre.
    let turn = (0..4u8).find(|&t| entry.face.turned(t) == Face::South).unwrap();
    let c = graph::rotate([entry.center[0], entry.center[1]], turn);
    let offset = [exit[0] - c[0], exit[1] - c[1], exit[2] - entry.center[2]];
    let place = |p: [i32; 3]| {
        let [x, y] = graph::rotate([p[0], p[1]], turn);
        [x + offset[0], y + offset[1], p[2] + offset[2]]
    };
    let (half, height) = DOORWAY;
    let room = &g.rooms[entry.room];
    assert!((entry.width, entry.height) == (2 * half, height), "entry `{}.{}` does not match the service bay's doorway", room.id, entry.name);
    let (v, k) = (room.outer(), turn as usize % 2);
    let across = v[k + 3] - v[k];
    assert!(across + 2 * graph::WALL <= 800, "the entry room is wider than the service bay");
    let kinds = |kind| map.objects.iter().filter(move |o| o.kind == kind);
    if let Some(o) = kinds(ObjectKind::Weapon).next() {
        panic!("the page has no weapon pickups: `{}`", o.id);
    }
    let doors: Vec<_> = kinds(ObjectKind::Door).collect();
    let [door] = doors[..] else { panic!("the page needs exactly one door, found {}", doors.len()) };
    assert!(g.openings[door.index].face.normal()[turn as usize % 2] == 0, "the page draws damage only on doors across Y: `{}`", door.id);
    let mut parts = vec![g.door(door.index, -1)];
    // The door's status lamp over its frame, red once the door is damaged.
    let depth = [door.size[0].min(door.size[1]) + 4, 140];
    let [w, d] = if door.size[0] > door.size[1] { [depth[1], depth[0]] } else { depth };
    parts.push(Part::new(BOX, [door.at[0] - w / 2, door.at[1] - d / 2, door.at[2] + door.size[2] + 3], [w, d, 14], [10; 3], FIT));
    parts.extend(&map.parts);
    let crate_part = |o: &maps::Object| {
        let lo = [o.at[0] - o.size[0] / 2, o.at[1] - o.size[1] / 2, o.at[2]];
        Part::new(BOX, lo, o.size, [5, -1, 5], FIT | SOLID | if o.bevel { BEVEL } else { 0 })
    };
    // Cargo is static, solid but no entity, unless the map makes it breakable.
    parts.extend(kinds(ObjectKind::Cargo).filter(|o| o.durability.is_none()).map(crate_part));
    let mut cargo = vec![];
    // The table's order (src/entity.rs): each crate, then whatever stands on it.
    let mut next: Vec<_> = map.roots().into_iter().rev().map(|o| (o, -1)).collect();
    while let Some((i, on)) = next.pop() {
        let o = &map.objects[i];
        let id = i8::try_from(first + cargo.len()).expect("entity capacity");
        cargo.push(Spawn::new(Kind::Cargo, o.durability, place(o.at), on));
        parts.push(Part { target: id, ..crate_part(o) });
        next.extend(map.carried(i).into_iter().rev().map(|o| (o, id)));
    }
    let boosts = kinds(ObjectKind::Boost).map(|o| Spawn::new(Kind::Boost, None, place(o.at), -1)).collect();
    for p in &mut parts {
        let at = place(p.at.map(i32::from));
        p.at = at.map(|v| i16::try_from(v).expect("the map is out of range"));
        p.turn = (p.turn + turn) % 4;
    }
    // The doorway's wall, flush with the end of the service bay: panels
    // beside the opening and a steel lintel.
    let [x, y, z] = exit;
    for side in [-420, half] {
        parts.push(Part::new(BOX, [x + side, y, z], [420 - half, 20, 460], [1, -1, -1], SOLID));
    }
    parts.push(Part::new(BOX, [x - half, y, z + height], [2 * half, 20, 460 - height], [2, 2, -1], SOLID));
    let lamps = moved_lamps(map, entry.room, offset[2], place);
    // light.glsl changes from the corridor's bounce light to the map's probes
    // across one plane.
    if let Some(start) = lamps.hosts.iter().filter(|h| h.level != lights::NO_LEVEL).map(|h| h.volume[1]).min() {
        for (r, h) in g.rooms.iter().zip(&lamps.hosts) {
            assert!(h.level != lights::NO_LEVEL || h.volume[4] <= start, "room `{}` has no probes: it must lie before every room that has them", r.id);
        }
    }
    let slab = Spawn::new(Kind::Slab, door.durability, place(door.at), -1);
    Attached { parts, slab, cargo, boosts, lamps }
}

pub struct Generated {
    /// Rust source of the level's constants and placement calls.
    pub source: String,
    /// Its packed lights (src/light_pack.rs).
    pub lights: Vec<u8>,
    /// Clip boxes per light, which size the frame buffer.
    #[cfg_attr(test, allow(dead_code))]
    pub boxes: usize,
    /// The level's far end.
    pub end: i32,
}

/// The level as build.rs generates it, from the catalog's map.
#[cfg(test)]
pub fn generate(sections: &[Section]) -> Generated {
    static LEVEL: std::sync::OnceLock<(Vec<lights::Light>, maps::Compiled)> = std::sync::OnceLock::new();
    let (start, map) = LEVEL.get_or_init(|| {
        let catalog = maps::load(std::path::Path::new("assets/maps"), "assets/maps").unwrap();
        let map = catalog.resolve(catalog.map("level").unwrap()).unwrap();
        (catalog.start, map)
    });
    generate_with(sections, start, map)
}

/// The level source, with the corridor's and service bay's lights `start` and
/// `map` attached at the service bay's far doorway.
pub fn generate_with(sections: &[Section], start: &[lights::Light], map: &maps::Compiled) -> Generated {
    let service = &sections[0];
    let [x, far] = service.origin;
    assert!(service.bay && x == 0 && (-3000..=-1900).contains(&far));
    assert_eq!(service.length, -1200 - far);
    assert_eq!(service.opening, [DOORWAY.0, DOORWAY.1, 60]);
    let hall = &sections[1];
    assert!(!hall.bay && hall.origin == [x, far + service.length]);
    assert_eq!(hall.opening, service.opening, "mismatched lift opening");
    let count = 7;
    let (ribs, supports) = PLACEMENTS.compile(sections);
    let mut groups = [String::new(), String::new()];
    let mut panels = Vec::new();
    let mut cargo = vec![None; count];
    for s in sections {
        let [ox, oz] = s.origin;
        let [width, height, depth] = s.opening;
        // Cargo subsections may move inside the authored shell.
        let (wall, start, end, ceiling) = if s.bay {
            (400, service.origin[1], -1200, 460)
        } else {
            (500, -1200, 1200, 630)
        };
        assert!((150..=wall).contains(&s.half_width) && (120..=end - start).contains(&s.length));
        assert!(s.height <= ceiling);
        assert!(ox >= -wall + s.half_width && ox <= wall - s.half_width);
        assert!(oz >= start && oz <= end - s.length);
        assert!((150..=s.half_width).contains(&width) && (370..=s.height).contains(&height));
        assert!((60..=s.length / 2).contains(&depth));
        assert!(panels.len() + s.panels.len() <= 32, "too many panels");
        for p in &s.panels {
            assert!(!s.bay && ox == 0 && matches!(p.side, -1 | 1) && p.fins <= 32);
            assert!((48..=s.length - 48).contains(&p.z) && (oz + p.z) % 100 == 0);
            panels.push(format!(
                "panel({}, {}, {})",
                p.side,
                (oz + p.z) / 100,
                p.fins
            ));
        }
        for (index, c) in s.cargo.iter().enumerate() {
            let id = c.id;
            assert!(
                id < cargo.len() && cargo[id].is_none(),
                "duplicate or invalid cargo ID"
            );
            assert!((0..10).contains(&c.material) && c.material != 6);
            assert!(c.size.iter().all(|n| (1..=2400).contains(n)));
            let [x, y, z] = c.low;
            assert!(
                (-s.half_width..s.half_width).contains(&x)
                    && (0..s.height).contains(&y)
                    && (0..s.length).contains(&z)
            );
            let [dx, dy, dz] = c.size;
            assert!(x + dx <= s.half_width && y + dy <= s.height && z + dz <= s.length);
            assert!(
                x + dx <= -width
                    || x >= width
                    || y >= height
                    || (z >= depth && z + dz <= s.length - depth),
                "blocked opening"
            );
            // A translated subsection must also clear the fixed lift and its jambs.
            assert!(
                oz + z + dz <= -1255 || oz + z >= -1185 || ox + x >= 190 || ox + x + dx <= -190,
                "lift clearance"
            );
            assert!(
                x + dx <= -width || x >= width || y >= height,
                "obstructed path"
            );
            for other in &s.cargo[..index] {
                assert!(
                    (0..3).any(|axis| {
                        c.low[axis] >= other.low[axis] + other.size[axis]
                            || other.low[axis] >= c.low[axis] + c.size[axis]
                    }),
                    "overlapping cargo"
                );
            }
            let mut flags = "FIT | BV".to_string();
            if !s.bay {
                flags.push_str(" | REST");
            }
            if let Some(parent) = c.support {
                let base = s.cargo[..index]
                    .last()
                    .filter(|b| b.id == parent)
                    .expect("missing support");
                // trace() copies one contiguous dissolve range for the whole stack.
                assert_eq!(parent + 1, id, "a crate's ID must follow its support's");
                let [a, b, d] = base.low;
                assert!(
                    b + base.size[1] == y
                        && a <= x
                        && x + dx <= a + base.size[0]
                        && d <= z
                        && z + dz <= d + base.size[2]
                );
            } else {
                assert_eq!(y, 0);
                flags.push_str(" | SOLID");
            }
            // The centre of its base; render z is gameplay -Y.
            let at = [ox + x + dx / 2, -(oz + z + dz / 2), y];
            cargo[id] = Some(Spawn::new(Kind::Cargo, Some(entity::CARGO), at, c.support.map_or(-1, |p| p as i8)));
            let bounds = [ox + x, y, oz + z, ox + x + dx, y + dy, oz + z + dz]
                .map(|v| format!("{:.2}", v as f64 / 100.))
                .join(", ");
            writeln!(
                groups[s.bay as usize],
                "$s.target({id}, {}, -1, {bounds}, {flags});",
                c.material
            )
            .unwrap();
        }
    }
    let mut entities: Vec<Spawn> = cargo.into_iter().map(|c| c.expect("missing cargo ID")).collect();
    // The map meets the service bay's far doorway at gameplay Y = -far.
    let attached = attach(map, [0, -far, 0], entities.len());
    entities.extend(&attached.cargo);
    let lamp = entities.len();
    // Every light of the page in one table. The shells are fixed: render z
    // is gameplay -Y.
    let table = lamps::table([-600, -1200 - REAR, 0, 600, 1220, 630], [-400, 1220, 0, 400, -far, 460], start, &attached.lamps);
    // Entities after the cargo: the breakable lamps, the lift, the map's door
    // and its boosts.
    entities.extend(table.lights[..table.breakable].iter().map(|l| Spawn::new(Kind::Lamp, Some(entity::LAMP), l.at, -1)));
    entities.push(Spawn::new(Kind::Lift, Some(entity::DOOR), [0, 1220, 0], -1));
    let mut parts = attached.parts;
    parts[0].target = entities.len() as i8;
    entities.push(attached.slab);
    entities.extend(&attached.boosts);
    assert!(entities.len() <= entity::MAX, "entity capacity: {} entities", entities.len());
    table.number(&mut parts, lamp);
    let budget = structure::Count::of(&parts);
    assert!(FIXED_SOLIDS + budget.solids <= SOLIDS, "collision capacity: {FIXED_SOLIDS} + {} solids", budget.solids);
    assert!(1 + budget.supports <= SUPPORTS, "support capacity");
    // A boost is a box without its bottom.
    let vertices = budget.vertices + 30 * attached.boosts.len();
    let end = -table.hosts.iter().map(|h| h.volume[4]).max().unwrap();
    // Where the map's own probes light it. Without any, past its end.
    let probed = table.probed().unwrap_or([0, -end, 0, -end]);
    let bounds = probed.map(|cm| cm as f32 / 100.);
    let mut out = format!(
        "/// Every entity as a new game starts it (src/entity.rs).
        pub(super) const ENTITIES: [Spawn; {}] = {entities:?};
        /// The entity of lamp 0; the cargo comes before it.
        pub(super) const LIGHT: usize = {lamp};
        pub(super) const REAR_LENGTH: f32 = {:.2};
        pub(super) const SERVICE_START: f32 = {:.2};
        #[allow(dead_code)]
        pub(super) const BAY_END: f32 = {:.2};
        /// Where the map's own probes take over from the corridor's.
        #[allow(dead_code)]
        pub(super) const TERMINAL_START: f32 = {:.2};
        /// Gameplay metres: [x0, y0, x1, y1] of the rooms and connectors with
        /// probes.
        #[allow(dead_code)]
        pub(super) const TERMINAL_BOUNDS: [f32; 4] = {bounds:?};
        {}        pub(super) const EXTRA_VERTICES: usize = {};
        pub(super) const PARTS: [Part; {}] = {:?};
        ",
        entities.len(),
        REAR as f64 / 100.,
        far as f64 / 100.,
        end as f64 / 100.,
        -probed[1] as f64 / 100.,
        lamps::source(&[&table]),
        vertices,
        parts.len(),
        parts
    );
    panels.extend(prefabs::decorations());
    if !panels.is_empty() {
        panels = vec![format!("recipe::place!($s, {});", panels.join(", "))];
    }
    writeln!(
        out,
        "macro_rules! bay_ribs {{ ($s:ident, $x:ident, $right:ident) => {{{{ {ribs} }}}} }}"
    )
    .unwrap();
    let [hall, bay] = groups;
    for (name, body) in [
        ("pipe_supports", supports),
        ("wall_panels", panels.join("")),
        ("bay_cargo", bay),
        ("hall_cargo", hall),
    ] {
        writeln!(
            out,
            "macro_rules! {name} {{ ($s:ident) => {{{{ {body} }}}} }}"
        )
        .unwrap();
    }
    Generated { source: out, lights: table.pack(), boxes: table.boxes(), end }
}

#[cfg(test)]
mod tests {
    use super::*;

    // The entity table of a generated level.
    fn entities(source: &str) -> &str {
        source.split_once("ENTITIES: ").unwrap().1.split_once(';').unwrap().1.split_once(";\n").unwrap().0
    }

    // What each of the first `n` entities stands on.
    fn supports(source: &str, n: usize) -> Vec<i32> {
        entities(source).split("on: ").skip(1).take(n).map(|s| s.split_once(' ').unwrap().0.parse().unwrap()).collect()
    }

    fn start() -> Vec<lights::Light> {
        maps::load(std::path::Path::new("assets/maps"), "assets/maps").unwrap().start
    }

    fn map(id: &str) -> maps::Compiled {
        let mut catalog = maps::load(std::path::Path::new("assets/maps"), "assets/maps").unwrap();
        catalog.weapons = maps::weapon_table(include_str!(concat!(env!("OUT_DIR"), "/weapons.txt")));
        catalog.resolve(catalog.map(id).unwrap()).unwrap()
    }

    fn find(map: &maps::Compiled, id: &str) -> usize {
        map.objects.iter().position(|o| o.id == id).unwrap()
    }

    // What `attach` says when it refuses a map.
    fn refusal(map: &maps::Compiled) -> String {
        let error = std::panic::catch_unwind(|| attach(map, [0, 2100, 0], 7).parts).unwrap_err();
        error.downcast_ref::<String>().cloned().unwrap_or_else(|| error.downcast_ref::<&str>().unwrap().to_string())
    }

    #[test]
    fn the_map_adds_breakable_cargo_a_door_and_boosts_to_the_table() {
        let mut map = map("level");
        let shipped = attach(&map, [0, 2100, 0], 7);
        assert_eq!(shipped.cargo, [Spawn::new(Kind::Cargo, Some(entity::CARGO), [-265, 2845, 0], -1), Spawn::new(Kind::Cargo, Some(entity::CARGO), [-265, 2855, 110], 7)]);
        assert_eq!(shipped.slab, Spawn { kind: Kind::Slab, hp: 200, armor: 2, at: [0, 2600, 0], on: -1 });
        assert_eq!(shipped.boosts, [Spawn::new(Kind::Boost, None, [-2200, 4550, 400], -1)]);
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
        let t = attach(&map, [0, 2100, 0], 7);
        let crate_at = |x, z| [x, 4650, z];
        assert_eq!(t.cargo[2..], [
            Spawn { kind: Kind::Cargo, hp: 60, armor: 1, at: [-320, 4490, 0], on: -1 },
            Spawn { kind: Kind::Cargo, hp: 100, armor: 2, at: crate_at(-320, 0), on: -1 },
            Spawn { kind: Kind::Cargo, hp: 100, armor: 2, at: crate_at(-350, 120), on: 10 },
            Spawn { kind: Kind::Cargo, hp: 100, armor: 2, at: crate_at(-350, 170), on: 11 },
            Spawn { kind: Kind::Cargo, hp: 100, armor: 2, at: crate_at(-290, 120), on: 10 },
        ]);
        assert_eq!(t.boosts, [Spawn::new(Kind::Boost, None, [-2200, 4550, 400], -1), Spawn::new(Kind::Boost, None, [0, 3350, 0], -1)]);
        // Their triangles come in the same order, so a stack is one range.
        let targets: Vec<_> = t.parts.iter().map(|p| p.target).filter(|&t| t >= 0).collect();
        assert_eq!(targets, [7, 8, 9, 10, 11, 12, 13]);
        // In the page the lamps, the lift, the bay door and the boosts follow.
        let source = generate_with(&level(), &start(), &map).source;
        assert!(source.contains("ENTITIES: [Spawn; 26]"), "{}", entities(&source));
        assert_eq!(supports(&source, 26)[..14], [-1, 0, -1, -1, -1, 4, -1, -1, 7, -1, -1, 10, 11, 10]);
        assert!(supports(&source, 26)[14..].iter().all(|&on| on < 0));
        assert!(source.contains("const LIGHT: usize = 14;") && source.contains("flags: 6, target: 23 }"));
        // The table holds 64.
        for _ in 0..39 {
            map.objects.push(map.objects[a].clone());
        }
        assert!(std::panic::catch_unwind(|| generate_with(&level(), &start(), &map).source).is_err());
    }

    #[test]
    fn maps_the_page_cannot_draw_are_refused() {
        let shipped = map("level");
        let edited = |edit: fn(&mut maps::Compiled)| {
            let mut m = shipped.clone();
            edit(&mut m);
            refusal(&m)
        };
        assert_eq!(edited(|m| m.objects.retain(|o| o.kind != maps::ObjectKind::Door)), "the page needs exactly one door, found 0");
        assert_eq!(edited(|m| m.objects.push(m.objects[0].clone())), "the page needs exactly one door, found 2");
        assert_eq!(edited(|m| {
            let i = find(m, "terminal-crate-a");
            m.objects[i].kind = maps::ObjectKind::Weapon;
        }), "the page has no weapon pickups: `terminal-crate-a`");
        assert_eq!(edited(|m| {
            let i = m.graph.openings.iter().position(|o| m.graph.rooms[o.room].id == "terminal/fork" && o.name == "w").unwrap();
            m.objects[0].index = i;
        }), "the page draws damage only on doors across Y: `bay-door`");
        assert_eq!(edited(|m| m.graph.openings[m.graph.entry.unwrap()].height = 371), "entry `passage-a.s` does not match the service bay's doorway");
        assert_eq!(edited(|m| m.graph.rooms[0].size[0] = 780), "the entry room is wider than the service bay");
        assert_eq!(edited(|m| m.graph.entry = None), "the level's map needs an `entry` port");
        // The shader changes ambient light once, at the first room with probes.
        assert_eq!(edited(|m| m.hosts[6].level = lights::NO_LEVEL), "room `terminal/vault` has no probes: it must lie before every room that has them");
    }

    /// The map's lights keep their records through the attachment, whichever
    /// way the map file faces (#217).
    #[test]
    fn lights_follow_the_map_in_every_turn() {
        let catalog = maps::load(std::path::Path::new("assets/maps"), "assets/maps").unwrap();
        let src = catalog.map("level").unwrap();
        // Everything the page knows of its lights; the parts keep their turns.
        let table = |g: Generated| (g.source[g.source.find("const MAX_HOSTS").unwrap()..g.source.find("const EXTRA_VERTICES").unwrap()].to_string(), g.lights);
        let page = table(generate(&level()));
        for (turn, offset) in [(0, [0; 3]), (1, [700, -1300, 200]), (2, [-400, 900, -100]), (3, [2500, 0, 50])] {
            let mut turned = src.clone();
            turned.map = graph::transformed(&src.map, turn, offset);
            let c = catalog.resolve(&turned).unwrap();
            let a = attach(&c, [0, 2100, 0], 7);
            assert_eq!(a.lamps.lights.len(), 23);
            let entry = &c.graph.openings[c.graph.entry.unwrap()];
            for (l, r) in a.lamps.lights.iter().zip(&c.lights) {
                // Undo the map's turn: the page's entry faces -Y at (0, 2100).
                let d = [r.at[0] - entry.center[0], r.at[1] - entry.center[1]];
                let [x, y] = graph::rotate(d, 4 - turn);
                assert_eq!(l.at, [x, y + 2100, r.at[2] - entry.center[2]], "turn {turn}");
                assert_eq!((l.colour, l.intensity, l.radius, l.shadow, l.host, l.cover), (r.colour, r.intensity, r.radius, r.shadow, r.host, r.cover));
            }
            // The passages' and first bay's lamps, then the fork's lamp.
            let at: Vec<_> = a.lamps.lights[..4].iter().map(|l| (l.at, l.intensity)).collect();
            assert_eq!(at, [([0, 2225, 438], 100), ([0, 2475, 438], 100), ([0, 2825, 438], 100), ([0, 3350, 430], 60)]);
            assert_eq!(a.lamps.breakable.iter().position(|b| !b), Some(3));
            assert!(table(generate_with(&level(), &start(), &c)) == page, "turn {turn}");
        }
    }

    #[test]
    fn the_breach_map_ends_at_the_first_bay_behind_a_reinforced_door() {
        let Generated { source: standard, end: far, .. } = generate(&level());
        let Generated { source: breach, end, .. } = generate_with(&level(), &start(), &map("breach"));
        // The terminal reaches 37 m past the first bay's far doorway.
        assert_eq!((far, end), (-6750, -3050));
        let (damaged, fresh) = ("kind: Slab, hp: 200, armor: 2,", "kind: Slab, hp: 300, armor: 3,");
        assert!(standard.contains(damaged) && breach.contains(fresh));
        // Otherwise the same entities, up to the terminal's boost.
        let list = |source: &str| {
            let all = entities(source).split_once("= [").unwrap().1.trim_end_matches(']').to_string();
            all.split(", Spawn { kind: Boost").next().unwrap().to_string()
        };
        assert_eq!(list(&standard).replace(damaged, fresh), list(&breach));
        assert!(breach.contains("const TERMINAL_START: f32 = -30.50;"), "nowhere has probes");
    }

    #[test]
    fn moving_service_anchor_translates_the_map() {
        let mut sections = level();
        sections[0].origin[1] -= 50;
        sections[0].length += 50;
        let Generated { source, end, .. } = generate(&sections);
        assert_eq!(end, -6800);
        // The first passage's deck spans render z -24.00..-21.50.
        assert!(source.contains("at: [-150, 2150, -20], size: [300, 250, 20]"));
    }

    #[test]
    fn move_assemblies() {
        let variant = Placements {
            bay_ribs: [-1850, -1500],
            support_start: -975,
            ..PLACEMENTS
        };
        let (ribs, supports) = variant.compile(&level());
        assert!(ribs.contains("[-18.50, -15.00]"));
        assert!(supports.contains("4.00 + -9.75"));
    }

    #[test]
    fn reject_invalid_placements() {
        for p in [
            Placements {
                bay_ribs: [-1900, -1870],
                ..PLACEMENTS
            },
            Placements {
                bay_ribs: [-1900, -1274],
                ..PLACEMENTS
            },
            Placements {
                support_start: -1240,
                ..PLACEMENTS
            },
            Placements {
                support_start: -810,
                ..PLACEMENTS
            },
            // The fourth bracket clears the central rib but its collar overlaps by 1 cm.
            Placements {
                support_start: -940,
                support_step: 300,
                ..PLACEMENTS
            },
            Placements {
                support_step: 15,
                ..PLACEMENTS
            },
            Placements {
                support_step: i32::MAX,
                ..PLACEMENTS
            },
        ] {
            assert!(std::panic::catch_unwind(|| p.compile(&level())).is_err());
        }
    }

    #[test]
    #[should_panic(expected = "cargo intersects bay rib")]
    fn reject_rib_through_stack() {
        let mut layout = level();
        layout[0].cargo[0].low[0] = -400;
        layout[0].cargo[1].low[0] = -390;
        compile(&layout);
    }

    #[test]
    fn translated_section() {
        let mut layout = level();
        // Split off the last six metres, then slide that section south by 50 cm.
        let hall = &mut layout[1];
        let mut end = hall.clone();
        hall.length = 1800;
        end.cargo = hall.cargo.split_off(1);
        end.panels.clear();
        end.origin = [0, 650];
        end.length = 550;
        for c in &mut end.cargo {
            c.low[2] -= 1800;
        }
        layout.push(end);
        let source = compile(&layout);
        assert!(source.contains("target(4, 5, -1, -4.00, 0.00, 6.50"));
        assert!(source.contains("target(5, 5, -1, -3.85, 1.20, 6.65"));
        assert_eq!(supports(&source, 7), [-1, 0, -1, -1, -1, 4, -1]);
    }

    fn reject(edit: impl FnOnce(&mut Section)) {
        let mut layout = level();
        edit(&mut layout[1]);
        assert!(std::panic::catch_unwind(|| compile(&layout)).is_err());
    }

    #[test]
    fn reject_bad_references_and_counts() {
        reject(|s| s.cargo[0].id = 0);
        reject(|s| {
            s.cargo.pop();
        });
        reject(|s| s.cargo[2].support = Some(99));
        reject(|s| s.cargo[2].low[1] += 1);
        reject(|s| s.cargo.swap(2, 3));
        reject(|s| s.cargo[0].material = 6);
        reject(|s| s.panels[0].side = 0);
        reject(|s| s.panels[0].fins = 33);
    }

    #[test]
    fn reject_invalid_extents_and_blocked_doors() {
        reject(|s| s.length = 0);
        reject(|s| s.cargo[0].size[2] = -1);
        reject(|s| s.cargo[0].low[0] = 499);
        reject(|s| s.opening[0] = 149);
        reject(|s| s.opening[1] = 371);
        reject(|s| s.cargo[0].low = [0, 0, 10]);
        reject(|s| s.origin[1] -= 1);
    }
}
