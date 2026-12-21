use super::{Cargo, PORT, ReinforcedExit, Run, Terminal};

pub(super) const REAR: ReinforcedExit = ReinforcedExit { corridor_cm: 350 };
pub(super) const TERMINAL: Terminal = Terminal { half_width: 1000, length: 1800, vault_length: 700 };

pub fn example() -> Vec<Run> {
    vec![
        Run {
            id: "passage", count: 2, half: 150, length: 250,
            breach_damage: None, reinforced: false, near: PORT, far: PORT, cargo: vec![],
        },
        Run {
            id: "first_bay", count: 1, half: 400, length: 450,
            breach_damage: Some(100), reinforced: false, near: PORT, far: PORT,
            cargo: vec![
                Cargo { id: 0, low: [-330, 0, 130], size: [130, 110, 150], material: 5, support: None },
                Cargo { id: 1, low: [-315, 110, 145], size: [100; 3], material: 5, support: Some(0) },
            ],
        },
    ]
}

// Breaching prototype, built with BREACH=1: the bay door is intact and
// reinforced (armor 3), so only the launcher's piercing damages it. The
// default level keeps a standard door that already lost 100 hit points.
pub fn breaching() -> Vec<Run> {
    let mut runs = example();
    runs[1].reinforced = true;
    runs[1].breach_damage = Some(0);
    runs
}
