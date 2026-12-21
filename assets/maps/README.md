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
| `rooms/<id>.json` | `id`, optional `extends`, `size`, `ports`, `platform` |
| `assemblies/<id>.json` | `id`, `rooms`, `connections`, optional `objects` |
| `<id>.json` | `id`, `spawn`, `exit`, optional `seed`, `rooms`, optional `assemblies`, `connections`, optional `objects` |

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

`platform` makes an open landing or elevated platform instead of an enclosed room:
a deck slab, no walls, ceiling or lamp, and optional railings.

```json
{"version":1,"id":"landing","size":[200,400,300],
 "platform":{"thickness":20,"railings":true},
 "ports":{"n":{"face":"+Y","width":200,"height":300},"s":{"face":"-Y","width":200,"height":300}}}
```

`thickness` is 5–100 cm (default 20) and hangs below the floor. `railings` (default
false) are solid bars, 5 cm thick and 100 cm tall, just outside the clear area. They break only at
connected openings. The clear height still counts in the volume checks. Platform ports
have no `sill`.

### Rooms

`{"id", "template", "at", "turn"?, "size"?, "seed"?}`. `size` overrides the template
for this room only. Ports that no connection uses are sealed.

### Connections

`[from, to, operator]` with endpoints `room.port`. Both directions are walkable.
Openings must face each other and line up. Widths are clear passage and must match the
openings. Clearance is the smaller opening height.

| Operator | Fields |
|---|---|
| `{"op":"join"}` | none: the rooms share one doorway |
| `{"op":"corridor"}` | `width`. The length is the gap |
| `{"op":"bridge"}` | `width`, optional `railings` and `thickness` (5–100, default 20). An open deck; railings sit outside the clear width |
| `{"op":"catwalk"}` | `width` up to 200, optional `thickness` (default 10). A bridge preset with railings |
| `{"op":"stairs"}` | `width`, `steps`, `stepHeight` (at most 30, and at most `stepDepth`), `stepDepth`, optional `railings` |
| `{"op":"ramp"}` | `width`, `length`, signed `rise` from `from` to `to`, optional `railings` |

### Assemblies

An assembly is a reusable group of rooms with its own connections and objects, in its own
frame. A map places it like a room:

```json
"assemblies":[{"id":"service","assembly":"service","at":[-1800,0,400],"turn":0}]
```

Its rooms become `service/a` and `service/b`, turned about the assembly's origin and
moved to `at`. Connect them with `service/a.e`.

`repeat` places several copies in a row:

```json
{"id":"seg","assembly":"cell","at":[0,0,0],"turn":1,
 "repeat":{"count":3,"offset":[0,600,0],"link":["a.n","a.s",{"op":"join"}]}}
```

The copies are `seg-0`, `seg-1` and `seg-2`, so rooms are named like `seg-1/a`. Copy *k* stands at `at`
plus *k* times `offset`, and the offset turns with the instance. The optional `link`
connects each copy's `from` port to the next copy's `to` port. `count` is 1–32, and the
copies together may hold at most 32 rooms. Assemblies cannot contain assemblies.

Turn and move an assembly in place of a mirrored copy. `mirror` is not supported yet.

### Objects and seeds

| Kind | Fields |
|---|---|
| `door` | `port` (a connected `room.port`), optional `reinforced` |
| `boost` | `room`, `at` |
| `cargo` | `room`, `at` (centre of its base), `size` |

`at` is local to the room's floor centre and turns with it. Objects must stay inside the
room. A map `seed` (default 0) and an optional room `seed` (0–65535) drive decoration. A
room without one gets a seed from the map seed and its ID, so adding a room leaves the
others alone.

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

Register a new template, assembly or map by adding its ID to the catalog.

## Stairs, a catwalk and a ramp: gantry

The [gantry assembly](assemblies/gantry.json) climbs 20 steps of 20 × 60 cm to a
[landing](rooms/landing.json), crosses a 1600 cm catwalk at 400 cm to a second landing and
descends a ramp, 1200 cm long with a −400 cm rise. [gantry.json](gantry.json) places it as
`a`, then again as `b`, turned a quarter turn clockwise (`"turn":3`). `b` shares a doorway
with `a`'s end. Past `b`, the tall room `r` turns south to an enclosed tunnel. The tunnel
passes under `a`'s catwalk with 100 cm between its clear height and the grating, then
reaches the exit `l`.

```text
CORRIDOR from=0.w  to=1.e  start=(5700,2700,0)  dir=(-1,0)
        width=200  run=6900  clearance=300
BRIDGE  from=3.n  to=4.s  start=(0,1900,400)  dir=(0,1)
        width=200  run=1600  deck=10  railings=true
```

See [ADR-0046](../../docs/adr/0046-structural-operators.md) for every operator.

## Errors

Every error names its file and field, for example:

```text
assets/maps/freight.json: connections[3][0]: unknown port `a.x` (room `a` has n, s, e, w)
assets/maps/rooms/hall.json: extends: unknown template `bend`
assets/maps/catalog.json: version: unsupported version 2; this build reads version 1
```
