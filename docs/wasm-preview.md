# Development previews

## Preview recipes with Claude

[.mcp.json](../.mcp.json) starts a local MCP server in Claude Code. On your own computer it asks
once whether to trust the server. A cloud session connects by itself, but may ask for permission
before it runs a tool. Then ask for a change, such as "make the deck rustier, with fewer rivets". Claude tries
recipes and shows the pictures before it edits a source file.

| Tool | Returns |
|---|---|
| `list_recipes` | The kinds of recipe, or the documents of one kind with their paths, shapes and the names in them, a page at a time |
| `get_recipe` | One whole recipe, as text and as data, with the hash of its file |
| `describe_recipe` | [How a kind is written](#find-a-recipe-and-its-format): files, fields, limits, defaults and rules, with a small example of each operation. `name` asks for one of them |
| `check_recipes` | Whether [changes](#check-changes) to any recipes are right, together with what uses them: every mistake with its place, or the compiled sizes and what is used of the limits |
| `list_operators` | The material operators with their inputs, parameters and limits |
| `preview_material` | A lit picture of one tile, single channels on request, and the byte count. It shows the file of a material or a layer and lists its rows, with [changes](#small-changes) if given |
| `preview_weapon` | A shaded picture, the vertex count and the byte count, with [changes](#small-changes) if given. Several weapons or sides, or both sides of `before`, make one sheet. `highlight` shows where rows are |
| `list_parts` | The rows of a weapon by assembly, with path, operator, materials, centre and size. It can keep one assembly, one material or the rows that reach into a box |
| `preview_enemy` | A picture of an [enemy](../assets/enemies/README.md) at rest in one state, with the outlines of its body and sensor boxes, the vertex count and the compiled size, with [changes](#small-changes) if given, to its [meshes](../assets/meshes/README.md) too |
| `preview_mesh` | A picture of a mesh recipe from an angle, the front or above, with its vertices and compiled bytes, and with [changes](#small-changes) if given |
| `preview_plant` | Pictures of [plants](../assets/plants/README.md) of the island from the side, as the player sees them, of the crown, the foot or from above, at any height and in any wind, with [changes](#small-changes) if given. The size of the models too |
| `preview_map` | A picture of a map or one of its rooms, from above with names and marks or from inside, and the vertex count, with [changes](#small-changes) if given |
| `check_maps` | The maps' part of `check_recipes` as text: what each map uses of the limits, or the compiler's errors. For one map, its rooms, lights, routes and skipped details on request |
| `compare_builds` | What differs, by name, between everything that the working tree and a git revision [generate](development.md#compare-with-a-revision), or only `parts` of it |
| `view_level` | The real picture of the level [from any place](development.md#from-any-place), with its lamps, and with `revision` the picture of that one too, how many pixels differ, by how much and where. `count` adds how often each pixel is shaded, and `weapon` and `pose` choose the gun and [how it is held](#poses-of-the-gun) |
| `walk_level` | What happens on a walk through the level, with the times: rooms, lamps, doors, shots, the suit and enemies, and where the player ends up |
| `measure_cost` | What [changes](#small-changes) to any recipes cost in the page: its bytes before and after, and what is left of the budget |

The server needs Node and rustup but no `npm install`: the tools that build the page bring the
packages they need. The first preview builds the generators, and so does the first one after a change to the
Rust sources. Plants also need the recipe checker ([ADR-0108](adr/0108-one-recipe-checker.md)), a
small module that is built in the same way. An edited recipe or map needs no Wasm build. No tool
changes a source file.
The pictures show shape, colour and relief, not the game's exact shading: check that with
`view_level`. It needs a browser, through [Playwright](development.md#browser-checks), and so does
`preview_plant`, because leaves are nothing without the shaders that paint them. [ADR-0084](adr/0084-recipe-previews-over-mcp.md) has the reasons.

### Find a recipe and its format

`list_recipes`, `get_recipe` and `describe_recipe` read files and build nothing, so an answer is always
that of the files as they are now.

- A kind is a folder in `assets/`: `materials`, `weapons`, `enemies`, `meshes`, `plants`, `maps` or `sounds`.
- A path starts with the kind and leaves out `.json`: `meshes/crate`, `maps/rooms/cell`. Only a path
  that `list_recipes` gives can be read. A symbolic link is not in the list.
- A long list comes in pages. `after` takes the last path of the page before, which the reply gives.
- `get_recipe` never shortens a document. Its path and hash go unchanged into
  [`changes` and `baseHashes`](#small-changes).
- `describe_recipe` with a kind alone has the units, the rules and, if they are few, all fields. With
  `name` it has one file shape, part or operation, such as `stairs`, and what that refers to.

The descriptions come from the code that checks the recipes, in the form that
`tools/recipe-format.mjs` explains ([ADR-0113](adr/0113-recipe-formats-as-data.md)):

| Kind | Description | Limits and fields |
|---|---|---|
| Materials | `tools/describe-materials.mjs` | `tools/operators.mjs` |
| Sounds | `tools/describe-sounds.mjs` | `src/modules/audio/cues.js` |
| Weapons | `tools/describe-weapons.mjs` | `src/applications/game/weapon-fields.js`, `src/applications/game/weapon-rows.js`, `src/applications/game/attachments.js`, `tools/weapon-finishes.mjs` |
| Plants | `recipes/src/plants.rs` | The same file |
| Meshes, enemies, maps | `src/recipe_schema.rs` | `src/mesh_source.rs`, `src/maps.rs`, `src/graph.rs` |

To change a format:

1. Change the check and its table, then the words and the example next to the description.
2. For a kind in Rust, run `npm run schemas`. It writes `recipes/schemas/`, which the server reads.
3. Run `node --test test/recipe-format.test.mjs`, and `npm run test:rust -- recipe` for Rust.
   They compile every example, make each of its values wrong and expect the compiler to refuse it.

### Small changes

`check_recipes`, every preview, `list_parts`, `check_maps` and `measure_cost` take the same `changes`:
a list of `add`, `remove` and `replace` as in [JSON Patch](https://www.rfc-editor.org/rfc/rfc6902),
applied in order to a copy of the files on disk
([ADR-0115](adr/0115-one-patch-for-checks-and-previews.md)). This shows the gun with and without the
ribs on its display:

```json
{"weapon": "splitrail", "before": true,
 "changes": [{"op": "remove", "path": "/weapons/assemblies/assemblies/display/6"}]}
```

- A path starts with the document, as `list_recipes` gives it, and goes on with the field. Here that
  is `weapons/assemblies` and its field `assemblies`. `/maps/assemblies/start/objects/0` is in
  `assets/maps/assemblies/start.json`.
- `add` puts a value before a place in a list, or at its end with `-`. It also adds a whole document,
  where the kind has its files. `remove` takes one away too.
- A list may change several kinds. A preview uses what concerns it, such as the meshes of an enemy.
- Changes apply together or not at all. A path that does not exist is an error that names it, and no
  file changes.
- `baseHashes`, such as `{"meshes/crate": "<hash>"}`, refuses the changes if a file is no longer the
  one that `get_recipe` gave.
- `before` also shows the files on disk, from the same place, in the same pose and at the same scale,
  and the reply gives each count from both. What the files do not have is called new, with no picture
  before it.
- `list_parts` gives the paths of a weapon's rows, and `highlight` takes them, or a whole assembly's.
  They leave `/weapons` out, so put that in front for `check_recipes`.
- Removing a row moves the ones after it up, for the changes that follow and for `highlight`. With
  `before`, each side finds a highlighted path in its own files. The reply lists the rows it found.

Older forms still work, but not together with the ones above:

- The tools of one kind, but not `check_recipes` and `measure_cost`, take paths without it:
  `/assemblies/assemblies/display/6`. If all fit both forms, `/plants/plants/2` is the third plant,
  and `/plants/plants/plants/2` too.
- `source` has whole documents by such a short name, or the one recipe of `preview_mesh` and
  `preview_enemy`. `meshes` of `preview_enemy` and `rows` of `preview_material` are the same for
  those.

### Check changes

`check_recipes` runs the compilers that the build runs, on the same copy that the previews draw, and
draws nothing. It takes seconds and needs no build of the page. Without `changes` it checks the files.

- It checks what changed and what uses it: the maps with an enemy, whose shapes may use a mesh, or the
  weapon that plays a cue. Its reply says which compilers ran.
- Each mistake in `errors` has a `code`, the `path` of the field, the compiler's `message` and, if
  known, the `index` of the change behind it, what was `expected`, what is there (`actual`) and `via`,
  the places that lead to it. The path is written as in `changes`.
- A mistake in one kind does not hide those in another, unless that one needs what is wrong. The reply
  then says what it did not check, and why.
- A recipe with mistakes is an answer with `"valid": false`. Only a failure of the tool, or a wrong
  argument, is an error.
- `warnings` name changes that change nothing, documents that no catalog lists and fragments of materials
  that nothing uses. Only the header of such a fragment is checked, since its rows need arguments.
- The sizes are those of the compiled files. What they cost in the packed page only `measure_cost`
  says.
- `map` and `sections` add parts of a map's listing, as in `check_maps`.

`tools/check/` has a file for each compiler and `diagnose.mjs`, which turns messages into codes and
paths. `tools/recipe-tree.mjs` makes the copy.

### How the tools work

In pictures of weapons:

- The 30 on the screen is a fixed stand-in, placed as in `gun.frag`. The page draws the real image
  in a browser: `npm run shot -- --weapons` shows it.
- Places are in the weapon as it is drawn, after its warps. The Splitrail has none, so its places are
  those in the shared rows.
- A repeat or a mount is one row with all that it makes. `/rows/<n>` after a repeat's path is one row
  within it. The rows in a `mirror` are listed one by one. `mirrored` marks a row that is on both
  sides, with the place of the side it is written for.
- `compile()` in `tools/pack-weapons.mjs` gives the vertices of each expanded row, and `tools/weapon-parts.mjs`
  the recipe's row behind them.

In pictures of enemies:

- The map compiler checks the recipe in a copy of the sources and writes it as a compact record
  (`Species::record` in `src/maps.rs`). The preview Wasm builds and poses that with the
  game's code, so the picture cannot drift from the game.
- If only a map refuses the enemy, the picture still comes, with the map's error.
- `warning` shows the first pulse, when the lamp is brightest.
- The colours are flat, so a part's [`detail`](../assets/enemies/README.md#surface-detail) is checked but does
  not show. `view_level` shows it once it is saved.

In pictures of plants:

- `src/applications/game/plant.rs` grows the model and `island.vert` and `island.frag` draw it, on flat ground in full
  sun. In the forest most plants stand in shade.
- A test checks that a plant alone is the model that the island grows.
- Each plant of the island turns by an angle of its own and has its own tone, from dark to light
  green. The picture always shows the darkest tone and the same side.
- It shows the model for close by. From afar the game draws a flat picture of it: check that with
  `npm run shot -- --island`.

In pictures of maps:

- The records come from the map compiler and the page's own code expands them. A test finds every
  triangle of the level in the page's mesh.
- From above, faces seen from behind are left out, and the ceilings with them. `tools/map-picture.mjs`
  adds the tops of the walls, which the mesh lacks, and dark lines at steps.
- `inside` looks from the edge of the floor. From its centre, half the room is behind the eye.
- The slabs of doors and the lift, pickups and enemies are not in the records, so they do not show.

How `compare_builds` works. `tools/two-builds.mjs` builds and reads both sides:

- Each side is a git tree, built by its own `tools/build.mjs` in a new folder with a new `target/`. A
  shared one would mix the two, since the generated Rust includes files by absolute path.
- The working tree becomes a git tree through a copy of the index and an object folder of its own, so
  the repository stays as it is. Results are kept under the tree's hash, which a commit and a clean
  working tree share. The eight used last stay in `target/compare/`, about 40 MB each.
- `tools/read-content.mjs` reads all but the level and the weapons from the page's Wasm, without an
  export of its own. It runs in a process for each side, since each has its own values of
  `src/layout.rs`. The side's own `tools/drive.mjs` leads it to the island.
- Names come from the side's own recipes, so one that only changed its number is no difference. The
  order has a line of its own.
- What a side cannot give is listed as not compared, with the reason, and never as the same. That
  covers revisions without a recipe, an export or a value that the reader needs.
- An enemy's recipe is found through the map's sources, since the compiled level holds no names. One
  that only a test map places shows in that map's compiled files.
- For the music it compares a hash of each bar, so it says where a style differs, not by how much.
- Compiled files name others by their absolute path, which is taken out first.
- For the level it reads what a build already gives: the page's Wasm, `level.rs`, `rooms.rs`, the packed lights and the map's
  listing. So older revisions work too. Only solids and supports need an export, behind the
  development feature `level-data`.
- Triangles match by place, within 0.1 mm and in any order. Those left over are joined into pieces by
  their corners, and a piece that is there again elsewhere has moved.
- A new version of the packed lights needs a new reader there. The test fails until it has one.
- For the weapons it reads the recipes, the compiled bytes and the meshes from the page's Wasm. Each
  side computes the values that tests record with its own modules. A test that records another value
  needs it in `RECORDED` there.
- Rows are compared one by one, also those in a `mirror`. Before #292 they were arrays, so against
  such a revision only the meshes and the other fields are compared.
- The meshes are compared like the level's, so rows that the compiler packs in another way are no
  difference.

A place, for `view_level` and for `from` of `walk_level`:

- `{"room": "terminal/cargo", "turn": 1}` is where `preview_map` stands for `inside`, but half a metre
  in from that side. `walk_level` goes on to the first free floor, since a door frame may be there.
- `{"at": [0, 1330, 0], "heading": 90, "pitch": -19}` is the player's feet in map centimetres, with
  degrees clockwise from north (+Y) and up. `"at"` with a `"room"` counts from the middle of its floor and
  turns with it, as in the map's file.

How `view_level` works:

- `tools/view.mjs` draws, as for `npm run view`, but from a build in a folder of its own. Both sides
  are drawn in one browser, at the start of the game's clock and at the same places, also where a room
  has moved.
- A revision is drawn through the hooks of its own `tools/capture.mjs`, which belong to its page. One
  from before [ADR-0106](adr/0106-lamps-per-room.md) has no list of lamps to compare.
- The picture of the difference is black where nothing differs, and even a step of 1 of 255 shows.
- It gives no frame times, because software rendering says nothing about a phone. The
  [frame test](development.md#where-the-time-goes) does.

#### Poses of the gun

`{"places": [...], "weapon": "longrail", "pose": "switch", "revision": "main"}` compares the same moment of
a switch on both sides. Without `weapon` it is the first one, and without `pose` it is at rest.

| `pose` | What the player does |
|---|---|
| `rest` | Holds the weapon |
| `aim` | Looks through the raised scope. Only for a weapon that has one |
| `inspect` | Inspects the weapon |
| `charge` | Is halfway through charging High Power. Only for a weapon that has it |
| `switch` | Is halfway through the switch from the weapon before it in `assets/weapons/catalog.json`, and to the first from the last |

- With `weapon` or `pose`, the pictures also have what the page draws over the scene: the lens, the plasma
  and the crosshair.
- `holdGun()` in `tools/view.mjs` presses the page's own keys and moves its clock, so the gun gets there as
  in the game. The player does this at the start of the level, and nothing moves after it.
- The clock stops at the same moment for every pose, also where a revision charges or switches in another time.
- Nothing of it is in the page, so it also poses the gun of a revision from before it.

How `walk_level` works. This stands in front of the crawler, then steps aside:

```json
{"from": {"room": "terminal/cargo", "at": [250, -250, 0]}, "watch": ["enemies", "suit"],
 "actions": [{"wait": 1100}, {"walk": 1000, "way": "left"}, {"wait": 2000}]}
```

- It sends the same timestamped calls to the page's own Wasm as `src/applications/game/input.js`, one action after
  another, and draws a frame for each tick of the game. It decides no rule: exact times stay the job
  of `test/replay.test.mjs`.
- Times count from the first action, in ms, rounded down. A tick is 8.33 ms.
- It reads the state through the exports and the layout that the build wrote, not the one in `src/`:
  the build makes some of it longer.
- A lamp that flickers is one line. Too long a reply loses lines in the middle, and says how many.

How `measure_cost` works:

- It runs the real build and never estimates, because what a recipe costs depends on the rest of the
  page ([ADR-0025](adr/0025-asset-size.md)). The working tree is one build, and the changes on top
  of it another. For the size against a revision, use `compare_builds`.
- Costs do not add up, for the same reason. The first use of a feature can also cost more than the
  next one, which the packer and the generated code already know.
- A page over budget gives its size and says by how much. A refused recipe gives its error alone: the
  build removes the last page first, which would otherwise pass for the answer.
- `keptBuilds()` in `tools/two-builds.mjs` builds in one copy of the sources, `target/kept/page/copy`.
  It keeps its `target/`, so a build takes about half as long as in a new folder. Git writes only the
  files that differ from the build before. `walk_level` uses the same builds, and `view_level` has
  another copy for its page.
- Only one call at a time uses the copy, also with several servers. The others wait for its `lock`,
  which its owner touches every second. One that nobody touched for 30 seconds counts for nothing.
- What it built is kept under the hash of the git tree, the last eight, so the working tree is built
  once for many changes.

Other tools can import the parts: `tools/preview/` runs recipes, with a file for each kind,
`tools/compile-materials.mjs` turns rows into bytes, and `tools/picture.mjs` draws.

### Choose the tools of a server

`tools/mcp.mjs` is the game's server. Another application lists the modules it wants in an entry
point of its own in `tools/` ([ADR-0112](adr/0112-authoring-modules.md)):

```js
import {checks} from './mcp/checks.mjs';
import {materialRecipes, materials} from './mcp/materials.mjs';
import {meshRecipes, meshes} from './mcp/meshes.mjs';
import {discovery} from './mcp/recipes.mjs';
import {serve} from './mcp/server.mjs';

const kinds = [materialRecipes, meshRecipes];
serve(import.meta.url, [discovery(kinds), checks(kinds), materials, meshes], kinds);
```

- The entry point does nothing else, since the Worker of each call runs it again.
- `tools/mcp/` has the modules for any application, and `tools/mcp/game/` those of the
  game. The first may not import the second. `test/mcp-modules.test.mjs` lists what they import.
- A new tool goes into the module of its kind, with the fields that `tools/mcp/server.mjs`
  describes. `cargo` says whether it may start Cargo, and `guide` how the instructions name it.
- `discovery()` makes the tools that [find recipes](#find-a-recipe-and-its-format) for the kinds it gets, and
  no other kind shows. A preview's text points to `describe_recipe`, so give it the kind of each preview.
- `checks()` makes `check_recipes` for the kinds it gets, with the `compiler` that each names. They run in
  that order, so a kind comes behind those that it needs. `serve()` gives the kinds to every tool, so
  that `changes` may name them.
- `discovery()`, `list_operators` and the check of materials need only the imported files, the
  recipes and, for kinds in Rust, `recipes/schemas/`. A picture also needs this crate, its recipes
  and what `build.rs` runs.
- A build of the page uses none of this.

## The Wasm API

The preview API is an opt-in developer build of the production material VM and
weapon mesh generator. It is not imported by the game build. The JS bridge is a
Node/browser ES module and `previewCompiledWeapon` calls the same
`compileWeapons` authoring compiler used by Cargo and the shipping build.

### Build and run the offline sample

Use Node 22+, the pinned Rust toolchain from `rust-toolchain.toml`, and install
the locked JS dependencies:

```sh
npm ci
cargo build --locked --release --target wasm32-unknown-unknown --features preview-api
node tools/preview-sample.mjs target/wasm32-unknown-unknown/release/game.wasm preview-output
```

The sample compiles the checked-in weapon catalog with `tools/compile-weapons.mjs`,
previews mode zero (which includes repeated geometry), and runs a changed deck
material program. It writes deterministic RGBA material bytes, little-endian
seven-float vertex records, and `preview.json` counts under `preview-output/`.
The directory can be removed and regenerated from the same sources.

### ABI

All `usize` values and pointers are Wasm32 `u32` values. Inputs are copied into
one shared staging buffer before a generation call. Callers must copy outputs
before the next generation call because the material and mesh buffers are
reused. The JS bridge refreshes typed-array views after calls and copies output
before it stages the next input. Keep the staging bytes alive until the call
returns.

| Export | Meaning |
| --- | --- |
| `preview_stage_ptr() -> *mut u8` | Start of the input staging buffer |
| `preview_stage_capacity() -> usize` | Input capacity, 65,536 bytes |
| `preview_material(slot, length) -> i32` | Validate and generate a material program from the first `length` staged bytes |
| `preview_fault_instruction/operand() -> usize` | Where the last refused material program is wrong, both from 0; the operand counts the registers |
| `preview_material_width/height() -> usize` | Output side: the texture size chosen at `init()` (512 or 1024); 0 until `init()` or the first `preview_material()` |
| `preview_material_output_for(slot, channel) -> *const u8` | Channel 0 albedo RGBA; channel 1 normal X/Y, metalness, emission RGBA |
| `preview_omit_ptr() -> *mut usize` | Flat triples `(slot, start, end)` for omitted ranges |
| `preview_omit_capacity() -> usize` | Maximum omitted ranges (512) |
| `preview_weapon(slot, length, omit_count) -> i32` | Validate the staged weapon rows, generate one mode and return vertex count, or a negative status |
| `preview_weapon_output() -> *const f32` | Reused output, seven floats per vertex |
| `preview_weapon_stride() -> usize` | Vertex stride, 7 floats |
| `preview_enemy(length, state) -> i32` | Build and pose the enemy of a staged record, and return its parts or a negative status. States are in the order of `STATES` in `src/entity.rs` |
| `preview_enemy_rows() -> *const f32` | One row for each part, as `PTR_PARTS` has them |
| `preview_enemy_output() -> *const f32` | The vertices, as `PTR_PART_MESH` has them |
| `preview_enemy_stride() -> usize` | Their stride in floats |
| `preview_plant(length, seed) -> i32` | Grow the plant of 21 staged floats (`words` of `readPlants` in `tools/recipes.mjs`) as the one in place `seed` of the recipes, and return 0 or a negative status. The model is where `ptr(PTR_MODELS)` and the two after it say |
| `preview_mesh(length) -> i32` | Build the staged stream of a mesh (`src/modules/level/mesh.rs`) and return its vertex count, or a negative status |
| `preview_mesh_output() -> *const f32` | The page's vertex buffer |
| `preview_mesh_stride() -> usize` | Vertex stride, as for a map |
| `preview_map(length) -> i32` | Expand the staged structural records, 17 little-endian `i16` each as in `<id>.parts`, and return the vertex count, or a negative status. After the record of a mesh (kind 7) come the length of its stream, a `u16`, and the stream |
| `preview_map_output() -> *const f32` | The page's vertex buffer |
| `preview_map_stride() -> usize` | Vertex stride, 9 floats: position, normal, UV and material layer |

Each material instruction is an opcode, its registers (0–7, the destination
first) and then its own parameters. `tools/operators.mjs` lists them.

Material slots are 0–9. Weapon slots follow compiled catalog order; the adapter
passes compiler-produced omitted ranges so absent parts collapse in the same
way as production. A weapon's output vertex contains position XYZ, normal XYZ, and
material/motion ID. IDs and counts are exact; floating-point positions and
normals are generated by the same Rust routines as production.

Material calls return `0` on success. Negative statuses are `-1` malformed or
truncated input/length, `-2` unsupported opcode, `-3` invalid dimensions or
parameters, `-4` invalid material slot, and `-7` more than 256 instructions.
Weapon calls return a positive vertex count or `-1` invalid length, `-5`
malformed stream or slot, and `-6` too many omitted ranges. Enemy calls return a
positive number of parts or `-1` for a record of the wrong length, `-4` unknown state,
`-5` malformed record, and `-6` too many shapes. Mesh calls, and enemies with a mesh, return `-5` for a
malformed stream and `-8` for too many faces. Map calls return a
positive vertex count or `-1` invalid length, `-3` unknown kind of record, `-5` a malformed mesh or one whose faces
the record does not count, and `-8` more vertices than the page has room for. Rust checks
lengths, opcodes, operand bounds, stream structure, generator capacity, and
omitted range bounds. A rejected request does not poison later calls; the
staging and output scratch can be reused.

The JS module `tools/preview-wasm.mjs` exposes `createPreviewWasm(instance)` with
`previewMaterial(bytes, slot)`, `previewWeapon(bytes, slot, omitted)`, `previewEnemy(bytes, state)`, `previewMesh(stream)`,
`previewPlant(words, place, layout)` and `previewMap(records, meshes)`, where `meshes` maps the numbers in records of meshes to their streams.
Its errors carry the `status`, and for materials the `instruction` and `operand`.
`createPreviewApi(instance)` in `tools/preview-api.mjs` adds `previewCompiledWeapon(source, slot)`. The compiled helper resolves references,
quantizes, validates graph/vertex limits and packs the weapon rows through the
production JS compiler before upload.

## Shipping build check

Build the ordinary page without `preview-api`; preview exports and tools are
excluded unless the feature is explicitly enabled. To compare packed output
sizes against a saved baseline:

```sh
node tools/build.mjs --report /tmp/96k-base-UNIQUE.json
npm test
npm run compare-size -- /tmp/96k-base-UNIQUE.json --architecture
```

The shipping HTML should have zero packed growth from preview-only code. The
preview wasm is a separate development artifact and is not embedded in that
HTML.
