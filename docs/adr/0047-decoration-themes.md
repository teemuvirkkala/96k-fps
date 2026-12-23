# ADR-0047 — Compose lights and details from themes and derive light coverage

Accepted (issue #154). Extends the map sources of
[ADR-0043](0043-map-sources.md) and lowers into the structural records of
[ADR-0042](0042-structural-records.md). [ADR-0092](0092-scatter-runs.md) can store a scatter's
copies as one run.

## Decision

Lighting and decoration are authored as data in `assets/maps`, version 1,
next to the rooms they dress:

| File | Holds |
|---|---|
| `fixtures/<id>.json` | Up to 8 boxes (base centre, size, material), whether they are solid, and an optional light: colour, intensity, radius, emitter, shadows |
| `themes/<id>.json` | Items: `light` and `prefab` place a fixture; `repeat` and `scatter` copy an item |
| `rooms/<id>.json` | Optional `theme` and `seed`, inherited along `extends` |
| Maps and assemblies | Optional `theme` on a room instance and on a `corridor` operator, including an assembly `repeat` link |

The new fields are optional, so every earlier file still reads as version 1.

### Placement

`src/maps.rs` expands each themed host after the graph and its objects are
resolved. A host is a room or a corridor. Its frame is the room's floor
centre and turn, or the corridor's floor midpoint with +Y in the written
direction. An item's `at` is measured from an `anchor` of the host's clear
volume, −1, 0 or 1 per axis, so one theme fits a 600 cm hall and a 300 cm
corridor. `repeat` adds `k × offset`. `scatter` adds a seeded offset in 10 cm
steps within ±`spread`. Each host has its own stream from its seed: the room
seed, else the template's, else one mixed from the map seed and the room ID
(a corridor uses `from>to`). The same sources therefore give the same
placements, and changing one seed moves only that host's scattered copies.

Every box must:

1. stay inside the host's clear volume;
2. leave each connected doorway clear: its opening extended 100 cm into the
   room, and a themed corridor's last 100 cm at both ends, so stairs and
   landings stay clear too;
3. stay out of doors, cargo, a boost's 100 × 100 × 180 cm and earlier
   details;
4. if solid, stand within 60 cm of a wall (a corridor's side walls) or start
   at least 200 cm above the floor, keeping the middle walkable.

A scatter copy that breaks a rule is redrawn up to 8 times. Any other
violation is an error naming the theme file, the item and the host it was
applied to. Counts are bounded before anything is placed: 48 details per
theme, `repeat` and `scatter` at most 32 copies, 4 levels deep.

Each box becomes a `BOX` part with `FIT`, `SOLID` if declared, and `LIGHT` on
a light fixture's first box. A room that places a light loses its default
lamp (`Graph::parts_lit`). `Compiled::parts` is the graph's parts plus the
details, and the budget counts it with `Count`, so the runtime capacity
check covers decoration.

### Lights, coverage and probes

Every light, themed or a default lamp, gets a coverage mask with one bit per
host (64: rooms, then connectors). A light reaches its own host and, within
its radius, the connectors and joined rooms that host opens onto. Any other
host within reach is listed as blocked: it is behind a floor, a ceiling or a
wall. This is how stacked passages stay dark to each other without ray
casting.

`src/lights.rs` holds the shared, `core`-only part: the coverage-masked
direct light and a probe bake with one plane per floor elevation. Probes sit
150 cm apart, 120 cm above each host's floor, and take light only from the
lights whose mask includes their host. The host prints the baked planes as a
top-down view in each map's listing. Wasm compiles the module, and a runtime
test bakes the same probes from the host's records.

Two limits come from phones. At most 6 lights may reach any one host, since
the fragment shader loops over the lights near the player. At most 4 of them
may cast shadows, since each shadow map is a 1024² depth layer of 4 MiB.

`build.rs` writes `<id>.decor` next to the other records: a header, the floor
elevation of each level, the probe level of each host, and per light its
host, position, colour, intensity, radius, shadow flag and mask.

## Fixtures

- `depot`: the lower cargo route gets the `cargo` theme (two amber floods
  overriding the fixture's warmer white, four steel supports, two scattered
  panels). The upper service tunnel corridor in the `service` assembly gets
  `maintenance` (three blue strips, a pipe run and a sign). The fork and join
  keep white lamps, which mark where the routes meet.
- `crossing`: the overpass with enclosed corridors. The maintenance corridor
  crosses 4 m above the cargo corridor. Every light of each corridor is
  within reach of the other and blocked.
- `service-hall` (the issue's variant) and `cargo-hall` (extends it, theme
  `cargo`): the same structure and seed with two themes.

## Measurements

Counts from `npm run maps`, per decorated host:

| Host | Theme | Lights | Shadow maps | Solids | Vertices |
|---|---|---|---|---|---|
| Depot hall (bay, 12 × 12 m) | none: one lamp | 1 | 1 | 0 | 0 |
| Depot hall | `maintenance` | 3 | 0 | +3 | +216 |
| Depot hall | `cargo` | 2 | 2 | +8 | +468 |
| Service tunnel, 18 m | `maintenance` | 3 | 0 | +3 | +252 |

The depot goes from 68 solids, 5 lights and 2,766 vertices to 79, 9 and
3,486. Its busiest host is the tunnel: 5 lights, 2 of them shadowed. The
crossing has 72 solids, 10 lights and 3,294 vertices, also with 5 lights at
most per host. All are within the runtime's 96 solids, 16 lights and 19,000
spare vertices.

## Consequences

- Nothing reached the page until [ADR-0064](0064-one-light-table.md): no JSON, fixture names or theme code. The packed
  page is unchanged at 46,220 bytes, and the Wasm module strips the unused
  `lights` functions.
- Graph maps are still not selectable in the page. When they are, the
  runtime reads `<id>.decor` for the lights and probe levels and draws
  shadows only for lights that reach the player's host. The probe bake uses
  direct light only, with no bounce or occlusion inside a host.
- Coverage follows the graph, not geometry. A light never reaches past a
  neighbour, even through two open doorways in a line.
- Stairs, ramps, bridges and catwalks take no theme yet; their frames slope
  or are open. Platforms ([ADR-0046](0046-structural-operators.md)) have no
  default lamp, so they get a light only from a theme.
- An editor (#93) can list fixtures and themes from the catalog and run
  `npm run maps` for the same checks and views.
