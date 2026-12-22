# Map sources

Maps are JSON documents with `version` 1. Edit them and run `npm run maps` from the
repository root to compile every map and print its listing. `npm run build` and a direct
`cargo build` compile the same files and fail with the same messages. Run `npm test`
before committing. See [ADR-0043](../../docs/adr/0043-map-sources.md) for the design and
[ADR-0039](../../docs/adr/0039-room-graph.md) for the graph rules.

To keep the compiled outputs, run `npm run maps -- /tmp/maps`. Each map gives
`<id>.graph`, `<id>.objects` and `<id>.decor` (the compact records) and `<id>.txt`
(a readable listing).

## Units and axes

- Integer centimetres everywhere. Only a light's `tint` takes fractions.
- X east, Y north, Z up. A room's `at` is its floor centre and `size` is
  `[X extent, Y extent, clear height]`.
- `turn` is 0–3 counterclockwise quarter turns about +Z, default 0. Port names turn with
  the room.
- IDs use 1–32 lowercase letters, digits, `_` or `-` and start with a letter. A file's
  name and its `id` match.

## Files

| File | Fields |
|---|---|
| [catalog.json](catalog.json) | `default`, `maps`, `templates`, optional `assemblies`, `fixtures`, `themes` |
| `rooms/<id>.json` | `id`, optional `extends`, `size`, `ports`, `platform`, `shell`, `theme`, `seed`, `probes`, `baked` |
| `assemblies/<id>.json` | `id`, `rooms`, `connections`, optional `objects` |
| `<id>.json` | `id`, `spawn`, `exit`, optional `spawnAt`, optional `seed`, optional `theme`, optional `loadout`, `rooms`, optional `assemblies`, `connections`, optional `objects`, optional `routes` |
| `fixtures/<id>.json` | `id`, `boxes` or `pipes` or both, optional `solid`, `light` |
| `themes/<id>.json` | `id`, `items`, optional `extends`, `key`, `accent` |

Each other file must be listed in the catalog. Unknown fields are errors.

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
Openings default to the wall centre at floor level. An optional `wall` picks the material
around a connected doorway: `wall` (panels, the default) or `trim` (dark steel). An
optional `lintel` picks the part above the opening (default: as `wall`). Joined ports must
use the same ones, because they share the wall. `wall` may differ if one of the rooms is no
wider than the doorway, since it has no wall beside it.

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
have no `sill` or `wall`.

#### Vaults

`shell` gives a room the starting corridor's cross-section in place of a box
([ADR-0082](../../docs/adr/0082-vaulted-rooms.md)). [vault-hall.json](rooms/vault-hall.json)
has the corridor's own proportions:

```json
{
  "version":1,"id":"vault-hall","size":[1000,1200,620],
  "shell":{"profile":"vault","spring":320,"flare":100,"strip":true},
  "ports":{
    "n":{"face":"+Y","width":300,"height":300},
    "s":{"face":"-Y","width":300,"height":300}
  }
}
```

| Field | Meaning |
|---|---|
| `profile` | `vault`, the only one |
| `spring` | Height where the arch starts. More than 112 and less than the room's clear height, which is the arch's peak |
| `flare` | How far the lower walls slope out over the first 100 cm, from 0 |
| `strip` | Light strips above the slopes and along the crown (default false) |
| `ribs` | Optional steel bands around the upright walls and the arch: `first` is the centre of the first one along Y, `count` and `every` place the rest, `width` (even) is along Y and `depth`, at most the flare, is how far they stand out |

The vault runs along the room's Y and turns with it. `size` gives the deck, where the body
walks, so the walls stand `flare` further out on each side, and other rooms keep clear of
them. Only the two ends, `+Y` and `-Y`, can have connected ports, and a doorway's top
corners must fit under the arch. `shell` is inherited as a unit. A platform cannot have
one.

Each detail must end below the arch at its inner
face, the one nearest the centre line, unless it is an `embed`. Further out it may run into the arch. A `"span"` in
Z ends where the inner face meets the arch.

