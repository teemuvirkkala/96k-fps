# 96k-fps

A first-person game in **one web page of at most 96 KiB** (98,304 bytes), in the spirit of
.kkrieger. Textures, geometry and lighting are generated when the page loads, by `no_std` Rust code
compiled to WebAssembly, and drawn with WebGL2. It runs on desktop browsers and on Android
phones.

**Version 0.42.0-alpha** plays the same at every frame rate. Rust runs the game on
one clock in ticks of 1/120 s, and pausing or leaving the page stops everything,
reloads included ([ADR-0077](docs/adr/0077-game-clock.md)).

Version 0.38.0-alpha offers 2048² material maps on devices with 8 GB of
memory and ETC2 or BC textures ([ADR-0066](docs/adr/0066-compressed-maps.md)).
Choose **2048** under **Pause → Textures (reloads)**. The sharper maps arrive
later than at 1024²; until then you play with the 256² maps. If 2048 is not
listed, **About** says what is missing. `npm run test:blocks` checks the
compressed maps against the uncompressed ones in a real browser.

Version 0.32.1-alpha generates sharper textures in the background with
about half the memory ([ADR-0056](docs/adr/0056-material-worker.md)). The
worker makes one material layer at a time and no longer builds a second world:
at 1024² it holds 69.5 MiB instead of 129.5 MiB. `npm run test:worker` checks
the worker's failure paths in a real browser, and `npm run bench:worker`
compares it with main-thread generation and two workers.

Version 0.30.0-alpha smooths the weapon's normals
([ADR-0053](docs/adr/0053-smoothed-weapon-normals.md)). Barrels, scope tubes
and cables shade round. Flat housings stay flat, with a narrow highlight that
rolls across each chamfer. The scope bells, brake and launcher barrel gain
chamfered rims.

Version 0.29.1-alpha generates the same materials about 3.8 times faster
([ADR-0052](docs/adr/0052-material-interpreter-loops.md)). Each recipe
instruction runs its own loop, noise is evaluated a row at a time and the wall
layers share their noise. Run `npm run bench:materials -- --base <rev>` to
compare revisions.
`npm run bench:simd` compares compiler levels and opt-in Wasm SIMD kernels; the
page stays scalar for now ([ADR-0054](docs/adr/0054-wasm-simd-materials.md)).
`npm run bench:gpu-deck` compares an opt-in WebGL2 prototype that generates the deck on
the GPU with Rust. The page keeps Rust generation
([ADR-0058](docs/adr/0058-gpu-material-prototype.md)).
`npm run bench:cm-pack` packs the built page with a context-mixing prototype into
`dist/cm/`. The page keeps deflate until the build warns at 90% of the budget
([ADR-0062](docs/adr/0062-context-mixing-prototype.md), [how to tune and switch](tools/cm/README.md)).

Version 0.28.0-alpha rebuilds the freight terminal from a
[map recipe](assets/maps/assemblies/terminal.json) ([ADR-0050](docs/adr/0050-freight-terminal-map.md)).
Past the cargo bay, the main route crosses the cargo hall to the vault. The
maintenance route climbs 20 steps west, runs north through an enclosed tunnel
4 m up and descends a ramp to rejoin it. The hidden store and its speed boost
open off the tunnel. Walk either route both ways.

Version 0.27.0-alpha reflects analytic corridor ceiling and side-strip
lighting across clean weapon surfaces, with highlights following the camera's
room orientation. Version 0.26.2-alpha filters subpixel weapon seams and grip
details while keeping random surface noise disabled. Version 0.26.0-alpha walks every map on
foot when it builds, with the player's size and step limit. It reports
unreachable rooms, leaks between floors, blocked doorways, doors no weapon in
reach can breach and routes that fail when another is closed, each with its
source field and position ([ADR-0048](docs/adr/0048-map-validation.md)). The
page is unchanged.

