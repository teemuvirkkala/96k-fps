// The minimal and the walkable page (#361, #380) have no level: with the feature `bare` this
// script builds without the map compiler, so those pages do not need its files either.
#[cfg(not(feature = "bare"))]
mod rooms;
#[cfg(not(feature = "bare"))]
#[path = "src/build_cache.rs"]
mod build_cache;

/// Write the shared values of src/layout.rs that a page may use: the core's, and those
/// of the `owners`. A line there names the owner of what follows it (ADR-0111).
/// tools/layout.mjs refuses a page whose values are not all there.
fn layout(owners: &[&str], out: &std::path::Path, edit: impl Fn(String) -> String) {
    println!("cargo:rerun-if-changed=src/layout.rs");
    let mut wanted = true;
    let text = std::fs::read_to_string("src/layout.rs").unwrap();
    let text = text.split_inclusive('\n').filter(|line| {
        if let Some(owner) = line.trim_end().strip_prefix("// The ").and_then(|line| line.strip_suffix("'s.")) {
            wanted = owners.contains(&owner);
        }
        wanted
    });
    std::fs::write(out.join("layout.rs"), edit(text.collect())).unwrap();
}

/// Check the recipes in `assets/<kind>` of `root` and write what they compile to (ADR-0108).
#[cfg(not(feature = "bare"))]
fn recipes(root: &std::path::Path, kind: &str, out: &std::path::Path) {
    let dir = root.join("assets").join(kind);
    println!("cargo:rerun-if-changed={}", dir.display());
    let mut documents: Vec<_> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| path.extension().is_some_and(|x| x == "json"))
        .map(|path| {
            let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
            (path.file_stem().unwrap().to_string_lossy().into_owned(), text)
        })
        .collect();
    documents.sort();
    let files = rooms::recipes::check(kind, &documents).unwrap_or_else(|errors| {
        let lines: Vec<_> = errors.iter().map(|e| e.to_string()).collect();
        panic!("{kind} sources:\n{}", lines.join("\n"))
    });
    for (name, bytes) in files {
        std::fs::write(out.join(name), bytes).unwrap();
    }
}

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    #[cfg(feature = "bare")]
    {
        // Of what the walkable and the interior page take, lighting alone has shared values,
        // and the interior has some of its own.
        let chosen = |page: &str| {
            println!("cargo:rerun-if-env-changed={page}");
            std::env::var(page).as_deref() == Ok("1")
        };
        let owners: &[&str] = if chosen("INTERIOR") {
            &["lighting module", "interior page"]
        } else if chosen("WALKABLE") {
            &["lighting module"]
        } else {
            &[]
        };
        layout(owners, &out, |text| text);
    }
    #[cfg(not(feature = "bare"))]
    level(&out);
}

