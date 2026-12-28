# Decisions

| ID | Decision | Status |
|---|---|---|
| [ADR-0001](0001-phones-are-a-target.md) | Phones are a target, not only desktop | Accepted; frame rate and resolution cap amended by ADR-0095 |
| [ADR-0002](0002-c-and-webgl2.md) | C compiled by clang, rendered with WebGL2 | Accepted, proposed language change in ADR-0011 |
| [ADR-0003](0003-self-reading-page.md) | The page reads its own bytes to unpack the payload | Accepted; the game's unpacker amended by ADR-0117 |
| [ADR-0004](0004-deterministic-generation.md) | Generation never uses JavaScript maths | Accepted |
| [ADR-0005](0005-metallic-roughness-shading.md) | Metallic-roughness shading and texture channels | Accepted, fill light superseded by ADR-0008 |
| [ADR-0006](0006-shadow-maps.md) | Real-time shadow maps for downward lights | Accepted, partly superseded by ADR-0007 |
| [ADR-0007](0007-shadow-maps-on-demand.md) | Draw shadow maps only when the scene changes | Accepted; its SIMD note is replaced by ADR-0054, which maps to draw by ADR-0106 |
| [ADR-0008](0008-baked-bounce-light.md) | Bounce light baked into an irradiance volume | Accepted |
| [ADR-0009](0009-panel-shuffle.md) | Shuffle wall and deck panels in the shader | Accepted; arranged walls and their floor added by ADR-0121 |
| [ADR-0010](0010-contact-map.md) | Contact darkening from a baked top-down map | Accepted; rebuilds amended by ADR-0068 |
| [ADR-0011](0011-rust-wasm.md) | Generate content with `no_std` Rust | Proposed |
| [ADR-0012](0012-bloom.md) | Bloom from a linear scene target | Accepted; reach of the glow amended by ADR-0104 |
| [ADR-0013](0013-texture-filtering.md) | Trilinear detail, 8x AF on the arrays, no mip bias | Accepted |
| [ADR-0014](0014-material-detail.md) | Reuse detail slopes at half frequency | Accepted |
| [ADR-0015](0015-pulse-rifle.md) | Aim the pulse rifle against the rendered mesh | Accepted |
| [ADR-0016](0016-compact-level-records.md) | Keep the seven crate placements procedural | Accepted |
| [ADR-0017](0017-splitrail.md) | Trace Splitrail bolts over time | Accepted |
| [ADR-0018](0018-mesh-recipes.md) | Share wall assemblies as validated mesh recipes | Superseded by ADR-0085 |
| [ADR-0019](0019-mesh-prefabs.md) | Expand flat mesh prefabs during world construction | Superseded by ADR-0085 |
| [ADR-0020](0020-room-sections.md) | Compile room sections to direct Rust calls | Superseded by ADR-0085 |
| [ADR-0021](0021-wall-relief.md) | Compose wall relief before generating normals | Superseded by ADR-0100 |
| [ADR-0022](0022-shared-profiles.md) | Share elliptical profiles between world and rifle meshes | Accepted |
| [ADR-0023](0023-weapon-recipes.md) | Sample weapon tracks and synthesize finite cues | Accepted |
| [ADR-0024](0024-extrusions.md) | Specialize profile extrusions and box bevels | Superseded by ADR-0085 |
| [ADR-0025](0025-asset-size.md) | Measure adjacent packed pages for recipe changes | Accepted |
| [ADR-0026](0026-audio.md) | Render a bounded score and lift cues in Wasm | Accepted; effects amended by ADR-0101, music by ADR-0105 |
| [ADR-0027](0027-nested-prefabs.md) | Resolve decorative prefab references on the host | Superseded by ADR-0085 |
| [ADR-0028](0028-assembly-parameters.md) | Resolve typed assembly parameters at build time | Superseded by ADR-0085 |
| [ADR-0029](0029-surface-details.md) | Place decorative clamps along local rails | Superseded by ADR-0085 |
| [ADR-0030](0030-connected-rooms.md) | Snap repeated modules to the service bay | Accepted |
| [ADR-0031](0031-weapon-table.md) | Define weapons as rows over one shared base mesh | Accepted |
| [ADR-0032](0032-freight-terminal.md) | Freight terminal past the cargo bay | Accepted, layout superseded by ADR-0050 |
| [ADR-0033](0033-compiled-weapons.md) | Compile the Splitrail catalog to WRC1 | Accepted; compiler in Node amended by ADR-0108, WRC1 replaced by ADR-0120 |
| [ADR-0034](0034-heavy-launcher.md) | Compose the heavy launcher from data and grade impacts | Impact grades superseded by ADR-0038 |
| [ADR-0035](0035-wasm-projectiles.md) | Simulate projectiles and classify impacts in Wasm | Muzzle input superseded by ADR-0038 |
| [ADR-0036](0036-runtime-map-size.md) | Choose the material map size at run time | Accepted |
| [ADR-0037](0037-z-up-movement.md) | Move the player in Z-up space over support surfaces | Accepted |
| [ADR-0038](0038-shot-damage.md) | Resolve damage, piercing and armor; launch bolts in Rust | Scope pose superseded by ADR-0040, commit time by ADR-0069 |
| [ADR-0039](0039-room-graph.md) | Compile rooms as a graph of openings and connectors | Accepted; budgets counted by ADR-0042, sources read by ADR-0043, records extended by ADR-0046 |
| [ADR-0040](0040-rust-scope.md) | Own the scope, zoom and aim sensitivity in Rust | Accepted; commit time superseded by ADR-0069 |
| [ADR-0041](0041-startup.md) | Offer 256² maps and report startup time | Accepted; one side per load amended by ADR-0044 |
| [ADR-0042](0042-structural-records.md) | Generate geometry and collision from structural records | Accepted |
| [ADR-0043](0043-map-sources.md) | Author maps as versioned JSON compiled on the host | Accepted; validated on foot by ADR-0048 |
| [ADR-0044](0044-progressive-maps.md) | Start at 256² and refine to the selected maps in a worker | Accepted; worker amended by ADR-0056, 2048² added by ADR-0066 |
| [ADR-0045](0045-system-size.md) | Estimate packed bytes by system | Accepted; amended for the game's page by ADR-0117 |
| [ADR-0046](0046-structural-operators.md) | Compose maps from structural operators and presets | Accepted |
| [ADR-0047](0047-decoration-themes.md) | Compose lights and details from themes and derive light coverage | Accepted |
| [ADR-0048](0048-map-validation.md) | Validate maps on foot at build time | Accepted |
| [ADR-0049](0049-analytic-weapon-reflections.md) | Reflect an analytic corridor in clean weapon shading | Superseded by ADR-0063 |
| [ADR-0050](0050-freight-terminal-map.md) | Build the freight terminal from a map recipe | Accepted |
| [ADR-0051](0051-weapon-pbr-finishes.md) | Separate weapon finishes with metallic-roughness shading | Accepted; one tone for each finish amended by ADR-0110 |
| [ADR-0052](0052-material-interpreter-loops.md) | Run each material instruction in its own loop | Accepted |
| [ADR-0053](0053-smoothed-weapon-normals.md) | Smooth weapon normals by role and chamfer tube rims | Accepted |
| [ADR-0054](0054-wasm-simd-materials.md) | Keep the scalar page while Wasm SIMD is measured on phones | Accepted; shipping SIMD is a proposal |
| [ADR-0055](0055-cubic-magnification.md) | Magnify the material maps with a cubic B-spline up close | Accepted; amended by ADR-0096 |
| [ADR-0056](0056-material-worker.md) | Generate one material layer at a time in the worker | Accepted |
| [ADR-0057](0057-recessed-scope-glass.md) | Recess the scope glass in bored rims and shade it as coated glass | Accepted |
| [ADR-0058](0058-gpu-material-prototype.md) | Keep Rust material generation while GPU generation is measured on phones | Accepted for the prototype; GPU generation in the page is a proposal |
| [ADR-0059](0059-weapon-screen.md) | Shade the weapon's display as a lit screen and carve detail in the shader | Accepted; real-phone cost is open |
| [ADR-0060](0060-room-lit-weapon.md) | Light the weapon from the room's panels | Superseded in part by ADR-0063 |
| [ADR-0061](0061-live-bounce-light.md) | Bake bounce light per panel and follow live power | Accepted |
| [ADR-0062](0062-context-mixing-prototype.md) | Keep deflate until 90% of the budget, then switch to a context-mixing unpacker | Accepted; the switch made by ADR-0117 |
| [ADR-0063](0063-weapon-in-the-room-pass.md) | Draw the weapon in the room's pass with the room's lighting | Accepted; real-phone cost is open |
| [ADR-0064](0064-one-light-table.md) | Light every room from one table of authored lights | Accepted; slots, limit per room and size of the shadow maps replaced by ADR-0106 |
| [ADR-0065](0065-glsl-minifier.md) | Minify shaders with our own parser, without touching the arithmetic | Accepted; not checked on a real phone |
| [ADR-0066](0066-compressed-maps.md) | Offer 2048² maps as ETC2 or BC blocks | Accepted; real phones and GPUs are open |
| [ADR-0067](0067-weapon-data-on-the-host.md) | Author weapon finishes as recipes and check recipes only on the host | Accepted; not checked on a real phone |
| [ADR-0068](0068-partial-contact-bake.md) | Bake the contact map only where footprints change | Accepted; not measured on a real phone |
| [ADR-0069](0069-shots-leave-at-the-press.md) | Fire a shot from the aim at its timestamp and time cooldowns from it | Accepted; not checked on a real phone |
| [ADR-0070](0070-ray-groups.md) | Skip groups of triangles a ray cannot hit, and test sight against collision | Accepted; not measured on a real phone |
| [ADR-0071](0071-smaller-wasm.md) | Flatten the Wasm before optimising it and shorten its export names | Accepted; not checked on a real phone |
| [ADR-0072](0072-entity-table.md) | Keep crates, lamps, doors and pickups in one entity table | Accepted; not checked on a real phone |
| [ADR-0073](0073-sharp-metal-finish.md) | Work out the metal finish per pixel in the shader | Accepted for the prototype; amended by ADR-0096 |
| [ADR-0074](0074-shared-constants.md) | Share constants between Rust, JS and GLSL through `src/layout.rs` | Accepted |
| [ADR-0075](0075-split-page-module.md) | Split the page's main module into loop, renderer and effects | Accepted |
| [ADR-0076](0076-fill-walls-by-room-size.md) | Fill walls and ceilings by the room's size | Accepted |
| [ADR-0077](0077-game-clock.md) | Run the game on one pausable clock with fixed ticks | Accepted; not checked on a real phone |
| [ADR-0078](0078-level-map-file.md) | Author the level as one map file, moved over in steps | Accepted; the rest of the steps are in ADR-0085 |
| [ADR-0079](0079-fixture-parts.md) | Give map fixtures round pipes, light strips and bevels | Accepted |
| [ADR-0080](0080-theme-inheritance.md) | Let themes extend a base and name their colours | Accepted |
| [ADR-0081](0081-dress-the-terminal.md) | Dress every terminal room in the starting room's style | Accepted; not measured on a real phone; stairs and ramps added by ADR-0107 |
| [ADR-0082](0082-vaulted-rooms.md) | Let a room template be a vault | Accepted; not measured on a real phone |
| [ADR-0083](0083-lights-as-recipes.md) | Author every light as a recipe and pack each level's lights | Accepted; not measured on a real phone |
| [ADR-0084](0084-recipe-previews-over-mcp.md) | Let Claude preview recipes through a local MCP server | Accepted; its tools amended by ADR-0112, modules, ADR-0113, formats, and ADR-0115, changes |
| [ADR-0085](0085-level-from-map-recipes.md) | Build the whole level from map recipes | Accepted; not measured on a real phone |
| [ADR-0086](0086-sharp-rivets-and-seams.md) | Draw the dark steel's seams and rivets per pixel | Accepted for the prototype; amended by ADR-0096 |
| [ADR-0087](0087-one-asset-graph.md) | Grow the recipes into one asset graph | Proposed; step 3 done by ADR-0100, step 5 by ADR-0097 and ADR-0099, step 6 by ADR-0116, weapons join it in ADR-0098, materials leave Node by ADR-0108 |
| [ADR-0088](0088-material-rows.md) | Write materials as named JSON rows | Accepted; `relief` replaced by ADR-0100, compiler in Node amended by ADR-0108 |
| [ADR-0089](0089-diegetic-health.md) | Show health on the gun and restart in place at 0 HP | Accepted for the prototype; not checked on a real phone |
| [ADR-0090](0090-simulated-enemies.md) | Simulate enemies as rigid bodies and draw them as moving parts | Accepted for the prototype, recipes amended by ADR-0097; not checked on a real phone |
| [ADR-0091](0091-depth-first.md) | Lay down depth before shading | Accepted for the prototype; confirmed on a phone by ADR-0096 |
| [ADR-0092](0092-scatter-runs.md) | Store a scatter as a run once that saves bytes | Accepted; no level uses it yet |
| [ADR-0093](0093-walkers.md) | Walk on legs that are only drawn | Accepted for the prototype; not checked on a real phone |
| [ADR-0094](0094-recipe-fitting.md) | Fit recipes to a target as an aid, not an author | Accepted |
| [ADR-0095](0095-frame-rate-target.md) | Aim for 60 fps on a phone | Accepted; not met yet |
| [ADR-0096](0096-phone-costs.md) | Keep depth first, and hold the metal finish where it is | Accepted |
| [ADR-0097](0097-enemy-shapes-as-rows.md) | Describe an enemy's shapes, poses and driving in its recipe | Accepted; not checked on a real phone |
| [ADR-0098](0098-one-mesh-builder.md) | Build weapons and enemies with one mesh builder | Named weapon rows accepted; the shared builder rejected by ADR-0119 |
| [ADR-0099](0099-sculpted-meshes.md) | Sculpt meshes from face edits, and ship none yet | Format accepted; no mesh in the page, not checked on a real phone. ADR-0116 brings meshes to maps |
| [ADR-0100](0100-wall-relief-from-rows.md) | Build the wall relief from ordinary rows | Accepted; not checked on a real phone |
| [ADR-0101](0101-struck-sounds.md) | Make struck sounds from decaying tones at 32 kHz | Accepted; not timed on a phone |
| [ADR-0102](0102-places-behind-airlocks.md) | Swap places behind the doors of an airlock | Accepted; not timed on a phone |
| [ADR-0103](0103-trees-near-and-far.md) | Draw trees as models nearby and as pictures from afar | Accepted; not timed on a phone |
| [ADR-0104](0104-wide-bloom.md) | Spread the bloom through mips | Accepted; not timed on a phone |
| [ADR-0105](0105-music-from-styles.md) | Write the music from styles, a bar at a time | Accepted; not timed on a phone |
| [ADR-0106](0106-lamps-per-room.md) | Give each room its own list of lamps | Accepted; not timed on a phone; the room's floor added by ADR-0121 |
| [ADR-0107](0107-themes-on-slopes.md) | Let themes dress stairs and ramps | Accepted; not timed on a phone |
| [ADR-0108](0108-one-recipe-checker.md) | Check every recipe in host Rust | Accepted; plants done, the other kinds still in Node |
| [ADR-0109](0109-core-boundary.md) | Keep a core that never names the game | Accepted; amended by ADR-0111, optional modules |
| [ADR-0110](0110-worn-weapons.md) | Wear the weapons with the room's detail map | Accepted; not timed on a phone |
| [ADR-0111](0111-optional-modules.md) | Put what a page can leave out in optional modules | Accepted; amended by ADR-0114, modules by concern |
| [ADR-0112](0112-authoring-modules.md) | Choose the recipe server's tools by module | Accepted; pictures still need the game's crate, checks added by ADR-0115 |
| [ADR-0113](0113-recipe-formats-as-data.md) | Describe each recipe format from its compiler's tables | Accepted; music has none yet |
| [ADR-0114](0114-modules-by-concern.md) | Split the level module by concern and give each page a folder | Accepted; amends ADR-0111 |
| [ADR-0115](0115-one-patch-for-checks-and-previews.md) | Give one list of changes to every check and preview | Accepted |
| [ADR-0116](0116-meshes-in-maps.md) | Draw meshes in maps and let boxes block for them | Accepted; no mesh in the page, not checked on a real phone |
| [ADR-0117](0117-ship-the-packer.md) | Ship the game with the context-mixing unpacker | Accepted; not timed on a phone |
| [ADR-0118](0118-fixture-templates.md) | Share fixtures through templates with whole-number parameters | Accepted |
| [ADR-0119](0119-two-mesh-builders.md) | Keep a mesh builder each for weapons and enemies | Accepted; WRC1 replaced by ADR-0120 |
| [ADR-0120](0120-flat-weapon-rows.md) | Pack each weapon shape as one flat row | Accepted; not checked on a real phone |
| [ADR-0121](0121-floor-per-room.md) | Measure wall panels and wear from the floor of their room | Accepted; not checked on a real phone |

## Rules

Write an ADR only for a big architectural decision that is hard to reverse. Rule of thumb: would
someone new to the code ask in six months, "Why did they build it like this?"

| Write one for | For example |
|---|---|
| A core technology | The language, WebGL2, the packer |
| A structure or design pattern | Which layer owns a rule, a recipe format |
| A concern across the whole system | Determinism, the clock, caching, error handling |
| A significant trade-off | Page size or frame rate against looks |
| A deviation from a rule of this repository | A map that needs its own code |

| Skip it for | For example |
|---|---|
| A choice that is easy to reverse | Names, folders, small updates, an option of a development tool |
| A standard implementation detail | A bug fix, a visual tweak, content or a rule within an existing pattern |
| An obvious default | The tool the repository already uses, without a real alternative |

The reasons for what you skip go in the docs of the thing they explain, or in the PR.

- Add a new file `NNNN-short-name.md` for each decision and a row here.
- Never edit an existing ADR, except to repair a link. To amend or supersede one, write a new ADR
  that names it, and change only the old one's status in the list above.
- A new ADR has at most 300 words: the decision and what follows from it. Details and
  measurements go in the issue or the PR.
