# ADR-0039 — Compile rooms as a graph of openings and connectors

Accepted for the host compiler (issue #150).
[ADR-0042](0042-structural-records.md) lowers the graph to structural records,
expands them in Wasm and counts the budget from them (#151).

## Decision

`src/graph.rs` is host Rust with `std`, included by `rooms.rs` and run from
`build.rs`. It takes typed templates, room instances and connections, the same
definitions the JSON loader of #153 will produce, and compiles them to a
`Graph` or a list of diagnostics. Coordinates are integer centimetres, X/Y
horizontal, +Y north and Z up.

| Source | Meaning |
|---|---|
| Template | `id`, optional `extends`, `size` [X, Y, clear height], named ports. The nearest definition of a field wins; ports are replaced as a unit and their face centres recomputed from the resolved size. Cycles are rejected. |
| Port | `face` (+X, +Y, −X, −Y), clear `width` and `height`, optional `offset` along the face and `sill` above the floor. |
| Room | `id`, `template`, floor centre `at`, `turn` 0–3 counterclockwise quarter turns about +Z, optional `size` override. |
| Connection | `[from, to, op]` with endpoints `room.port`. Both directions are walkable. |

| Operator | Rule |
|---|---|
| `Join` | Rooms share one doorway: coincident openings of equal size. |
| `Corridor { width }` | Level enclosed passage; its length is the gap. |
| `Stairs { width, steps, stepHeight, stepDepth, railings }` | `steps × stepDepth` is the run, `steps × stepHeight` the rise in either direction. A step stays within the 30 cm limit of `src/limits.rs`. |
| `Ramp { width, length, rise, railings }` | `length` is the run and `rise` is signed in the written direction. The slope stays within the walkable limit. |

Compilation, in order, collects every error of a stage with its field path, such
as `freight.connections[2][1]: unknown port a.x (room a has n, s, e, w)`:

1. Resolve templates, then check sizes and that each port fits its face and height.
2. Place rooms in source order. Rotate local port centres and outward normals by
   the turn, then translate. Unused ports are sealed.
3. Pair openings. They must face each other, line up without lateral offset,
   have the same width as the connector and be used once. A turn needs an
   explicit bend room. Run is the horizontal separation along the normal, rise
   the difference in Z, clearance the smaller opening height.
4. Check volumes. Rooms and the conservative box of each connector keep 20 cm
   apart, room for a wall or a deck slab, unless a connection joins them. An
   overpass crosses a lower passage this way without connecting to it.
5. Require every room to be reachable from the spawn, then estimate solids,
   supports, lights and vertices against the capacity the map is compiled for.

The result has dense indices only. `Graph::records` packs it into i16 words:
a header, then one record per room, opening and connector. `Graph::listing`
prints the same data for review, for example:

```text
STAIRS  from=0.w  to=2.e  start=(-300,0,0)  dir=(-1,0)
        width=300  count=20  tread=60  risePerStep=20
        end=(-1500,0,400)
```

`build.rs` compiles the five-room freight loop of #153 on every build and
writes `freight.graph` and `freight.txt` to Cargo's `OUT_DIR`. Nothing reaches
the page, so its size is unchanged.

## Fixtures and tests

- The freight loop: fork, cargo hall and join on the main route; stairs up to
  bend A, an 18 m upper tunnel and a ramp down from bend B. Each route connects
  fork and join in both directions while the other is blocked.
- The same map rotated by every quarter turn and translated resolves to the
  transformed openings and connectors.
- The overpass of #151: a deck at Z=400 crosses a lower passage at the origin.
  The floors meet only through stairs at a corner; blocking those stairs
  separates them. Lowering the deck to Z=300 is reported as an intersection.
- A dead-end store joined to bend A, and diagnostics for missing rooms and
  ports, reused openings, opposing faces, offsets, widths, step and ramp
  arithmetic, inheritance cycles, oversized rooms, lateral shortcuts,
  unreachable rooms and capacity.
- The existing chain converts to a graph of joined rooms with the same centres,
  and a mismatched opening height is still rejected.

## Consequences

- No runtime code names a room or assumes one progression axis; a changed
  graph needs no room-specific code.
- The budget counts were estimates. ADR-0042 replaces them with counts of the
  emitted parts: the freight loop needs 68 solids and 2 supports.
- Records and generated calls still need a packed-size comparison once a
  generator consumes them.
- #153 parses JSON into these types; `Face::parse` reads its face labels.
