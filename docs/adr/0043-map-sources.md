# ADR-0043 — Author maps as versioned JSON compiled on the host

Accepted (issue #153). Feeds the room graph compiler of
[ADR-0039](0039-room-graph.md) and its structural records of
[ADR-0042](0042-structural-records.md).

## Decision

Maps live in `assets/maps` as JSON with `version` 1, following the weapon
recipes of [ADR-0033](0033-compiled-weapons.md):

| File | Holds |
|---|---|
| `catalog.json` | `default` map, then the `maps`, `templates` and optional `assemblies` the build reads, in order |
| `rooms/<id>.json` | A room template: `id`, optional `extends`, `size`, named `ports` |
| `assemblies/<id>.json` | A reusable group of `rooms`, `connections` and `objects` |
| `<id>.json` | A map: `spawn`, `exit`, optional `seed`, `rooms`, optional `assemblies`, `connections`, optional `objects` |

`src/maps.rs` is host Rust with `std`, included by `rooms.rs` and run from
`build.rs`. It has its own small JSON reader, so the crate gains no
dependency. The reader keeps object order, which fixes the order of ports and
openings, accepts integers only (centimetres and counts) and rejects duplicate
fields. The loader then:

1. Rejects any other `version` before reading a file further, and any field it
   does not know. A file name and its `id` must match. IDs are 1–32 lowercase
   letters, digits, `_` or `-`, so they never contain the `.` of `room.port`.
2. Builds the typed `Template` and `Map` of ADR-0039. An assembly instance
   `{"id", "assembly", "at", "turn"}` copies the assembly's rooms, turned about
   its origin and moved to `at`, with IDs prefixed `instance/`. Its
   connections and objects follow.
3. Compiles each map with `graph::compile` and rewrites each diagnostic to the
   file and field it came from, also through assemblies:

   ```text
   assets/maps/depot.json: assemblies[0] → assets/maps/assemblies/service.json: connections[0][1]: unknown room `service/c`
   ```

4. Resolves gameplay objects after the graph: a `door` fills a connected
   `room.port`, a `boost` and a `cargo` box stand at a room-local point that
   turns with the room and must stay inside its clear volume.
5. Gives each room its own `seed`, or one mixed from the map seed and the room
   ID, so adding a room leaves the others' decoration alone.

`build.rs` compiles every catalog map on every build and writes
`<id>.graph` (ADR-0039 records), `<id>.objects` (seeds and objects, below)
and `<id>.txt` (listing, budget and parts) to `OUT_DIR`. Cargo reruns it when
anything under `assets/maps` or `src/maps.rs` changes, so `npm run build` and
a direct `cargo build` both track edits. `npm run maps` prints each listing,
and `npm run maps -- <dir>` copies the outputs.

`<id>.objects` is i16 words: version, room count, object count; one seed per
room; then per object its kind (0 door, 1 boost, 2 cargo), opening or room
index, world position, world size and a reinforced flag
(hit points, armor and mode since [ADR-0071](0071-entity-table.md)).

## Fixtures

- `freight`: the five-room loop of #153 as written in the issue. It compiles to
  the same records as the in-memory fixture of ADR-0039.
- `depot`: the same loop built from data alone with a `bay` variant that
  widens the cargo hall to 1200 cm, the upper service route placed as the
  `service` assembly, a reinforced door, a cargo box and a boost.
- `overpass`: the crossing of #151 with the deck at 400 cm.

## Consequences

- Nothing reaches the page: it has no JSON parser, no source names and no
  editor metadata. The packed page is unchanged at 44,825 bytes.
- The JSON is plain data with stable IDs. An editor (#93) can read and write it
  and run `npm run maps` for the same checks.
- Themes and decoration sets (#154) added optional fields to version 1
  ([ADR-0047](0047-decoration-themes.md)).
- Spawn and exit name room centres. Selecting a map for the page waits on
  generated lights, probes and contact, as before.
