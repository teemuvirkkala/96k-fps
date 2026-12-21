# Map sources

Maps are JSON documents with `version` 1. Edit them and run `npm run maps` from the
repository root to compile every map and print its listing. `npm run build` and a direct
`cargo build` compile the same files and fail with the same messages. Run `npm test`
before committing. See [ADR-0043](../../docs/adr/0043-map-sources.md) for the design and
[ADR-0039](../../docs/adr/0039-room-graph.md) for the graph rules.

To keep the compiled outputs, run `npm run maps -- /tmp/maps`. Each map gives
`<id>.graph` and `<id>.objects` (the compact records) and `<id>.txt` (a readable listing).

## Units and axes

- Integer centimetres everywhere. Fractions are rejected.
- X east, Y north, Z up. A room's `at` is its floor centre and `size` is
  `[X extent, Y extent, clear height]`.
- `turn` is 0–3 counterclockwise quarter turns about +Z, default 0. Port names turn with
  the room.
- IDs use 1–32 lowercase letters, digits, `_` or `-` and start with a letter. A file's
  name and its `id` match.

## Files

| File | Fields |
|---|---|
| [catalog.json](catalog.json) | `default`, `maps`, `templates`, optional `assemblies` |
| `rooms/<id>.json` | `id`, optional `extends`, `size`, `ports` |
| `assemblies/<id>.json` | `id`, `rooms`, `connections`, optional `objects` |
| `<id>.json` | `id`, `spawn`, `exit`, optional `seed`, optional `loadout`, `rooms`, optional `assemblies`, `connections`, optional `objects`, optional `routes` |

Each file must be listed in the catalog. Unknown fields are errors.

### Templates

```json
{
  "version":1,"id":"junction","size":[600,600,450],
  "ports":{
    "n":{"face":"+Y","width":300,"height":300},
    "s":{"face":"-Y","width":300,"height":300},
    "e":{"face":"+X","width":300,"height":300},
    "w":{"face":"-X","width":300,"height":300}
  }
}
```

A port has a `face` (`+X`, `+Y`, `-X` or `-Y`), clear `width` and `height`, and optional
`offset` along the face (toward its counterclockwise side) and `sill` above the floor.
Openings default to the wall centre at floor level.

`extends` inherits from another template. The nearest `size` or `ports` wins and lists
are replaced as a unit. Face centres are recomputed after resizing, so
[hall.json](rooms/hall.json) is one line. Cycles are rejected.

### Rooms

`{"id", "template", "at", "turn"?, "size"?, "seed"?, "secret"?}`. `size` overrides the
template for this room only. Ports that no connection uses are sealed. A `secret` room is
an optional detour: the exit, every other room and every route must work without it.

### Connections

`[from, to, operator]` with endpoints `room.port`. Both directions are walkable.
Openings must face each other and line up. Widths are clear passage and must match the
openings. Clearance is the smaller opening height.

| Operator | Fields |
|---|---|
| `{"op":"join"}` | none: the rooms share one doorway |
| `{"op":"corridor"}` | `width`. The length is the gap |
| `{"op":"bridge"}` | `width`, optional `railings`. An open deck |
| `{"op":"stairs"}` | `width`, `steps`, `stepHeight`, `stepDepth`, optional `railings` |
| `{"op":"ramp"}` | `width`, `length`, signed `rise` from `from` to `to`, optional `railings` |

### Assemblies

An assembly is a reusable group of rooms with its own connections and objects, in its own
frame. A map places it like a room:

```json
"assemblies":[{"id":"service","assembly":"service","at":[-1800,0,400],"turn":0}]
```

Its rooms become `service/a` and `service/b`, turned about the assembly's origin and
moved to `at`. Connect them with `service/a.e`.

### Objects and seeds

| Kind | Fields |
|---|---|
| `door` | `port` (a connected `room.port`), optional `reinforced` |
| `boost` | `room`, `at` |
| `cargo` | `room`, `at` (centre of its base), `size` |
| `weapon` | `weapon` (a mode ID from `assets/weapons`), `room`, `at` |

