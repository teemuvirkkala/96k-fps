# Development

Needs Node.js 22 or newer and [rustup](https://rustup.rs/). The first build installs the Rust
version and the `wasm32-unknown-unknown` target pinned in `rust-toolchain.toml`.

## Recipe formatting

Run `npm run format:recipes -- assets/materials/light-panel.json` after installing dependencies,
substituting the recipe paths you changed. It puts each field on a line of its own, so that rows
read well on a phone and a diff shows the field that changed. Short lists such as colours stay on one line. The `recipe-format` pull request check runs Prettier
on added, copied, renamed and modified JSON files under `assets/`. Leave other recipes as they are.

## Build and test

```sh
npm install
npm run build      # writes dist/index.html and prints its size
npm run build:core # writes dist/core/index.html, the core page
npm run build:minimal # writes dist/minimal/index.html, the minimal page
npm run build:walkable # writes dist/walkable/index.html, the walkable page
npm run build:interior # writes dist/interior/index.html, the interior page, and its test page
npm test           # builds all five, then runs every test
npm run test:rust  # only the Rust unit tests
npm run test:page  # builds all five, then runs the other tests; CI runs both parts at once
npm run serve      # serves dist/ on port 8000
```

- Passing tests print only dots, and failures print in full. `target/test.log` has the name and
  time of every page test in the last run.
- `npm run test:rust -- enemy` runs only the Rust tests with `enemy` in their name.
- `node --test --test-reporter=dot test/input.test.mjs` runs one file against the last build.
- `node tools/build.mjs --debug` keeps the JS readable.
- `BREACH=1 npm run build` builds a small test map with a reinforced door instead of the level.
- `WALKER=1 npm run build` builds the level with an enemy on legs, which starts beside you.
- `CORE=1 npm run build` is `npm run build:core`: [one room without the game](spec/concept.md#the-core-page).
  It writes to `dist/core/` and `target/core/`, so the build of the game stays as it is.
  `MINIMAL=1` is the same for `npm run build:minimal` and [the minimal page](spec/concept.md#the-minimal-page),
  `WALKABLE=1` for `npm run build:walkable` and [the walkable page](spec/concept.md#the-walkable-page),
  and `INTERIOR=1` for `npm run build:interior` and [the interior page](../src/applications/interior/README.md).
- `npm run island -- 1 2 3` draws the islands of these seeds from above into `dist/islands.png` and
  lists their land, peaks and plants. Alone it draws the map's own.
- `npm run music -- shore --seed 1 2 3` writes the music with these seeds to WAV files in
  `dist/music/` ([styles](../assets/music/README.md)). Alone it writes what the game plays.
- [Page size](size.md) tells how to compare two builds.
  [`npm run compare-builds`](#compare-with-a-revision) names everything generated that a change
  touched.

The version is in `package.json` and shown in the page title. The interior page has
[its own](../src/applications/interior/README.md#versions). Versions follow
[Semantic Versioning](https://semver.org/). Before 1.0.0 any release may change anything.

### What CI runs

A pull request runs every test, and the browser checks of `CHECKS` in `.github/checks.mjs` that have not
passed before with the same built page, tools and command. The version in a page's title does not count.
A check that builds from the sources itself, such as the weapon's light, runs again when those change.
The run's summary lists the checks and strikes out those that it left out.

`main` runs no test again if a pull request passed with exactly the same files. It builds them and
publishes them to <https://teemuvirkkala.github.io/96k-fps/>. Otherwise it runs what a pull request
does, and publishes when all of it passes.

What has passed is an artifact, named after a hash of what the check depends on. To run a check again
all the same, delete its artifact `passed-…`, or `tested-…` for all of `main`. A new check is a row of `CHECKS`:
name every page and script that it uses, or CI leaves it out when it should not.

The [frame test](#where-the-time-goes) draws all of its runs in `.github/workflows/frame-test.yml`, once a week, when
`bench/frame/` or its tools change, and by hand from the **Actions** tab. For every other change CI runs
`npm run test:frame-bench -- --short`.

CI shares the output of `npm run build:pages` across the browser checks and Node test shards.
After that build, run one shard with `node --test --test-shard=1/4 test/*.test.mjs`.
The size comparison reuses reports from the exact base commit or builds that commit on a cache miss.

### What each page needs

An application is one entry of `pages` in `tools/build.mjs`, which names its script, crate root, shaders and
[modules](spec/concept.md#the-boundary). The build then reads only what that page takes in:

| Page | Command | Modules | Its own files | What the build reads besides |
|---|---|---|---|---|
| Game | `npm run build` | level, shadows, post, input, audio | `src/applications/game/`, `src/entity.rs` | all of `assets/` but `core-page/` |
| Core page | `npm run build:core` | level, shadows, post, input | `src/applications/core/`, `assets/core-page/` | the map compiler, `assets/materials/` |
| Walkable page | `npm run build:walkable` | movement, environment, lighting, input | `src/applications/walkable/` | nothing |
| Interior page | `npm run build:interior` | movement, post, input | `src/applications/interior/` | nothing |
| Minimal page | `npm run build:minimal` | none | `src/applications/minimal/` | nothing |

- A page also gets [what its modules need](spec/concept.md#the-boundary), from `NEEDS` in `tools/modules.mjs`: the
  walkable page has collision with movement. A module that is not in that list does not exist for the page.
- `src/layout.rs` has a section for the core, each module, the interior page and the game. A page gets the core's, those of
  its modules and its own. Rust that uses a value of another layer does not compile, and the test below finds it in JS and GLSL.
- The minimal, the walkable and the interior page are built with the Cargo feature `bare`, which only `build.rs` reads: it leaves out the
  map compiler, `rooms.rs` and all that it includes.
- The map compiler checks every object that a map can hold, so the host also compiles the types of the
  game's in `src/entity.rs` for the core page. They are not in its Wasm.
- `test/boundary.test.mjs` lists the files of the four pages without the game, copies them alone to a temporary folder,
  builds there, and compares the bytes with `dist/`. Then it adds uses of the game and of other modules in
  Rust, JS, GLSL and generated files, and each must stop the build. Add a file that a page needs to its list.

To give a page sound, [take in the audio module](spec/concept.md#the-audio-module).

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
| `npm run shot:core` | Opens the core page on both, walks into a wall and turns around. Needs `npm run build:core` |
| `npm run shot:minimal` | Opens the minimal page on both, upright and turned. Fails unless each face of the solid is where the camera sees it, and on any request besides the page. Needs `npm run build:minimal` |
| `npm run shot:walkable` | Opens the walkable page on both, walks into a wall and turns around. Needs `npm run build:walkable` |
| `npm run shot:interior` | Opens the interior page on both ([what it checks](../src/applications/interior/README.md#build-and-test)). Needs `npm run build:interior` |
| `npm run test:worker` | Loads larger textures from the worker, crashes it and loses the WebGL context. Add `-- --all` for every fault after changing `src/modules/materials/refine.js` |
| `npm run shot:weapon-light` | The weapon in light, in a crate's shadow, at a wall and with a red display |
| `npm run shot -- --weapons` | Every weapon mode, aimed and inspected |
| `npm run shot -- --suit` | Health and shield on the gun and in the lens, from full to the restart |
| `npm run shot -- --crawler` | The crawler at work, warning, charging, recovering and as a wreck |
| `npm run shot -- --walker` | The strider on the floor, the stairs and the ramp, and as a wreck. Needs a build with `WALKER=1` |
| `npm run shot -- --island` | The airlock, its lock and the door as it opens, then the island from fixed places. Add `--seed 7` for another one |
| `npm run shot -- --connected` | Fixed views through the level |
| `npm run shot -- --lamps` | Draws doorways, the lift, the crawler, a dissolving crate and the gun with the lamps of each room and with every lamp, and fails if a pixel differs. The Rust tests check the lists, so run it after changing how the shaders read them. Add `--quick` for the two places that CI draws |
| `npm run shot:flashlight` | Five fixed views, each with the flashlight off and on |
| `npm run shot:pipe-support-x` | One pipe bracket at an oblique angle |
| `npm run shot:materials` | The weapon finishes under a sweep of light |
| `npm run view -- --at x,z,yaw,pitch` | The picture, lamps and shading cost [from any place](#from-any-place) |
| `npm run test:view` | Checks `npm run view` around the damaged bay door: its lamps, its counts and that counting leaves the picture alone |
| `npm run test:frame-bench` | Runs every step of the [frame test](#where-the-time-goes) briefly. Its times mean nothing here. `-- --short` only links the shaders of every run and draws the island once, and `--short --interior` does so for the interior's |
| `npm run test:blocks` | Compares the compressed 2048² maps with the uncompressed ones |
| `npm run test:precision` | Draws fixed views as written and with every `mediump` step rounded to 16 bits, and fails if they differ visibly. Run it after changing `room.frag`, `gun.frag`, `light.glsl` or their slots ([limits](#16-bit-arithmetic)). Builds its own page |
| `npm run shader-compare` | Compares the pixels of the readable and the minified shaders |
| `npm run diagnostics`, `npm run filtering` | [Material diagnostics](material-diagnostics.md): fixed cameras, sampling and source maps |

To look at frame times, choose **Show FPS** in the pause menu or add `?debug` to the address.
`#shadows` redraws every shadow map in every frame ([ADR-0007](adr/0007-shadow-maps-on-demand.md)),
`#bilinear` turns off cubic magnification ([ADR-0055](adr/0055-cubic-magnification.md)),
`#nodepth` shades hidden surfaces too ([ADR-0091](adr/0091-depth-first.md)) and `#whole` draws the
level also where [the player cannot see it](spec/concept.md#only-what-is-in-sight).

### Where the time goes

A slow frame is the GPU's. JavaScript and Wasm together took a median of 0.3 ms per frame standing,
walking and firing, and 1.1 ms while a charge draws its arcs (0.50.1-alpha, Chromium on a cloud
machine). On the phone below they took 1.5 ms. Do not measure the CPU again unless a change adds
work per frame to `src/applications/game/game.js`, `src/applications/game/overlay.js`, or `step` and `view` in `src/applications/game/lib.rs`.

Software rendering does not predict what a phone's GPU finds expensive. To measure a phone, open the
[frame test](https://teemuvirkkala.github.io/96k-fps/bench/) on it and copy the table. It runs the
published game with one thing switched off at a time: the gun, multisampling, the lamps and so on.
The build writes the page to `dist/bench/`, and the game itself holds no code for it. To add a run,
extend `RUNS` in `bench/frame/runs.js`.

Three rows try cheaper drawing that the game does not do, so a minus is what it would save. **Bloom alone**
keeps the bright picture and its format, which `#ldr` drops as well. **Wide glow** leaves out only the
glow's reach of [ADR-0104](adr/0104-wide-bloom.md), but still makes its mips. **2 of the 4 samples** makes edges
rougher, and fails on a device that has no 2 samples. No phone has measured them.

The last rows, **Fork: …**, stand at the start of the terminal instead, where the most lamps shine in one
room: `npm run maps` lists them. Their changes are against the normal runs of that place, on the line
**Fork: normal**. To see what lamps per room cost ([ADR-0106](adr/0106-lamps-per-room.md)), compare the
normal runs of both places with those of an older version. No phone has measured it yet.

**Only the level in sight** draws the whole level instead, at the start and at the fork, so a plus is what
[leaving out the rest](spec/concept.md#only-what-is-in-sight) saves, less the time that finding it takes.
No phone has measured it yet.

**4x multisampling** leaves FXAA on, so it shows the game with FXAA alone. **FXAA** leaves only the
samples, and **FXAA and 4x multisampling** smooths no edges at all. The results below are from before the
game had FXAA. No phone has measured these rows with it.

**Flashlight added** switches the flashlight on, so a plus is what it costs. The other rows have it off.
No phone has measured it yet.

**Reflections added** turns on the setting of that name, so a plus is what it costs. It has its own
programs, so the other rows hold none of its code. No phone has measured it yet.

**Separate programs for daylight** puts the island's light back into the shaders that draw the level,
as they were in 0.55.0-alpha. A plus is what leaving it out saves
([ADR-0102](adr/0102-places-behind-airlocks.md)). No phone has measured it yet.

Except in the rows that change the pixels, the test draws at the default resolution, also when
**Full resolution** is on in the game. It leaves the strip beside a camera cutout black. So its
results compare with older ones, but the game itself draws a little more on such a phone.

To time the island, open the [same page with `?island`](https://teemuvirkkala.github.io/96k-fps/bench/?island).
It goes through the airlock before the first frame. Then it stands under the canopy, and on the beach
with the mountain ahead, and leaves out one part of the island at a time. Two rows add something
instead: **Walking added** holds the key that walks ahead, and **Twice the pixels** shows how much time
is left once the normal frame has reached 16.6 ms. `npm run test:frame-bench -- --island` checks that
page. The weekly run adds `--place=Island` and then `--place=Mountain`, and ends with
`npm run test:frame-bench -- --combine` with both HTML results in `dist/shots/` to check the whole table.
[What a phone took](#the-island).

To time the crawler, open the [same page with `?crawler`](https://teemuvirkkala.github.io/96k-fps/bench/?crawler).
It takes about a minute. The rows **Doorway: …** stand in the doorway of the cargo hall, where the
crawler works and never notices the player. For **Fight: …** the player steps inside before each
run, so that it covers a whole charge and the hit that breaks the shield. **Crawler** leaves it out of the
picture, so a minus is what drawing it costs. `npm run test:frame-bench -- --crawler` checks that page.
No phone has measured it yet (#345).

To time a moving door, open the [same page with `?door`](https://teemuvirkkala.github.io/96k-fps/bench/?door).
It stands in front of the first lift and keeps it going up and down, so a plus is mostly what drawing the
shadow maps around it costs. `npm run test:frame-bench -- --door` checks that page. No phone has measured it yet.

The interior page has [a test page of its own](../src/applications/interior/README.md#where-the-time-goes).

A OnePlus 8T (Adreno 650, 120 Hz, Android 14, Chrome 159) at the start of the level, 1532 x 720 with
1024² textures, took 21.0 ms per frame in both tests of 0.52.7-alpha (#293). Three tests of 0.51.0-alpha
and 0.52.3-alpha took 30.8 to 30.9 ms (#290). Two later tests of 0.52.7-alpha took 20.9 and 21.0 ms,
and their rows agree with the table within 0.6 ms, apart from the frame of 149 ms below. The change when
one thing is off:

| Switched off | 0.52.3-alpha, ms | 0.52.7-alpha, test 1 | Test 2 |
|---|---:|---:|---:|
| All room shading | -14.1 or more | -4.4 or more | -4.4 or more |
| Half of the pixels | -12.2 | -4.4 or more | -4.5 or more |
| All lamps | -10.8 | -4.3 or more | -4.4 or more |
| 4x multisampling | -7.0 | -4.3 or more | -4.4 or more |
| Bloom, HDR and gun contact shade | -4.6 | -4.1 | -4.2 |
| Fine metal finish, cubic filter | -12.3 | -3.2 | -3.3 |
| Fine metal finish | -12.1 | -2.0 | -3.3 |
| Gun | -2.4 | -2.2 | -1.9 |
| Shadow lookups | -4.1 | -1.3 | -1.3 |
| Lamps 5 and 6, behind the door | -1.2 | -0.8 | -0.8 |
| Gun contact shade | noise | -0.6 | -0.6 |
| Cubic filter | -1.0 | noise | noise |
| Lamp flicker uploads, buttons and crosshair | noise | noise | noise |
| Highlight of lamps in full shadow | – | noise | noise |
| 2 or 3 of the 4 shadow reads | – | noise | noise |
| Flashlight skipped while off | – | noise | noise |
| Other surfaces' code out of metal | – | +1.3 | +1.5 |
| 16-bit lighting | – | +1.9 | +2.1 |
| Depth-first drawing | +6.0 | +3.6 | +3.7 |
| Separate program for the metal finish | – | +5.6 | +5.8 |

- The target is 60 fps, or 16.7 ms ([ADR-0095](adr/0095-frame-rate-target.md)). About 4.3 ms are left.
- **16.6 ms is a step, not a cost.** Frames last whole refreshes of the display, 8.3 ms each. A row at
  16.5 to 16.6 ms with no frame over 16.7 showed every frame for two refreshes, so its GPU time lies
  somewhere between 8.3 and 16.7 ms and it saves at least what the table says. The test cannot rank
  such rows. That goes for the 16.6 ms without room shading in ADR-0095 too: it is not a floor.
- The rows overlap, so they do not add up.
- Pixels limit the frame.
- **Code costs a phone time even where it does not run.** In 0.52.3-alpha, running the finish took
  3.2 ms, on the 27% of the room's pixels that have it. Having its code in the shader took about 9 ms
  more, on all of them. So `src/core/render.js` compiles `room.frag` twice, and only the metal's program
  holds the finish. Keep heavy code that few pixels need out of the shader that all of them use.
- What a plus adds is what the game saves by having that thing. The split saves 5.7 ms, 16-bit lighting
  ([how to check a `mediump`](#16-bit-arithmetic)) 2.0 and keeping the other surfaces' code out of the
  metal's program 1.4. Skipping the flashlight while it is off saves nothing measurable,
  so the test no longer has that row.
- Cheaper shadows are not worth building: fewer reads, or no highlight in full shadow, save nothing
  measurable. Even without any lookup the frame is only 1.3 ms shorter. The test no longer has those
  rows.
- **Hidden metal streaks, scratches** is not measured yet. At the start of the level 78% of the streaks
  on the metal are thinner than a pixel, so they are worked out and then faded to nothing. The run
  leaves them out, and the cells without a scratch. The picture stays the same.
- **Sines in the metal streaks** is not measured yet. The run reads the streaks' noise from the detail map,
  once for each of the four layers of streaks in place of four hashes with a sine. It cannot save more than
  leaving out the whole finish does, and it changes how the metal looks a little.
- These results are from before each room had its own list of lamps
  ([ADR-0106](adr/0106-lamps-per-room.md)): every pixel then went through six lamps, wherever it was.
  In front of the health pickup, where only two of them reach, the game already held 16.6 ms.
- Test 1 without the fine metal finish holds one frame of 149 ms, which adds 1 ms to its average. Test 2
  and the row with the cubic filter agree on about 3.3 ms.
- The test stands at the start of the level, so it cannot show what the terminal saves by not reading
  bounce light and contact shade that it replaces.
- With 1024² textures no pixel in that view runs the cubic filter, so its row shows only what its code
  costs the others.
- The gun is cheap, though its vertices are most of the frame's.
- **Long frames come from missing two refreshes** (#307). A long frame takes over 1.6 times the median.
  In four tests the normal runs at the start had 158 in 3,106 frames, up to 49.8 ms. The runs that hold
  16.6 ms, whichever part was off, and those at the health pickup had one in about 3,600. So no single
  part causes them, and the browser and the phone on their own hardly ever do. They should all but go
  once the frame meets the target. Uploads do not cause them: no lamp flickered during the normal runs.

### The island

The same OnePlus 8T with the island of 0.57.0-alpha, 1532 x 720 with 1024² textures. Under the canopy
the normal frames took 19.9 to 20.2 ms, and on the beach with the mountain ahead 19.4 to 19.6 ms. The
change when one thing is off:

| Switched off | Under the canopy, ms | At the mountain, ms |
|---|---:|---:|
| All of the island | -3.5 or more | -2.9 or more |
| Plants close by | -3.5 or more | noise |
| Trees far off | -3.2 | -2.9 or more |
| 4x multisampling | -3.4 or more | – |
| Half of the pixels | -3.4 or more | -2.9 or more |
| Ground | -0.5 | – |
| Sea and sky | noise | – |

- Pixels limit the island too. Under the canopy the pictures of far trees covered the screen 4.0 times,
  and three quarters of that was the empty part around each tree. Since 0.58.0-alpha a picture is drawn
  inside an outline of six lines that the page traces from it, which leaves 2.3 times. On the beach
  4.4 became 2.4. No phone has measured what that saves.
- JavaScript took 4 to 8 ms at worst, whichever part was off.
- These tests stood still. Walking has a row of its own since 0.58.0-alpha. Then the page also redraws a
  part of the sun's shadow map every few metres.
- The beach is another one since 0.58.0-alpha, because the forest now hides the mountain from the first.
  So its numbers do not compare with these.

### 16-bit arithmetic

Desktops and SwiftShader work out `mediump` in 32 bits, so `npm run shot` cannot show a value that
needed them. `src/modules/lighting/light.glsl` says which values do. `npm run test:precision` rewrites the
shaders so that every `mediump` step is rounded (`tools/glsl-half.mjs`). It compares the pictures
and saves them to `dist/shots/precision/`. Each run also draws one view with everything in 16 bits
and fails if that passes.

```sh
npm run test:precision -- --at 1,-38,-.5,-.5 --size 1280x720   # one place, another size
```

- It assumes the least that GLSL allows, so a phone may be more exact but not less. The one
  exception is `mediump` integers: it keeps them in 32 bits.
- It covers the room and the gun, not the bloom and tone mapping in `post.frag`, nor the island. Ten
  views of the island of 0.58.0-alpha, compared by hand in the same way, stay within its limits.
- It says nothing about speed. Only a phone does.

### From any place

`npm run view` draws the built level with the gun, as the game does, and lists the lamps that shine
in that room with their power. This compares both sides of the damaged bay door:

```sh
npm run view -- --at 0,-12.2,0,-.33 --at 0,-13.3,0,-.33 --count
```

| Option | Meaning |
|---|---|
| `--at x,z,yaw,pitch[,feet]` | The camera in render metres and radians, and the height of the feet. Repeat it to compare places |
| `--count` | How often each pixel is shaded, for the room without the gun and for the gun, with heat maps: black is 0, blue 1, green 2, yellow 3 and white 4 or more |
| `--time` | The median frame time. Only comparable on one machine |
| `--mirror` | Turns on the **Reflections** setting |
| `--hash nodepth` | Opens the page with that switch, or with `bilinear`, `shadows` or `whole` |

Claude has the same as [`view_level`](wasm-preview.md), which can also compare the picture with that of
another revision and hold any weapon [in a pose](wasm-preview.md#poses-of-the-gun).

The counts follow the depth test. A phone GPU that shades before that test shades more, so they do
not replace a measurement on a phone.

### Top-down map

`npm run map` draws the level from above at 50 pixels per metre. It writes `dist/shots/level.png`,
with labels, doors, spawn and scale, and `dist/shots/overhead.png` without them. The view hides
the ceilings and adds fill light behind the reinforced door. Adjacent runs of equal width share a
label. The packed game is unchanged.

`npm run maps` lists the compiled [maps](../assets/maps/README.md) and `npm run plan` draws
annotated plans of the freight terminal.

## Compare with a revision

`GOLDEN` in `test/build.test.mjs` says that the content changed. This says what changed, by name, so
run it after a refactor or an edit of any recipe:

```sh
npm run compare-builds                            # against where the branch left main
npm run compare-builds -- <revision>              # against a commit, branch or tag
npm run compare-builds -- --parts level,weapons   # only these, with longer lists
```

It builds the revision and the working tree, new files included, in folders of their own under
`target/`, each with its own compiler. The working tree, the index and the branch stay as they are.
A built side is kept, so the next comparison with it is quicker. Claude has the same tool as
[`compare_builds`](wasm-preview.md).

| Part | Says for each name |
|---|---|
| `materials` | The share of texels that differ at 512², and the largest and mean difference of those, of 255, for each channel of `preview_material` |
| `plants` | Corners and triangles. With as many corners as before, how many moved and by how many mm at most |
| `enemies` | Triangles, as for the level, and the numbers of the recipe |
| `sounds` | Length and the largest difference between samples |
| `music` | The first of 32 bars that differs, at each intensity |
| `island` | For one fixed seed, how many points of the ground and its shade differ, which plants do, and where |
| `level` | [Its rows](#the-level) |
| `weapons` | [Their rows](#the-weapons) |
| `compiled` | The files that the recipes of all maps, weapons, sounds and so on compile to |
| `page` | Whether it is the same to the byte. If not, the size table for the pull request |

- The first line names all that changed. Compiled files are there only if nothing else changed, and
  bounce light only if no material did, since it follows from them.
- Code and shaders are not compared, only the bytes of the page. The core, the walkable and the minimal page are not compared.
- What a revision does not give is listed as not compared. That goes for what the page does not
  hold, too, such as an enemy of a test map.
- Nothing is fetched, so run `git fetch origin main` first if the clone is old.
- A long list is cut and says so, and a reply stays under 10 KB. Add `--all` to see every line.

### The level

| Row | Says |
|---|---|
| mesh | Triangles that moved, look different in place or are only in one build, with their material layer and place. Their order does not matter |
| solids, supports, entities, player start, lights | What moved, changed in place, or is only in one build |
| bounce light, contact map | How many points differ, the largest difference and where |
| budget, page | Before, after and the change, if there is one |

- Its first line sums up solids and supports, entities and the player start, and all light and the
  contact map as probes, if nothing changed.
- Places are centimetres, as in `assets/maps`.
- A revision from before #264 does not give its solids and supports. Revisions before 0.46.1-alpha,
  which packed the lights, are too old to read.

### The weapons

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
| `npm run bench:gpu-detail` | Drawing the detail tile on the GPU with Rust: bytes, page size, time and the start of the page ([results](../bench/gpu-detail/README.md)) |
| `npm run bench:cm-pack` | The page's packer with deflate and other numbers of models, and tunes it ([how](../tools/cm/README.md)) |
| `npm run bench:weapon` | Weapon mesh generators ([setup](../bench/weapon-mesh/README.md#toolchain-setup)) |
| `npm run bench:geometry` | The game with shapes that weapons and enemies share ([results](../bench/geometry/README.md)) |
| `npm run bench:shared-rows` | The game with rows that materials share, stored once ([results](../bench/shared-rows/README.md)) |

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
- [Previewing materials, weapons, enemies, meshes, plants and maps](wasm-preview.md), with Claude or in Wasm
- [Fitting a material or a sound to a target](recipe-fitting.md)

## Layout

```
build.rs, rooms.rs     host build: compiles and checks the map, emits its records and bounds
recipes/               host: checks and compiles recipes, in the build and as a Wasm module for the tools
recipes/schemas/       the formats that host Rust checks, for the recipe server. Written by `npm run schemas`
assets/maps/           map recipes
assets/core-page/      the map of the core page, apart from the game's
assets/enemies/        enemy recipes
assets/meshes/         sculpted meshes that enemies and maps can use
assets/weapons/        weapon recipes, assemblies, finishes and shared gun settings
assets/materials/      material recipes and the texture layer of each, and in fragments/ the rows they share
assets/sounds/         the numbers of every sound effect
src/applications/game/lib.rs             Wasm exports, and the game's state around the level's
src/applications/core/page.rs       Wasm exports of the core page, around the core and the level module
src/applications/minimal/           the minimal page: its scene, exports, script and shaders
src/applications/walkable/          the walkable page: its room, exports, script and shaders
src/applications/interior/          the interior page: its room, the light it traces, the view outside, exports, scripts and shaders, with a README and a changelog
src/layout.rs          memory layout and constants shared by Rust, JS, GLSL and tests
src/core/              what every page needs: names nothing outside it (ADR-0109)
src/core/math.rs       maths without the standard library
src/core/geometry.rs   quads and boxes, for a list of triangles that the page brings
src/core/camera.rs     the view-projection of a pose
src/core/layout.rs     the values of src/layout.rs, as the build writes them
src/core/render.js     WebGL helpers: the context, the canvas's size, programs and meshes
src/core/tests/        its Rust unit tests
src/modules/           optional modules, which name nothing of an application (ADR-0111, ADR-0114)
src/modules/level/state.rs       the level's state, and its part of a start, a tick and a frame
src/modules/level/level.rs       builds the level from its records: mesh, collision and light
src/modules/movement/clock.rs       the game's clock: pauses, hitches and ticks
src/modules/movement/movement.rs    walking and falling over what collision finds
src/modules/collision/collision.rs   solids and supports: what a body stands on, slides along and is stopped by
src/modules/animation/door.rs        a sliding door: opening, closing and reversing
src/modules/level/ray.rs         shots against the drawn triangles, and sight against the collision
src/modules/level/visible.rs     which triangles of the level the player can see
src/modules/level/mesh.rs        builds a sculpted mesh, on the host and in Wasm
src/modules/collision/limits.rs      the player's body and movement limits, shared with the map checks
src/modules/materials/materials.rs   runs the compiled materials and generates their maps
src/modules/materials/encode.rs      2048² material layers as ETC2 or BC blocks
src/modules/environment/structure.rs   structural records: one expansion into mesh, solids and supports
src/modules/environment/map.rs         the records of the level that the build made
src/modules/environment/shapes.rs      a record's box in render axes, and the pipes, vaults and other shapes swept from a profile
src/modules/environment/scatter.rs     seeded copies of records, placed by the host and expanded in Wasm
src/modules/lighting/lights.rs      light coverage and probes per elevation of a room graph
src/modules/lighting/lighting.rs    baked probe lighting and the rooms each triangle faces
src/modules/lighting/light_pack.rs  a level's packed lights, unpacked at load
src/modules/lighting/contact.rs     the contact map: shade where things stand on the floor
src/modules/lighting/light.glsl     a level's light on a surface, with lamps.glsl for its table of lamps
src/modules/lighting/basic.glsl     light without a level: what comes from around, and lamps without shadows
src/modules/lighting/tone.glsl      exposure and tone mapping
src/modules/shadows/   shadow maps of a level's lamps
src/modules/post/      multisampling, bloom, tone mapping, FXAA and grain
src/modules/environment/part_pack.rs   reads the level's packed structural records one at a time
src/modules/materials/simd.rs        benchmarks only: four-lane material kernels
src/modules/materials/refine.js      larger material maps from a worker, uploaded and swapped in
src/modules/input/walk.js        movement, look, touch and pause controls of every page to walk in
src/modules/level/renderer.js    the level's textures, targets and passes, with places for the page's own
src/modules/level/scene.js       the level's programs, and the steps its frame is made of
src/modules/level/room.*         the shaders of a level's rooms
src/modules/level/tests/         its Rust unit tests
src/modules/audio/synth.rs   makes the samples of sound effects from the rows of the build
src/modules/audio/voices.js  Web Audio playback: voices, buffers, fades and unlocking
src/modules/audio/cues.js    host: checks cues and compiles them into those rows
src/applications/game/gameplay.rs        weapon rules, damage and the player's state
src/applications/game/health.rs          the player's health, shield and restart
src/applications/game/enemy.rs           enemies: states, physics, model and moving parts
src/applications/game/walker.rs          enemies with legs: route, steps and inverse kinematics
src/entity.rs          crates, lamps, doors and pickups in one table
src/applications/game/world.rs           what the entities change when the level is built, and the pickups
src/applications/game/airlock.rs         swaps the level for the island while the player is between them
src/applications/game/hack.rs            the game at the airlock's lock
src/applications/game/island.rs          the island outside the exit: ground, what grows where and where feet can go
src/applications/game/island_view.rs     what the page draws of the island in a frame and what it loads next
src/applications/game/plant.rs           grows the models of the plants and works out how their limbs bend
src/applications/game/weapon_mesh.rs     the weapon's buffers and compiled recipe, around weapon_rows.rs
src/applications/game/weapon_rows.rs     weapon mesh decoder and generator
src/applications/game/music.rs           writes and plays the music, and how tense it is
src/music_source.rs    host: checks the music styles
src/maps.rs            host: reads the map recipes
src/mesh_source.rs     host: checks the mesh recipes
src/recipe_schema.rs   tests only: describes the formats of maps, enemies and meshes for recipes/schemas/
src/graph.rs           host: joins rooms through openings and connectors
src/validate.rs        host: walks each map on foot
src/lamps.rs           host: every lamp, the rooms it reaches and its bounds, packed per level, and the lamps per room
src/live.rs            host: which texture layers a page can draw, and why
src/build_cache.rs     host: reuses compiled maps when no input changed
src/applications/game/preview.rs         development only: exports for the recipe previews
src/applications/game/bench.rs           benchmarks only: runs material layers one at a time
src/applications/game/gpu_detail.rs      benchmarks only: what gpu-detail.js asks of Rust
src/tests/             Rust unit tests of the other files and of the level module with the game's level, named after the file they test
src/applications/game/weapon-catalog.js  host: resolves and checks the weapon recipes
src/applications/game/weapon-source.js   host: reads the weapon recipe files
src/applications/game/weapon-fields.js   host: what each field of a weapon recipe may be, as a check and as JSON Schema
src/applications/game/weapon-rows.js     host: checks named shape rows and expands mirrors, repeats and rings
src/applications/game/weapon-data.js     host: motion tracks and accessories that recipes name
src/applications/game/sound-cues.js      host: reads the game's sound effects
src/applications/game/splitrail.js       host: builds the parts of the base gun
src/applications/game/attachments.js     host: builds the parts of the attachments
src/applications/game/weapons.js         the weapon table: motion, warps and parts of each mode
src/applications/game/game.js            start-up, frame loop and calls into Wasm
src/applications/core/page.js            the same for the core page
src/applications/game/load.js            the loading screen, from the first wires until the player can move, with shaders/load*
src/applications/game/input.js           menus, touch layout and weapon controls around src/modules/input/walk.js
src/applications/game/gpu-detail.js      benchmarks only: draws the detail tile on the GPU, with shaders/detail*
src/applications/game/passes.js          what the game draws around the level: gun, moving parts, bolts, glass, steam, island
src/applications/game/programs.js        the game's programs, and the level's with daylight or reflections
src/applications/game/reflections.js     the Reflections setting: draws the player's room into a cube map
src/applications/game/island.js          loads and draws the island as src/applications/game/island_view.rs lists it
src/applications/game/hack.js            draws the lock's net and takes its taps
src/applications/game/effects.js         state of glass, hit flash, steam and vaporization
src/applications/game/bolt.js            looks of a shot: bolt size, recoil and spread
src/applications/game/overlay.js         weapon drawing in the room's pass and the 2D overlay
src/applications/game/hud.js             page size, download link and error display
src/applications/game/audio.js           when the charge, the lift, the breathing and the music play
src/applications/game/shaders/           shaders of the gun, bolts, island and loading screen
src/applications/game/shaders/slots/     what the game adds to the level's shaders, a file for each #slot in them
tools/                 the build and the commands above
test/                  the tests that `npm test` runs with Node
.github/checks.mjs     which browser checks CI runs, and which have passed before
bench/                 benchmark sources and recorded results; frame/ is the phone's frame test page
docs/spec/             concept, plan and open questions
docs/adr/              decisions
```