`probes` (default true, inherited along `extends`) says whether the template's rooms take
bounce-light probes of their own. In the page, rooms without them keep the
[baked room's](#the-baked-room) bounce light. They must lie before the first room with probes.

#### The baked room

`"baked":true` (inherited along `extends`) gives the template's room the page's contact map and
its grid of directional probes, which follow the lamps as they flicker and break. A map has one
such room: a vault without a turn, with `"probes":false`. In the page it holds exactly four
breakable lamps, lies south of every other room and has the lift in its north wall. The build
places both grids from the room's size.

### Rooms

`{"id", "template", "at", "turn"?, "size"?, "seed"?, "theme"?, "secret"?}`. `size` and `theme`
override the template for this room only. Ports that no connection uses are sealed. A
`secret` room is an optional detour: the exit, every other room and every route must work
without it.

### Connections

`[from, to, operator]` with endpoints `room.port`. Both directions are walkable.
Openings must face each other and line up. Widths are clear passage and must match the
openings. Clearance is the smaller opening height.

| Operator | Fields |
|---|---|
| `{"op":"join"}` | none: the rooms share one doorway |
| `{"op":"door","kind":"lift"}` | none: a [lift](#lifts) in a doorway the rooms share |
| `{"op":"corridor"}` | `width`, optional `theme`. The length is the gap |
| `{"op":"bridge"}` | `width`, optional `railings` and `thickness` (5–100, default 20). An open deck; railings sit outside the clear width |
| `{"op":"catwalk"}` | `width` up to 200, optional `thickness` (default 10). A bridge preset with railings |
| `{"op":"stairs"}` | `width`, `steps`, `stepHeight` (at most 30, and at most `stepDepth`), `stepDepth`, optional `railings` |
| `{"op":"ramp"}` | `width`, `length`, signed `rise` from `from` to `to`, optional `railings` |

#### Lifts

A lift is a door that the player raises and lowers. Its slab, jambs with guide lights and
bulkhead are one frame around the plane the two rooms share, as wide and tall as the larger
room. The rooms draw no wall of their own there, so a lift is alone on its face, stands on the
floor and takes no `door` object. The checks on foot treat it as open, because anyone can
raise it.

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
| `door` | `port` (a connected `room.port`), optional `hp` (1–300, default 300) and `armor` (0–15, default 2) or `reinforced` (armor 3) |
| `boost` | `room`, `at` |
| `cargo` | `room`, `at` (centre of its base), `size`, optional `breakable` with `hp` (1–1000, default 100) and `armor` (0–15, default 2), optional `bevel` (0 or 2 cm off its vertical edges, default 0) |
| `weapon` | `weapon` (a mode ID from `assets/weapons`), `room`, `at` |

Cargo is static unless it is breakable. A hit does full damage if its piercing is at least
the armor and none otherwise ([ADR-0072](../../docs/adr/0072-entity-table.md)). This crate
breaks after six Longrail hits (damage 10, piercing 1), and Normal shots (piercing 0) never
break it:

```json
{"id":"crate-a","kind":"cargo","room":"cargo","at":[-320,-60,0],"size":[120,120,120],"breakable":true,"hp":60,"armor":1}
```

Cargo that stands on a breakable crate breaks with it, so it must be breakable too and fit
on the crate's top.

`at` is local to the room's floor centre and turns with it. Objects must stay inside the
room. A map `seed` (default 0) and an optional room `seed` (0–65535) drive decoration. A
room without one takes its template's `seed`, or a seed mixed from the map seed and its
ID, so adding a room leaves the others alone. A themed corridor mixes the map seed with
`from>to`.

## Lighting and decoration themes

A theme is a reusable set of lights and details for a room or a corridor
([ADR-0047](../../docs/adr/0047-decoration-themes.md)). It never changes the graph: the
same rooms, openings and connectors compile with any theme or none.

### Fixtures

A fixture is up to 8 boxes in its own frame: `at` is the centre of a box's base and
`size` its extents (even X and Y, or `"span"`, [below](#filling-walls-and-ceilings)). `material` is `trim` (dark steel), `lamp` (glowing
underside), `wall`, `strip` (a light strip, glowing all round), `pipe`, `alarm` (always red)
or `none` (not drawn). `bevel` cuts the vertical edges by 2 or 4 cm (default 0). `solid`
(default false) says whether the fixture blocks the body.

A box may also have these fields ([ADR-0085](../../docs/adr/0085-level-from-map-recipes.md)):

| Field | Meaning |
|---|---|
| `solid` | Whether this box blocks the body, in place of the fixture's `solid` |
| `rest` | Leaves a contact shadow, in a [baked](#the-baked-room) room only (default false) |
| `tile` | Its texture tiles in world space instead of fitting each face (default false) |
| `hide` | Faces nobody sees, left out of the mesh: `sides`, `bottom`, `top` |
| `repeat` | `{"count":79,"offset":[0,30,0]}`: that many copies in all (2–100), each moved by `offset` in the fixture's frame. Pipes take it too |

`pipes` adds up to 8 round pipes along the fixture's Y
([ADR-0079](../../docs/adr/0079-fixture-parts.md)). `at` is the centre of the pipe,
`radius` 1–100 and `length` even or `"span"`. The ends are open unless `"caps":true`
closes them, for pipes that stop in the room. The placement rules, and
`solid`, take a pipe as the box around it:

```json
{
  "version":1,"id":"pipe-pair",
  "boxes":[{"at":[0,0,0],"size":[30,14,90],"material":"trim","bevel":2}],
  "pipes":[
    {"at":[0,0,20],"radius":12,"length":360,"material":"pipe"},
    {"at":[0,0,65],"radius":14,"length":360,"material":"pipe"}
  ]
}
```

A light fixture adds `light`. Its first box carries the diffuser:

```json
{
  "version":1,"id":"strip",
  "boxes":[{"at":[0,0,0],"size":[30,180,10],"material":"lamp"}],
  "light":{"rgb":[100,180,255],"intensity":60,"radius":700}
}
```

`rgb` is a colour in 0–255 or a [name](#extending-a-theme). `tint` replaces it with three
linear values from 0 to 1 in steps of 0.00125, such as `[0.705,0.12,0.045]`. Give one of the
two. `intensity` is a percentage of the standard panel (1–400), `radius` the reach in
centimetres (100–3000), optional `at` the emitter in the fixture's frame (default its
base centre), optional `shadows` (default false) whether it casts shadows and optional
`breakable` (default false) whether a shot can break the lamp.

### Themes

```json
{
  "version":1,"id":"maintenance",
  "items":[
    {"op":"repeat","count":3,"offset":[0,400,0],
     "item":{"op":"light","fixture":"strip","anchor":[0,0,1],"at":[0,-400,-10]}},
    {"op":"prefab","id":"service-sign","anchor":[-1,0,-1],"at":[20,0,230],"solid":false},
    {"op":"prefab","id":"pipe","anchor":[1,0,1],"at":[-30,0,-60]}
  ]
}
```

| Operation | Fields |
|---|---|
| `light` | `fixture` (one with `light`), `at`, optional `anchor`, `turn`, `rgb` or `tint`, `intensity`, `flicker`, `embed` |
| `prefab` | `id` (a fixture without `light`), `at`, optional `anchor`, `turn`, `solid`, `embed` |
| `repeat` | `count` (1–32), `offset`: copies at 0, `offset`, 2 × `offset`, … |
| `scatter` | `count` (1–32), `spread`: each copy moves by a seeded offset within ±`spread` in 10 cm steps |
| `fill` | `along`, optional `every` or `between`, optional `skip`: copies along walls or the ceiling, to fit the host |
| `none` | `name`: removes that [inherited item](#extending-a-theme) |

`repeat` and `scatter` take one `item` and nest up to 4 deep. `fill` takes one `light` or
`prefab` and stands on its own in `items`. A theme expands to at most 48 details in a host.

**Frames.** `at` is in centimetres in the host's frame, measured from an `anchor` of its
clear volume: −1, 0 or 1 per axis for the low side, the centre or the high side. The
default `[0,0,-1]` is the floor centre, as for objects. `[0,0,1]` hangs from the ceiling,
so the same strip fits a 600 cm hall and a 300 cm corridor. A room's frame turns with the
room. A corridor's frame is centred on its floor with +Y in the written direction (from
`from` to `to`) and −X on the left. `turn` turns the fixture in that frame.

`flicker` makes a failing tube, in the [baked room](#the-baked-room) only. `embed` lets a
fixture overlap earlier details and run into a vault's arch, for a pipe through its
brackets or a lamp hung from the vault.

**Rules.** Every box must stay inside the host's clear volume, which in a vault reaches out to
the flared walls, and out of each connected
doorway's opening, extended 100 cm into the host, and out of a themed corridor's last
100 cm at either end. It must not overlap a door, cargo, boost (100 × 100 × 180 cm) or an
earlier detail. A solid box must stand within 60 cm of a wall (a corridor's side walls)
or start at least 200 cm above the floor, so the middle stays walkable. A scatter copy
that breaks a rule is drawn again, up to 8 times; an explicit placement that breaks one
is an error:

```text
assets/maps/themes/cargo.json: items[1].item: `support` at [0, -300, 0] is solid in the walking space: keep it within 60 cm of a wall or 200 cm above the floor in room `cargo` (assets/maps/depot.json: rooms[1].theme)
```

#### Filling walls and ceilings

`fill` works out positions and lengths from the host, so one theme fits every size
([ADR-0076](../../docs/adr/0076-fill-walls-by-room-size.md)):

```json
[
  {"op":"fill","along":"sides","every":400,"skip":"blocked","item":{"op":"prefab","id":"rib"}},
  {"op":"fill","along":"ceiling","every":400,"skip":"blocked","item":{"op":"prefab","id":"beam","at":[0,0,-40]}},
  {"op":"fill","along":"walls","between":"rib","item":{"op":"prefab","id":"wall-strip","at":[0,0,112]}}
]
```

| Field | Values |
|---|---|
| `along` | `sides` (the two walls along local Y), `ends` (the two along local X), `walls` (both) or `ceiling`. A corridor has no ends, so `walls` means its sides and `ends` is an error |
| `every` | Copies this many cm apart, centred, as many as fit completely |
| `between` | One copy in each gap left by an earlier `fill` of that fixture on the same surface, and by corners and doorways |
| neither | One copy over each stretch free of doorways |
| `skip` | `"blocked"` drops a copy that hits a doorway, an object or an earlier detail, or is longer than its stretch. Without it that is an error |

On a wall, X = 0 is its face and +X points into the host, Y runs along it and Z starts at
the floor. On the ceiling, X = 0 is the centre line, Y runs along the host and Z = 0 is the
ceiling, so parts hang at negative Z. The item takes no `anchor`, its `at` is optional and
the fill sets its Y.

A fixture box may use `"span"` for a size, or `{"span":-92}` to subtract 92 cm. A
pipe's `length` is its Y:

| Size | Spans |
|---|---|
| Y | The stretch being filled, with `between` or neither |
| Z | The host's clear height, also outside a `fill`. In a [vault](#vaults), up to the arch |
| X | The host's clear width, on the ceiling only |

`sides` run into the corners and `ends` stop short of them by the item's depth. A corridor's
fill leaves out the 100 cm kept clear at each end. A stretch under 20 cm stays empty. The
listing has a `SKIPPED` line for every copy or stretch left out, with the reason.

#### Extending a theme

`extends` starts a theme from another one's items and adds its own after them
([ADR-0080](../../docs/adr/0080-theme-inheritance.md)). `key` and `accent` are two colours
that lights use by name, `"rgb":"key"`:

```json
{
  "version":1,"id":"base","key":[9,124,126],"accent":[180,31,11],
  "items":[
    {"name":"lamp","op":"light","fixture":"flood","anchor":[0,0,1],"at":[0,0,-20],"rgb":"key"},
    {"name":"sign","op":"prefab","id":"service-sign","anchor":[-1,0,-1],"at":[20,0,230]}
  ]
}
{
  "version":1,"id":"service","extends":"base","accent":[20,60,200],
  "items":[
    {"name":"lamp","op":"light","fixture":"strip","anchor":[0,0,1],"at":[0,0,-10],"rgb":"accent"},
    {"op":"prefab","id":"pipe","anchor":[1,0,1],"at":[-30,0,-60]}
  ]
}
```

An item with the `name` of an inherited one replaces it in place, and `"op":"none"` removes
it. So `service` holds a blue strip in place of the flood, then the sign, then the pipe. The
nearest `key` and `accent` along `extends` win and also colour the inherited items. A theme
that extends another may leave out `items`. The listing prints `theme=service<base`.

**Lights.** A room whose theme places a light loses its default lamp; other rooms keep it.
A light reaches its own host and, within its radius, the connectors and joined rooms it
opens onto. Hosts behind a floor, ceiling or wall get none of it, so a corridor stacked
over another does not light it. Each host may be reached by at most 6 lights and 4
shadow-casting lights, for phones, and the whole map stays within the runtime's budget.
In the level these are the lights the page draws
([ADR-0064](../../docs/adr/0064-one-light-table.md)).

**Applying themes.** A template's `theme` and `seed` are inherited along `extends`. A
room's `theme` overrides its template's, and a corridor takes `theme` in its operator,
also in an assembly's `repeat` link. A map's own `theme` dresses the enclosed rooms and
corridors that have none from these ([ADR-0081](../../docs/adr/0081-dress-the-terminal.md)).
Stairs, ramps, bridges and catwalks take none yet. A platform has no default lamp and
ignores the map's theme.

```json
{"version":1,"id":"service-hall","extends":"hall","size":[1200,1200,600],"theme":"maintenance","seed":42}
{"version":1,"id":"cargo-hall","extends":"service-hall","theme":"cargo"}
```

The two halls have the same size, ports and seed; only their theme differs. The listing
of each map shows its themes, every light with the hosts it reaches and those it is
blocked from, the details, the busiest host against the phone limits, and a top-down view
of the baked probes on each floor level: `B`/`b` blue, `A`/`a` amber, `W`/`w` white, `.`
dark, capitals bright.

## Validation on foot

The build then walks each map with the player's 35 cm radius, 180 cm height and
30 cm step ([ADR-0048](../../docs/adr/0048-map-validation.md)). It needs:

- room to stand at the spawn room's centre;
- a landing under every connected doorway: no sill above the step limit;
- every room, secrets included, reachable once the gates have opened. A door
  opens if a weapon in hand pierces its armor. You hold
  the map's `loadout` (default: the modes `assets/weapons` equips) and each `weapon` pickup in a room
  you reached;
- a weapon in hand by then that pierces each breakable crate. The walk goes around
  the crates as if they stood;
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

## The shipped level

[level.json](level.json) is everything the page plays
([ADR-0085](../../docs/adr/0085-level-from-map-recipes.md)). It places two assemblies and the
damaged bay door:

```json
"spawn":"start/corridor", "spawnAt":[0,-1010,0], "exit":"terminal/vault",
"assemblies":[
  {"id":"start","assembly":"start","at":[0,0,0]},
  {"id":"terminal","assembly":"terminal","at":[0,3050,0]}
]
```

The [start assembly](assemblies/start.json) is the corridor, the lift, the service bay, two
passages and the first bay, with their crates. `spawnAt` is where the player's feet start, in the
spawn room's frame (default its centre). The page needs exactly one lift, written from south to
north, one [baked room](#the-baked-room) and one door on a north or south face. It takes cargo and
any number of boosts, and has no weapon pickups yet.

To move the service bay 50 cm north, lengthen the corridor and shorten the passage behind the bay
in `start.json`. Its walls, crates, lamp and lift follow:

```diff
-    {"id":"corridor","template":"start-corridor","at":[0,10,0]},
-    {"id":"service-bay","template":"service-bay","at":[0,1660,0]},
-    {"id":"passage-a","template":"passage","at":[0,2225,0]},
+    {"id":"corridor","template":"start-corridor","at":[0,35,0],"size":[1000,2470,620]},
+    {"id":"service-bay","template":"service-bay","at":[0,1710,0]},
+    {"id":"passage-a","template":"passage","at":[0,2250,0],"size":[300,200,460]},
```

The [terminal assembly](assemblies/terminal.json) is the freight loop
([ADR-0050](../../docs/adr/0050-freight-terminal-map.md)). It adds a
tunnel `node` halfway along the upper tunnel, a `secret` store off the node with
the boost, and a vault joined to the join. `npm run plan` draws its plans at
Z=0 and Z=400 cm and a section of both routes.

Its themes repeat the starting corridor's ribs, beams, strips and pipes in every room and
colour the two routes ([ADR-0081](../../docs/adr/0081-dress-the-terminal.md)). Cyan and
teal light every room, as in the corridor, with the route's colour as an accent.
`echo-cargo`, the level's `theme`, has the orange-red lamp of the main corridors, and
`echo-hall` and `echo-vault` pair it with a cyan one. `echo-service` lights the upper route
blue-teal. `echo-junction` puts a small lamp over each doorway in the colour of its route.

[breach.json](breach.json) is a small test map: the same first rooms behind a fresh
reinforced door. `BREACH=1 npm run build` builds the page with it.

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

## Route landmarks: depot and crossing

The depot themes its two routes so they read apart: the lower cargo route has amber
floods, dark steel supports and wall panels (`"theme":"cargo"` on the bay), and the upper
service tunnel has blue ceiling strips, a pipe run and a service sign (`"theme":"maintenance"`
on the assembly's corridor). The fork and join keep their white lamps, so both junctions
show where the routes meet.

[crossing.json](crossing.json) is the overpass with enclosed corridors: the upper
maintenance corridor crosses 4 m above the lower cargo corridor. Each corridor's lights
reach the other's volume but are blocked by the slab between them, and the probes under
the crossing take only amber light.

## Errors

Every error names its file and field, for example:

```text
assets/maps/freight.json: connections[3][0]: unknown port `a.x` (room `a` has n, s, e, w)
assets/maps/rooms/hall.json: extends: unknown template `bend`
assets/maps/catalog.json: version: unsupported version 2; this build reads version 1
assets/maps/freight.json: connections[2][2]: fork.w → a.e: expected +400 cm, got +380 from 19 steps of 20 cm
assets/maps/freight.json: routes[0].branches[1]: route `loop` branch 1 (fork → a → b → join) fails with the other branches closed: `a` → `b` (a.n → b.s) is blocked: clearance 0 cm, needs 180 cm, from (-1800,1160,400) to (-1800,1240,400)
```
