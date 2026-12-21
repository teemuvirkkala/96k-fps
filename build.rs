mod rooms;
#[path = "src/build_cache.rs"]
mod build_cache;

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
        "maps",
        "structure",
        "lights",
        "limits",
        "validate",
    ] {
        println!("cargo:rerun-if-changed=src/{file}.rs");
    }
    let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    for input in [
        "assets/weapons",
        "assets/maps",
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
    // Compile every map in assets/maps (#153) to room graphs (#150) on every
    // build. Their budgets are counted by expanding the lowered parts with
    // src/structure.rs, so a map that overflows the runtime's buffers fails
    // here (#151). Errors name the source file and field. The records are not
    // part of the page until a map selects them. Themes (#154) add details,
    // lights and their coverage, written as <id>.decor.
    let fail = |errors: Vec<rooms::graph::Diagnostic>| -> ! {
        let lines: Vec<_> = errors.iter().map(|e| e.to_string()).collect();
        panic!("map sources:\n{}", lines.join("\n"))
    };
    // Each map is then walked on foot with the player's limits and the
    // weapon modes' piercing (#155): unreachable rooms, leaks, obstructions,
    // gates and declared routes fail the build with their source fields.
    let mut catalog = rooms::maps::load(std::path::Path::new("assets/maps"), "assets/maps").unwrap_or_else(|e| fail(e));
    let weapons = std::fs::read(out.join("weapons.txt")).unwrap();
    catalog.weapons = rooms::maps::weapon_table(std::str::from_utf8(&weapons).unwrap());
    let cache = build_cache::MapCache::new(&out, &weapons);
    let bench = std::env::var("MAP_BENCH").as_deref() == Ok("1");
    let mut terminal = None;
    for source in &catalog.maps {
        let started = std::time::Instant::now();
        let name = &source.map.id;
        let key = cache.key(&source.file);
        if cache.restore(name, &key, &out) {
            // The runtime generator needs the terminal's lowered parts even
            // when its successful validation and outputs come from cache.
            if name == "terminal" {
                terminal = Some(catalog.resolve(source).unwrap_or_else(|e| fail(e)));
            }
            if bench { eprintln!("map {name}: cache hit, {} ms", started.elapsed().as_millis()); }
            continue;
        }
        let map = catalog.compile(source).unwrap_or_else(|e| fail(e));
        // The connected level attaches the terminal map at its far doorway (#156).
        if name == "terminal" {
            terminal = Some(map.clone());
        }
        let bytes = |words: Vec<i16>| -> Vec<u8> { words.iter().flat_map(|w| w.to_le_bytes()).collect() };
        std::fs::write(out.join(format!("{name}.graph")), bytes(map.graph.records())).unwrap();
        std::fs::write(out.join(format!("{name}.objects")), bytes(map.records())).unwrap();
        std::fs::write(out.join(format!("{name}.decor")), bytes(map.decor_records())).unwrap();
        let parts: Vec<_> = map.parts.iter().map(|p| format!("{p:?}")).collect();
        let listing = format!("{}{:?}\n{}\n", map.listing(), map.budget, parts.join("\n"));
        std::fs::write(out.join(format!("{name}.txt")), listing).unwrap();
        // The lowered parts for the development wasm (feature `map-walk`).
        let records: Vec<i16> = map
            .parts
            .iter()
            .flat_map(|p| {
                let mut w = vec![p.kind as i16, p.turn as i16];
                w.extend(p.at.iter().chain(&p.size).chain(&p.arg));
                w.extend(p.mat.iter().map(|&m| m as i16));
                w.extend([p.flags as i16, p.target as i16]);
                w
            })
            .collect();
        std::fs::write(out.join(format!("{name}.parts")), bytes(records)).unwrap();
        cache.save(name, &key, &out);
        if bench { eprintln!("map {name}: compiled, {} ms", started.elapsed().as_millis()); }
    }
    let includes: Vec<_> = catalog.maps.iter().map(|m| format!("include_bytes!({:?})", out.join(format!("{}.parts", m.map.id)))).collect();
    std::fs::write(
        out.join("map_parts.rs"),
        format!("const MAP_PARTS: [&[u8]; {}] = [{}];\n", includes.len(), includes.join(", ")),
    )
    .unwrap();
    println!("cargo:rerun-if-env-changed=CONNECTED");
    println!("cargo:rerun-if-env-changed=BREACH");
    let runs = if std::env::var("CONNECTED").as_deref() == Ok("0") {
        vec![]
    } else if std::env::var("BREACH").as_deref() == Ok("1") {
        rooms::breaching()
    } else {
        rooms::example()
    };
    let terminal = terminal.expect("assets/maps/terminal.json is the connected level's terminal");
    let (source, extra, end) = rooms::generate_with(&rooms::level(), &runs, Some(&terminal));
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
