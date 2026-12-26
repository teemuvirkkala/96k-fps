# ADR-0114: Split the level module by concern and give each page a folder

**Status:** Accepted, 2026-12-26 (#380). Amends [ADR-0111](0111-optional-modules.md).

## Context

The level module held everything between a box and the game: walking, collision, records, light,
materials, shadows and post. A page that only wants to walk around a room had to take in all of it.

## Decision

- **A module is one concern** that a page can want without the rest: collision, movement, environment,
  materials, lighting, shadows, post, input, animation and audio. The level module joins those that a
  level needs.
- **Needs are declared once**, in `NEEDS` of `tools/modules.mjs`, without cycles. The build adds them,
  and the tests compile each module with nothing else.
- **Passes are handed in.** A page gives the renderer `createShadows` and `createPost`, or leaves them
  out. No module asks which page it is in.
- **Applications live in `src/applications/<name>/`** with their entry points, scene, bindings and
  rules. Host code and what it shares with Wasm stay in `src/`.
- **The walkable page proves it**: movement, collision, records, input and basic light, without a level.

It is still one Cargo package and one npm package. There is no registry and no plugin at run time:
`mod` lines, imports and `#include` choose, and what nobody calls is left out.

## Consequences

- Movement and collision have one implementation for every page.
- The boundaries cost the game and the core page about 100 bytes each.
- A new module needs a line in `NEEDS` and a pair of builds in `npm run module-size`.
- Lighting declares environment for its lamps, though its basic light needs only the core.
