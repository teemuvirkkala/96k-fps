use super::{Child, Library, Part::*, Pose, child};

pub const PARTS: Library = &[
    ("panel", Panel(2)),
    (
        "machine",
        Group(&[Child {
            count: 2,
            step: [0, 0, 100],
            ..child("panel", [20, 0, 0])
        }]),
    ),
    (
        "bay",
        Group(&[
            Child {
                pose: Pose {
                    at: [100, 0, 0],
                    turn: 1,
                    mirror: false,
                },
                ..child("machine", [0; 3])
            },
            child("panel", [0, 50, 0]),
        ]),
    ),
];
pub const ROOTS: &[Child] = &[Child {
    name: "bay",
    fields: &[],
    pose: Pose {
        at: [500, 0, 100],
        turn: 0,
        mirror: true,
    },
    count: 2,
    step: [0, 0, 300],
}];
