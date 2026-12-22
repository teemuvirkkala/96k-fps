#[path = "src/prefabs.rs"]
pub(crate) mod prefabs;
// Host-only authoring. Centimetres from the section's centre line and low Z end.
use std::fmt::Write;

#[path = "src/annex.rs"]
mod annex;
#[path = "src/graph.rs"]
pub mod graph;
#[path = "src/maps.rs"]
pub mod maps;
#[path = "src/structure.rs"]
pub mod structure;
#[path = "src/lights.rs"]
pub mod lights;
#[path = "src/lamps.rs"]
pub mod lamps;
#[path = "src/validate.rs"]
pub mod validate;
use annex::{PORT, Run};

struct ReinforcedExit {
    corridor_cm: i32,
}

#[path = "src/connected.rs"]
mod connected;
pub use connected::{breaching, example};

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
    generate(sections, &[]).0
}

/// The runtime's collision capacity (`SOLIDS` and the support array in
/// src/lib.rs): the static level, the chain and the attached terminal.
const SOLIDS: usize = 192;
const SUPPORTS: usize = 8;

/// A compiled map attached at the chain's far doorway (#156): its parts,
/// cargo, boost and lights turned and moved so its entry meets the doorway.
struct Attached {
    parts: Vec<structure::Part>,
    lamps: lamps::Terminal,
    /// Gameplay centimetres: the boost's base centre and the plan's bounds.
    boost: [i32; 3],
    bounds: [i32; 4],
}

fn attach(map: &maps::Compiled, exit: [i32; 3], doorway: annex::Opening, bay_half: i32) -> Attached {
    use graph::Face;
    use maps::ObjectKind;
    use structure::{Part, BOX, FIT, SOLID};
    let g = &map.graph;
    let entry = &g.openings[g.entry.expect("the terminal map needs an `entry` port")];
    // Turn the entry to face -Y, back toward the chain, then move its centre
    // onto the doorway's floor centre.
    let turn = (0..4u8).find(|&t| entry.face.turned(t) == Face::South).unwrap();
    let c = graph::rotate([entry.center[0], entry.center[1]], turn);
    let offset = [exit[0] - c[0], exit[1] - c[1], exit[2] - entry.center[2]];
    let place = |p: [i32; 3]| {
        let [x, y] = graph::rotate([p[0], p[1]], turn);
        [x + offset[0], y + offset[1], p[2] + offset[2]]
    };
    assert_eq!((entry.width, entry.height), (2 * doorway.half, doorway.height), "entry `{}` does not match the chain's doorway", entry.name);
    let room = &g.rooms[entry.room];
    let across = if turn % 2 == 0 { room.size[0] } else { room.size[1] };
    assert!(across + 2 * graph::WALL <= 2 * bay_half, "the entry room is wider than the bay's doorway wall");
    for o in &map.objects {
        assert!(matches!(o.kind, ObjectKind::Cargo | ObjectKind::Boost), "the page supports cargo and one boost in the terminal, not `{}`", o.id);
    }
    let boosts: Vec<_> = map.objects.iter().filter(|o| o.kind == ObjectKind::Boost).map(|o| place(o.at)).collect();
    assert_eq!(boosts.len(), 1, "the page draws and collects one boost");
    let mut parts = map.parts.clone();
    // Ground cargo is static in the page, as validated: solid, not a target.
    for o in map.objects.iter().filter(|o| o.kind == ObjectKind::Cargo) {
        let lo = [o.at[0] - o.size[0] / 2, o.at[1] - o.size[1] / 2, o.at[2]];
        parts.push(Part::new(BOX, lo, o.size, [5, -1, 5], FIT | SOLID));
    }
    for p in &mut parts {
        let at = place(p.at.map(i32::from));
        p.at = at.map(|v| i16::try_from(v).expect("terminal out of range"));
        p.turn = (p.turn + turn) % 4;
    }
    // The hosts and lights of the map's records (#154), moved the same way.
    let hosts: Vec<_> = map
        .hosts
        .iter()
        .map(|h| {
            let v = h.volume;
            let (a, b) = (place([v[0], v[1], v[2]]), place([v[3], v[4], v[5]]));
            let (lo, hi) = ([0, 1, 2].map(|k| a[k].min(b[k])), [0, 1, 2].map(|k| a[k].max(b[k])));
            lights::Host { volume: [lo[0], lo[1], lo[2], hi[0], hi[1], hi[2]], level: h.level }
        })
        .collect();
    let mut bounds = [i32::MAX, i32::MAX, i32::MIN, i32::MIN];
    for v in hosts.iter().map(|h| h.volume) {
        bounds = [bounds[0].min(v[0]), bounds[1].min(v[1]), bounds[2].max(v[3]), bounds[3].max(v[4])];
    }
    let lamps = lamps::Terminal {
        doors: (0..hosts.len()).map(|h| maps::neighbours(g, h)).collect(),
        lights: map.lights.iter().map(|l| lights::Light { at: place(l.at), ..*l }).collect(),
        entry: entry.room,
        levels: map.levels.iter().map(|z| z + offset[2]).collect(),
        hosts,
    };
    Attached { parts, lamps, boost: boosts[0], bounds }
}

