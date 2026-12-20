[
    Run {
        id: "passage", count: 2, half: 150, length: 250,
        near: PORT, far: PORT, cargo: vec![],
    },
    Run {
        id: "first_bay", count: 1, half: 400, length: 450,
        near: PORT, far: PORT,
        cargo: vec![
            Cargo { id: 0, low: [-330, 0, 130], size: [130, 110, 150], material: 5, support: None },
            Cargo { id: 1, low: [-315, 110, 145], size: [100; 3], material: 5, support: Some(0) },
        ],
    },
]
