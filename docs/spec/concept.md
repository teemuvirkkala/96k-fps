# 96 KB procedural game in WebAssembly

**Status:** 🚧 In progress: Phase 0 prototype (one generated, lit sci-fi corridor)
**Started:** 2026-12-17

> The live concept document: change it here. Decisions are in [`docs/adr/`](../adr/README.md).

## Summary

A complete 3D game delivered as a single web page of at most 96 KiB (98,304 bytes), in the
spirit of [.kkrieger](https://en.wikipedia.org/wiki/.kkrieger) (.theprodukkt, Breakpoint
2004, 97,280 bytes). Nearly all content is generated when the game loads: textures, meshes,
levels, sound and music. The engine and generators run in WebAssembly. The browser supplies
the GPU (WebGL2 or WebGPU), audio, input, fonts and decompression.

The question behind the idea: how much game fits in 96 KB today, compared to .kkrieger's
single short level?

## What .kkrieger did

- **Content as recipes, not data.** Textures, meshes and animations were stored as operator
  graphs (noise → blur → colourise → normal map…) built in Farbrausch's own editor,
  *werkkzeug3*. The exe stored the graphs and the code for each operator, and ran them at start.
- **Music as notes plus a synthesizer.** The *V2* softsynth played sequence data, so minutes of
  music cost a few KB.
- **An executable packer.** *kkrunchy* compressed the exe with context-mixing and an x86-aware
  filter, far better than zip.
- **Costs.** Long generation time at start and a lot of RAM (hundreds of MB, a lot in 2004).
  The game was one level that takes a few minutes to play.

## How the browser changes the budget

### Gains

| Gain | Why it saves bytes |
|---|---|
| WebGL2 or WebGPU | No driver or windowing code. Shaders are text and compress well. |
| GPU-side generation | Noise, textures and even signed-distance-field geometry can be generated in shaders: a few hundred bytes of shader replaces KB of CPU code, and generation takes seconds instead of a minute. |
| Web Audio | Play reusable mono rifle buffers synthesized in Wasm after a gesture. See [ADR-0023](../adr/0023-weapon-recipes.md). |
| Canvas 2D text | Fonts and text layout for menus and the HUD at no cost. Glyphs and emoji can also be stamped into textures (fonts differ between operating systems, so results vary). |
| `DecompressionStream` | Built-in deflate in every major browser: it costs a few dozen bytes to use. The small pages are packed with it, and the game's own unpacker. |
| Wasm floats are IEEE 754 | Generation gives the same result on every machine, as long as the generators do not call `Math.sin` and the like from JavaScript (whose precision differs between engines). Write those functions in wasm. |

### Costs

- **The loader.** HTML plus JavaScript glue for WebGL/WebGPU, input and audio: roughly 2–4 KB
  compressed. WebGPU needs more set-up code than WebGL2.