Version 0.25.0-alpha dresses map rooms and corridors with
[lighting and decoration themes](assets/maps/README.md#lighting-and-decoration-themes):
reusable fixtures placed by anchors, repeats and seeded scatter. The build keeps
doorways clear, works out which areas each light reaches and checks phone light
limits ([ADR-0047](docs/adr/0047-decoration-themes.md)). The page is unchanged.

Version 0.24.0-alpha adds open landings and platforms, catwalks, deck
thickness and repeated assemblies to the [map sources](assets/maps/README.md).
The new `gantry` map climbs stairs and crosses a catwalk over a tunnel. It then
descends a ramp and repeats the same assembly turned a quarter turn
([ADR-0046](docs/adr/0046-structural-operators.md)). The page is unchanged.

Version 0.22.0-alpha lets you author maps as
[versioned JSON](assets/maps/README.md): room templates, reusable assemblies,
connections, doors, pickups and decoration seeds. The build checks them and
names the file and field of each error ([ADR-0043](docs/adr/0043-map-sources.md)).
Run `npm run maps` to see the compiled maps. The page is unchanged.

Version 0.21.0-alpha built the connected rooms and their doors from
[structural records](docs/adr/0042-structural-records.md) that give the mesh
and the collision together. The lift door blocks until it clears your head.

Version 0.20.0-alpha added a faster texture setting and startup timings.
Open **Pause → Textures (reloads)** and choose **256** for a faster start,
**512** for the default or **1024** for sharper materials. The choice persists.

Under **About**, compare **Ready** across reloads. **Generation** includes
materials, geometry and lighting. **Wait** includes time spent in the initial
menu or waiting for landscape. After playing, reopen Pause to see the first
frame submission time. GPU work may finish later.
See [startup measurements](docs/adr/0041-startup.md).

The game pairs Hadal Echo’s teal corridor lighting and mint guide
strips with Black Smoker’s gunmetal and copper Splitrail. The amber reticle
turns red-orange while charging High Power.

Each Splitrail mode has its own
[energy cost, damage and piercing](docs/adr/0038-shot-damage.md) from one pool of
30 energy units. Press 2, 3 or Q, turn the mouse wheel or tap a mode above Fire
to [reshape the rifle](docs/adr/0033-compiled-weapons.md). Longrail shots cost three
units and travel at twice the speed. Hold the right mouse button or select Scope to use
its 10x scope. The [Launcher](docs/adr/0034-heavy-launcher.md) fires slow, heavy bolts
for 15 units each. Two of them break any fresh door, even a reinforced one.
The readout counts shots of the active mode.

Everything past the service bay comes from [one map file](assets/maps/level.json)
([ADR-0078](docs/adr/0078-level-map-file.md)). `BREACH=1 npm run build` builds a small
test map with a reinforced door instead.
Past the cargo bay, the [freight terminal](docs/adr/0050-freight-terminal-map.md)
offers an elevated maintenance tunnel, a cargo vault, a hidden store and a temporary speed boost.
Run `npm run plan` for its annotated plans.

Click or tap to start the [industrial score and lift sounds](docs/adr/0026-audio.md).
Choose **Mute sound** in the pause menu to silence all audio.
**Show FPS** turns the frame counter on and **Show HUD** hides the on-screen controls,
byte counter and crosshair. Without the HUD, tap the top-left corner or press Escape to pause.
See [weapon recipes and inspection steps](docs/adr/0023-weapon-recipes.md).

Each click launches one plasma bolt.
The rifle holds 30 shots and cools for three seconds when empty.

Aim at an orange cargo box and hold the secondary trigger for three seconds.
Watch the rails spread and the red-orange ball grow between them. Release at READY to launch a
larger, slower bolt that costs ten units. An early release cancels the charge at no cost.
A glowing edge spreads from the hit, vaporizing the box and its load as a small puff of steam rises.

- Concept and plan: [docs/spec/concept.md](docs/spec/concept.md)
- Decisions: [docs/adr/](docs/adr/README.md)
- [Authoring a mesh recipe](docs/adr/0018-mesh-recipes.md#authoring-a-wall-asset)
- [Adding and placing a mesh prefab](docs/adr/0019-mesh-prefabs.md#place-a-prefab-twice)
- [Authoring a room section](docs/adr/0020-room-sections.md#move-a-section)
- [Moving bay ribs and corridor pipe supports](docs/world-placements.md)
- [Adding a rifle part and assigning motion](docs/adr/0022-shared-profiles.md#add-a-rail-light)
- [One gun and its attachments](docs/spec/concept.md#one-gun-and-its-attachments)
- [Adding an attachment](docs/adr/0033-compiled-weapons.md#add-an-attachment)

## Size

Run `npm run system-size` to compare each system with the
[rough budget](docs/spec/concept.md#rough-budget). It rebuilds the release page,
prints bytes and KiB by system and component, and saves the estimates in
`target/system-size.json`. The total and remaining bytes are exact. Shared
compression and inlining make the breakdown approximate. See
[ADR-0045](docs/adr/0045-system-size.md) for how to interpret it.

[Measure an asset, its variant and another placement](docs/adr/0025-asset-size.md) with `npm run asset-size`.

`npm run build` prints this table and fails if the page goes over budget.

| Part | Raw bytes | Compressed |
|---|---:|---:|
| HTML + boot script | 764 | 764 |
| JS + shaders | 53,750 | 22,639 |
| wasm | 78,563 | 38,727 |
| Payload (JS + wasm together) | 132,316 | 63,317 |
| **dist/index.html** | | **64,081 (65.2% of the budget)** |

For the first comparison, save the base revision's packed page outside `dist/` because it
does not have a JSON report yet. Keep Node, rustup, npm dependencies and build options the
same for both builds:

```sh
npm run build
cp dist/index.html /tmp/96k-base.html
git switch <candidate-revision>
npm run build
npm run compare-size -- /tmp/96k-base.html
```

After that, save a JSON report outside `dist/` while on a revision with this reporting
option, then switch to the next revision and compare:

```sh
node tools/build.mjs --report /tmp/96k-base-size.json
git switch <next-revision>
npm run build
npm run compare-size -- /tmp/96k-base-size.json
```

For **architecture-only PRs**, aim for zero growth. Run
`npm run compare-size -- /tmp/96k-base-size.json --architecture` and report both
final HTML byte counts and the signed delta. Explain any increase. Above **+100 B**,
also include the measured result of at least one optimization attempt and why the
remaining cost is worthwhile. The warning leaves the exit code unchanged.
The 98,304-byte build limit still applies to every PR.

The comparison reports the final `index.html` byte delta and, for JSON reports, raw and
packed component deltas. Component measurements are diagnostic and do not add up to the
page size: JavaScript and Wasm compress together in the final payload. Reports are JSON
files outside the shipped page; `dist/index.html` remains the only game page. A missing or
invalid baseline makes the comparison command fail with a diagnostic.

The page shows its own size in the top-right corner, as the browser received it, and that
text is a link that downloads the unchanged file. `curl -s <address> | wc -c` gives the same
number. Saving the page with the browser's *Save page as* in "complete" or "single file" form
gives a bigger copy that does not run: the browser rewrites the page and stores the compressed
payload as text, which turns many of its bytes into two or three
([ADR-0003](docs/adr/0003-self-reading-page.md)).

What Phase 0 generates: nine 512 x 512 texture layers (deck plates, three wall panel layouts,
riveted dark metal, pipe steel, light panels, cargo containers, light strips), each with
colour, gloss, metalness, a normal map and emission. All seven material programs together are
862 bytes before compression. Gloss is set from perceptual roughness and varies with wear,
dust and oil: worn deck paint and polished steel are smoother, grime and dust are matte, and
now and then the deck has a patch of fresh oil. Wall panel seams are narrow machined grooves with a dark floor between two lit bevels, and grime keeps close to them. Paint chips off the raised edges of wall
panels and cargo corrugation to bare steel, with a little rust on dirty cargo. A shared 256 x 256 detail texture adds grain, scratches and
pitting to non-emissive materials. A second sample adds larger scores, stretched along
pipes and softer on deck plates ([ADR-0014](docs/adr/0014-material-detail.md)).
Pipe joints repeat every 2 m along the pipe.
Both samples use trilinear filtering. The arrays add 8x anisotropic filtering
([ADR-0013](docs/adr/0013-texture-filtering.md)). The canvas uses up to 2 device pixels per CSS pixel.
The shader shuffles and mirrors whole 1 m panels on the deck, vault and end
walls. Straight side walls follow the 8 m rib spacing: each section starts
with an X-braced plate and long plain runs lead to a ribbed plate, hatch and
upper vent near the wall's service assembly. World-space runoff and base grime
continue across panel seams. See
[ADR-0009](docs/adr/0009-panel-shuffle.md) for the layout and sampling details.
The wall textures reuse paired ribbed and access-hatch panels (1 × 2 m) and
X-braced 2 × 2 m plates. The scene has 30,204 vertices, including the
corridor’s vaulted cross-section, ribs, pipes, clamp collars, bolt heads, framed
vents, hanging lights, ladder cable trays, doors and cargo. Crates and buttresses have
chamfered vertical edges. The 32,768-vertex buffer has 2,564 slots free. The corridor’s teal lamps and single rust-red lamp cast live shadows.
The service bay is lit teal. Each terminal room takes its lights and its ribs, strips and
pipes from its map ([ADR-0081](docs/adr/0081-dress-the-terminal.md)): cyan lamps, with orange-red ones along
the main route and blue-teal strips along the upper one. The six lights nearest the player's
room are shaded at a time ([ADR-0064](docs/adr/0064-one-light-table.md)).
Beyond the lift, the bay samples the corridor’s central bounce probes. Corridor bounce light is baked into a grid of probes at load
([ADR-0008](docs/adr/0008-baked-bounce-light.md)). Where crates, buttresses, ribs and walls
meet the surface below them, a contact map baked from their footprints darkens the bounce
light within 20 cm ([ADR-0010](docs/adr/0010-contact-map.md)).

## Versions

Versions follow [Semantic Versioning](https://semver.org/). Before 1.0.0 any release may
change anything. The version is in `package.json`, shown in the page title, and listed in
[CHANGELOG.md](CHANGELOG.md). Releases are tagged `vX.Y.Z` on `main`.

## Build

Needs Node.js 22 or newer and [rustup](https://rustup.rs/). The first build installs
the Rust version and `wasm32-unknown-unknown` target pinned in `rust-toolchain.toml`.

```sh
npm install
npm run build   # writes dist/index.html
npm run compare-size -- /path/to/base-size.json  # compare current build with a saved report or .html
npm test        # builds, then checks size, unpacking, determinism and collision
npm run test:rust  # only the Rust unit tests; test:page builds and runs the rest. CI runs both at once
npm run serve   # serves dist/ on port 8000
npm run map     # top-down connected level, with and without annotations
npm run shot    # screenshots in headless Chromium (desktop + Pixel 7); needs Playwright
npm run shot:pipe-support-x  # fixed oblique view of the +X pipe bracket near z=2
npm run shot:flashlight  # five fixed views, each with the flashlight off and on
npm run shot:weapon-light  # the weapon in light, in a crate's shadow and at a wall
```

The isolated weapon benchmark has a separate setup and troubleshooting guide:
[bench/weapon-mesh/README.md#toolchain-setup](bench/weapon-mesh/README.md#toolchain-setup).

### Top-down map

After `npm ci`, install the optional browser tools with
`npm install --no-save --package-lock=false playwright` and `npx playwright install chromium`.
Alternatively, set `CHROMIUM` to an existing Chromium executable with Playwright installed.

Run `npm run map` to rebuild the connected diagnostics level and render it at
50 pixels per metre. The command writes `dist/shots/level.png` (labels, doors,
spawn and scale) and `dist/shots/overhead.png` (plain cutaway). It leaves the
packed game unchanged. The map follows the floor and door geometry of the
straight connected layout. Adjacent runs of equal width share a label.
The view hides ceilings and adds fill light behind the reinforced door.

For fixed-camera screenshots, sampling comparisons and source maps, see
[material diagnostics](docs/material-diagnostics.md) (`npm run diagnostics`, and
`npm run filtering` for texture filtering and mip bias).

`node tools/build.mjs --debug` keeps the JS readable.

## Controls

| | Desktop | Touch screen |
|---|---|---|
| Pause and read About | Esc or P | Tap Pause |
| Move | W A S D or arrow keys | Drag on the left half of the screen |
| Look | Mouse (click to lock the pointer) | Drag on the right half |
| Plasma bolt | Left click | Tap or drag Fire, then release |
| High Power bolt | Hold right mouse for three seconds and release | Select High Power, hold Fire until Ready, then release |
| Toggle under-barrel flashlight | F | Tap Light |
| Inspect or return to aim | I | — |
| Reload | R | Tap Reload |
| Open or close nearby door | E | Tap Open or Close above Fire |

Mobile play requires landscape. Where orientation lock is unavailable, rotate
the device to resume. Power sits between Light and Reload. Normal bolts travel
at 125 m/s and High Power bolts at 62.5 m/s. Reload starts the same three-second
cooldown as emptying the magazine.
Normal costs one unit; High Power costs ten and needs a three-second charge.
Drag Fire to aim while moving with your other thumb. Release Normal at any time;
hold High Power until Ready, then release. The Open or Close button appears just
above Fire when a door is in reach. Tap Cancel or slide onto it and lift to abort. A drag
starting elsewhere on the right only aims, even if it crosses Fire. Touching the
playfield requests full screen where supported.

- The desktop right mouse button still charges for three seconds; the left
  mouse button fires one primary shot.
- **Tap controls** also work with Tab and Enter or Space. Toggle directions,
  press Stop to clear them and use the arrows to aim. Through a scope each arrow
  step turns less, by the zoom. Normal fires on one Fire
  activation. For High Power, activate Fire once to charge and again at Ready to
  release. High Power requires ten units. Pause or losing focus clears held
  actions.

Pause saves the tap-controls preference on Resume when storage is available.
See the [mobile control checks](docs/mobile-controls.md) for coverage and limitations.

Choose **Show FPS** in the pause menu, or add `?debug` to the URL, to show frames per second, the
average and worst frame time, and the GPU's time per frame where the browser can measure it. Add `#shadows` to the address to redraw the
shadow maps every frame and compare
([ADR-0007](docs/adr/0007-shadow-maps-on-demand.md)).

## Try it on an Android phone

The page unpacks itself by reading its own file ([ADR-0003](docs/adr/0003-self-reading-page.md)),
so it must be served over HTTP, not opened as a file.

- **USB (best for development):** `npm run serve`, then `adb reverse tcp:8000 tcp:8000`, and
  open `http://localhost:8000/` in Chrome on the phone. `chrome://inspect` on the computer
  shows the phone's console and profiler.
- **Same Wi-Fi:** `npm run serve` prints the computer's address, for example
  `http://192.168.1.20:8000/`. This works for Phase 0 but is not a secure origin, so later
  features (`AudioWorklet`, WebGPU) will need `localhost` or HTTPS.
- **HTTPS:** every push to `main` that passes the tests is published to GitHub Pages:
  <https://teemuvirkkala.github.io/96k-fps/>.

## Layout

```
build.rs, rooms.rs  validate sections and emit placement calls during the Cargo build
src/graph.rs        host room-graph compiler: openings, connectors, checks and lowering
src/validate.rs     host map validation on foot: gates, leaks, obstructions and routes
src/structure.rs    structural records: one expansion into mesh, solids and supports
src/lib.rs          Wasm exports and static storage
src/math.rs         shared numeric helpers
src/materials.rs    texture programs and material generation
src/encode.rs       2048² material layers as ETC2 or BC blocks
src/geometry.rs     mesh primitives
src/world.rs        corridor construction and contact map
src/lamps.rs        host light table: every lamp, the rooms it reaches and its bounds
src/lighting.rs     baked probe lighting and the choice of lights per frame
src/clock.rs        the game's clock: pauses, hitches and ticks
src/gameplay.rs    collision and player state
src/ray.rs          shots against the drawn triangles, and sight against the collision
src/layout.rs       memory layout and constants shared by Rust, JS, GLSL and tests
src/game.js         start-up, frame loop and calls into Wasm
src/renderer.js     WebGL programs, textures, targets and passes
src/effects.js      state of glass, hit flash, steam and vaporization
src/refine.js       larger material maps from a worker, uploaded and swapped in
src/input.js        keyboard, pointer, touch, pause and firing controls
assets/weapons/        versioned JSON recipes, assemblies, finishes and shared gun settings
src/weapon-catalog.js  host recipe resolution and validation
src/wrc1.rs         Rust weapon mesh decoder and generator
src/overlay.js      weapon drawing in the room's pass and the 2D overlay
src/hud.js          page size, download link and error display
src/render.js       WebGL shader and post-process helpers
src/shaders/        vertex and fragment shaders, and the lighting they share
tools/build.mjs     compile, minify, compress, pack into dist/index.html
tools/glsl-min.mjs  standalone GLSL minifier used by the build
tools/wasm.mjs      wasm-opt passes and short export names
tools/weapon-finishes.mjs  weapon finishes and grooves from JSON to GLSL
tools/serve.mjs     local server
tools/shot.mjs      headless browser screenshots
tools/shader-compare.mjs  pixel comparison of readable and minified shaders
test/               size, unpacking, determinism and collision tests
docs/spec/          concept, plan and open questions
docs/adr/           decisions
```

## License

[MIT](LICENSE)
