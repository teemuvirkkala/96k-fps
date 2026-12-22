# ADR-0042 — Generate geometry and collision from structural records

Accepted (issue #151). Builds on the room graph of [ADR-0039](0039-room-graph.md)
and the Z-up movement of [ADR-0037](0037-z-up-movement.md).
[ADR-0078](0078-level-map-file.md) replaced the chain (`src/annex.rs`) with a map recipe and removed
`CONNECTED=0`.

## Decision

`src/structure.rs` defines one typed record and one expansion. Wasm uses it as
a module, and the host includes the same file through `rooms.rs`. The file uses
only `core`, so the host and the runtime share the same dimension math.

A `Part` has a kind, a local transform (`at` in world centimetres, `turn` in
quarter turns about +Z), local extents, kind arguments, render layers for the
side, bottom and top faces, a collision policy and an optional target ID.
Coordinates are gameplay Z-up.

| Kind | Render output | Movement and interaction output |
|---|---|---|
| `BOX` | One box | A solid if the policy has `SOLID`; otherwise trim |
| `WALL` with `[offset, width, sill, height]` | Lintel, two jambs, sill | The same pieces as solids; the gap stays clear |
| `STAIRS` with `steps` | One trim block per step, tread on top | With `WALK`, one smooth support from the bottom landing to the top |
| `RAMP` | A wedge of five quads | With `WALK`, one sloped support |
| `RAIL` | A two-sided sloped strip | None: trim along a wall that already blocks |

`structure::expand(part, sink)` is the only place where a record becomes
output. A `Sink` takes boxes, quads, supports and target ranges:

- **Wasm.** `State` converts boxes through `cuboid`, which writes vertices,
  solids and contact feet together. It writes quads and supports, and records
  each target's triangle range. A destroyed target emits nothing.
- **Host.** `Count` adds up vertices (six per drawn face), solids, supports,
  feet and lights.

Counting the same expansion that builds the world means the budget and the
buffers cannot drift apart.

### Room graphs

`Graph::parts` lowers a compiled graph to records:

- **Rooms.** Each room gets a solid deck and ceiling slab, a trim lamp, and four
  walls outside its clear volume. Walls are split so that each piece cuts one
  connected opening. Sealed openings stay wall. Doorways at floor level are cut
  through the wall's base, so the connector's floor or support fills them.
- **Shared doorways.** A doorway joined by a `Join` is a straddling wall that
  both rooms emit.
- **Connectors.** Stairs and ramps are written from their low end. Corridors,
  stairs and ramps get side walls and a ceiling over the higher floor's
  clearance: the conservative volume that the compiler checked.
- **Bridges.** The new `Op::Bridge` is an open deck: a solid slab and solid
  railings, with no walls or ceiling, so a path below sees its underside.
- **Doors.** `Graph::door(opening, target)` fills a doorway with a solid,
  destructible slab.

`Graph::budget` is now `Count` over these parts. `Budget::CAPACITY` matches the
runtime: 96 solids, 8 supports and the vertices left free by the connected
level. `build.rs` compiles the freight loop and the overpass on every build and
writes each record listing, budget and part list to `OUT_DIR`. A map that would
overflow a buffer fails the build.

### The shipped level

The connected chain (`src/annex.rs`) emits `Part`s instead of `segment` and
`breach` calls. These include the bay rooms, their doorway walls, lamps and
the breach door. `world.rs` expands `PARTS` in place. The host's vertex and
solid counts for the chain come from `Count`.

Doorway lintels are now solid. The vertex buffer matches the previous build
except for 18 floats that differ by one ulp: centimetres divided by 100 instead
of metre literals.

The hand-kept room bounds in `frame()` are removed. `Player::walk` takes only
solids and supports. The walls they stood for are now solids emitted with
their geometry:

- the corridor shell's foot at ±5 m, a declared simplification of the sloped
  lower wall, not drawn;
- the vault's end wall, the rear corridor's end wall and, without the rear
  corridor, the sealed door and its end cap.

The lift slab is a moving blocker linked to its target. Its solid at rest is
kept with the collision. Each frame, before movement, `frame()` raises the
solid by the same eased height as the slab, so the body passes once the
underside clears 1.8 m. If the target is destroyed, the solid goes with it in
the same rebuild. The door's reach and under-door volumes derive from that
rest solid instead of separate constants.

### Page size

A sink declares `KINDS`, the kinds it expands plus a bit for turned records.
For the page, `structure::kinds(&PARTS)` derives it at compile time. The page
compiles only the wall and box generators that its records use. Host tests
expand every kind.

## Tests

- **Runtime fixtures** (`world::structures`). Graphs lowered on the host are
  expanded into the runtime's own `State`.
  - The freight loop is walked along both routes in both directions, in four
    orientations and with the wider hall of #153. The feet stand on each floor
    and are halfway up at the midpoint of the stairs and the ramp. Emitted
    vertices, solids and supports equal the host budget.
  - The overpass, with its deck at 400 cm and moved to 500 cm, in four
    orientations: a player below stays at the lower floor, and one above stays
    on the deck. A shot from below meets the slab's underside, and one from
    above meets the deck. A pickup on the deck is out of reach from below. The
    railings block a step off the edge.
  - A door in a rotated doorway stops the body at its face and takes the shot.
    After one rebuild with the target destroyed, its mesh range is empty, one
    solid is gone, and the body and the shot pass.
  - Undeclared trim is drawn and hit but never blocks. Ramp faces point out
    of the wedge in every turn.
- **Shipped level** (`movement::level`). Random walks with the lift closed and
  then raised, and the breach door destroyed, stay inside the envelope that the
  old bounds enforced. The test fails if the shell's solids are removed.
- **Replay** (`test/replay.test.mjs`). Holding forward into the lift and
  opening it, the body passes in the first frame whose slab underside clears
  its head.
- **Graph** (`graph::tests`). The budget is counted from parts, and one solid
  too many is reported.

## Consequences

- The page grows by 546 B, to 44,825 B (measured on top of 0.20.0-alpha). Of that, 888 B of stairs, ramp and rail
  generators and 34 B of rotation were removed by `KINDS`. Generating the
  chain with direct calls instead of a loop over `PARTS` measured 7 B larger.
- In the build without the rear corridor (`CONNECTED=0`), the player now
  reaches the drawn end cap beside the sealed door. The old bound stopped the
  body 25 cm short of it.
- The room graph maps are not selectable in the page yet. They need lights,
  probe planes and a contact map, and those are not generated from records.
  The vaulted corridor, bay and terminal stay procedural in `world.rs`, with
  their own solids.
- A shared doorway's wall straddles the joint and is emitted by both rooms,
  so a wider room's face is covered.