- **Deflate is weaker than kkrunchy.** A custom context-mixing unpacker (as
  [Roadroller](https://github.com/lifthrasiir/roadroller) does for JavaScript) costs about 1–2 KB
  of JavaScript and saves roughly 10–20% of the payload. That pays for itself once the payload is
  over about 20 KB, so at 96 KB it is worth it. The game's page uses its own since
  [ADR-0117](../adr/0117-ship-the-packer.md) and takes longer to start for it.
- **Toolchains add bloat.** Emscripten's runtime and Rust's standard library are too heavy.
  Use `no_std` Rust, then `wasm-opt` ([ADR-0071](../adr/0071-smaller-wasm.md)). Prefer small
  shared functions to inlining and keep data in tables, because that compresses better.

## Rough budget

Estimates to check with a prototype, all sizes after compression:

| Part | KB |
|---|---|
| Loader: HTML, JS glue, unpacker | 3–5 |
| Engine core: math, scene, collision, physics, entities | 15–20 |
| Texture generator, about 40 operators | 6–10 |
| Mesh generator: primitives, extrude, bevel, subdivide, deform | 8–12 |
| Shaders: lighting, shadows, post-processing, generation | 5–8 |
| Synthesizer and sequencer | 5–8 |
| Game: player, weapons, AI, HUD, menus | 10–15 |
| **Content data:** operator graphs, levels, music, text | **25–35** |
| **Total** | **≈ 96** |

Run `npm run system-size` to compare the current page with these ranges in KiB
([ADR-0045](../adr/0045-system-size.md)). Only the total of 98,304 bytes is a hard limit.

The engine takes about two thirds; content takes the rest. With a compact graph format
(4–10 bytes per operator), 30 KB of content is roughly:

- 100+ materials at 150–300 bytes each
- 100+ meshes at 100–300 bytes each
- 10–15 enemy types assembled from shared parts and animations
- 3–5 music tracks at 1–3 KB each
- 20–40 hand-built rooms at 300–1,000 bytes each, **or** levels generated from a seed at almost no cost

## The core page

A second, small page shows what the game stands on: one plain room with four lamps, which you walk
around with keys or touch. It has the loader, movement and collision, geometry, lamps and baked
light, the materials with their encoder, and the renderer with the room, shadow and post shaders.
Weapons, enemies, music, the island, menus and every rule of the game are left out of its Rust, JS
and GLSL. It makes no sound, because nothing in the room does.

It is there to measure. It shows what a level to walk in costs alone, and has a budget of its own in
`tools/budget.mjs`, apart from the game's, so growth of that part shows even when the game shrinks
([page size](../size.md#the-core-page)). Another game could start from it.

`CORE=1` builds it into `dist/core/`, published beside the game at `core/`. It has a
crate root of its own, `src/applications/core/page.rs`, `src/applications/core/page.js`, and its map in `assets/core-page/`. The first two use `src/core/` and
[the modules](#the-boundary) level, shadows, post and input, and nothing of the game. The root is an `[[example]]` in
`Cargo.toml`, because a package has one library.

### The walkable page

One enclosed room to walk around, without a level: a doorway, a pillar, crates, and stairs up to a
platform. It walks, slides along walls, climbs and listens to keys, mouse and touch with the same code
as the game. An application that wants to walk and brings its own look can start from it. It has one
material and two lamps without shadows, drawn in one pass straight to the canvas. Shadow maps, post,
doors, sound and everything of a level or the game are left out.

`WALKABLE=1` builds it from `src/applications/walkable/` into `dist/walkable/`, published at `walkable/`:

- `scene.rs` has the room as structural records, and where the player starts
- `page.rs` is its crate root: it builds the records into triangles and collision, and moves the player
- `page.js` binds the keys and draws the frame
- `walkable.vert` and `walkable.frag` are its shaders, with the material in the second

### The minimal page

A smaller page draws one box in a flat colour, seen by a fixed camera. It takes in no module, so it is
the smallest page that the core can make, and an application that wants another kind of world can
start from it. `MINIMAL=1` builds it from `src/applications/minimal/` into `dist/minimal/`, published at `minimal/`:

- `scene.rs` says which box and where the camera is
- `page.rs` is its crate root, with the storage for the box's triangles
- `page.js` starts it and draws its only pass, when it opens and when the screen changes its shape
- `flat.vert` and `flat.frag` are its shaders

### The interior page

A furnished room drawn as true to life as a phone can draw it, for looking at rather than for playing.
It began as the walkable page and walks the same way. The room is 4 by 5 metres and 2.6 metres tall, with
white walls, a wooden floor, a window of 2 by 1.8 metres half a metre above the floor, red curtains that
cover part of it, and a dining table under the only lamp. Through the window one sees grass, a rocky shore, a timber
pier and a rough sea. It shows how far the picture goes when the size does not count, so
it has **no size limit**. It is still generated: it has no image, model or recipe.

`INTERIOR=1` builds it from `src/applications/interior/` into `dist/interior/`, published at `interior/`:

- `scene.rs` has the room, the sun, the sky and the lamp, and what each material does to light
- `charts.rs` makes the triangles, and gives every surface its points of light in one atlas
- `light.rs` traces the light, and `paint.rs` paints the boards, the plaster and the weave
- `outside.rs` has the waves and the pier, and `shore.rs` the ground, the rocks and where grass grows
- `outside.js` draws what is outside, and `outside.vert`, `outside.frag` and `outside.glsl` are its shaders
- `page.rs` is its crate root, `page.js` draws the frame, `rays.js` runs the workers and `stats.js` shows the
  frame rate and times as the game does
- `interior.vert`, `interior.frag` and `lens.frag` are its shaders

**Light.** Nothing in the room moves, so Rust traces the light once and a frame only looks it up. Workers
with an instance of the module each trace rays from every point of the atlas, pass after pass, while the
room is already on show, so the picture gets cleaner over the first seconds. A pass reads only the light of the pass
before it, so the result does not depend on how many workers share it. The sun, seen through the window, has
an atlas of its own with finer points, for sharp edges. The curtains scatter some of the light that falls on one side
to the other and let a little of the sun straight through, which makes them glow and tints the floor.

**Surfaces.** Shading is physically based, with a colour, a roughness and a metalness for each material.
The floor and the table top mirror the room as drawn from below them, smeared by their roughness. Everything else mirrors
a cube map of the room. The picture is finished with [the post module](#the-boundary) and a film curve in `lens.frag`.

**The sea.** The game's [island](#the-island) has a level sea whose ripples only shade it, which is not enough
here. This one is a grid that eight waves move up, down and towards their crests. The heights of the eight add
up to 5 m, so none is higher than that from trough to crest, and the largest four fall in and out of step, so
that waves of 1 to 5 m come in groups. Rust moves them by the page's clock, and `test/interior.test.mjs`
measures them. Ripples too small for the grid are drawn into a texture that repeats, anew for each frame. Its
mipmaps also say how rough the sea is where they average it, which makes the path of the sun's light right far
away. Foam lies where crests are steep, behind them, and around rocks and piles.

**The shore.** Rust makes a few shapes of rock, each a ball broken along planes, worn and cracked. It drops them on the
slope, the largest first, and each comes to rest between those that lie there already. How many points a
rock is drawn with depends on how large it looks from the window, settled once, as the player never leaves the room.
Grass grows where no rock lies. A tuft is one instance, and the vertex shader makes up its blades and bends them with the
wind. The tufts of each list are in no order, so any first part of it is the same lawn, only thinner: a touch screen draws
half, and `#grass=0.2` in the address draws a fifth. As nothing on land moves but the grass, two pictures are
taken once. One is what the sun sees, for the shadows. The other is how high everything stands, seen from above: its mipmaps
say how much of the sky the rocks around a place hide, which darkens gaps and the foot of the grass. The grass takes
shadows but casts none.
The surfaces of stone, gravel and lichen are drawn once into a texture that repeats, with how the surface leans as well as its
colour, so that a frame only looks them up. A rock takes them from three sides, shifted by a number of its own, so no two rocks look the same.

**The view.** What is outside is drawn into the picture after the room and behind it in depth, so only the
pixels of the pane are shaded, and nothing is drawn while the pane is out of sight. It has an exposure of
its own, as the eye takes a bright day and a dim room each by itself. The mirrors and the traced light see a
plain sky over a plain sea instead.

### The boundary

There are three layers, and each may use only those before it: the core in `src/core/`, optional
modules in `src/modules/`, and applications in `src/applications/`: the game and the core, walkable,
minimal and interior pages.
**The core names neither a module nor the game** ([ADR-0109](../adr/0109-core-boundary.md),
[ADR-0111](../adr/0111-optional-modules.md)). A module names no other module that it does not need, and
no two need each other ([ADR-0114](../adr/0114-modules-by-concern.md)).

`src/core/` holds only what the minimal page needs too:

- maths
- quads and chamfered boxes, written to a list of triangles that the page brings
- the camera's projection
- WebGL helpers: getting the context, sizing the canvas, starting and checking programs, and uploading a mesh

| Module | Has | Needs | Used by |
|---|---|---|---|
| `collision/` | solids and supports: what a body stands on, slides along and sees past, and the body's limits | – | all but the minimal page |
| `movement/` | the clock, and a player who walks, turns and falls | collision | all but the minimal page |
| `environment/` | structural records with their packing and seeded copies, and the shapes they make | – | all but the minimal page |
| `input/` | movement, look, touch and pause. The application binds the keys | – | all but the minimal page |
| `materials/` | the material generator and encoder, and larger maps from a worker | – | the game, the core page |
| `lighting/` | lamps, their coverage, baked light and contact map, and [basic light](../../src/modules/lighting/basic.glsl) without a level | environment | all but the minimal page |
| `shadows/` | shadow maps of the lamps | lighting | the game, the core page |
| `post/` | multisampling, bloom, tone mapping, FXAA and grain | lighting | the game, the core and the interior page |
| `animation/` | a door that lifts. The application says when | collision, movement | the game, the core page |
| [`level/`](#the-level-module) | a level's state, mesh, rays, room shaders and renderer | collision, movement, environment, materials, lighting, animation | the game, the core page |
| [`audio/`](#the-audio-module) | sound effects from cues | – | the game |

`NEEDS` in `tools/modules.mjs` holds the third column for the build and the tests. A page names its modules
in `tools/build.mjs` and gets what they need with them.

`test/boundary.test.mjs` compiles the core without the rest, and each module with the core and what it
needs alone, so a file there that uses another module or the game does not pass. It refuses modules that
need each other. It also builds the minimal, the walkable, the interior and the core page from [their own files alone](../development.md#what-each-page-needs), to the same bytes as
in the repository.

### The level module

`src/modules/level/` puts the modules it needs together into a level:

- the state of a level, and what one start, tick and frame do with it
- the mesh, the solids and the light built from its records
- shots against the drawn triangles
- the shaders of its rooms, and the renderer that runs the passes of a frame

The renderer takes shadows and post as functions that the page hands it, `createShadows` and
`createPost`. Without them it makes none of their targets and draws straight to the canvas, and the build
leaves out their shaders and the lines between `#module shadows` and `#end` in the light.

The game's state holds the module's, `Core`. Each export in `src/applications/game/lib.rs` calls the module's step
(`src/modules/level/state.rs`) and adds the game's rules around it. The core page's `src/applications/core/page.rs`
holds only a `Core` and exports only what that needs, so no code asks which page it is in. The module
asks the game only what it cannot know, through closures: whether a door works, what a lamp's state is,
and which records are there.
What the level decides, such as the number of doors, targets and lights, reaches it as constants
in a generated file, `level.rs`. Const generics gave the same bytes and more to write.

The module's shaders have places for the game's code: a line `#slot sky` takes in
`src/applications/game/shaders/slots/sky.glsl`. The core page leaves a slot out, or keeps the module's own lines between
`#slot haze else` and `#end`. So its shaders hold nothing of the daylight, the reflections, the vapor of
a removed object, the light of a hit, the suit or the weapon. The marks of damage and the signs on
doors and pickups are still in the module's `room.frag`.

The renderer has places too, in `draw` of `src/modules/level/renderer.js`. The core page calls it without
passes of its own. The game (`src/applications/game/passes.js`) gives a function for each place, in the order of a frame:

| Place | When | What the game does there |
|---|---|---|
| `before` | the lamps' shadows are drawn | the island's shadow and the faces of the reflections, and which programs draw the rooms in this frame |
| `nearest` | first in the scene, in the nearest hundredth of the depth range | the gun |
| `after` | the level is drawn | moving parts and vapor with the rooms' programs, the island, the windows, then bolts, glass and steam |
| `post` | before the composite | the suit's ripple, the restart and the radius of the gun's contact shade |

It also moves the picture when a hit knocks the view (`shift`).

The places stay in the renderer, though an application could order all the passes itself. The passes
between them share their targets, the depth range and the programs in use, so each page would have to
repeat that. A page without a level has no use for the renderer, and calls the core's helpers in the
order it likes.

### The audio module

`src/modules/audio/` has the synth, the voices that play its cues and the compiler of cues. Which cues
there are, when they play and which gives way first is the application's. The game has that in
`src/applications/game/audio.js`, and the music is its own too. An application takes the module in with:

1. `'audio'` in its `modules` in `tools/build.mjs`, and `"audio module"` in its call of `layout` in
   `build.rs`. They give its Rust and JS the module's shared values.
2. `mod synth;` for `synth.rs` in its crate root, beside the core's `math` and `layout`, and the exports
   `cue_count`, `cue_len` and `synth`.
3. A build step that writes `cues.rs` to `OUT_DIR` with `compileCues` of `cues.js`, as
   `tools/compile-cues.mjs` does.
4. `createVoices` of `voices.js` in its JS. Call `unlock` at a touch, click or key, then `play` a cue by
   its number.

`test/voices.test.mjs` does this with a build of its own, two small cues and nothing of the game.

## Answer: how big a game?

- **Hand-built levels:** a 30–60 minute single-player game with 6–10 distinct areas. That is
  roughly 5–10 times .kkrieger's content.
- **Seed-based levels (a roguelite):** length is unlimited. The 96 KB then limit **variety**
  (how many materials, enemies and room types), not hours of play.

The binding constraint is not bytes but **the authoring tool**. Farbrausch spent years on
werkkzeug before .kkrieger. This project needs an editor for the operator graphs with live
preview and an exporter that writes the compact format and drops unused operators from the
build. The editor has no size limit and can itself be a web app that shares the same wasm
generators.

## Long-term architecture

Rust owns the game rules, JavaScript connects the game to the browser, and GLSL draws the
scene. These are the boundaries to aim for as features grow.

| Layer | Responsibilities |
|---|---|
| `no_std` Rust compiled to WebAssembly | Generate textures, geometry, levels and baked lighting. Interpret player actions, advance movement, collision, doors, weapons, damage and enemy AI. Generate samples for procedural audio. |
| JavaScript | Unpack the page, draw the loading screen, collect keyboard, mouse and touch events, manage pointer lock and pause, schedule frames, issue WebGL2 commands, draw the HUD and weapon overlay, and play audio through Web Audio. |
| GLSL | Transform vertices, shade materials, sample shadows and baked lighting, and apply visual effects such as bloom and tone mapping. |

Keep the interface small. JavaScript turns device events into axes and button actions.
Preserve the order and timing of presses and releases that happen between frames. Rust
applies gameplay rules and writes the camera, lights and other render data into Wasm
memory. JavaScript reads those buffers through typed arrays and updates GPU resources
when the world changes. Keep browser handles in JavaScript and reuse buffers across frames.
`src/applications/game/game.js` makes every gameplay call and `src/modules/level/renderer.js` only reads that memory
([ADR-0075](../adr/0075-split-page-module.md)). On [the core page](#the-core-page) `src/applications/core/page.js`
makes the calls. Values that two languages need are literals in
`src/layout.rs` ([ADR-0074](../adr/0074-shared-constants.md)).

Rust keeps the one game clock ([ADR-0077](../adr/0077-game-clock.md)). Every input carries its
timestamp and advances the game to it in ticks of 1/120 s, so play does not depend on the
frame rate. Frames draw between the last two ticks. JavaScript tells Rust when the game pauses
and resumes, and its own clock only drives cosmetic effects.

Rust also keeps the player's health and the shield. The page draws them on the gun, never on
a HUD, and at 0 HP the level starts again in place ([ADR-0089](../adr/0089-diegetic-health.md)).

Enemies are recipes in `assets/enemies` that maps place. Rust decides what they do and
simulates each as a rigid body on its room's floor, pushed by its tracks, walls and bolts
([ADR-0090](../adr/0090-simulated-enemies.md)). The page draws them as general **moving parts**: one
row in Wasm memory for each, with its transform, vertices, glow, heat and room. Rust says how many rows
to draw, none once the airlock has taken the level away. The renderer does not know what they are,
so another moving thing needs no JavaScript. A part
can keep less of the rooms' detail map: the strength travels with its glow, and `room.frag` scales the reads that
it makes anyway ([how](../../assets/enemies/README.md#surface-detail)). A recipe
also holds the enemy's shapes, parts, poses and driving, so another machine with the same behaviour
needs no code ([ADR-0097](../adr/0097-enemy-shapes-as-rows.md)). The cable crawler is the first. A shape can
also be a mesh of `assets/meshes`, sculpted by selecting, insetting and extruding faces. Maps can place
one as a fixture or a crate: the mesh is drawn and the box around it blocks
([ADR-0116](../adr/0116-meshes-in-maps.md)). The page holds
none yet, because plain blocks cost it less ([ADR-0099](../adr/0099-sculpted-meshes.md)). Enemies with legs can walk a route through several rooms and over stairs
([ADR-0093](../adr/0093-walkers.md)), but no level has one yet.

Look input reaches Rust unscaled, with its timestamp, and Rust divides it by the
scope's zoom at that time ([ADR-0040](../adr/0040-rust-scope.md)).

For example, Rust decides whether a charged shot destroys a crate and updates collision
and geometry. JavaScript draws the muzzle flash even when the shot misses. It uploads
changed geometry, and contact data when a footprint changed, before refreshing shadows. A moving door only needs
a new lift value and refreshed shadows ([ADR-0007](../adr/0007-shadow-maps-on-demand.md)).

[CLAUDE.md](../../CLAUDE.md#architecture-ownership) refines this table for contributors and
agents. `test/replay.test.mjs` replays timestamped actions into the Wasm module, directly
and through the browser input handlers, and compares the results at matching times.

[Room sections](../adr/0020-room-sections.md) use local centimetres. Cargo builds the placement calls, and Wasm uses those calls to generate the mesh, collision boxes and contact footprints together.

Gameplay is Z-up: X and Y are horizontal and Z is height. The player walks over
solids and sloped support surfaces with a step limit, headroom checks and falling
([ADR-0037](../adr/0037-z-up-movement.md)). The renderer stays Y-up, and
`src/modules/movement/movement.rs` holds the one conversion between the two.

Shots test the drawn triangles and skip each group of 64 that the ray cannot hit.
An enemy's line of sight tests the solids and supports instead
([ADR-0070](../adr/0070-ray-groups.md)).

The host compiles room graphs: rooms with named openings on any face, quarter
turns, elevations, and corridors, stairs and ramps between them, checked for
joins, volumes and reachability ([ADR-0039](../adr/0039-room-graph.md)).
Maps are authored as versioned JSON in `assets/maps`: templates, reusable
assemblies, maps, gameplay objects and decoration seeds. Host Rust reads them
and reports errors with file and field paths
([ADR-0043](../adr/0043-map-sources.md)).
Open platforms and landings, bridges, narrow catwalks with railings and
repeated assemblies complete the structural operators. They lower to the same
records, so a turned copy needs no runtime branch
([ADR-0046](../adr/0046-structural-operators.md)). Themes place reusable light
fixtures and details by anchors, repeats and seeded scatter, keep doorways
and walking space clear, and give each light a coverage mask so stacked
passages do not light each other ([ADR-0047](../adr/0047-decoration-themes.md)).
Once a level scatters enough copies, Wasm expands them from a seed
([ADR-0092](../adr/0092-scatter-runs.md)).
A theme can also fill walls and ceilings with parts that fit the room's size
([ADR-0076](../adr/0076-fill-walls-by-room-size.md)), and its fixtures can have the
corridor's round pipes, light strips and bevels
([ADR-0079](../adr/0079-fixture-parts.md)). Fixtures that differ in a few numbers share a
template ([ADR-0118](../adr/0118-fixture-templates.md)). Themes can extend a shared base and set
their own two colours ([ADR-0080](../adr/0080-theme-inheritance.md)). A map's default
theme dresses every room, corridor, flight of stairs and ramp that names none, where ribs
stand on the slope and light strips climb with it
([ADR-0081](../adr/0081-dress-the-terminal.md), [ADR-0107](../adr/0107-themes-on-slopes.md)). A room template can have the starting
corridor's vault in place of a box ([ADR-0082](../adr/0082-vaulted-rooms.md)).
The build then walks each map on foot with the player's limits: spawn, gates
and weapons, leaks and obstructions with each connection closed, and declared
independent routes ([ADR-0048](../adr/0048-map-validation.md)).
The underground station uses staggered plates on the vault and alternating
reinforced plates, hatches and vents on the straight walls. Concrete lift surrounds, depth boards and hazard stripes mark the route. An exposed, meshed cut in the starting
corridor gives way to instrument racks and observation windows on the way
to the vault. A [shared texture](../../assets/materials/README.md) supplies the finishes for these [map fixtures](../../assets/maps/README.md). Behind each window is a real room with its own lamp, a bench and
cabinets. Its [bulletproof glass](../../assets/maps/README.md#windows) stops movement and shots.
The glass comes first in the mesh, so that the level draws without it. `film.glsl` makes it
smooth and dusty, and it is laid over what is behind it.

Structural records ([ADR-0042](../adr/0042-structural-records.md)) carry a
local transform, extents, materials and a collision policy. One expansion in
`src/modules/environment/structure.rs` turns each record into render boxes, solids, walkable
supports and target ranges. Wasm builds the world with it, and the host counts
budgets with it. The page stores the records as a stream of short numbers, each place
as the step from the one before, and Wasm unpacks them one at a time
(`src/modules/environment/part_pack.rs`). The whole level is one map file, `assets/maps/level.json`: the first
rooms, from the starting corridor to the first bay, and the freight terminal
([ADR-0050](../adr/0050-freight-terminal-map.md)). The host also works out where the probe
grid and contact map lie, so neither Rust nor GLSL holds a room's place
([ADR-0085](../adr/0085-level-from-map-recipes.md)). Its lights and their probes
light the page ([ADR-0064](../adr/0064-one-light-table.md)), packed as one stream per
level ([ADR-0083](../adr/0083-lights-as-recipes.md)). Contact is not in
the page yet.

### Procedural asset target

[Connected rooms](../adr/0030-connected-rooms.md) demonstrated the room benchmark
with two corridor segments, two storage bays and a third bay added by changing one count.
[Map recipes](../../assets/maps/README.md) have since replaced its Rust records.

**Benchmark. Can you create a new weapon, machine, architectural structure or entire room
using only new recipe data, without modifying the engine?**

Test each category separately. Freeze the generators, compiler, shaders and gameplay code.
Add a definition and its placement or binding in the authoring data, rebuild and inspect
the result. A weapon can reuse existing firing rules. A new mechanic is outside this test.
Keep a reproducible example, identify the files changed and report any missing operation
that still forces a code change. Measure the first asset and a second variant separately.

Apply this test to attachments on one gun. Longrail demonstrates a scoped variant.
The next benchmark is a heavy launcher with a different silhouette. Measure the recipe
against frozen operators and account for any new impact mechanic separately.

```text
Offline authoring (source tables or editor)
  → host compiler (validate, resolve references, fold constants)
  → compact recipes or specialized placement calls in the packed page
  → runtime generators
      textures and materials | meshes and prefabs | animation and audio
  → generated assets, collision and lighting
  → playable world
```

Keep authored JSON readable. [Format recipes as they change](../development.md#recipe-formatting).
The build compiles the data independently of source whitespace.

Use the material interpreter as a model for reusing operations. Its programs are JSON rows
that the build gives registers ([ADR-0088](../adr/0088-material-rows.md)), and the wall plates
need no code of their own ([ADR-0100](../adr/0100-wall-relief-from-rows.md)). Materials share rows as
[fragments](../../assets/materials/README.md#fragments) with typed parameters, which the build expands
before it compiles, so the runtime does not know them. A format that stores shared rows once
[makes the page larger](../../bench/shared-rows/README.md). Keep separate formats
where they save bytes. Compare direct generated calls with bytecode on identical output.
A search can fit a recipe to a target as an aid to its author ([ADR-0094](../adr/0094-recipe-fitting.md)).
Keep editor metadata, validation tools and benchmark fixtures outside the page. Generate
static assets at load or rebuild. Sample motion and play synthesized cues,
each a sum of [layers](../../assets/sounds/README.md), on game events. Struck sounds are decaying
tones and noise ([ADR-0101](../adr/0101-struck-sounds.md)).
The music is written while it plays: Rust makes each bar's notes from a
[style](../../assets/music/README.md), the place and the danger, and the page only puts the bars on the
audio clock ([ADR-0105](../adr/0105-music-from-styles.md)).

#### Mesh blueprint

Wall recipes currently describe boxes. World construction still calls sweeps and cuboids
directly. Expose useful operations in local coordinates and compose their results.
The following vocabulary is a design menu. Introduce an operation when an asset uses it
and measure its packed cost.

| Stage | Candidate operations | Result |
|---|---|---|
| Shape | BOX, CYLINDER, SPHERE, PROFILE → EXTRUDE or LATHE | Local geometry |
| Modify | BEVEL, INSET, TAPER, TWIST, BEND | Changes scoped to the selected part |
| Assemble | MATERIAL, TRANSFORM, MIRROR, ARRAY, PREFAB | Named assembly with bounded instances |
| Emit | Resolve transforms and surface assignments | Vertices, normals, UVs and declared physical bounds |

For example, extrude a profile into a pipe, repeat a beveled collar along it and mirror
the assembly across a bay. Resolve nested references on the host where possible, retaining
the flat runtime path of [ADR-0019](../adr/0019-mesh-prefabs.md). Reject cycles, invalid
parameters and expanded counts beyond buffer capacities before emission. Preserve winding
under reflection. Derive solid footprints and contact data from the same placement.
Decorations remain non-solid.

#### One gun and its attachments

The player always carries the Splitrail. Slot 0 selects the bare gun. Slots 1–3 select
up to three carried attachments, one active at a time. A scope, its mounts and a brake
together form one Longrail attachment. Returning to the base never consumes a slot.

The gun owns 30 energy units and a single three-second reload timer. Each mode
states its shot ([ADR-0038](../adr/0038-shot-damage.md)):

| Shot | Energy | Full HUD | Damage | Piercing |
|---|---:|---:|---:|---:|
| Normal | 1 | 30 | 3 | 0 |
| High Power | 10 | 30 | 100 | 2 |
| Longrail / sniper | 3 | 10 | 10 body, 50 head | 1 |
| Heavy launcher | 15 | 2 | 200 | 3 |

Rust refuses a shot the pool cannot pay for and keeps the leftover energy for a
cheaper mode. High Power costs ten on a successful release; a cancelled charge
costs nothing. The HUD shows energy divided by the active mode's shot cost,
so the base shows energy directly. Switching cancels a charge and
starts the equip delay. Only a completed reload (manual or automatic on empty)
refills the gun. Switching during reload leaves its deadline unchanged.

Start at 30. Fire Longrail: 27 energy, 9 shown. Fire the launcher: 12 energy,
0 shown, no automatic reload. Switch to the base: 12 shown. Release a full High
Power charge: 2 shown. Another charge is refused; two standard shots empty the
pool and start cooling.

Crates, lamps, doors and pickups are entities in one fixed table in Rust
([ADR-0072](../adr/0072-entity-table.md)). The host states the hit points and armor
of each. A shot whose piercing is below the armor deals nothing. Fresh doors have 300 HP, armor 2 or 3 when reinforced. Three
High Power hits or two launcher hits break a normal door. Only the launcher pierces a
reinforced one. Cargo and light fixtures have 100 HP and armor 2,
and a map can give each breakable crate its own.

**Composition**

```text
profiles + plates + bevels + blocks + tubes + cables
  → mirrored pairs, repeated rows and rings
  → named assemblies (grip, receiver, stock, rails, lamp, display, …)
  → shared Splitrail recipe
  → selected assembly transforms + mounted parts + action bindings
  → one active configuration with matching mesh, muzzle, HUD, motion and sound
```

The [weapon catalog](../../assets/weapons/catalog.json) selects the base and up to
three carried attachments. The [build compiler](../adr/0033-compiled-weapons.md)
resolves assemblies, repeated parts, trigger rules, recoil, cues and anchors.
Muzzles on mounted parts use warped coordinates. Every mode retains the receiver.

At load time [Rust](../../src/applications/game/weapon_rows.rs) expands the packed rows into one reusable vertex
buffer. The [overlay](../../src/applications/game/overlay.js) uploads each mode before scratch
reuse. Absent parts collapse to their centres to preserve vertex order. The
shader sweeps from stock to muzzle. Reduced motion swaps at the end. Rust
owns trigger acceptance, timing and energy.

The [weapon shader](../../src/applications/game/shaders/gun.frag) gives gunmetal, steel, copper,
polymer and rubber metallic-roughness responses, with scuffs and stains from the
room's detail map ([ADR-0110](../adr/0110-worn-weapons.md)). Seams, grip patterns
and cable braid remain visible ([ADR-0051](../adr/0051-weapon-pbr-finishes.md)). The finishes and
carved grooves are [recipe data](../../assets/weapons/finishes.json)
([ADR-0067](../adr/0067-weapon-data-on-the-host.md)). It is drawn in
the room's own pass with the [lighting](../../src/modules/lighting/light.glsl) the room
uses: panels at live power, their shadows, bounce light, bloom and tone mapping
([ADR-0063](../adr/0063-weapon-in-the-room-pass.md)). Like the level, it lays down
its depth first, so that only what shows is shaded
([ADR-0091](../adr/0091-depth-first.md)). It is a small part of a
[phone's frame](../development.md#where-the-time-goes). Rust smooths
the normals after the warps by role: flat faces and caps stay flat, tubes and
cables shade round, and chamfers roll from face to cap
([ADR-0053](../adr/0053-smoothed-weapon-normals.md)).
Use `npm run shot -- --weapons` to compare aim and inspect views across modes.

**Next steps**

1. [The heavy launcher](../adr/0034-heavy-launcher.md) combines a wide tube, bands,
   breech and hexagonal muzzle on the same gun as catalog data. Its heavy impact
   grade breaches a reinforced door in the `BREACH=1` fixture. Rust grades every hit
   and each target states the weakest grade it accepts, so mesh recipes stay
   independent of collision and damage. Splash damage, a breachable rear exit and
   reloading below a mode's shot cost remain open.
2. A future utility attachment could pick up boxes. It needs a carry capability
   and target state in Rust, and a recipe within the 2,248 spare vertices.

#### Room creation hierarchy

Build on [room sections](../adr/0020-room-sections.md). A level places rooms, a room
connects modules through openings, and a module places parameterized assemblies.
For example, one possible authoring tree is

```text
Level
├── Industrial hall
│   ├── Structural bay × 6
│   │   ├── Support pillar
│   │   ├── Ceiling arch
│   │   ├── Pipe bundle
│   │   └── Light fixture
│   ├── Floor panel × 24
│   └── Cargo cluster × 4
└── Service corridor
    └── Corridor segment × 8
```

Validate openings, clearance, stable gameplay IDs and capacity after expansion.
Keep generation deterministic across rebuilds. Measure the signed change in the complete
packed page with and without each example under identical build settings. Compression
shares bytes between assets, so individual differences need not add up.

## Size optimization principle

**Choose the implementation that produces the smallest final compressed HTML while
meeting performance and maintainability requirements.**

Compare equivalent behavior on desktop and phones. Run `npm run build` on the base and
candidate with the same toolchain and production settings. Report both byte counts for
`dist/index.html` and the difference in bytes. The entire file must fit in 96 KiB
(98,304 bytes), including the loader.

The [packer](../../tools/build.mjs) minifies the shaders
([ADR-0065](../adr/0065-glsl-minifier.md)) and puts each in the page once, optimises the Wasm and shortens its export names
([ADR-0071](../adr/0071-smaller-wasm.md)), then packs the JavaScript with its shaders and the
Wasm as two context-mixing streams ([how to tune them](../../tools/cm/README.md)).
Use individual sizes to investigate changes. Adding their separately compressed
sizes cannot predict the final result. When moving a rule into Rust, include the cost of
new exports and JavaScript glue in the comparison. If both versions meet the requirements,
keep the smaller one. When sizes tie, prefer the simpler implementation.

## Technical plan (draft)

1. **Rules.** One HTML file, ≤ 98,304 bytes on disk, no network requests other than the page
   reading itself ([ADR-0003](../adr/0003-self-reading-page.md)), any browser API
   allowed. Target: current Chrome, Firefox and Safari on a mid-range laptop. Load in under 10 s.
2. **Prototype the floor first.** Loader + WebGL2 + a wasm module that generates one textured,
   lit room. Measure the bytes of each part before planning content. *Done in Phase 0: see
   [page size](../size.md).*
3. **Operator-graph format.** Byte-coded operator ids, parameters quantised to 8–16 bits,
   references to earlier nodes by index. Separate streams for opcodes and parameters compress
   better.
   *Proposed: [ADR-0087](../adr/0087-one-asset-graph.md). Meshes have such a format since
   [ADR-0099](../adr/0099-sculpted-meshes.md), and maps place them since
   [ADR-0116](../adr/0116-meshes-in-maps.md).*
4. **Editor.** A browser app with a node graph, live preview and export. It uses the same wasm.
   *Replaced for now: Claude tries recipes and shows pictures of them through a local server
   ([ADR-0084](../adr/0084-recipe-previews-over-mcp.md)), which also gives them the format of each recipe
   ([ADR-0113](../adr/0113-recipe-formats-as-data.md)) and checks a change to several at once
   ([ADR-0115](../adr/0115-one-patch-for-checks-and-previews.md)).*
5. **Packer.** Strip unused operators and shaders, then context-mixing compression. Track the size
   of every part in CI. *Done for the game's page: see
   [ADR-0117](../adr/0117-ship-the-packer.md). Material operators and
   structural record kinds that nothing uses are compiled out, and
   [so are materials](../size.md#what-each-page-keeps) that a page cannot draw.*
6. **Game.** Choose the genre only after steps 2–5 show the real budget.

### Lighting

Moving objects and detailed models are planned, so lighting is split by how it changes:

1. **Shading:** metallic-roughness PBR ([ADR-0005](../adr/0005-metallic-roughness-shading.md)).
   *Done in 0.2.0-alpha.*
2. **Direct light, real time:** shadow maps ([ADR-0006](../adr/0006-shadow-maps.md)). Each
   panel faces down, so one 2D map per light, not a cube map. *Done in 0.2.0-alpha for the
   four lights; since 0.2.2-alpha drawn only when the scene changes
   ([ADR-0007](../adr/0007-shadow-maps-on-demand.md)).* Since 0.37.0-alpha every light of the
   level is in one table ([ADR-0064](../adr/0064-one-light-table.md)). Since 0.64.0-alpha each room has
   a list of the lamps that shine in it, worked out at load, and each lamp that casts shadows its own
   shadow map ([ADR-0106](../adr/0106-lamps-per-room.md)). So a room may hold any number of lamps, and
   none switches on or off as the player walks. Not timed on a phone. A door on the move draws the maps
   only of the lamps whose light gets as far as the door, and a map only takes the groups of triangles
   within its lamp's radius (`SHADOW_REACH`): what lies further off cannot shade anything it lights.
   Still to do: once objects move, cache the static depth and redraw only the moving objects.
3. **Bounce light, baked at load in wasm:** an irradiance volume of probes, which also lights
   moving objects ([ADR-0008](../adr/0008-baked-bounce-light.md)). *Done in 0.3.0-alpha.* Since
   0.3.6-alpha a contact map baked from box footprints darkens it where objects and walls
   meet the surface below them ([ADR-0010](../adr/0010-contact-map.md)). Since 0.35.0-alpha
   it is baked per panel and follows flicker and broken panels
   ([ADR-0061](../adr/0061-live-bounce-light.md)). Since 0.37.0-alpha the terminal's
   bounce light comes from its own lamps ([ADR-0064](../adr/0064-one-light-table.md)). Still to do: objects
   inside the corridor neither block the probes nor reflect bounce light.
4. **Post-processing:** bloom on the panels, then the response of a camera.
   *Bloom done in 0.3.11-alpha ([ADR-0012](../adr/0012-bloom.md)).* Since 0.3.12-alpha the
   direct highlight of each panel has its rectangular shape ([ADR-0005](../adr/0005-metallic-roughness-shading.md)).
   Since 0.60.0-alpha the glow spreads through mips
   ([ADR-0104](../adr/0104-wide-bloom.md)). Since 0.71.4-alpha wider mips add less, and a highlight
   glows no more than a lamp. Since 0.61.0-alpha very bright light spills into the
   other colours, as on film, and the lens darkens the corners and adds grain (`tone.glsl`, `post.frag`).
   Since 0.62.0-alpha FXAA in `post.frag` smooths what 4x multisampling cannot: the steps between a
   bright lamp and a dark wall, and seams and highlights inside a surface, which flicker as the player
   moves. It reads the bright picture squeezed below 1, and makes fine detail a little softer. It may
   replace multisampling inside the level if a phone shows that this saves enough. The island needs the
   samples for the soft edges of its leaves.
5. **Reflections of the room:** a setting, off by default. *Done in 0.61.0-alpha, not timed on a phone.*
   Rust names the clear volume the player is in, and [`src/applications/game/reflections.js`](../../src/applications/game/reflections.js)
   draws it from its middle into a 128² cube map, one face a frame and only after something changed.
   `src/applications/game/shaders/slots/mirror.glsl` reads the map once per pixel, projected onto the room's box, in place of the bounce
   light's highlight. Rough surfaces read a smaller mip.
   - Dry deck paint returns only about 4% of the light, so the setting also lays a film of water on it.
   - The lamps are left out of the map: their highlights are already worked out per pixel.
   - Only the player's own room is mirrored, as an empty box: enemies are missing, and what stands in
     the middle of a room shows up on its walls. Nothing is mirrored in the closed airlock or on the island.

### Look

The four ceiling fixtures have a 12 m radius and run at 400%, 200%, 350% and 250%
of nominal power. The bake uses these steady levels. When the last tube cuts
out, its diffuser and direct light go dark together.

The setting is **sci-fi**: a station or ship interior of painted panels, deck plates, ribs,
pipes and light strips. Realism comes from shapes that are not boxes, from
materials that show wear, and from light that bounces. Done in 0.3.0-alpha:

- **Sweeps:** a cross-section swept along z gives the vaulted corridor, its ribs and the pipes
  (`sweep()` in `src/modules/environment/shapes.rs`). Textures run a whole number of tiles across each strip of the
  cross-section, so panel seams meet the edges.
- **Sci-fi materials:** deck plates with a tread, wall panels with vents, riveted dark metal,
  pipes, cargo containers and light strips (hazard stripes on the deck edges and door frames
  until 0.3.20-alpha, when the deck plates were run to the walls). Two operators were added for them:
  `STRIPE` (parallel lines) and `DOTS` (a regular grid).
- **Bounce light** (Lighting, item 3).

Press Esc or P or tap Pause to freeze the game. About shows how the page size
is counted against the 96 KiB budget. Resume returns to play.
Pausing or losing focus clears held controls and cancels a charge. A shot leaves the gun when
Rust accepts it, from the aim at that moment, so nothing cancels it afterwards
([ADR-0069](../adr/0069-shots-leave-at-the-press.md)).
Press or touch again to move or fire.

Splitrail Overdrive carries 30 shots. Click Fire or use the touch Power switch to
select an amber standard bolt or a red-orange High Power bolt. A standard bolt is
7.62 mm across, costs one round and gives the rifle a light kick. On desktop,
hold the right mouse button for three seconds to charge High Power. On touch,
select High Power and hold Fire. The red-orange ball grows at the muzzle, the rail
covers spread and the cooling fins rise. At READY the orb stops growing while
its sparks keep moving. Release to spend ten units and fire with a stronger
kick and longer recovery. Only the slower red-orange bolt breaks cargo on impact.
A glowing wave vaporizes the box from the point of impact,
leaving a small plume of steam. Shooting a lower box also vaporizes its load.
The rifle shows remaining shots and charge progress. Emptying it starts a
three-second cooldown. Toggle the flashlight with F or Light and the side
view with I or Inspect. Since 0.31.0-alpha the beam uses the room lights'
metallic-roughness response, so steel and copper catch tinted highlights (#191). Firing returns to aim. See [ADR-0017](../adr/0017-splitrail.md).

Since 0.12.0-alpha, press 2, Q, turn the mouse wheel or tap LONGRAIL above Fire to switch to the
Longrail. The rifle reshapes from stock to muzzle into a long-barrelled weapon with a
scope while its parts glow. The Longrail attachment fires one 250 m/s bolt, twice
the Splitrail's speed, every 0.9 s. Hold the right mouse button, or set the touch switch
to Scope, for a 10x view with
a reticle, the range and the rounds left. Aim slows down to match. The [shared energy pool](#one-gun-and-its-attachments)
follows the gun through every switch.

In 0.4.0-alpha the corridor connects to an 8 m wide service bay. The lift door
responds to E or a contextual touch button within 2.5 m of the doorway on either
side. The button leaves both drag controls available. The door reverses if the
player enters while it closes. The bay has a fifth, warm light and uses constant
ambient light outside the corridor's baked probe grid. Since then it blends from the lift to the
corridor's central probes.

A Normal hit shatters the diffuser and drops glass. High Power removes the
whole fixture. The lift retracts into a slot in the lintel. Its lights turn
green while opening. The first High Power hit jams it at its current height,
turns its indicators red and removes the interaction prompt. The second hit
spreads the fractures. The third hit clears the lift passage.
The sealed door behind the spawn is static steel.

Use the [fixed-camera diagnostics](../material-diagnostics.md) to compare generated maps,
sampling and lighting on the same pixels.

The picture has at most twice the CSS pixel size, which the frame rate target is measured at
([ADR-0095](../adr/0095-frame-rate-target.md)). **Full resolution** in the pause menu lifts that cap on
screens with more pixels, for players who prefer sharpness to frame rate. The picture also fills the
screen beside a camera cutout, while buttons and text keep clear of it.

The pause menu selects the material resolution for the next load. Every load
starts with 256² maps; 512² or 1024² are generated in a worker after the first
frame and swapped in without interrupting play ([ADR-0044](../adr/0044-progressive-maps.md)).
The worker's private instance runs one layer at a time with `generate_layer`: no
world, lighting or weapon state, and 69.5 MiB at 1024² instead of 129.5 MiB
([ADR-0056](../adr/0056-material-worker.md)). Devices that report 8 GB of memory
and support ETC2 or BC textures can also choose 2048². The worker generates it in
bands and encodes it in Rust, in 34 MiB, and the three compressed arrays take
120 MiB ([ADR-0066](../adr/0066-compressed-maps.md)).
The two ten-layer RGBA8 arrays use about 6.7 MiB at 256², 26.7 MiB at
512² (default) or 106.7 MiB at 1024², including mipmaps. Each doubling
quadruples the texels processed by the Rust generator. Since 0.29.1-alpha the
interpreter runs each instruction in its own loop and evaluates noise a row at
a time ([ADR-0052](../adr/0052-material-interpreter-loops.md)). Recipe dimensions
stay in units of 1/256 of a tile. The menu shows startup timings including
generation, uploads and first frame submission. See [ADR-0041](../adr/0041-startup.md).

### Loading screen

The game has no title screen and no menu at the start. The load itself is shown, as a simulation that
comes up, and nothing in it is a pretence: each part appears when it is really there.

1. The page's own HTML shows a grid and a line of text. The boot script unpacks the script and the Wasm
   in a worker each, so the page stays free, and counts how much of them is read.
2. Rust's `raise` places the level, whose triangles a scan draws as wires. `build` then does the rest of
   `init` in `BUILD_STEPS` steps, and the page draws in between. Each finished material fills
   its surfaces in blocks that get finer. The baked light counts in percent.
3. The first real frames are drawn under the simulation, which gives way from the player outwards.
4. "LOADING COMPLETED" ends it: the controls, the HUD and the gun appear, and Rust's clock starts.

The simulation has a shader program of its own, which is deleted at the end, so play pays nothing for
it. `init` still does everything at once, for the tests, the tools and the diagnostics build, and gives
the same bytes. The island is not shown, as it is a surprise. The last two steps take about a second
that the player waits for the picture alone.

In 0.3.2-alpha, a shared 256 x 256 tile adds fine scratches and pitting. The generator
wraps strokes and height differences at tile edges. The fine sample supplies
two slopes and a height for colour and gloss. The tile repeats four times on cargo and
eight times on the larger wall and floor tiles. Panels and strips that emit light skip
the effect. The detail map costs about 0.33 MiB on the GPU including mipmaps.
The canvas pixel ratio cap is 2, up to 78% more pixels than the previous cap of 1.5.
Since 0.3.16-alpha the detail map is filtered trilinearly (it took the nearest texel within
each mip level) and the arrays' 8x anisotropic filtering is clamped to the device's limit.
Measured alone, AF on the detail map, 16x AF and a mip bias of −0.25 or −0.5 did not reduce
shimmer ([ADR-0013](../adr/0013-texture-filtering.md)). Frame time on real GPUs is still to be
checked.

Since 0.32.0-alpha the material arrays are magnified with a cubic B-spline where a level-0
texel covers more than one pixel: within about 2.3 m of a wall at 512² on a phone, 3 m on a
1080p screen. It removes the bilinear texel grid from close walls and highlights. `#bilinear`
turns it off for comparison ([ADR-0055](../adr/0055-cubic-magnification.md)).

Since 0.40.0-alpha `room.frag` adds brushed streaks, scratches and worn patches to the dark
steel and the pipes. They are worked out per pixel, so they stay sharp at every map size
([ADR-0073](../adr/0073-sharp-metal-finish.md)). So are the dark steel's seams
and rivets ([ADR-0086](../adr/0086-sharp-rivets-and-seams.md)).

Since 0.3.17-alpha a second sample of the same tile supplies slopes at 512 texels/m
on painted panels and cargo, between the 256 texels/m base and 1,024 texels/m grain.
The deck takes a weaker layer and pipe scores stretch along the axis. This costs one
texture lookup per fragment and no extra texture storage
([ADR-0014](../adr/0014-material-detail.md)).

Since 0.3.3-alpha the deck and wall panels are shuffled and mirrored per 1 m panel in the
shader, with a tone per panel and a broad wave, so the 2 m textures do not visibly repeat
([ADR-0009](../adr/0009-panel-shuffle.md)). Grime gathers in their seams and around the
tread bumps, and the lowest wall panels are dirtier.

Since 0.3.4-alpha gloss varies with wear, dust and oil. Material programs give perceptual
roughness: `G(r)` in `src/applications/game/lib.rs` gives the gloss byte that `room.frag` decodes, and the `TO`
operator blends a register towards it where a mask is 1. The deck reuses its grime and bump
masks (paint 0.60, worn 0.35, bare steel 0.22, grime 0.85, scarce oil 0.10); pipes get
polished streaks, rough joints and dust on top. Pipes have no oil: their one 2 m tile repeats
on all six pipes at the same places.

Since 0.3.5-alpha paint chips off raised edges. On wall panels a mask along the lips of the
panel and its raised centre (not around vents), broken up by noise, exposes steel: colour,
metalness 1 and roughness 0.22 follow the same mask. About 10% of a lip is chipped, in
clusters with long clean stretches. Cargo chips sit on the corrugation crests; where the
paint is dirtiest some are rust instead (roughness 0.95, not metal). Recessed seams stay
painted.

Since 0.3.14-alpha wall grime keeps to within about 10 cm of the seams, broken into patches
by noise, with more on the lowest panels. It used to fade over 32 cm, which looked
airbrushed even with 1024² maps. The outer lip's chips start at the top of the seam bevel and
fade over their own width (`SEAM`, `SEAM_BEVEL` and `LIP` in `src/applications/game/lib.rs`), so a narrower
seam no longer widens the strip of bare steel. The deck's grime mask is separate (it also
gathers around the tread bumps and has its own colour) and is unchanged.

Since 0.3.15-alpha wall seams are narrow machined grooves: a 3 cm dark floor between two
1.6 cm bevels (2 recipe units each, 4 texels at 512²), instead of an 11 cm groove whose
darkening ran up a 2.3 cm ramp and read as a soft smudge at arm's length. Only the floor is
darkened, so the bevels keep the paint and catch the light. Narrower floors flicker under
motion at 3 m and narrower bevels vanish beyond about 1 m. The deck and the cargo frame
already read as bevels and are unchanged.

Since 0.3.6-alpha crates, buttresses, ribs, doors and the walls darken the bounce light where
they meet the surface below them ([ADR-0010](../adr/0010-contact-map.md)). A 256 x 512
top-down map of 5 cm texels, baked from their footprints, holds the signed distance to the
nearest foot on the floor and on a box, and the height of the surface. `room.frag` reads it
once per pixel and scales the bounce light from 0.3 at the contact to 1 at 20 cm. Since
0.38.2-alpha a world change bakes only the part around footprints that changed
([ADR-0068](../adr/0068-partial-contact-bake.md)).

Since 0.3.13-alpha `cuboid` can chamfer a box's four vertical edges at 45 degrees (flags
`BEVEL`, 2 cm, and `BEVEL2`, 4 cm, at most a quarter of the narrower side). The sides are trimmed,
each cap becomes three quads with cut corners, and a narrow face per edge takes the side
material and the UV of the sides it joins, so outer bounds, texture scale, collision
rectangles and contact footprints are unchanged. Crates use 2 cm, the buttresses 4 cm;
pipe brackets, door frames and the light fixtures stay square. Each chamfered box adds
36 vertices (3,870 to 4,230 in all).

In 0.3.18-alpha, two 96 × 68 cm service panels bring the corridor to 4,878 vertices.
The frames project 18 cm at (x, z) = (6, 4) and (−6, −4). Three or five steel fins
sit between the frame and a recessed plate. These cuboids cast shadows and use the
usual 2 m texture scale. They sit above the strip, outside the deck, so they add
no collision rectangles or floor contacts. Like the corridor's
pipes, trays, buttresses and lamps, they are fixtures of its theme
([ADR-0085](../adr/0085-level-from-map-recipes.md)).

In 0.3.19-alpha a ladder cable tray runs above each row of lights at x = ±3 m, from end
wall to end wall, bringing the corridor to 10,626 vertices. Each is 80 cm wide between
3 × 12 cm pipe-steel rails at 4.95 m, 45 cm above the fixtures and clear of the ribs.
79 rungs at a 30 cm pitch (no top faces, which are never seen) carry three dark cables
of 2.2 to 3.8 cm radius. Trapezes every 4 m sit on the fixtures' hangers at z = ±4 m and
on their own rods elsewhere. The fixtures light only what is below them, so the trays
take bounce light alone and read as dark ladders against the vault. They add no
collision rectangles or contacts. The rungs are most of the vertices: a 60 cm pitch
would halve them if vertex count matters on phones.

Hadal Echo uses three cool lamps and one rust-red lamp in the corridor, and a
teal one in the bay. Since 0.44.0-alpha every terminal room repeats the corridor's ribs,
pipes and strips, and its dark teal light, with orange-red accents along the main route and
blue ones along the upper one
([ADR-0081](../adr/0081-dress-the-terminal.md)). The lamp colours in
the map's themes (linear RGB) drive direct light, reflections, baked bounce and panel glow.
Since 0.60.0-alpha most lamps run at two to four and a half times their old power, most of the cool
ones gaining more than the orange-red ones, so that materials show and the level stays cool.
The shader squares each tint on the white diffuser to preserve saturation
after tone mapping. Teal haze builds with distance at 0.012 per metre.
Mint strips outline the route past dark steel panels and weathered orange cargo.

The Black Smoker finish pairs gunmetal with copper trim. Amber connects the
reticle, ammo count, touch controls and standard bolts. Red-orange marks
High Power and cooling.

The bake carries each fixture's colour: `direct()` in `src/modules/lighting/lighting.rs` adds every lamp's steady
output (`steady()`) times its palette entry per channel, and both bounce passes propagate the
three channels. The panels are not part of the corridor shell the bake's rays hit, so their
glow is tinted only once, in `room.frag`; the light strips' mint emission enters the bake
through their material's mean and no fixture tints it. Flicker stays in the frame data only.

Next, roughly in order of effect:

1. **Grime by position:** dirt that gathers in corners and under pipes, from world position
   in the shader, and ambient occlusion for objects. *Contact darkening at the feet of boxes
   and walls done in 0.3.6-alpha.*
2. **Sweeps along any axis:** vertical pipes, curved corners, door frames.

### The island

An airlock at the end of the first level opens onto a jungle island (#157) with one great mountain,
beaches and a sea, all from one seed. It has its own music, but no goal, enemies or sound effects yet.

- **One grid of heights** is the mesh, the ground under the player and what the shaders read, so they
  cannot disagree. `src/applications/game/island.rs` fills it: a falling coast, hills, a mountain of 900 m with ridges and
  gullies, and a hill that hides the facility. The forest hides the door in it: there is no path to it.
- **The page keeps only rules**, no heights. So a second island costs a seed, and its size in metres
  or in trees costs nothing. What costs bytes is each new kind of thing.
- **The seed** is in the map recipe, and `?seed=` in the page's address overrides it. Tests walk several
  seeds from the door to the beach and into the hills.
- **The forest has four layers.** Emergent trees of 40 to 50 m stand over a canopy at 30 m, which
  closes over most of the sky. Under it grow palms and young trees, and on the floor ferns and herbs.
  Each tree that grows shades the ground below it, and the page lights the floor with what is left.
- **Plants are recipes** ([fields](../../assets/plants/README.md)). Their limbs are rods on springs that
  bend under their own weight, and the same springs move them in the wind, so a storm can come later.
- **Trees nearby are models and the rest are pictures** of them
  ([ADR-0103](../adr/0103-trees-near-and-far.md)). Ferns and herbs grow only around the player,
  where the seed says.
- **No plant comes or goes at once.** Ferns grow out of the ground as the player comes closer. Far off,
  a half and then a quarter of the tall trees are drawn, larger, and none of the low plants. The others
  shrink by their own distance first (`THIN_*`), so Rust can leave them out a whole row of blocks at a time.
- **Rust picks what to draw and what to load next, and JS carries it out.** For every frame
  `src/applications/game/island_view.rs` lists the draws from first to last, with the rows of their instances, and names
  the next piece to load. All rules of distance, view, order and detail lie there, so tests need no
  browser. `src/applications/game/island.js` compiles, uploads and draws what the list says.
- **Light** outdoors is one sun and the sky. Rust bakes the shade of the mountain and how much of
  the sun and the sky the trees leave. Close to the player a shadow map adds the sun flecks. Leaves
  let light through. The weapon takes the light of the place where the player stands (`light.glsl`).

**The airlock** ([ADR-0102](../adr/0102-places-behind-airlocks.md)) swaps the level for the island
while the player is shut in between them. `PLACE` in the frame says how far it is:

| `PLACE` | When | Rust | Page |
|---|---|---|---|
| level | Until the inner door has shut behind the player | The whole level | Its programs, without daylight. After the first frame, which the loading screen covers, it starts those of the island |
| sealed | From then on | Keeps the airlock alone, makes an even share of the island per tick (`PACE` in `island.rs`) | Makes sure that the island's programs are ready |
| grown | The last row is done | Waits for the lock and the page | Uploads the island in parts, as Rust names them every few ticks (`REST` in `island_view.rs`), and calls `island_loaded` after each. The last draws it once behind the door |
| open | The lock is solved and the page is ready | Opens the outer door | Draws both, with the programs that know daylight |

`src/applications/game/airlock.rs` holds the states and `src/applications/game/hack.rs` the lock. The lock is a small game in the manner
of Deus Ex: Human Revolution: take nodes from the port to the core before a trace gets back to the
port. Its nets come from a seed and can always be solved. A simulated player who acts quickly wins
about three tries in four. Its job is to fill the time the island takes, about 10 s from the inner door
on. It could take 6 s, but spread out it leaves more of each frame to the drawing. Reading
the pictures of the trees back from the GPU still waits for it. Neither waits for the other but at the
door.

The same way can join any two places, so that the game feels like one world. For a second level
indoors, `rebuild` and the light bake must first run in steps, as the island's `grow` does.

The phone's [frame test](../development.md#the-island) times it at two places: under the canopy, and
on the beach with the mountain ahead. CI checks the two places in parallel and checks that their
combined results fit the phone screen. Pixels limit it there, so a change should shade fewer of them.

Next, roughly in this order:

1. Reach the [target](../adr/0095-frame-rate-target.md), walking too. If it is still too slow: a shorter
   reach for the models, and less redrawing of the sun's shadows on the way.
2. Add the barrigona, the walking palm and the palla as recipes.
3. Weather: a wind that changes, up to a storm that bends the trees.
4. Landmarks as recipes: a mast, a shore camp or a river, each placed by a rule such as "on the
   highest point that can be reached", so that they fit any seed.
5. Sounds: surf, birds and insects, and steps on sand and leaves.
5. Bolts that stop at trunks. They fly through all plants now.

## Testing on an Android phone

See [Try it on an Android phone](../development.md#try-it-on-an-android-phone) for the steps.
Chrome on Android runs WebAssembly and WebGL2, and WebGPU on recent devices (to check on the
target phone). Some APIs (WebGPU, `AudioWorklet`) need a secure context: HTTPS or `localhost`.
A plain `http://<PC's IP address>` address is not secure.

Mobile-specific concerns: a touch control scheme (virtual sticks cost bytes, and pointer lock
does not exist), slower GPUs and thermal throttling, a lower memory limit per tab, longer
generation time, and audio that can only start after a tap.

## Open questions

- Setting: *sci-fi*, see [Look](#look).
- Genre: a .kkrieger-style FPS, or something cheaper to fill (a top-down shooter, a roguelite,
  a puzzle game) where 96 KB goes further?
- Hand-built or seed-generated levels, or a mix (hand-built hub, generated dungeons)?
- WebGL2 (smaller loader, safest) or WebGPU (compute shaders for generation)? *WebGL2 for now:
  [ADR-0002](../adr/0002-c-and-webgl2.md).*
- Language: `no_std` Rust ([ADR-0011](../adr/0011-rust-wasm.md)).
- Are system fonts and `speechSynthesis` allowed, given that they sound and look different on
  each OS?
- Target desktop only, or phones too (touch controls, weaker GPUs)? *Both:
  [ADR-0001](../adr/0001-phones-are-a-target.md).*
- Is the goal a demoscene competition entry (follow that party's rules) or a personal challenge?
- Generated content must be identical in every browser: settled by
  [ADR-0004](../adr/0004-deterministic-generation.md).
- Ship a Wasm SIMD module for material generation? *Not yet: explicit kernels at the
  release size policy are 20–27% faster on x86 for +1,843 bytes, but Chrome on Android
  is unmeasured, and a fallback for engines without SIMD costs +28 KB
  ([ADR-0054](../adr/0054-wasm-simd-materials.md)).*
- Generate materials on the GPU? *Not yet: a fragment shader reproduces the deck's bytes
  exactly only with integer-corrected arithmetic. On SwiftShader that is slower than Rust.
  The lighting means still need Rust, and phones are unmeasured
  ([ADR-0058](../adr/0058-gpu-material-prototype.md)). The detail tile gives
  the same bytes too, but Rust makes it in a few milliseconds and shaders for it make the page larger
  ([results](../../bench/gpu-detail/README.md)).*
