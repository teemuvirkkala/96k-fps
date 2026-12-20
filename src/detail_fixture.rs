use super::{Child, Library, Part::*, Pose, child, details::Rail, parameters::Value::*};

pub const PARTS: Library = &[(
    "clips",
    Clamps(Rail {
        length: 96,
        material: 3,
        margin: 9,
        pitch: 18,
        density: 100,
        exclude: &[(36, 54)],
    }),
)];

pub const ROOTS: &[Child] = &[
    child("clips", [582, 196, 352]),
    Child {
        pose: Pose {
            at: [-582, 196, -448],
            mirror: true,
            turn: 0,
        },
        ..child("clips", [0; 3])
    },
    child("clips", [582, 136, 361]).with(&[("length", Cm(78)), ("material", Material(5))]),
];
