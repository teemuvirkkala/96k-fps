# ADR-0059: Bake bounce light per panel and follow live power

## Status

Accepted. Extends [ADR-0008](0008-baked-bounce-light.md): the probe grid,
rays and passes stay; the bake keeps one result per panel.

## Context

The probes held the panels' steady output. When the failing tube flickered or
a shot broke a panel, its direct light went out but the bounce light it had
fed stayed, in the room and on the weapon ([ADR-0058](0058-room-lit-weapon.md)).
Metal reflects its surroundings, so the weapon, lit mostly by bounce light and
reflections, barely changed under the flickering tube.

## Decision

- `gather()` in `src/lighting.rs` traces each probe's rays once and keeps five
  results (`BAKE_PARTS`): panels 0-3, which light the corridor's bounce, and
  the surfaces' own emission. Each part takes only its own panel's direct
  light and its own previous pass, so the three passes stay separate per
  part. Each part's gradient is limited on its own; a sum of parts with
  non-negative weights then stays non-negative.
- `combine()` sums the parts weighted by each panel's live power over its
  steady output (0 or 1 today), into the same `probe` grid at `PTR_PROBES`.
  `init` sums them with every panel on. `frame()` sums them again only when
  a panel goes dark or comes back, and sets `PROBES_CHANGED` (4) in
  `WORLD_CHANGES`.
- On that flag `game.js` re-uploads the 34 KB texture for `room.frag`, and
  the overlay re-uploads its copy for `gun.frag`. `room.frag` is unchanged:
  still three probe lookups per pixel.
- Rust owns the bake and the sum (baked lighting); JS only uploads.

## Consequences

- Bounce light now follows flicker and broken panels everywhere. Under the
  failing tube (x 3, z 4) the probes' green and blue fall by 14-19% when it
  goes dark; at the hall's far end they hold within 1%
  (`test/bounce.test.mjs`).
- The weapon dims by about 3% under the tube, in step with the walls around
  it, up from 2% with steady probes. ADR-0058's first heuristic, which tied
  all reflections to the direct light, gave about 20%.
- The probes' bytes change: each part's gradient is limited separately, and
  constant terms move by at most 3%. Textures, mesh and contact map are
  unchanged. `GOLDEN` is updated.
- The bake does five sums of direct light per ray instead of one, and five
  cube lookups per bounce. `init(0)` takes 439 ms instead of 382 ms in Node
  on the development machine. Wasm memory grows by 10 grids (about 337 KB).
  Each change uploads 34 KB to two contexts, a few times a second during a
  burst.
- Panel 4 and the extra map lights still do not feed the bounce bake, as before.
