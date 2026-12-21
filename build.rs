mod rooms;

fn main() {
    println!("cargo:rerun-if-changed=rooms.rs");
    println!("cargo:rerun-if-changed=build.rs");
    for file in [
        "annex",
        "connected",
        "layout",
        "details",
        "detail_fixture",
        "prefabs",
        "decor",
        "bay_fixture",
        "parameters",
        "pipe_fixture",
        "graph",
        "structure",
        "limits",
    ] {
        println!("cargo:rerun-if-changed=src/{file}.rs");
    }
    let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    for input in [
        "assets/weapons",
        "tools/compile-weapons.mjs",
        "tools/wrc1.mjs",
        "src/weapon-catalog.js",
        "src/weapon-source.js",
        "src/weapon-data.js",
        "src/attachments.js",
        "src/splitrail.js",
        "src/weapons.js",
    ] {
        println!("cargo:rerun-if-changed={input}");
    }
    let status = std::process::Command::new("node")
        .arg("tools/compile-weapons.mjs")
        .arg(&out)
        .status()
        .expect("Node is required to compile the weapon catalog");
    assert!(status.success(), "weapon compilation failed");
    let details = rooms::prefabs::detail_calls().join(", ");
    std::fs::write(
        out.join("detail_fixture.rs"),
        format!("place!(s, {details})"),
    )
    .unwrap();
    let pipes = rooms::prefabs::pipe_calls().join(", ");
    std::fs::write(out.join("pipe_fixture.rs"), format!("place!(s, {pipes})")).unwrap();
    std::fs::write(out.join("bay_fixture.rs"), rooms::prefabs::fixture()).unwrap();
    // Compile the room-graph fixtures (#150) on every build. Their budgets are
    // counted by expanding the lowered parts with src/structure.rs, so a map
    // that overflows the runtime's buffers fails here (#151). The records are
    // not part of the page until a map selects them.
    for (name, map) in [("freight", rooms::graph::freight()), ("overpass", rooms::graph::overpass(400))] {
        let graph = rooms::graph::compile(&rooms::graph::templates(), &map).unwrap_or_else(|errors| {
            let lines: Vec<_> = errors.iter().map(|e| e.to_string()).collect();
            panic!("room graph:\n{}", lines.join("\n"))
        });
        let words: Vec<u8> = graph.records().iter().flat_map(|w| w.to_le_bytes()).collect();
        std::fs::write(out.join(format!("{name}.graph")), words).unwrap();
        let parts: Vec<_> = graph.parts().iter().map(|p| format!("{p:?}")).collect();
        let listing = format!("{}{:?}\n{}\n", graph.listing(), graph.budget, parts.join("\n"));
        std::fs::write(out.join(format!("{name}.txt")), listing).unwrap();
    }
    println!("cargo:rerun-if-env-changed=CONNECTED");
    println!("cargo:rerun-if-env-changed=BREACH");
    let runs = if std::env::var("CONNECTED").as_deref() == Ok("0") {
        vec![]
    } else if std::env::var("BREACH").as_deref() == Ok("1") {
        rooms::breaching()
    } else {
        rooms::example()
    };
    let (source, extra, end) = rooms::generate(&rooms::level(), &runs);
    std::fs::write(out.join("rooms.rs"), source).unwrap();
    // Insert two vec4s per additional light before the door fields.
    let mut layout = String::new();
    for line in include_str!("src/layout.rs").lines() {
        let grow = matches!(
            line.split_whitespace().nth(2),
            Some(
                "FRAME_LEN:"
                    | "FRAME_LIGHTS_LEN:"
                    | "DOOR_HEIGHT:"
                    | "DOOR_ACTION:"
                    | "HIT_X:"
                    | "HIT_Y:"
                    | "HIT_Z:"
                    | "WORLD_CHANGES:"
                    | "DOOR_DAMAGE:"
                    | "DOOR_ORIGINS:"
            )
        );
        if grow {
            let (name, value) = line.trim_end_matches(';').split_once(" = ").unwrap();
            let n = value.parse::<usize>().unwrap() + extra * 8;
            layout.push_str(&format!("{name} = {n};"));
        } else {
            layout.push_str(line);
        }
        layout.push('\n');
    }
    std::fs::write(out.join("layout.rs"), layout).unwrap();
    std::fs::write(out.join("end"), end.to_string()).unwrap();
}
