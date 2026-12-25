mod rooms;
#[path = "src/build_cache.rs"]
mod build_cache;

fn main() {
    println!("cargo:rerun-if-changed=rooms.rs");
    println!("cargo:rerun-if-changed=build.rs");
    for file in [
        "layout",
        "graph",
        "maps",
        "mesh",
        "mesh_source",
        "music_source",
        "scatter",
        "structure",
        "entity",
        "lights",
        "light_pack",
        "part_pack",
        "lamps",
        "limits",
        "validate",
    ] {
        println!("cargo:rerun-if-changed=src/{file}.rs");
    }
    let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    for input in [
        "assets/weapons",
        "assets/enemies",
        "assets/meshes",
        "assets/materials",
        "assets/sounds",
        "assets/plants",
        "tools/compile-weapons.mjs",
        "tools/compile-materials.mjs",
        "tools/operators.mjs",
        "tools/plant-rows.mjs",
        "tools/wrc1.mjs",
        "src/weapon-catalog.js",
        "src/weapon-source.js",
        "src/weapon-data.js",
        "src/sound-cues.js",
        "src/attachments.js",
        "src/splitrail.js",
        "src/weapon-rows.js",
        "src/weapons.js",
    ] {
        println!("cargo:rerun-if-changed={input}");
    }
    for (tool, what) in [("tools/compile-weapons.mjs", "weapon"), ("tools/compile-materials.mjs", "material")] {
        let status = std::process::Command::new("node")
            .arg(tool)
            .arg(&out)
            .status()
            .expect("Node is required to compile the weapons and materials");
        assert!(status.success(), "{what} compilation failed");
    }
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
    println!("cargo:rerun-if-changed=assets/music");
    let styles = rooms::maps::styles("assets/maps".as_ref(), "assets/maps").unwrap_or_else(|errors| {
        let lines: Vec<_> = errors.iter().map(|e| e.to_string()).collect();
        panic!("music sources:\n{}", lines.join("\n"))
    });
    std::fs::write(out.join("styles.rs"), styles).unwrap();
    // Each map is then walked on foot with the player's limits and the
    // weapon modes' piercing (#155): unreachable rooms, leaks, obstructions,
    // gates and declared routes fail the build with their source fields.
    // MAPS_DIR names another folder to read, for sources that are not saved
    // (#262). Errors still say assets/maps. The cache's keys cover only the
    // files in assets/maps, so such a run neither reads nor fills it.
    println!("cargo:rerun-if-env-changed=MAPS_DIR");
    let draft = std::env::var_os("MAPS_DIR").map(std::path::PathBuf::from);
    let dir = draft.clone().unwrap_or_else(|| "assets/maps".into());
    println!("cargo:rerun-if-changed={}", dir.display());
    let mut catalog = rooms::maps::load(&dir, "assets/maps").unwrap_or_else(|e| fail(e));
    // For a preview, before the maps can refuse them (#277).
    if let Some(draft) = &draft {
        for s in &catalog.enemies {
            std::fs::write(draft.join(format!("{}.enemy", s.id)), s.record()).unwrap();
        }
        for m in &catalog.meshes {
            std::fs::write(draft.join(format!("{}.mesh", m.id)), m.stream.iter().map(|&n| n as u8).collect::<Vec<_>>()).unwrap();
            std::fs::write(draft.join(format!("{}.corners", m.id)), m.corners()).unwrap();
        }
    }
    let weapons = std::fs::read(out.join("weapons.txt")).unwrap();
    catalog.weapons = rooms::maps::weapon_table(std::str::from_utf8(&weapons).unwrap());
    let cache = build_cache::MapCache::new(&out, &weapons);
    let bench = std::env::var("MAP_BENCH").as_deref() == Ok("1");
    // The map the page plays (#234). BREACH=1 builds the small test map with a
    // reinforced door instead, WALKER=1 the level with a walker (#215) and CORE=1
    // the core page's empty room (#339).
    println!("cargo:rerun-if-env-changed=BREACH");
    println!("cargo:rerun-if-env-changed=WALKER");
    println!("cargo:rerun-if-env-changed=CORE");
    let chosen = [("BREACH", "breach"), ("WALKER", "walker"), ("CORE", "core")].into_iter().find(|(name, _)| std::env::var(name).as_deref() == Ok("1")).map_or("level", |(_, map)| map);
    let mut level = None;
    for source in &catalog.maps {
        let started = std::time::Instant::now();
        let name = &source.map.id;
        let key = cache.key(&source.file, &source.bases);
        if draft.is_none() && cache.restore(name, &key, &out) {
            // The runtime generator needs the level's lowered parts even
            // when its successful validation and outputs come from cache.
            if name == chosen {
                level = Some(catalog.resolve(source).unwrap_or_else(|e| fail(e)));
            }
            if bench { eprintln!("map {name}: cache hit, {} ms", started.elapsed().as_millis()); }
            continue;
        }
        let map = catalog.compile(source).unwrap_or_else(|e| fail(e));
        if name == chosen {
            level = Some(map.clone());
        }
        let bytes = |words: Vec<i16>| -> Vec<u8> { words.iter().flat_map(|w| w.to_le_bytes()).collect() };
        std::fs::write(out.join(format!("{name}.graph")), bytes(map.graph.records())).unwrap();
        std::fs::write(out.join(format!("{name}.objects")), bytes(map.records())).unwrap();
        std::fs::write(out.join(format!("{name}.decor")), bytes(map.decor_records())).unwrap();
        let parts: Vec<_> = map.parts.iter().map(|p| format!("{p:?}")).collect();
        let limits = format!("{:?}", rooms::graph::Budget::CAPACITY).replacen("Budget", "Limits", 1);
        let listing = format!("{}{:?}\n{limits}\n{}\n", map.listing(), map.budget, parts.join("\n"));
        std::fs::write(out.join(format!("{name}.txt")), &listing).unwrap();
        // The next run may replace OUT_DIR before the caller has read it.
        if let Some(draft) = &draft {
            std::fs::write(draft.join(format!("{name}.txt")), &listing).unwrap();
        }
        // Every lowered part, copies included. A test compares these with what
        // the development wasm (feature `map-walk`) makes of the runs below.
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
        let (parts, runs) = rooms::maps::pack(&map.parts, &map.scatters);
        std::fs::write(out.join(format!("{name}.records")), format!("(&{parts:?}, &{runs:?})")).unwrap();
        if draft.is_none() { cache.save(name, &key, &out); }
        if bench { eprintln!("map {name}: compiled, {} ms", started.elapsed().as_millis()); }
    }
    let includes: Vec<_> = catalog.maps.iter().map(|m| format!("include!({:?})", out.join(format!("{}.records", m.map.id)))).collect();
    std::fs::write(
        out.join("map_parts.rs"),
        format!("pub const MAPS: [(&[Part], &[Run]); {}] = [{}];\n", includes.len(), includes.join(", ")),
    )
    .unwrap();
    let level = level.unwrap_or_else(|| panic!("assets/maps/catalog.json lists no `{chosen}` map"));
    let rooms::Generated { mut source, lights, boxes, end, enemies } = rooms::generate(&level);
    // Each level's lights, packed (#227). The page has one level so far.
    let stream = out.join("level.lights");
    std::fs::write(&stream, lights).unwrap();
    source.push_str(&format!("pub(super) const LEVELS: [&[u8]; 1] = [include_bytes!({stream:?})];\n"));
    std::fs::write(out.join("rooms.rs"), source).unwrap();
    // The frame ends in the lights' clip boxes: three vec4s for each of six
    // slots and each box past the first. ENEMY_VERTICES starts at 0.
    let mut layout = String::new();
    for line in include_str!("src/layout.rs").lines() {
        let name = line.split_whitespace().nth(2);
        let more = match name {
            Some("FRAME_LEN:" | "FRAME_CLIP_LEN:") => (boxes - 1) * 12 * rooms::lamps::SLOTS,
            Some("ENEMY_VERTICES:") => enemies,
            _ => 0,
        };
        if more > 0 {
            let (name, value) = line.split(';').next().unwrap().split_once(" = ").unwrap();
            let n = value.parse::<usize>().unwrap() + more;
            layout.push_str(&format!("{name} = {n};"));
        } else {
            layout.push_str(line);
        }
        layout.push('\n');
    }
    std::fs::write(out.join("layout.rs"), layout).unwrap();
    std::fs::write(out.join("end"), end.to_string()).unwrap();
}
