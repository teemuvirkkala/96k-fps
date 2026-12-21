# ADR-0046 — Compose maps from structural operators and presets

Accepted (issue #152). Extends the room graph of [ADR-0039](0039-room-graph.md),
its records of [ADR-0042](0042-structural-records.md) and the JSON sources of
[ADR-0043](0043-map-sources.md).

## Decision

The structural set is complete in host Rust. Each operator is a template
field, a connection operator or an assembly option. No new structural record
kind or runtime branch is added: platforms, railings and catwalks lower to
`BOX` records, and stairs and ramps keep their `STAIRS` and `RAMP` records.
Units are integer centimetres, X/Y horizontal and Z up.

| Operation | Source | Lowered to |
|---|---|---|
| room, junction | A template with `size` and named `ports`. A junction is a room with several used ports. | Deck, ceiling, lamp, walls cut by connected openings |
| corner | A junction whose ports on two faces are used | The same |
| portal, corridor | Matched `room.port` endpoints; `corridor` spans the gap | Floor, two walls, ceiling |
| stairs | `width`, `steps`, `stepHeight`, `stepDepth`, optional `railings` | Visible steps and one smooth support between the landings |
| ramp | `width`, `length` (run), signed `rise`, optional `railings` | Wedge and one sloped support |
| platform, landing | A template with `platform: {thickness, railings}` | Deck slab and solid railings, no walls, ceiling or lamp |
| bridge | `width`, optional `railings` and `thickness` (default 20) | Open deck slab and solid railings |
| catwalk | Preset: a bridge at most 200 cm wide with railings and a 10 cm deck | The same as a bridge |
| prefab | An assembly instance with `at` and `turn` | Its rooms, connections and objects |
| repeat | `repeat: {count, offset, link?}` on an assembly instance | `count` instances |

### Platforms

A platform is an open room. Its clear volume, ports and joins are checked like
any room's, and it takes part in volume checks with its headroom. It has no
walls or ceiling, so a landing at the top of stairs or the end of a catwalk is
open to the space around it. With `railings` it gets 5 cm solid bars, 100 cm
tall, just outside its clear area. Bars run along every edge except across
connected openings, where the connector's own railings or walls continue. East
and west bars run over the corners. A sealed port on a platform stays railed. A
platform without railings has open edges. Its ports must have `sill` 0.

### Decks

Platforms and bridges set their deck `thickness`, 5–100 cm. The slab hangs
below the walking surface. Volume checks lower the platform or bridge by
`thickness − 20` when the deck is thicker than a wall, so anything passing
below still keeps 20 cm from the slab's underside. A catwalk's 10 cm grating
keeps the standard gap.

### Repeat

`{"id":"seg","assembly":"cell","at":[0,0,0],"turn":1,"repeat":{"count":3,"offset":[0,600,0],"link":["a.n","a.s",{"op":"join"}]}}`
places instances `seg-0`, `seg-1` and `seg-2`. Copy *k* stands at
`at + k·offset`, with the offset turned with the instance. `link` connects copy
*k*'s `from` port to copy *k + 1*'s `to` port. `count` is 1–32. Before any copy
is made, the loader checks that `count` × the assembly's rooms stay within the
graph's 32 rooms. Assemblies do not contain assemblies, so repeats cannot nest.

### Validation

In addition to the checks of ADR-0039:

- Every length is a positive integer in the JSON, and widths are at least the
  body's diameter, because they must match an opening.
- Stair treads must not climb more steeply than the walkable slope (45°), and
  each step stays within the 30 cm step limit. The ramp's slope check is unchanged.
- Deck thicknesses are bounded, and a catwalk wider than 200 cm is reported
  as a bridge.
- Endpoint elevations: stairs and ramps must match the openings' run and rise,
  as before.
- Clearance: opening heights cover the body, and volume checks include the deck.

### Records

`RECORD_VERSION` is 2. A room record adds its deck thickness (0 for an
enclosed room) and railings, and a connector record adds its floor thickness.
The listing prints `platform deck=… railings=…` and a bridge's `deck=…`.

## Fixture: gantry

[gantry.json](../../assets/maps/assemblies/gantry.json) climbs 20 steps of
20 × 60 cm to a 200 × 400 cm landing, then crosses a 1600 cm catwalk at 400 cm.
A second landing leads to a ramp, which descends 400 cm over 1200 cm. The
[gantry map](../../assets/maps/gantry.json) places it twice: `a` as authored
and `b` turned a quarter turn clockwise, sharing a doorway with `a`'s end. From
`b`, a tall room turns the route south to an enclosed 200 cm tunnel. The tunnel
runs west under `a`'s catwalk, with 100 cm between its clear height and the
grating, to the exit.

```text
              a/end ═ b/start ─stairs─ ▭ ═catwalk═ ▭ ─ramp─ b/end
                │                                            ║
              ramp                                           r
                ▭                                            │
  l ── tunnel ──╫──────────────────────────────────────────── r.w
                ▭  (a's catwalk above the tunnel)
             stairs
                │
             a/start (spawn)
```

90 of 96 solids, 4 of 8 supports.

## Tests

- **Host** (`graph::tests`, `maps::tests`): the turned instance resolves to the
  first one's rooms, platforms and connectors turned; the tunnel is the only
  way to the exit; railings break exactly at connected openings; a deck too
  deep for the gap below, oversized decks, sills on platforms, steep stairs and
  wide catwalks are reported with source paths; a catwalk compiles like the
  equivalent bridge; repeats step along turned offsets, link their copies,
  are bounded before allocation and report link errors at `repeat.link`.
- **Runtime** (`world::structures`): the gantry, expanded into the runtime's
  own `State`, is walked from spawn to exit and back in four orientations.
  Feet stand on each landing and are halfway up at each stair and ramp
  midpoint. A player in the tunnel stays at the floor under the catwalk and
  meets the tunnel ceiling with a shot up. One on the catwalk stays at 4 m. The
  railings stop a step off the catwalk or a landing on either side. Emitted
  vertices, solids and supports equal the host budget.

## Consequences

- The page is unchanged at 46,220 bytes: no map reaches it yet, and the
  operators add no record kinds.
- Two copies of the gantry and their links need 129 solids. Repeating larger
  sections needs a higher runtime capacity, or a map split into areas.
- Not yet implemented: `mirror`, which needs mirrored templates to keep
  winding and port offsets correct; `scatter`; and placed `door`, `pickup` and
  `light` objects beyond the door, boost and cargo of ADR-0043. A standalone
  bridge placed by deck centre rather than between two ports is also deferred.
  A platform covers the elevated slab case.