/// The level as build.rs generates it, with the catalog's terminal map.
#[cfg(test)]
pub fn generate(sections: &[Section], runs: &[Run]) -> (String, usize, i32) {
    static TERMINAL: std::sync::OnceLock<maps::Compiled> = std::sync::OnceLock::new();
    let terminal = TERMINAL.get_or_init(|| {
        let catalog = maps::load(std::path::Path::new("assets/maps"), "assets/maps").unwrap();
        catalog.resolve(catalog.map("terminal").unwrap()).unwrap()
    });
    generate_with(sections, runs, Some(terminal))
}

/// The level source; with a chain, `terminal` is attached at its far doorway.
/// Also returns the clip boxes per light, which size the frame buffer, and
/// the level's far end.
pub fn generate_with(sections: &[Section], runs: &[Run], terminal: Option<&maps::Compiled>) -> (String, usize, i32) {
    let service = &sections[0];
    let [x, start] = service.origin;
    assert!(service.bay && x == 0 && (-3000..=-1900).contains(&start));
    assert_eq!(service.length, -1200 - start);
    assert_eq!(service.opening, [PORT.half, PORT.height, 60]);
    let hall = &sections[1];
    assert!(!hall.bay && hall.origin == [x, start + service.length]);
    assert_eq!(hall.opening, service.opening, "mismatched lift opening");
    let plan = annex::expand(runs, service.origin[1]);
    let count = 7 + plan.sections.iter().map(|s| s.cargo.len()).sum::<usize>();
    let (ribs, supports) = PLACEMENTS.compile(sections);
    let mut groups = [String::new(), String::new()];
    let mut panels = Vec::new();
    let mut masks = vec![0u32; count];
    for (i, s) in sections.iter().chain(&plan.sections).enumerate() {
        let [ox, oz] = s.origin;
        let [width, height, depth] = s.opening;
        // Original cargo subsections may move inside the authored shell.
        // Generated sections already own their bounds and move with their shell.
        if i < sections.len() {
            let (wall, start, end, ceiling) = if s.bay {
                (400, service.origin[1], -1200, 460)
            } else {
                (500, -1200, 1200, 630)
            };
            assert!(
                (150..=wall).contains(&s.half_width) && (120..=end - start).contains(&s.length)
            );
            assert!(s.height <= ceiling);
            assert!(ox >= -wall + s.half_width && ox <= wall - s.half_width);
            assert!(oz >= start && oz <= end - s.length);
        }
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
                id < masks.len() && masks[id] == 0,
                "duplicate or invalid cargo ID"
            );
            masks[id] = 1 << id;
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
                // trace() copies one contiguous dissolve range through the highest ID.
                assert!(parent < id, "stack IDs must increase");
                let [a, b, d] = base.low;
                assert!(
                    b + base.size[1] == y
                        && a <= x
                        && x + dx <= a + base.size[0]
                        && d <= z
                        && z + dz <= d + base.size[2]
                );
                for mask in &mut masks {
                    if *mask & (1 << parent) != 0 {
                        *mask |= 1 << id;
                    }
                }
            } else {
                assert_eq!(y, 0);
                flags.push_str(" | SOLID");
            }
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
    assert!(masks.iter().all(|m| *m != 0), "missing cargo ID");
    // The terminal map (#156) meets the last bay's far doorway at gameplay
    // Y = -plan.end. Its records follow the chain's.
    let terminal = terminal.filter(|_| !runs.is_empty()).map(|t| {
        let last = runs.last().unwrap();
        attach(t, [0, -plan.end, 0], last.far, last.half)
    });
    let mut parts = plan.parts.clone();
    let mut vertices = plan.vertices;
    let rear = if runs.is_empty() { 0 } else {
        let length = connected::REAR.corridor_cm;
        assert!((200..=900).contains(&length));
        length
    };
    // Every light of the page in one table. The shells are fixed: render z
    // is gameplay -Y.
    let table = lamps::table(
        [-600, -1200 - rear, 0, 600, 1220, 630],
        [-400, 1220, 0, 400, -start, 460],
        &plan.sections.iter().map(|s| [-s.half_width, -s.origin[1] - s.length, 0, s.half_width, -s.origin[1], s.height]).collect::<Vec<_>>(),
        &plan.lights.iter().map(|z| -z).collect::<Vec<_>>(),
        terminal.as_ref().map(|t| &t.lamps),
    );
    if let Some(t) = &terminal {
        let count = structure::Count::of(&t.parts);
        assert!(plan.solids + count.solids <= SOLIDS, "collision capacity: {} + {} solids", plan.solids, count.solids);
        assert!(1 + plan.count.supports + count.supports <= SUPPORTS, "support capacity");
        vertices += count.vertices;
        parts.extend_from_slice(&t.parts);
    }
    let (start_cm, end_cm) = match &terminal {
        Some(t) => (plan.end, -t.bounds[3]),
        None => (plan.end, plan.end),
    };
    let end = end_cm;
    table.number(&mut parts);
    let (damage, armor) = (plan.damage, plan.armor);
    let m = |cm: i32| cm as f32 / 100.;
    let boost = terminal.as_ref().map_or([0.; 3], |t| t.boost.map(m));
    let bounds = terminal.as_ref().map_or([0.; 4], |t| t.bounds.map(m));
    let mut out = format!(
        "pub(super) const DESTROY: [u32;{count}] = {masks:?};
        pub(super) const REAR_LENGTH: f32 = {:.2};
        pub(super) const BREACH_DAMAGE: u32 = {damage};
        pub(super) const BREACH_ARMOR: u32 = {armor};
        pub(super) const SERVICE_START: f32 = {:.2};
        pub(super) const BAY_END: f32 = {:.2};
        pub(super) const TERMINAL: bool = {};
        #[allow(dead_code)]
        pub(super) const TERMINAL_START: f32 = {:.2};
        /// Gameplay metres: the boost's base centre, and the terminal's
        /// [x0, y0, x1, y1] from its rooms and connectors.
        pub(super) const BOOST: [f32; 3] = {boost:?};
        #[allow(dead_code)]
        pub(super) const TERMINAL_BOUNDS: [f32; 4] = {bounds:?};
        {}        pub(super) const EXTRA_VERTICES: usize = {};
        pub(super) const PARTS: [Part; {}] = {:?};
        ",
        rear as f64 / 100.,
        start as f64 / 100.,
        end as f64 / 100.,
        terminal.is_some(),
        start_cm as f64 / 100.,
        table.source(),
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
    (out, table.boxes(), end)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeat_stores_with_local_stack_ids() {
        let mut runs = example();
        runs[1].count = 3;
        let (source, _, end) = generate(&level(), &runs);
        // The terminal map reaches 37 m past the chain's far doorway.
        assert_eq!(end, -7650);
        assert!(source.contains("BREAKABLE: usize = 10;"));
        assert!(source.contains("384, 256, 1536, 1024, 6144, 4096]"));
        assert!(source.contains("target(11, 5, -1, -3.30, 0.00, -38.20"));
    }

    /// The terminal's lights keep their records through the attachment,
    /// whichever way the map file faces (#217).
    #[test]
    fn terminal_lights_follow_the_map_in_every_turn() {
        let catalog = maps::load(std::path::Path::new("assets/maps"), "assets/maps").unwrap();
        let src = catalog.map("terminal").unwrap();
        // Everything the page knows of its lights; the parts keep their turns.
        let table = |source: String| source[source.find("const LIGHTS").unwrap()..source.find("const EXTRA_VERTICES").unwrap()].to_string();
        let page = table(generate(&level(), &example()).0);
        for (turn, offset) in [(0, [0; 3]), (1, [700, -1300, 200]), (2, [-400, 900, -100]), (3, [2500, 0, 50])] {
            let mut turned = src.clone();
            turned.map = graph::transformed(&src.map, turn, offset);
            let c = catalog.resolve(&turned).unwrap();
            let a = attach(&c, [0, 3050, 0], PORT, 400);
            assert_eq!(a.lamps.lights.len(), 11);
            let entry = &c.graph.openings[c.graph.entry.unwrap()];
            for (l, r) in a.lamps.lights.iter().zip(&c.lights) {
                // Undo the map's turn: the page's entry faces -Y at (0, 3050).
                let d = [r.at[0] - entry.center[0], r.at[1] - entry.center[1]];
                let [x, y] = graph::rotate(d, 4 - turn);
                assert_eq!(l.at, [x, y + 3050, r.at[2] - entry.center[2]], "turn {turn}");
                assert_eq!((l.rgb, l.intensity, l.radius, l.shadow, l.host, l.cover), (r.rgb, r.intensity, r.radius, r.shadow, r.host, r.cover));
            }
            // The first record of `npm run maps`: (0, 1200, 580) in the map.
            assert_eq!((a.lamps.lights[0].at, a.lamps.lights[0].intensity), ([0, 4250, 580], 120));
            assert!(table(generate_with(&level(), &example(), Some(&c)).0) == page, "turn {turn}");
        }
    }

    #[test]
    fn breaching_fixture_reinforces_only_the_bay_door() {
        let (standard, ..) = generate(&level(), &example());
        let (reinforced, ..) = generate(&level(), &breaching());
        assert!(standard.contains("BREACH_DAMAGE: u32 = 100;") && standard.contains("BREACH_ARMOR: u32 = 2;"));
        assert!(reinforced.contains("BREACH_DAMAGE: u32 = 0;") && reinforced.contains("BREACH_ARMOR: u32 = 3;"));
        let fresh = standard.replace("DAMAGE: u32 = 100;", "DAMAGE: u32 = 0;");
        assert_eq!(fresh.replace("ARMOR: u32 = 2;", "ARMOR: u32 = 3;"), reinforced);
    }

    #[test]
    fn moving_service_anchor_translates_the_chain() {
        let mut sections = level();
        sections[0].origin[1] -= 50;
        sections[0].length += 50;
        let mut runs = example();
        runs[1].count = 2;
        let (source, _, end) = generate(&sections, &runs);
        assert_eq!(end, -7250);
        // The first passage's deck spans render z -24.00..-21.50.
        assert!(source.contains("at: [-150, 2150, -10], size: [300, 250, 10]"));
    }

    #[test]
    fn check_both_faces_of_each_join() {
        let mut modules = vec![];
        let mut ids = ["a", "b", "c", "d", "e", "f"].into_iter();
        for mut run in example() {
            let count = run.count;
            run.count = 1;
            for _ in 0..count {
                run.id = ids.next().unwrap();
                modules.push(run.clone());
                run.breach_damage = None;
            }
        }
        generate(&level(), &modules);
        for i in 0..modules.len() {
            let mut changed = modules.clone();
            changed[i].near.height += 1;
            assert!(std::panic::catch_unwind(|| generate(&level(), &changed)).is_err());
            if i > 0 {
                changed = modules.clone();
                changed[i - 1].far.height += 1;
                assert!(std::panic::catch_unwind(|| generate(&level(), &changed)).is_err());
                changed[i].near.height += 1;
                generate(&level(), &changed);
            }
        }
    }

    #[test]
    fn reject_invalid_runs() {
        let reject = |edit: fn(&mut [Run])| {
            let mut runs = example();
            edit(&mut runs);
            assert!(std::panic::catch_unwind(|| generate(&level(), &runs)).is_err());
        };
        reject(|r| r[1].id = r[0].id);
        reject(|r| r[1].count = 6);
        reject(|r| r[0].count = 0);
        reject(|r| r[0].breach_damage = Some(100));
        reject(|r| r[1].breach_damage = Some(300));
        reject(|r| {
            r[1].breach_damage = None;
            r[1].reinforced = true;
        });
        reject(|r| r[1].far.half = 149);
        reject(|r| r[1].cargo[0].low[0] = 0);
        reject(|r| r[1].cargo[0].low[2] = 19);
        reject(|r| r[1].cargo[1].id = 0);
        reject(|r| r[1].cargo[1].support = Some(2));
        reject(|r| r[1].cargo[1].support = Some(1));
        reject(|r| {
            let c = r[1].cargo[0].clone();
            r[1].cargo.resize(15, c);
        });
    }

    // The chain as a compatibility input to the room graph: each copy is a
    // room, consecutive copies share a doorway. Render Z maps to gameplay -Y.
    fn chain_graph(runs: &[Run]) -> (Vec<graph::Template>, graph::Map) {
        use graph::{Edge, Face, Op, PortDef, RoomDef, Template};
        let (mut templates, mut rooms, mut connections) = (vec![], vec![], vec![]);
        let mut y = -level()[0].origin[1];
        for run in runs {
            let port = |name, face, p: annex::Opening| PortDef::new(name, face, 2 * p.half, p.height);
            templates.push(Template {
                id: run.id.into(),
                size: Some([2 * run.half, run.length, 460]),
                ports: Some(vec![port("s", Face::South, run.near), port("n", Face::North, run.far)]),
                ..Template::default()
            });
            for k in 0..run.count {
                let id = format!("{}{k}", run.id);
                if let Some(prev) = rooms.last().map(|r: &RoomDef| r.id.clone()) {
                    connections.push(Edge::new(&format!("{prev}.n"), &format!("{id}.s"), Op::Join));
                }
                rooms.push(RoomDef::new(&id, run.id, [0, y + run.length / 2, 0]));
                y += run.length;
            }
        }
        let map = graph::Map {
            id: "chain".into(),
            spawn: rooms[0].id.clone(),
            exit: rooms.last().unwrap().id.clone(),
            entry: None,
            rooms,
            connections,
        };
        (templates, map)
    }

    #[test]
    fn chain_compiles_as_a_room_graph() {
        let runs = example();
        let plan = annex::expand(&runs, level()[0].origin[1]);
        let (templates, map) = chain_graph(&runs);
        let g = graph::compile(&templates, &map).unwrap();
        let centres: Vec<_> = g.rooms.iter().map(|r| r.origin[1]).collect();
        let expected: Vec<_> = plan.sections.iter().map(|s| -(s.origin[1] + s.length / 2)).collect();
        assert_eq!(centres, expected);
        assert_eq!((g.loops(), g.exit), (0, 2));
        // The chain's mismatched-opening check holds in the graph as well.
        let mut changed = runs.clone();
        changed[1].near.height += 1;
        let (templates, map) = chain_graph(&changed);
        let errors = graph::compile(&templates, &map).unwrap_err();
        assert_eq!(errors[0].to_string(), "chain.connections[1][2]: a shared doorway needs one height, found 370 and 371");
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
        assert!(source.contains("[3, 2, 4, 8, 48, 32, 64]"));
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
