// Host-only chain. Each run snaps its near anchor to the previous far opening.
// Coordinates are centimetres, +Z points back toward the lift.
use super::structure::{self, Count, Part, BOX, FIT, SOLID, WALL};
use super::{Cargo, Section};

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Opening {
    pub half: i32,
    pub height: i32,
}
/// Armor rating of a fresh door slab; a reinforced one adds one. Shots need
/// at least this much piercing. The map validator (#155) checks gates with it.
pub const DOOR_ARMOR: u32 = 2;

pub const PORT: Opening = Opening {
    half: 150,
    height: 370,
};

#[derive(Clone)]
pub struct Run {
    pub id: &'static str,
    pub count: usize,
    pub half: i32,
    pub length: i32,
    // A breachable slab at the entrance of the first copy, with the hit
    // points (of 300) it has already lost. Some(0) is an intact door.
    pub breach_damage: Option<u32>,
    // A reinforced slab has armor rating 3 instead of 2.
    pub reinforced: bool,
    pub near: Opening,
    pub far: Opening,
    pub cargo: Vec<Cargo>,
}

pub struct Plan {
    pub sections: Vec<Section>,
    pub lights: Vec<i32>,
    pub end: i32,
    pub damage: u32,
    // The slab's armor rating: shots need at least this much piercing.
    pub armor: u32,
    pub vertices: usize,
    /// Structural records in gameplay centimetres (render z is -Y).
    pub parts: Vec<Part>,
    /// What the parts generate, counted by their own expansion.
    pub count: Count,
    /// Solids of the static level and the chain, before any terminal.
    pub solids: usize,
}

// A target record in gameplay space from a render-space box in centimetres.
fn render_box(kind: u8, lo: [i32; 3], hi: [i32; 3], mat: [i8; 3], flags: u8) -> Part {
    Part::new(kind, [lo[0], -hi[2], lo[1]], [hi[0] - lo[0], hi[2] - lo[2], hi[1] - lo[1]], mat, flags)
}

pub fn expand(runs: &[Run], start: i32) -> Plan {
    let mut plan = Plan {
        sections: vec![],
        lights: vec![],
        end: start,
        damage: 0,
        armor: DOOR_ARMOR,
        vertices: 0,
        parts: vec![],
        count: Count::default(),
        solids: 0,
    };
    // Lamps and the breach door take target IDs after all cargo.
    let mut lamps = vec![];
    let mut door = None;
    let mut ids = std::collections::BTreeSet::new();
    let mut anchor = (start, PORT);
    let mut breach = false;
    // Runtime indices are dense. A recipe addresses a box by run ID,
    // copy index and local ID, independent of preceding runs.
    const BASE_CARGO: usize = 7;
    const BASE_LIGHTS_AND_DOORS: usize = 7;
    let mut next = BASE_CARGO;
    // Static shell, bulkheads, lift and end walls outside the chain.
    let mut solids = 25 + if runs.is_empty() { 2 } else { 4 };
    for run in runs {
        assert!(
            !run.id.is_empty() && ids.insert(run.id),
            "duplicate module ID"
        );
        assert!((1..=6).contains(&run.count) && (200..=900).contains(&run.length));
        assert!((150..=400).contains(&run.half));
        for port in [run.near, run.far] {
            assert!(
                (150..=run.half).contains(&port.half) && (370..=440).contains(&port.height),
                "opening clearance"
            );
        }
        assert!(!run.reinforced || run.breach_damage.is_some(), "reinforcement needs a breach door");
        if let Some(damage) = run.breach_damage {
            assert!(!breach, "only one breach door fits the frame");
            breach = true;
            assert!(damage < 300, "invalid initial door damage");
            plan.damage = damage;
            plan.armor = DOOR_ARMOR + run.reinforced as u32;
            let (z, half, height) = (anchor.0, run.near.half, run.near.height);
            door = Some(plan.parts.len());
            plan.parts.push(render_box(BOX, [-half, 0, z - 10], [half, height, z + 10], [8, -1, 8], FIT | SOLID));
            plan.parts.push(render_box(BOX, [-70, height + 3, z - 22], [70, height + 17, z + 22], [10; 3], FIT));
        }
        for _ in 0..run.count {
            let low = anchor.0 - run.length;
            let high = low + run.length;
            assert_eq!(anchor, (high, run.near), "mismatched opening");

            anchor = (low, run.far);
            assert!(low >= -4500 && plan.sections.len() < 6, "layout capacity");
            // The low-Z end is the local origin. Transform both opening planes
            // and keep the wider of the two approaches clear through the room.
            let width = run.near.half.max(run.far.half);
            assert!(
                next + run.cargo.len() + plan.lights.len() + 1 + BASE_LIGHTS_AND_DOORS <= 31,
                "target capacity"
            );
            let mut cargo = run.cargo.clone();
            solids += cargo.iter().filter(|c| c.support.is_none()).count();
            for c in &mut cargo {
                assert!(c.id < run.cargo.len() && c.support.is_none_or(|p| p < run.cargo.len()));
                c.id += next;
                c.support = c.support.map(|id| id + next);
                assert!(
                    (1..=run.length).contains(&c.size[2])
                        && c.low[2] >= 20
                        && c.low[2] <= run.length - 20 - c.size[2],
                    "frame clearance"
                );
            }
            next += cargo.len();
            plan.sections.push(Section {
                bay: true,
                origin: [0, low],
                half_width: run.half,
                length: run.length,
                height: 460,
                opening: [width, 460, 60],
                cargo,
                panels: vec![],
            });
            plan.lights.push(low + run.length / 2);
            plan.end = low;
            // Deck, ceiling and side walls out to the 4.2 m shell, then a
            // doorway wall at each end and the lamp.
            let (w, len) = (run.half, run.length);
            let shell = 420 - w;
            let part = |kind, at, size, mat, flags| Part::new(kind, at, size, mat, flags);
            plan.parts.extend([
                part(BOX, [-w, -high, -10], [2 * w, len, 10], [-1, -1, 0], 0),
                part(BOX, [-w, -high, 460], [2 * w, len, 10], [-1, 2, -1], 0),
                part(BOX, [-420, -high, 0], [shell, len, 460], [1, -1, -1], SOLID),
                part(BOX, [w, -high, 0], [shell, len, 460], [1, -1, -1], SOLID),
            ]);
            for (y, port) in [(-low - 20, run.far), (-high, run.near)] {
                let mut wall = part(WALL, [-w, y, 0], [2 * w, 20, 460], [2, 2, -1], SOLID);
                wall.arg = [(w - port.half) as i16, (2 * port.half) as i16, 0, port.height as i16];
                plan.parts.push(wall);
            }
            let c = low + len / 2;
            lamps.push(plan.parts.len());
            plan.parts.push(part(BOX, [-70, -c - 35, 440], [140, 70, 20], [2, 4, 2], FIT | structure::LIGHT));
        }
    }
    // Lamps follow the five corridor and bay lights, the lift and then the door.
    let light = next + 5;
    for (i, &p) in lamps.iter().enumerate() {
        plan.parts[p].target = (light + i) as i8;
    }
    if let Some(p) = door {
        plan.parts[p].target = (light + lamps.len() + 1) as i8;
    }
    plan.count = Count::of(&plan.parts);
    solids += plan.count.solids;
    plan.vertices += plan.count.vertices;
    // The original level keeps its small budget; with a chain, rooms.rs
    // adds the attached terminal and checks the runtime's capacity.
    assert!(solids <= if runs.is_empty() { 32 } else { 79 }, "collision capacity");
    plan.solids = solids;
    plan.vertices += (next - BASE_CARGO) * 66;
    plan
}
