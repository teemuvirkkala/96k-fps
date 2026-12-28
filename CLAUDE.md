# 96k-fps

A procedural first-person game in one HTML page of at most 98,304 bytes. `no_std` Rust (wasm) generates
the content; `src/applications/game/game.js` draws it with WebGL2. Read [README.md](README.md) first.

- The concept, plan and open questions live in [docs/spec/concept.md](docs/spec/concept.md) and
  decisions in [docs/adr/](docs/adr/README.md). Update the concept with the code.
- Never edit an existing ADR: amend it with a new one. Write one only for a big architectural
  decision that is hard to reverse ([rules](docs/adr/README.md#rules)). Other reasons go in the
  docs of the thing they explain.
- Run `npm test` before every commit. It builds and fails if the page is over budget.
- The README holds only what rarely changes: no versions, sizes, percentages, counts or news.
- Each fact has one home and other files link to it: `package.json` (version), `CHANGELOG.md`
  (what changed), the ADR (why), the CI summary (page size), `docs/playing.md` (controls and
  rules of play), `docs/development.md` (build and test). `test/docs.test.mjs` checks both rules.
- Report size changes: paste the build's size table into the PR description when it changes.
- Generation must stay deterministic ([ADR-0004](docs/adr/0004-deterministic-generation.md)): no
  imports into the wasm module, no fast-math. When content changes on purpose, update `GOLDEN`
  in `test/build.test.mjs` in the same commit.
- Versions follow semver (`MAJOR.MINOR.PATCH`, pre-releases like `0.1.0-alpha`). Bump
  `package.json` and add a `CHANGELOG.md` entry in the PR that changes behaviour or content.
- The interior page is a demo of its own: its documentation, version and changelog are
  [README.md](src/applications/interior/README.md) and
  [CHANGELOG.md](src/applications/interior/CHANGELOG.md) in `src/applications/interior/`. The newest
  heading of that changelog is its version. A PR that changes only this page adds an entry there and
  leaves `package.json` and the game's `CHANGELOG.md` alone.
- Branches: `type/short-description`, lowercase with hyphens. Types: `feature`, `bugfix`,
  `hotfix`, `release`, `docs`, `refactor`, `test`, `chore` (for example `feature/touch-controls`,
  `release/v0.2.0`).
- Commits: `type(optional-scope): summary`, imperative mood, subject at most 50 characters,
  a body when it helps, one logical change per commit. Types: `feat`, `fix`, `docs`, `refactor`,
  `test`, `chore`, `perf`, `revert`, `build`, `ci` (for example `feat(textures): add rust op`).
- Keep PR descriptions succinct: a short summary line or two, the size table if it changed,
  and how it was tested. No long narratives. Follow
  [.github/pull_request_template.md](.github/pull_request_template.md), also when a PR is
  opened through the API, which does not fill it in.
- Pushes to `main` publish `dist/` to GitHub Pages after `npm test` passes, so `main` must
  always build and stay within budget.
- Every change must keep working on phones ([ADR-0001](docs/adr/0001-phones-are-a-target.md)).
  `npm run shot` checks a desktop and a Pixel 7 viewport and saves screenshots to `dist/shots/`.

## Recipe formatting

- Run `npm run format:recipes -- <changed-files>` before committing any new, renamed or
  modified JSON recipes under `assets/`. Pass only the affected paths.
- Leave unrelated recipes untouched. Preserve values and operator order when formatting.
- Keep source recipes readable. The build compiles them, so minifying the JSON saves no page bytes.

## Where to look

Start from the row that fits the task. The [layout list](docs/development.md#layout) names every
source file.

| Task | Read | Quick check |
|---|---|---|
| Enemies | `src/applications/game/enemy.rs`, `src/applications/game/walker.rs` (legs), `assets/enemies/` and its README | `preview_enemy`, `walk_level`, `npm run test:rust -- enemy`, `test/enemies.test.mjs` |
| Sculpted meshes | `assets/meshes/README.md`, `src/modules/level/mesh.rs`, `src/mesh_source.rs` | `preview_mesh`, `npm run test:rust -- mesh`, `test/meshes.test.mjs`, in maps `test/mesh-fixtures.test.mjs` |
| Weapon rules, damage, health | `src/applications/game/gameplay.rs`, `src/applications/game/health.rs`, `src/modules/level/ray.rs` | `test/replay.test.mjs`, `test/weapon.test.mjs` |
| Weapon looks | `assets/weapons/`, `src/applications/game/shaders/gun.frag`, `src/applications/game/overlay.js` | `list_parts`, `preview_weapon`, then `compare_builds` and `view_level` with `weapon` and `pose` |
| Walking and collision | `src/modules/movement/movement.rs`, `src/modules/collision/limits.rs` | `npm run test:rust -- movement` |
| Doors, crates, lamps, pickups | `src/entity.rs`, `src/applications/game/world.rs`, `src/modules/animation/door.rs` | `walk_level`, `test/entities.test.mjs` |
| Level and map content | `assets/maps/` and its README | `preview_map`, `check_recipes` or `npm run maps`, then `compare_builds` and `view_level` |
| The island outside | `src/applications/game/island.rs`, `src/applications/game/island_view.rs` (what to draw and load), `src/applications/game/island.js`, `src/applications/game/shaders/island.*` | `npm run island -- 1 2 3`, `npm run test:rust -- island`, then `npm run shot -- --island` |
| Plants of the island | `assets/plants/` and its README, `recipes/src/plants.rs` (checks), `src/applications/game/plant.rs` | `preview_plant`, `npm run test:rust -- plant`, `test/plants.test.mjs`, then `npm run shot -- --island` |
| The airlock, its lock and loading a place | `src/applications/game/airlock.rs`, `src/applications/game/hack.rs`, `src/applications/game/hack.js`, `LOAD_*` in `src/applications/game/island_view.rs` and `src/applications/game/island.js` ([ADR-0102](docs/adr/0102-places-behind-airlocks.md)) | `npm run test:rust -- airlock hack`, `test/island.test.mjs`, then `npm run shot -- --island` |
| The format of a recipe | `describe_recipe`, and [where each format is described](docs/wasm-preview.md#find-a-recipe-and-its-format) ([ADR-0113](docs/adr/0113-recipe-formats-as-data.md)) | `test/recipe-format.test.mjs`, `npm run schemas` and `npm run test:rust -- recipe` for a kind that Rust checks |
| What `check_recipes` says and how changes are tried | `tools/check/`, `tools/recipe-tree.mjs`, `tools/changes.mjs`, `tools/mcp/checks.mjs` ([ADR-0115](docs/adr/0115-one-patch-for-checks-and-previews.md)) | `test/changes.test.mjs`, `test/mcp.test.mjs` |
| Recipe checker (host) | `recipes/src/` ([ADR-0108](docs/adr/0108-one-recipe-checker.md)), `tools/recipes.mjs` | `npm run test:rust -- recipes`, `test/plants.test.mjs` |
| Map compiler (host) | `src/maps.rs`, `src/graph.rs`, `src/validate.rs`, `rooms.rs` | `npm run test:rust -- rooms` |
| Building the level: mesh, collision, contact | `src/modules/level/level.rs`, `src/modules/environment/shapes.rs`, `src/core/geometry.rs` (boxes), `src/modules/collision/collision.rs` | `npm run test:rust -- structures contact`, then `compare_builds` |
| Materials | `assets/materials/`, `src/modules/materials/materials.rs` | `preview_material`, `test/materials.test.mjs` |
| What a page keeps of the recipes | [What each page keeps](docs/size.md#what-each-page-keeps), `src/live.rs`, `tools/live-assets.mjs` | `npm run test:rust -- live`, `npm run live-assets`, `test/live-assets.test.mjs` |
| Recipe search | `tools/fit.mjs`, `tools/fit/`, `docs/recipe-fitting.md` | `test/fit.test.mjs` |
| Lighting | `src/modules/lighting/lighting.rs`, `src/modules/lighting/lights.rs`, `src/lamps.rs`, `src/modules/lighting/light.glsl`, `src/modules/lighting/lamps.glsl`, daylight and reflections in `src/applications/game/shaders/slots/` | `view_level`, `npm run test:rust -- lamps`, `test/lights.test.mjs`, then `npm run shot -- --lamps --quick` |
| Frame rate | The [target](docs/adr/0095-frame-rate-target.md) and [where the time goes](docs/development.md#where-the-time-goes): the GPU. Do not profile the CPU | the phone's [frame test](https://teemuvirkkala.github.io/96k-fps/bench/) |
| Drawing | `src/modules/level/renderer.js` (the level), `src/applications/game/passes.js` (what the game adds), `src/modules/shadows/`, `src/modules/post/`, `src/modules/level/room.*`, `src/modules/level/visible.rs` ([what is in sight](docs/spec/concept.md#only-what-is-in-sight)), `src/applications/game/shaders/` (`slots/` is what the game adds to the level's) | `view_level` with `revision`, `npm run test:rust -- visible`, `npm run shot`, and `npm run test:precision` after a change to `mediump` |
| The core page (`CORE=1`) | [The concept](docs/spec/concept.md#the-core-page), [what each page needs](docs/development.md#what-each-page-needs), `assets/core-page/`, `src/applications/core/page.rs` (its crate root), `src/applications/core/page.js`, `src/modules/input/walk.js`, `src/modules/level/state.rs`, `src/modules/level/renderer.js` | `npm run build:core`, `test/core.test.mjs`, `npm run shot:core` |
| The walkable page (`WALKABLE=1`) | [The concept](docs/spec/concept.md#the-walkable-page), `src/applications/walkable/`, `src/modules/lighting/basic.glsl` | `npm run build:walkable`, `test/walkable.test.mjs`, `npm run shot:walkable` |
| The interior page (`INTERIOR=1`), its traced light, its curtains and its look | [Its README](src/applications/interior/README.md), `src/applications/interior/` | `npm run build:interior`, `test/interior.test.mjs`, `npm run shot:interior`, `test/interior-bench.test.mjs` for [its test page](src/applications/interior/README.md#where-the-time-goes) |
| The modules and what each needs | [The boundary](docs/spec/concept.md#the-boundary), `tools/modules.mjs` | `test/boundary.test.mjs`, `npm run module-size` |
| The minimal page (`MINIMAL=1`) and what the core holds | [The concept](docs/spec/concept.md#the-minimal-page), `src/applications/minimal/`, `src/core/` | `npm run build:minimal`, `test/minimal.test.mjs`, `npm run shot:minimal` |
| The loading screen and the start | [The concept](docs/spec/concept.md#loading-screen), `src/applications/game/load.js`, `src/applications/game/shaders/load.*`, `tools/cm/boot.js`, `loading` in `tools/build.mjs`, `raise` and `build` in `src/applications/game/lib.rs` | `test/cm-pack.test.mjs`, `test/input.test.mjs`, `test/refine.test.mjs`, then `npm run shot` |
| Input and menus | `src/applications/game/input.js`, `src/modules/input/walk.js` (movement, look, touch, pause) | `test/input.test.mjs`, `test/walk.test.mjs` |
| Sound | `assets/sounds/` and its README, `src/modules/audio/`, `src/applications/game/audio.js` | `test/audio.test.mjs`, `test/voices.test.mjs` |
| Music | `assets/music/` and its README, `src/applications/game/music.rs`, `src/music_source.rs`, `score` in `src/applications/game/audio.js` | `npm run music`, `npm run test:rust -- music`, `test/audio.test.mjs` |
| The recipe server and its tools | `tools/mcp.mjs`, `tools/mcp/` ([how to choose modules](docs/wasm-preview.md#choose-the-tools-of-a-server)), `tools/preview/` | `test/mcp-modules.test.mjs`, `test/mcp.test.mjs` |
| The page's packing and unpacker | [tools/cm/README.md](tools/cm/README.md) ([ADR-0117](docs/adr/0117-ship-the-packer.md)), `tools/cm/`, step 4 of `tools/build.mjs` | `test/cm-pack.test.mjs`, `npm run bench:cm-pack` |
| What CI runs and leaves out | [What CI runs](docs/development.md#what-ci-runs), `.github/checks.mjs`, `.github/workflows/` | `test/checks.test.mjs` |
| Values shared by Rust, JS and GLSL | `src/layout.rs`, `tools/layout.mjs` | `test/layout.test.mjs` |

The names with underscores are tools of the `recipes` MCP server. To find a recipe and its format,
use `list_recipes {kind}`, `get_recipe {path}` and `describe_recipe {kind, name}` before you read a
compiler. A path is `<kind>/<id>` as in `assets/`, without `.json`, such as `maps/rooms/cell`. A
change to what a compiler takes changes its description and example in the same commit.

Before you edit a recipe, give the same `changes` to `check_recipes`, then to the preview of its kind
([how](docs/wasm-preview.md#small-changes), [ADR-0115](docs/adr/0115-one-patch-for-checks-and-previews.md)):

```json
{"changes": [{"op": "replace", "path": "/meshes/crate/rows/3/by", "value": -20}], "baseHashes": {"meshes/crate": "<hash from get_recipe>"}}
{"mesh": "crate", "changes": [{"op": "replace", "path": "/meshes/crate/rows/3/by", "value": -20}], "before": true}
```

`measure_cost` says what a change to any recipe costs in the page. Run one page test with
`node --test --test-reporter=dot test/<name>.test.mjs`, after `npm run build`. Quick checks are
for the work in progress: `npm test` still runs before every commit.

## Reading economically

- Search for a symbol, then read only the lines around it. Do not read whole files over about
  500 lines, such as `src/maps.rs`.
- Search `src/`, `assets/` or `tools/` first. Add `docs/` only for the reason behind something.
- The Rust unit tests of `src/<name>.rs` are in `src/tests/<name>.rs`, those of `src/core/` in
  `src/core/tests/`, those of `src/modules/level/` in `src/modules/level/tests/` and those of `recipes/src/` in
  `recipes/src/tests/`. Tests of the module that need
  the game's level, such as `ray.rs` and `lighting.rs`, are in `src/tests/`. Leave them all out of a
  search for behaviour, and put new tests there, not in the source file.
- Read the top 30 lines of `CHANGELOG.md` to add an entry. Older entries are history.
- Open an ADR when a link or comment names it, and check its status in the
  [list](docs/adr/README.md) first: later ones replace some. In the concept, read only the
  section you need.
- Passing tests print dots and failures print in full. `target/test.log` has the names and times
  of the last page tests: search it instead of running them again.

## Architecture ownership

Code in `src/core/` names nothing outside it ([ADR-0109](docs/adr/0109-core-boundary.md)). An optional
module in `src/modules/` may use the core and the modules that `NEEDS` in `tools/modules.mjs` gives it, but
never names an application in `src/applications/`
([ADR-0111](docs/adr/0111-optional-modules.md), [ADR-0114](docs/adr/0114-modules-by-concern.md)). `test/boundary.test.mjs` checks both. In the same way,
`tools/mcp/*.mjs` never import the game's `tools/mcp/game/` ([ADR-0112](docs/adr/0112-authoring-modules.md)), which
`test/mcp-modules.test.mjs` checks.

This file is the single source of truth for Claude Code and Codex (`AGENTS.md` only points
here). Follow [docs/spec/concept.md](docs/spec/concept.md#long-term-architecture). Put each
rule in the layer that owns it:

| Layer | Responsibility |
|---|---|
| Versioned JSON | Editable recipes and reusable templates, as in `assets/weapons/`, `assets/materials/` and #153 for maps. |
| Host Rust with `std` | Checking and compiling recipes through `build.rs`: map graph resolution, validation and compact outputs, and `recipes/` ([ADR-0108](docs/adr/0108-one-recipe-checker.md)), which the Node tools run as a Wasm module. |
| Node (`tools/`) | Build orchestration, shaders and their constants, previews and the recipe search. Sounds, materials and weapons still compile here until they move to `recipes/`. |
| `no_std` Rust/Wasm | Deterministic generation, baked lighting, procedural audio samples, and all gameplay: interpreting actions, camera, movement, collision, doors, weapon rules, damage and enemy AI. New map and movement work uses X/Y horizontally and Z up (#148). |
| Browser JS | Timestamped device events, browser lifecycle (focus, pointer lock, pause), WebGL uploads, HUD and cosmetic overlays, Web Audio playback. |
| GLSL | Vertex transforms, shading, shadows and visual effects. |

- JS forwards each press and release once, unchanged, with its `performance.now()`
  timestamp. Rust decides what the action does.
- Never gate gameplay on cached HUD state (such as `input.ammo`) and never feed animated
  transforms (recoil, sway, equip animation) back into the simulation.
- `test/replay.test.mjs` replays timestamped actions straight into `dist/game.wasm` and
  through the real handlers in `src/applications/game/input.js` and `src/modules/input/walk.js`, and compares Rust's outputs at the same
  simulation times. Extend it when a change adds or changes an action or a gameplay rule.
  Tests cannot catch every misplaced rule: reviewers still check ownership by hand.

## Writing issues

Issues opened in the browser use the forms in `.github/ISSUE_TEMPLATE/`. The API bypasses
them, so an issue created by an agent must cover the same points. For a feature:

1. **Player outcome**: what the player can do or see afterwards.
2. **Current behaviour and source paths**: what happens now, with links to the files.
3. **Architecture and data flow**: from authoring data to build step, Wasm and GPU.
4. **Language ownership**: which layer above owns each new rule or output, and why.
5. **Input and expected output**: a concrete example, such as a recipe and the mesh,
   events or numbers it must produce. Add a worked recipe or diagram when it helps.
6. **Dependencies**: issues or ADRs it needs, and what it blocks.
7. **Parallel work boundaries**: the files it may touch, so other work can proceed.
8. **Acceptance tests**: the automated checks that prove it, replay tests included.
9. **Mobile impact** ([ADR-0001](docs/adr/0001-phones-are-a-target.md)) and **packed size**:
   the expected change against the 98,304-byte budget.

Label what is still a proposal and what is already decided (an accepted ADR or an earlier
issue). #150 (room graph) and #153 (map recipes) are worked examples. Keep bug reports
proportionate: steps to reproduce, expected and actual behaviour, device and browser.
