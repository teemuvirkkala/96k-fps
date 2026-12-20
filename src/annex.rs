// Host-only chain. Each run snaps its near anchor to the previous far opening.
// Coordinates are centimetres, +Z points back toward the lift.
use super::{Cargo, Section};
use std::fmt::Write;

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Opening {
    pub half: i32,
    pub height: i32,
}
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
    // A breachable slab at the entrance of the first copy.
    pub breach_hits: Option<u8>,
    // A reinforced slab ignores charged bolts and needs a heavy impact.
    pub reinforced: bool,
    pub near: Opening,
    pub far: Opening,
    pub cargo: Vec<Cargo>,
}

pub struct Plan {
    pub sections: Vec<Section>,
    pub lights: Vec<i32>,
    pub end: i32,
    pub hits: u8,
    // Weakest impact grade that damages the slab: 1 charged, 2 heavy.
    pub resist: u8,
    pub vertices: usize,
    pub calls: String,
}

pub fn expand(runs: &[Run], start: i32) -> Plan {
    let mut plan = Plan {
        sections: vec![],
        lights: vec![],
        end: start,
        hits: 0,
        resist: 1,
        vertices: 0,
        calls: String::new(),
    };
    let mut ids = std::collections::BTreeSet::new();
    let mut anchor = (start, PORT);
    // Runtime indices are dense. A recipe addresses a box by run ID,
    // copy index and local ID, independent of preceding runs.
    const BASE_CARGO: usize = 7;
    const BASE_LIGHTS_AND_DOORS: usize = 7;
    let mut next = BASE_CARGO;
    let mut solids = 21 + if runs.is_empty() { 0 } else { 3 };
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
        assert!(!run.reinforced || run.breach_hits.is_some(), "reinforcement needs a breach door");
        if let Some(hits) = run.breach_hits {
            assert!(plan.hits == 0, "only one breach door fits the frame");
            assert!((1..=2).contains(&hits), "invalid initial door damage");
            plan.hits = hits;
            plan.resist = 1 + run.reinforced as u8;
            solids += 1;
            plan.vertices += 30 + 36;
            writeln!(plan.calls, "$s.breach({:.2}, {:.2}, {:.2});",
                anchor.0 as f64 / 100., run.near.half as f64 / 100.,
                run.near.height as f64 / 100.).unwrap();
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
            solids += 2 + cargo.iter().filter(|c| c.support.is_none()).count();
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
            let i = plan.lights.len();
            plan.lights.push(low + run.length / 2);
            plan.end = low;
            // Floor, ceiling, two walls, two headers, fixture, optional jambs.
            plan.vertices += 12 + 48 + 60 + 36;
            for port in [run.near, run.far] {
                if run.half > port.half {
                    plan.vertices += 48;
                    solids += 2;
                }
            }
            let args = [
                low,
                high,
                run.half,
                run.far.half,
                run.far.height,
                run.near.half,
                run.near.height,
            ]
            .map(|cm| format!("{:.2}", cm as f64 / 100.))
            .join(", ");
            writeln!(plan.calls, "$s.segment({i}, {args});").unwrap();
        }
    }
    // Reserve room for the terminal's walls and cargo when a chain is present.
    assert!(solids <= if runs.is_empty() { 32 } else { 63 }, "collision capacity");
    plan.vertices += (next - BASE_CARGO) * 66;
    plan
}
