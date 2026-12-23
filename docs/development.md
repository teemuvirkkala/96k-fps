# Development

Needs Node.js 22 or newer and [rustup](https://rustup.rs/). The first build installs the Rust
version and the `wasm32-unknown-unknown` target pinned in `rust-toolchain.toml`.

## Build and test

```sh
npm install
npm run build      # writes dist/index.html and prints its size
npm test           # builds, then runs every test
npm run test:rust  # only the Rust unit tests
npm run test:page  # builds, then runs the other tests; CI runs both parts at once
npm run serve      # serves dist/ on port 8000
```

- Passing tests print only dots, and failures print in full. `target/test.log` has the name and
  time of every page test in the last run.
- `npm run test:rust -- enemy` runs only the Rust tests with `enemy` in their name.
- `node --test --test-reporter=dot test/input.test.mjs` runs one file against the last build.
- `node tools/build.mjs --debug` keeps the JS readable.
- `BREACH=1 npm run build` builds a small test map with a reinforced door instead of the level.
- `WALKER=1 npm run build` builds the level with an enemy on legs, which starts beside you.
- [Page size](size.md) tells how to compare two builds. [`npm run compare-level`](#compare-the-level)
  shows what a change did to the level, and [`npm run compare-weapons`](#compare-the-weapons) what it
  did to the weapons.

CI runs the tests and the first three browser checks below on every pull request. `main` is
published to <https://teemuvirkkala.github.io/96k-fps/> when all of them pass.

The version is in `package.json` and shown in the page title. Versions follow
[Semantic Versioning](https://semver.org/). Before 1.0.0 any release may change anything.

## Browser checks

These need Playwright, which is not in `package.json`:

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
```

The screenshots go to `dist/shots/`. `npm run shot` and the `test:` commands open the last
build, so run `npm run build` first.

| Command | What it does |
|---|---|
| `npm run shot` | Opens the page as a desktop and a Pixel 7, walks and saves screenshots. Fails on page errors |
| `npm run test:worker` | Loads larger textures from the worker, crashes it and loses the WebGL context. Add `-- --all` for every fault after changing `src/refine.js` |
| `npm run shot:weapon-light` | The weapon in light, in a crate's shadow and at a wall |
| `npm run shot -- --weapons` | Every weapon mode, aimed and inspected |
| `npm run shot -- --suit` | Health and shield on the gun and in the lens, from full to the restart |
| `npm run shot -- --crawler` | The crawler at work, warning, charging, recovering and as a wreck |
| `npm run shot -- --walker` | The strider on the floor, the stairs and the ramp, and as a wreck. Needs a build with `WALKER=1` |
| `npm run shot -- --connected` | Fixed views through the level |
| `npm run shot:flashlight` | Five fixed views, each with the flashlight off and on |
| `npm run shot:pipe-support-x` | One pipe bracket at an oblique angle |
| `npm run shot:materials` | The weapon finishes under a sweep of light |
| `npm run view -- --at x,z,yaw,pitch` | The picture, lamps and shading cost [from any place](#from-any-place) |
| `npm run test:view` | Checks `npm run view` around the damaged bay door: its lamps, its counts and that counting leaves the picture alone |
| `npm run test:frame-bench` | Runs every step of the [frame test](#where-the-time-goes) briefly. Its times mean nothing here |
| `npm run test:blocks` | Compares the compressed 2048² maps with the uncompressed ones |
| `npm run test:precision` | Draws fixed views as written and with every `mediump` step rounded to 16 bits, and fails if they differ visibly. Run it after changing `room.frag`, `gun.frag` or `light.glsl` ([limits](#16-bit-arithmetic)). Builds its own page |
| `npm run shader-compare` | Compares the pixels of the readable and the minified shaders |
| `npm run diagnostics`, `npm run filtering` | [Material diagnostics](material-diagnostics.md): fixed cameras, sampling and source maps |

To look at frame times, choose **Show FPS** in the pause menu or add `?debug` to the address.
`#shadows` redraws the shadow maps every frame ([ADR-0007](adr/0007-shadow-maps-on-demand.md)),
`#bilinear` turns off cubic magnification ([ADR-0055](adr/0055-cubic-magnification.md)) and
`#nodepth` shades hidden surfaces too ([ADR-0091](adr/0091-depth-first.md)).

### Where the time goes

A slow frame is the GPU's. JavaScript and Wasm together took a median of 0.3 ms per frame standing,
walking and firing, and 1.1 ms while a charge draws its arcs (0.50.1-alpha, Chromium on a cloud
machine). On the phone below they took 1.5 ms. Do not measure the CPU again unless a change adds
work per frame to `src/game.js`, `src/overlay.js`, or `step` and `view` in `src/lib.rs`.

Software rendering does not predict what a phone's GPU finds expensive. To measure a phone, open the
[frame test](https://teemuvirkkala.github.io/96k-fps/bench/) on it and copy the table. It runs the
published game with one thing switched off at a time: the gun, multisampling, the lamps and so on.
The build writes the page to `dist/bench/`, and the game itself holds no code for it. To add a run,
extend `RUNS` in `bench/frame/runs.js`.

A OnePlus 8T (Adreno 650, 120 Hz, Android 14, Chrome 159) at the start of the level, 1532 x 720 with
1024² textures, took 30.8, 30.9 and 30.9 ms per frame in three tests (0.51.0-alpha twice, #290, and
0.52.3-alpha, #293). The change when one thing is off:

| Switched off | Test 1, ms | Test 2, ms | Test 3, ms |
|---|---:|---:|---:|
| All room shading | -14.3 | -14.3 | -14.1 |
| Fine metal finish, cubic filter | -12.5 | -12.4 | -12.3 |
| Fine metal finish | – | – | -12.1 |
| Fine metal finish, code kept but unused | – | – | -3.2 |
| Cubic filter | – | – | -1.0 |
| Half of the pixels | -12.2 | -12.1 | -12.2 |
| All lamps | -10.5 | -10.5 | -10.8 |
| 4x multisampling | -6.6 | -6.6 | -7.0 |
| Bloom, HDR and gun contact shade | -4.3 | -4.8 | -4.6 |
| Shadow lookups | -3.8 | -3.5 | -4.1 |
| Gun | -2.4 | -2.2 | -2.4 |
| Lamps 5 and 6, behind the door | -0.8 | -1.0 | -1.2 |
| Depth-first drawing | +6.6 | +6.5 | +6.0 |
| Gun contact shade | -0.7 | noise | noise |
| Lamp flicker uploads, buttons and crosshair | noise | noise | noise |

- The target is 60 fps, or 16.7 ms ([ADR-0095](adr/0095-frame-rate-target.md)).
- The rows overlap, so they do not add up.
- Pixels limit the frame.
- **Code costs a phone time even where it does not run.** Running the finish took 3.2 ms, on the 27% of
  the room's pixels that have it. Having its code in the shader took about 9 ms more, on all of them.
  So `src/renderer.js` compiles `room.frag` twice, and only the metal's program holds the finish. Keep
  heavy code that few pixels need out of the shader that all of them use.
- These tests are from before that split. The row **Separate program for the metal finish** now puts the
  code back in the other program, so what it adds is what the split saves.
- The row **Other surfaces' code out of metal** puts the walls', lamps' and indicators'
  code back in the metal's program, and **Flashlight skipped while off** works it out for
  every pixel again (0.52.6-alpha). What they add is what the shaders save. No phone has measured them.
- Three rows try cheaper shadows, which the game does not have yet, so a minus is what they would
  save. **Highlight of lamps in full shadow** keeps the picture. **2 of the 4 shadow reads** and
  **3 of the 4 shadow reads** leave 2 and 1, with slightly different and harder shadow edges.
- The test stands at the start of the level, so it cannot show what the terminal saves by not reading
  bounce light and contact shade that it replaces.
- With 1024² textures no pixel in that view runs the cubic filter, so its row shows only what its code
  costs the others.
- Lighting and colours are `mediump`, which a phone can work out in 16 bits (0.52.5-alpha). The row
  **16-bit lighting** puts them back in 32, so what it adds is what 16 saves. No phone has measured
  it yet. [How to check a `mediump`](#16-bit-arithmetic).
- The gun is cheap, though its vertices are most of the frame's.
- Frames of over 1.5 times the median come about 0.1 s apart and take up to 66 ms. Uploads do not
  cause them: no lamp flickered during the normal runs. The cause is open (#307). Each row now shows
  its own long frames, over 1.6 times its median, its worst frame and its longest JS and Wasm time.

### 16-bit arithmetic

Desktops and SwiftShader work out `mediump` in 32 bits, so `npm run shot` cannot show a value that
needed them. `src/shaders/light.glsl` says which values do. `npm run test:precision` rewrites the
shaders so that every `mediump` step is rounded (`tools/glsl-half.mjs`). It compares the pictures
and saves them to `dist/shots/precision/`. Each run also draws one view with everything in 16 bits
and fails if that passes.

```sh
npm run test:precision -- --at 1,-38,-.5,-.5 --size 1280x720   # one place, another size
```

- It assumes the least that GLSL allows, so a phone may be more exact but not less. The one
  exception is `mediump` integers: it keeps them in 32 bits.
- It covers the room and the gun, not the bloom and tone mapping in `post.frag`.
- It says nothing about speed. Only a phone does.

### From any place

`npm run view` draws the built level with the gun, as the game does, and lists the lamps that Rust
lights from there with their power. This compares both sides of the damaged bay door:

```sh
npm run view -- --at 0,-12.2,0,-.33 --at 0,-13.3,0,-.33 --count
```

| Option | Meaning |
|---|---|
| `--at x,z,yaw,pitch[,feet]` | The camera in render metres and radians, and the height of the feet. Repeat it to compare places |
| `--count` | How often each pixel is shaded, for the room without the gun and for the gun, with heat maps: black is 0, blue 1, green 2, yellow 3 and white 4 or more |
| `--time` | The median frame time. Only comparable on one machine |
| `--hash nodepth` | Opens the page with that switch, or with `bilinear` or `shadows` |

The counts follow the depth test. A phone GPU that shades before that test shades more, so they do
not replace a measurement on a phone.

### Top-down map

`npm run map` draws the level from above at 50 pixels per metre. It writes `dist/shots/level.png`,
with labels, doors, spawn and scale, and `dist/shots/overhead.png` without them. The view hides
the ceilings and adds fill light behind the reinforced door. Adjacent runs of equal width share a
label. The packed game is unchanged.

`npm run maps` lists the compiled [maps](../assets/maps/README.md) and `npm run plan` draws
annotated plans of the freight terminal.

## Compare the level

`GOLDEN` in `test/build.test.mjs` says that the content changed. This says what changed, so run it
after a refactor or a map edit:

```sh
npm run compare-level                 # against where the branch left main
npm run compare-level -- <revision>   # against a commit, branch or tag
```

It builds the revision and the working tree, new files included, in folders of their own under
`target/`. The working tree, the index and the branch stay as they are. A built side is kept, so
the next comparison with it is quicker. Claude has the same tool as
[`compare_level`](wasm-preview.md).

| Row | Says |
|---|---|
| mesh | Triangles that moved, look different in place or are only in one build, with their material layer and place. Their order does not matter |
| solids, supports, entities, player start, lights | What moved, changed in place, or is only in one build |
| bounce light, contact map | How many points differ, the largest difference and where |
| budget, page | Before, after and the change, if there is one |

- Nothing is fetched, so run `git fetch origin main` first if the clone is old.
- Without a change the answer is one line. Its solids include the supports, its entities the player
  start and its probes the contact map.
- Places are centimetres, as in `assets/maps`. Materials' pixels are not compared.
- A long list is cut and says so. Add `--all` to see every line.
- A revision from before this tool does not give its solids and supports, and the answer says so.
  Revisions before 0.46.1-alpha, which packed the lights, are too old to read.

## Compare the weapons

Run `npm run compare-weapons` after a change to `assets/weapons` or the weapon compiler, before the
tests. It takes the same arguments as `compare-level`, and each side is built by its own compiler. Claude
has the same tool as [`compare_weapons`](wasm-preview.md).

| Row | Says |
|---|---|
| each weapon | The vertices it draws, and the triangles that moved, look different or are only in one build |
| rows | Those removed, added and changed, by the path that `changes` in the previews takes, and which weapons draw them if not all |
| recipe of all together | The compiled bytes, and the vertices with every weapon's own parts, which the vertex limit counts |
| other fields | Finishes, warps, rules and the like |
| recorded in tests | The mesh hashes and vertex counts to update, old and new. "Not there yet" marks a test file without the new value |

## Benchmarks

| Command | Compares |
|---|---|
| `npm run bench:materials -- --base <rev>` | Material generation with another revision |
| `npm run bench:worker` | The texture worker with main-thread generation and two workers ([ADR-0056](adr/0056-material-worker.md)) |
| `npm run bench:simd` | Compiler levels and Wasm SIMD ([ADR-0054](adr/0054-wasm-simd-materials.md)) |
| `npm run bench:gpu-deck` | Generating the deck on the GPU with Rust ([ADR-0058](adr/0058-gpu-material-prototype.md)) |
| `npm run bench:cm-pack` | A context-mixing packer with deflate ([how to tune and switch](../tools/cm/README.md)) |
| `npm run bench:weapon` | Weapon mesh generators ([setup](../bench/weapon-mesh/README.md#toolchain-setup)) |

## Try it on an Android phone

The page unpacks itself by reading its own file ([ADR-0003](adr/0003-self-reading-page.md)), so
serve it over HTTP. It does not run when opened as a file.

- **USB (best for development):** `npm run serve`, then `adb reverse tcp:8000 tcp:8000`, and open
  `http://localhost:8000/` in Chrome on the phone. `chrome://inspect` on the computer shows the
  phone's console and profiler.
- **Same Wi-Fi:** `npm run serve` prints the computer's address, for example
  `http://192.168.1.20:8000/`. This is not a secure origin, so features like `AudioWorklet` and
  WebGPU need `localhost` or HTTPS.
- **On the phone alone:** run a static server in Termux and open `localhost`.
- **HTTPS:** <https://teemuvirkkala.github.io/96k-fps/> is the latest `main`.

## Guides

- [Adding an attachment](adr/0033-compiled-weapons.md#add-an-attachment)
- [Adding a rifle part and assigning motion](adr/0022-shared-profiles.md#add-a-rail-light)
- [Editing the sound effects](../assets/sounds/README.md)
- [Weapon sounds and how to inspect them](adr/0023-weapon-recipes.md)
- [Editing the level: rooms, connections, fixtures and themes](../assets/maps/README.md)
- [Previewing materials, weapons, enemies and maps](wasm-preview.md), with Claude or in Wasm
- [Fitting a material or a sound to a target](recipe-fitting.md)

## Layout

```
build.rs, rooms.rs     host build: compiles and checks the map, emits its records and bounds
assets/maps/           map recipes
assets/enemies/        enemy recipes
assets/weapons/        weapon recipes, assemblies, finishes and shared gun settings
assets/materials/      material recipes and the texture layer of each
assets/sounds/         the numbers of every sound effect
src/lib.rs             Wasm exports and static storage
src/layout.rs          memory layout and constants shared by Rust, JS, GLSL and tests
src/clock.rs           the game's clock: pauses, hitches and ticks
src/gameplay.rs        weapon rules, damage and the player's state
src/health.rs          the player's health, shield and restart
src/enemy.rs           enemies: states, physics, model and moving parts
src/walker.rs          enemies with legs: route, steps and inverse kinematics
src/movement.rs        walking, falling and collision
src/limits.rs          the player's body and movement limits, shared with the map checks
src/math.rs            maths without the standard library
src/entity.rs          crates, lamps, doors and pickups in one table
src/ray.rs             shots against the drawn triangles, and sight against the collision
src/materials.rs       runs the compiled materials and generates their maps
src/encode.rs          2048² material layers as ETC2 or BC blocks
src/geometry.rs        mesh primitives
src/world.rs           expands the level's records, doors and the contact map
src/lighting.rs        baked probe lighting and the choice of lights per frame
src/weapon_mesh.rs     the weapon's buffers and compiled recipe, around wrc1.rs
src/wrc1.rs            weapon mesh decoder and generator
src/audio.rs           music and sound effects
src/maps.rs            host: reads the map recipes
src/graph.rs           host: joins rooms through openings and connectors
src/validate.rs        host: walks each map on foot
src/structure.rs       structural records: one expansion into mesh, solids and supports
src/scatter.rs         seeded copies of records, placed by the host and expanded in Wasm
src/lights.rs          light coverage and probes per elevation of a room graph
src/lamps.rs           host: every lamp, the rooms it reaches and its bounds, packed per level
src/light_pack.rs      a level's packed lights, unpacked at load
src/build_cache.rs     host: reuses compiled maps when no input changed
src/preview.rs         development only: exports for the recipe previews
src/bench.rs           benchmarks only: runs material layers one at a time
src/simd.rs            benchmarks only: four-lane material kernels
src/tests/             Rust unit tests, named after the file they test
src/weapon-catalog.js  host: resolves and checks the weapon recipes
src/weapon-source.js   host: reads the weapon recipe files
src/weapon-rows.js     host: checks named shape rows and expands mirrors, repeats and rings
src/weapon-data.js     host: motion tracks and accessories that recipes name, and the limits of sounds
src/sound-cues.js      host: reads and checks the sound effects
src/splitrail.js       host: builds the parts of the base gun
src/attachments.js     host: builds the parts of the attachments
src/weapons.js         the weapon table: motion, warps and parts of each mode
src/game.js            start-up, frame loop and calls into Wasm
src/input.js           keyboard, pointer, touch, pause and firing controls
src/renderer.js        WebGL programs, textures, targets and passes
src/render.js          WebGL shader and post-process helpers
src/effects.js         state of glass, hit flash, steam and vaporization
src/refine.js          larger material maps from a worker, uploaded and swapped in
src/bolt.js            looks of a shot: bolt size, recoil and spread
src/overlay.js         weapon drawing in the room's pass and the 2D overlay
src/hud.js             page size, download link and error display
src/audio.js           Web Audio playback
src/shaders/           vertex and fragment shaders, and the lighting they share
tools/                 the build and the commands above
test/                  the tests that `npm test` runs with Node
bench/                 benchmark sources and recorded results; frame/ is the phone's frame test page
docs/spec/             concept, plan and open questions
docs/adr/              decisions
```
