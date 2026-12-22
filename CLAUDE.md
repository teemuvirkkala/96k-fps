# 96k-fps

A procedural first-person game in one HTML page of at most 98,304 bytes. `no_std` Rust (wasm) generates
the content; `src/game.js` draws it with WebGL2. Read [README.md](README.md) first.

- The concept, plan and open questions live in [docs/spec/concept.md](docs/spec/concept.md) and
  decisions in [docs/adr/](docs/adr/README.md). Update them with the code.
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

## Architecture ownership

This file is the single source of truth for Claude Code and Codex (`AGENTS.md` only points
here). Follow [docs/spec/concept.md](docs/spec/concept.md#long-term-architecture). Put each
rule in the layer that owns it:

| Layer | Responsibility |
|---|---|
| Versioned JSON | Editable recipes and reusable templates, as in `assets/weapons/`, `assets/materials/` and #153 for maps. |
| Host Rust with `std` | Map graph resolution, validation and compact outputs through `build.rs`. Host-only weapon and material compilation and build orchestration stay in Node (`tools/`) where they already are. |
| `no_std` Rust/Wasm | Deterministic generation, baked lighting, procedural audio samples, and all gameplay: interpreting actions, camera, movement, collision, doors, weapon rules, damage and enemy AI. New map and movement work uses X/Y horizontally and Z up (#148). |
| Browser JS | Timestamped device events, browser lifecycle (focus, pointer lock, pause), WebGL uploads, HUD and cosmetic overlays, Web Audio playback. |
| GLSL | Vertex transforms, shading, shadows and visual effects. |

- JS forwards each press and release once, unchanged, with its `performance.now()`
  timestamp. Rust decides what the action does.
- Never gate gameplay on cached HUD state (such as `input.ammo`) and never feed animated
  transforms (recoil, sway, equip animation) back into the simulation.
- `test/replay.test.mjs` replays timestamped actions straight into `dist/game.wasm` and
  through the real handlers in `src/input.js`, and compares Rust's outputs at the same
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
