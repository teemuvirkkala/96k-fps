use super::{
    Child, Library,
    Part::*,
    child,
    parameters::{Bundle, Value::*},
};

pub const PARTS: Library = &[
    (
        "stack",
        Pipes(Bundle {
            length_cm: 120,
            pipes: 2,
            material: 3,
        }),
    ),
    ("rack", Group(&[child("stack", [0; 3])])),
];
pub const ROOTS: &[Child] = &[
    child("rack", [550, 200, -900]),
    child("rack", [550, 200, -600]).with(&[
        ("length", Cm(400)),
        ("pipes", Count(3)),
        ("material", Material(2)),
    ]),
    child("rack", [550, 200, 200]).with(&[("length", Cm(220)), ("material", Material(4))]),
];