/// What a page with a level needs: the game, and the core page with CORE=1.
#[cfg(not(feature = "bare"))]
fn level(out: &std::path::Path) {
    println!("cargo:rerun-if-changed=rooms.rs");
    for file in [
        "graph",
        "maps",
        "mesh_source",
        "music_source",
        "modules/level/mesh",
        "modules/environment/scatter",
        "modules/environment/structure",
        "entity",
        "modules/lighting/lights",
        "modules/lighting/light_pack",
        "modules/environment/part_pack",
        "lamps",
        "modules/collision/limits",
        "validate",
        "live",
    ] {
        println!("cargo:rerun-if-changed=src/{file}.rs");
    }
    // CORE=1 builds the core page, which has a level and nothing of the game (#339,
    // #361). No weapon, cue, plant, enemy, mesh or music is read for it, and its map has
    // a folder of its own.
    println!("cargo:rerun-if-env-changed=CORE");
    let core = std::env::var("CORE").as_deref() == Ok("1");
    let game = [
        "assets/enemies",
        "assets/meshes",
        "assets/music",
        "assets/sounds",
        "assets/weapons",
        "tools/compile-weapons.mjs",
        "tools/compile-cues.mjs",
        "tools/pack-weapons.mjs",
        "src/applications/game/weapon-catalog.js",
        "src/applications/game/weapon-source.js",
        "src/applications/game/weapon-data.js",
        "src/applications/game/sound-cues.js",
        "src/modules/audio/cues.js",
        "src/applications/game/attachments.js",
        "src/applications/game/splitrail.js",
        "src/applications/game/weapon-fields.js",
        "src/applications/game/weapon-rows.js",
        "src/applications/game/weapons.js",
    ];
    for input in if core { &[][..] } else { &game } {
        println!("cargo:rerun-if-changed={input}");
    }
    for input in [
        "assets/materials",
        "tools/compile-materials.mjs",
        "tools/operators.mjs",
    ] {
        println!("cargo:rerun-if-changed={input}");
    }
    println!("cargo:rerun-if-changed=recipes/src");
    // RECIPES_DIR names a folder with a copy of assets/, src/ and tools/, to compile every
    // recipe from there: check_recipes and the previews try changes in one (#365).
    println!("cargo:rerun-if-env-changed=RECIPES_DIR");
    let root = std::env::var_os("RECIPES_DIR").map(std::path::PathBuf::from).unwrap_or_default();
    if !core {
        recipes(&root, "plants", out);
    }
    for (tool, what) in [("tools/compile-materials.mjs", "material"), ("tools/compile-weapons.mjs", "weapon"), ("tools/compile-cues.mjs", "sound")] {
        if core && what != "material" {
            continue;
        }
        let status = std::process::Command::new("node")
            .arg(root.join(tool))
            .arg(out)
            .status()
            .expect("Node is required to compile the materials, weapons and sounds");
        assert!(status.success(), "{what} compilation failed");
    }
    // Compile every map of the page's folder (#153) to room graphs (#150) on every
    // build. Their budgets are counted by expanding the lowered parts with
    // src/modules/environment/structure.rs, so a map that overflows the runtime's buffers fails
    // here (#151). Errors name the source file and field. The records are not
    // part of the page until a map selects them. Themes (#154) add details,
    // lights and their coverage, written as <id>.decor.
    let fail = |errors: Vec<rooms::graph::Diagnostic>| -> ! {
        let lines: Vec<_> = errors.iter().map(|e| e.to_string()).collect();
        panic!("map sources:\n{}", lines.join("\n"))
    };
    let home = if core { "assets/core-page/maps" } else { "assets/maps" };
    if !core {
        let styles = rooms::maps::styles(&root.join(home), home).unwrap_or_else(|errors| {
            let lines: Vec<_> = errors.iter().map(|e| e.to_string()).collect();
            panic!("music sources:\n{}", lines.join("\n"))
        });
        std::fs::write(out.join("styles.rs"), styles).unwrap();
    }
    // Each map is then walked on foot with the player's limits and the
    // weapon modes' piercing (#155): unreachable rooms, leaks, obstructions,
    // gates and declared routes fail the build with their source fields.
    // MAPS_DIR names another folder to read, for sources that are not saved
    // (#262). Errors still name the page's own. The cache's keys cover only the
    // files in that, so such a run neither reads nor fills it.
    println!("cargo:rerun-if-env-changed=MAPS_DIR");
    let draft = std::env::var_os("MAPS_DIR").map(std::path::PathBuf::from);
    let dir = draft.clone().unwrap_or_else(|| home.into());
    println!("cargo:rerun-if-changed={}", dir.display());
    // A draft gets every mistake as data too: the path and the message, each before a 0.
    let note = |errors: &[rooms::graph::Diagnostic]| {
        if let Some(draft) = &draft {
            let text: String = errors.iter().map(|e| format!("{}\0{}\0", e.path, e.message)).collect();
            std::fs::write(draft.join("mistakes"), text).unwrap();
        }
    };
    let refuse = |errors: Vec<rooms::graph::Diagnostic>| -> ! {
        note(&errors);
        fail(errors)
    };
    let mut catalog = rooms::maps::load(&dir, home).unwrap_or_else(|e| refuse(e));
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
    let weapons = if core { vec![] } else { std::fs::read(out.join("weapons.txt")).unwrap() };
    catalog.weapons = rooms::maps::weapon_table(std::str::from_utf8(&weapons).unwrap());
    let cache = build_cache::MapCache::new(out, &weapons, home.as_ref());
    let bench = std::env::var("MAP_BENCH").as_deref() == Ok("1");
    // The map the page plays (#234). BREACH=1 builds the small test map with a
    // reinforced door instead, WALKER=1 the level with a walker (#215) and CORE=1
    // the core page's empty room (#339), the only map in its folder.
    println!("cargo:rerun-if-env-changed=BREACH");
    println!("cargo:rerun-if-env-changed=WALKER");
    let chosen = [("BREACH", "breach"), ("WALKER", "walker"), ("CORE", "core")].into_iter().find(|(name, _)| std::env::var(name).as_deref() == Ok("1")).map_or("level", |(_, map)| map);
    let (mut level, mut refused) = (None, vec![]);
    for source in &catalog.maps {
        let started = std::time::Instant::now();
        let name = &source.map.id;
        let key = cache.key(&source.file, &source.bases);
        if draft.is_none() && cache.restore(name, &key, out) {
            // The runtime generator needs the level's lowered parts even
            // when its successful validation and outputs come from cache.
            if name == chosen {
                level = Some(catalog.resolve(source).unwrap_or_else(|e| fail(e)));
            }
            if bench { eprintln!("map {name}: cache hit, {} ms", started.elapsed().as_millis()); }
            continue;
        }
        let map = match catalog.compile(source) {
            Ok(map) => map,
            // The maps after this one may have mistakes of their own.
            Err(e) if draft.is_some() => {
                refused.push(e);
                continue;
            }
            Err(e) => fail(e),
        };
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
        let records: Vec<i16> = map.parts.iter().flat_map(|p| p.words()).collect();
        std::fs::write(out.join(format!("{name}.parts")), bytes(records)).unwrap();
        let (parts, runs) = rooms::maps::pack(&map.parts, &map.scatters);
        std::fs::write(out.join(format!("{name}.records")), format!("(&{parts:?}, &{runs:?})")).unwrap();
        if draft.is_none() { cache.save(name, &key, out); }
        if bench { eprintln!("map {name}: compiled, {} ms", started.elapsed().as_millis()); }
    }
    if !refused.is_empty() {
        note(&refused.concat());
        fail(refused.swap_remove(0));
    }
    let includes: Vec<_> = catalog.maps.iter().map(|m| format!("include!({:?})", out.join(format!("{}.records", m.map.id)))).collect();
    std::fs::write(
        out.join("map_parts.rs"),
        format!("pub const MAPS: [(&[Part], &[Run]); {}] = [{}];\n", includes.len(), includes.join(", ")),
    )
    .unwrap();
    let level = level.unwrap_or_else(|| {
        refuse(vec![rooms::graph::Diagnostic { path: format!("{home}/catalog.json: maps"), message: format!("lists no `{chosen}` map") }])
    });
    let rooms::Generated { level: mut constants, source, lights, end, enemies, mut live, meshes, kinds } = rooms::generate(&level);
    // Leave out the materials that the page cannot draw (#392). The core page's code names no
    // layer but those that its level names. The game's does (pickups, the airlock's lamps), and
    // tools can load other maps and materials, so there a layer without a record stays.
    let tool = std::env::vars_os().any(|(name, _)| name.to_string_lossy().starts_with("CARGO_FEATURE_")) || !std::env::var("TARGET").unwrap().starts_with("wasm32");
    if !core || tool {
        live.keep_all("not certain: code can name it while the page runs");
    }
    let sizes: Vec<usize> = std::fs::read_to_string(out.join("materials.txt")).unwrap().lines().map(|n| n.parse().unwrap()).collect();
    let programs = std::fs::read(out.join("materials.bin")).unwrap();
    std::fs::write(out.join("materials.bin"), live.programs(&programs, &sizes)).unwrap();
    let maps: Vec<_> = catalog.maps.iter().map(|m| &m.map.id[..]).collect();
    let on_map = |s: &rooms::maps::Species| level.objects.iter().any(|o| o.enemy.is_some_and(|e| e == s.recipe) && o.gait == s.gait && o.look == s.look);
    let species: Vec<_> = catalog.enemies.iter().map(|s| (&s.id[..], on_map(s))).collect();
    let sculpted: Vec<_> = catalog.meshes.iter().map(|m| (&m.id[..], meshes.0.contains(&m.stream))).collect();
    std::fs::write(out.join("live.json"), live.report(&level, &maps, &species, &sculpted, kinds, meshes.1)).unwrap();
    // Each level's lights, packed (#227). The page has one level so far.
    let stream = out.join("level.lights");
    std::fs::write(&stream, lights).unwrap();
    constants.push_str(&format!("pub(super) const LEVELS: [&[u8]; 1] = [include_bytes!({stream:?})];\n"));
    std::fs::write(out.join("level.rs"), constants).unwrap();
    if core {
        layout(&["materials module", "lighting module", "level module"], out, |text| text);
    } else {
        std::fs::write(out.join("rooms.rs"), source).unwrap();
        // PART_VERTICES starts at 0. Only enemies have moving parts so far.
        layout(&["materials module", "lighting module", "level module", "audio module", "game"], out, |text| text.replace("PART_VERTICES: usize = 0;", &format!("PART_VERTICES: usize = {enemies};")));
    }
    std::fs::write(out.join("end"), end.to_string()).unwrap();
}