`at` is local to the room's floor centre and turns with it. Objects must stay inside the
room. A map `seed` (default 0) and an optional room `seed` (0–65535) drive decoration. A
room without one gets a seed from the map seed and its ID, so adding a room leaves the
others alone.

## Validation on foot

The build then walks each map with the player's 35 cm radius, 180 cm height and
30 cm step ([ADR-0045](../../docs/adr/0045-map-validation.md)). It needs:

- room to stand at the spawn room's centre;
- a landing under every connected doorway: no sill above the step limit;
- every room, secrets included, reachable once the gates have opened. A door
  opens if a weapon in hand pierces its armor: 2, or 3 if `reinforced`. You hold
  the map's `loadout` (default: the modes `assets/weapons` equips) and each `weapon` pickup in a room
  you reached;
- every room reachable from every other room, so no connection is one-way;
- with any one connection closed, exactly the rooms the graph still connects:
  no leaks through walls or floors, no blocked doorways or low ceilings;
- each branch of each declared route walkable both ways with the other
  branches closed.

Declare independent routes by the rooms each branch passes. Branches share
their first and last room and nothing else:

```json
"routes":[{"id":"loop","branches":[["fork","cargo","join"],["fork","a","b","join"]]}]
```

`npm run maps` lists the reachable states and the checked routes:

```text
STATE   0  opened=-  weapons=splitrail,longrail  rooms=fork,cargo,join,service/a,service/b
STATE   1  opened=vault  weapons=launcher  rooms=fork,cargo,join,service/a,service/b
ROUTE   loop  branches=2  walked both ways with the others closed
CLOSED  5 connections in turn: no leaks or obstructions
```

## Worked example: freight

[freight.json](freight.json) has a main route through the cargo hall and an enclosed
service tunnel 4 m up. Stairs climb west from the fork. A ramp leaves the tunnel east
toward the join.

```text
                        +Y north
                            ↑
  bend B (+4 m) ── ramp down east ── join (0 m) → vault exit
        │                               │
  enclosed upper                     cargo hall
  service tunnel                     main route
        │                               │
  bend A (+4 m) ←── stairs up west ── fork (0 m)
                                           spawn
```

- The short corridors on the main route are 300 cm each: the hall's 1200 cm Y extent
  leaves 300 cm to each junction.
- The stairs rise 20 × 20 = 400 cm over 20 × 60 = 1200 cm. The ramp loses the same over
  1200 cm. Written `b.e` to `join.w`, its `rise` is −400.
- The upper tunnel spans 1800 cm between the bends.

`npm run maps` prints, among others:

```text
STAIRS  from=0.w  to=2.e  start=(-300,0,0)  dir=(-1,0)
        width=300  count=20  tread=60  risePerStep=20
        end=(-1500,0,400)
```

## A second layout from data alone

[depot.json](depot.json) builds the same loop differently:

1. [bay.json](rooms/bay.json) extends the hall to 1200 × 1200 cm and keeps its ports.
2. The two upper bends and their tunnel come from the
   [service assembly](assemblies/service.json).
3. A reinforced door closes the hall's north opening, a cargo box stands in the hall and
   the assembly places a boost in its second bend.
4. It starts with Splitrail and Longrail. The launcher lies in the second bend, so the
   vault door opens in the second state.

Register a new template, assembly or map by adding its ID to the catalog.

## Errors

Every error names its file and field, for example:

```text
assets/maps/freight.json: connections[3][0]: unknown port `a.x` (room `a` has n, s, e, w)
assets/maps/rooms/hall.json: extends: unknown template `bend`
assets/maps/catalog.json: version: unsupported version 2; this build reads version 1
assets/maps/freight.json: connections[2][2]: fork.w → a.e: expected +400 cm, got +380 from 19 steps of 20 cm
assets/maps/freight.json: routes[0].branches[1]: route `loop` branch 1 (fork → a → b → join) fails with the other branches closed: `a` → `b` (a.n → b.s) is blocked: clearance 0 cm, needs 180 cm, from (-1800,1160,400) to (-1800,1240,400)
```
