# Map sources

Maps are JSON documents with `version` 1. `npm run maps` compiles and checks every map and
prints its listing. `npm run build` does the same checks. With a folder,
`npm run maps -- /tmp/maps` also saves each listing (`<id>.txt`) and the compact records.
Claude can also [try a change](../../docs/wasm-preview.md#preview-recipes-with-claude) and show a
picture of it before it is saved.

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
| [catalog.json](catalog.json) | `default`, `maps`, `templates`, optional `assemblies`, `fixtures`, `fixtureTemplates`, `themes` |
| `rooms/<id>.json` | `id`, optional `extends`, `size`, `ports`, `platform`, `shell`, `theme`, `seed`, `probes`, `baked` |
| `assemblies/<id>.json` | `id`, `rooms`, `connections`, optional `objects` |
| `<id>.json` | `id`, `spawn`, `exit`, `rooms`, `connections`, optional `spawnAt`, `assemblies`, `objects`, `routes`, `theme`, `seed`, `loadout`, `island`. Or [`extends`](#extending-a-map) |
| `fixtures/<id>.json` | `id`, any of `boxes`, `pipes` and `mesh`, optional `solid`, `light` |
| `fixtures/<id>.json` of a template | `id`, `template`, optional `args`, `solid`, `light` |
| `fixture-templates/<id>.json` | As a fixture, `parameters`, optional `extends`: [what several share](#fixture-templates) |
| `themes/<id>.json` | `id`, `items`, optional `extends`, `key`, `accent` |

Each other file must be listed in the catalog. Unknown fields are errors, and every error names
its file and field:

```text
assets/maps/freight.json: connections[3][0]: unknown port `a.x` (room `a` has n, s, e, w)
```

`spawnAt` is where the player's feet start, in the spawn room's frame (default its centre).

### Extending a map

`"extends":"level"` makes a map of another one that the catalog lists before it. It takes the
other's rooms and everything else, and adds its own `objects`. It may also give a new `spawn` and
`spawnAt`, and nothing else. [walker.json](walker.json) is one.

### Templates

```json
{
  "version":1,"id":"gallery","size":[300,1200,400],
  "ports":{
    "n":{"face":"+Y","width":300,"height":300},
    "s":{"face":"-Y","width":300,"height":300}
  }
}
```

| Port field | Meaning |
|---|---|
| `face` | `+X`, `+Y`, `-X` or `-Y` |
| `width`, `height` | The clear opening |
| `offset`, `sill` | Along the face, toward its counterclockwise side, and above the floor (default 0) |
| `wall` | Material around a connected doorway: `wall` (panels, the default), `concrete` or `trim` (dark steel) |
| `lintel` | Material above the opening (default: as `wall`) |

A lift uses the first port’s wall finish around its steel frame. Joined ports share a wall, so these materials must match. `wall` may differ if one of the rooms
is no wider than the doorway.

`extends` inherits from another template. The nearest value of each field wins, as a unit.

`platform` makes an open deck without walls, ceiling or lamp:
`{"thickness":20,"railings":true}`. `thickness` is 5–100 (default 20) and hangs below the floor.
`railings` (default false) stand just outside the clear area and break only at connected
openings. Platform ports have no `sill`, `wall` or `lintel`.

`probes` (default true) says whether the rooms take bounce-light probes of their own. Rooms
without them keep the [baked room's](#the-baked-room) bounce light and must lie before the first
room with probes. A platform outdoors takes the sky's light and can lie anywhere.

#### Vaults

`shell` replaces the box with sloped lower walls, upright walls and an arch
([ADR-0082](../../docs/adr/0082-vaulted-rooms.md)), as in [vault-hall.json](rooms/vault-hall.json):

```json
"shell":{"profile":"vault","spring":320,"flare":100,"strip":true}
```

| Field | Meaning |
|---|---|
| `profile` | `vault`, the only one |
| `spring` | Height where the arch starts: more than 112 and less than the clear height, its peak |
| `flare` | How far the lower walls slope out over the first 100 cm, from 0 |
| `strip` | Light strips above the slopes and along the crown (default false) |
| `ribs` | Optional steel bands: `first` (centre along Y), `count`, `every`, `width` (even, along Y) and `depth` (at most the flare) |

The vault runs along the room's Y. `size` gives the deck, and the walls stand `flare` further out
on each side. Only the ends, `+Y` and `-Y`, can have connected ports, and a doorway's top corners
must fit under the arch. A detail must end below the arch at the face nearest the centre line,
unless it is an `embed`. A platform cannot have a shell.

#### The baked room

`"baked":true` gives the room the contact map and the directional probes that follow its lamps as
they flicker and break. A map has one such room: a vault without a turn, with `"probes":false`.
In the page it holds exactly four breakable lamps, lies south of every other room and has the
lift in its north wall. A map of this one room alone may leave out the lift, as
[the core page's](../core-page/maps/core.json) does. It then has nothing but its lamps.

### Rooms

`{"id", "template", "at", "turn"?, "size"?, "seed"?, "theme"?, "secret"?}`. `size` and `theme`
override the template. Ports that no connection uses are sealed. A `secret` room is an optional
detour: the exit, every other room and every route must work without it.

### Connections

`[from, to, operator]` with endpoints `room.port`. Both directions are walkable, except
through a window. Openings must face each other, line up and be as wide as the connection. Clearance
is the smaller opening height.

| Operator | Fields |
|---|---|
| `{"op":"join"}` | none: the rooms share one doorway |
| `{"op":"door","kind":"lift"}` | none: a lift in a doorway the rooms share |
| `{"op":"window"}` | none: [bulletproof glass](#windows) in an opening the rooms share |
| `{"op":"corridor"}` | `width`, optional `theme`. The length is the gap |
| `{"op":"bridge"}` | `width`, optional `railings` and `thickness` (5–100, default 20). Railings sit outside the clear width |
| `{"op":"catwalk"}` | `width` up to 200, optional `thickness` (default 10). A bridge with railings |
| `{"op":"stairs"}` | `width`, `steps`, `stepHeight` (at most 30, and at most `stepDepth`), `stepDepth`, optional `railings` and `theme` |
| `{"op":"ramp"}` | `width`, `length`, signed `rise` from `from` to `to`, optional `railings` and `theme` |

A lift brings its own frame and bulkhead, as large as the larger room. So it is alone on its
face, stands on the floor and takes no `door` object. One of its rooms may be a platform: the
bulkhead then faces open air. The checks on foot treat it as open.

#### Windows

A window closes an opening with a fixed pane, 2 cm thick. Light and shadows pass, and shots and
bodies stop at it. Its ports can be lower than a doorway if their `sill` is more than 30, and
fixtures keep 20 cm clear in front of it:

```json
"ports":{"e":{"face":"+X","width":300,"height":108,"sill":124}}
```

A room that only windows join lies behind glass. It may hold fixtures, lamps and cargo, but no
pickup, weapon or enemy, and it cannot be the spawn or the exit or be part of a route. A platform
cannot have a window. Only the game draws the pane as glass, so the maps of other pages have none.

### Assemblies

An assembly is a reusable group of rooms with its own connections and objects. A map places it
like a room:

```json
"assemblies":[{"id":"service","assembly":"service","at":[-1800,0,400],"turn":0}]
```

Its rooms become `service/a` and `service/b`. `repeat` places copies in a row:

```json
{"id":"seg","assembly":"cell","at":[0,0,0],"turn":1,
 "repeat":{"count":3,"offset":[0,600,0],"link":["a.n","a.s",{"op":"join"}]}}
```

The copies are `seg-0`, `seg-1` and `seg-2`, each `offset` further on, and the offset turns with
the instance. The optional `link` connects each copy to the next. `count` is 1–32, and a map holds
at most 32 rooms. Assemblies cannot contain assemblies or be mirrored.

### Objects and seeds

| Kind | Fields |
|---|---|
| `door` | `port` (a connected `room.port`), optional `hp` (1–300, default 300) and `armor` (0–15, default 2) or `reinforced` (armor 3) |
| `boost`, `health` | `room`, `at` |
| `enemy` | `enemy` (a recipe in [`assets/enemies`](../enemies/README.md)), `room`, `at` (centre of its base; it faces south in the room's frame), optional `route` for one with [legs](../enemies/README.md#legs): the rooms it walks through before it returns to its own, each connected to the one before. It does not walk around cargo or open doors |
| `cargo` | `room`, `at` (centre of its base), `size` or [`mesh`](#meshes), optional `breakable` with `hp` (1–1000, default 100) and `armor` (0–15, default 2), optional `bevel` (0 or 2 cm off its vertical edges, default 0, not with a `mesh`) |
| `weapon` | `weapon` (a mode ID from `assets/weapons`), `room`, `at` |

`at` is in the room's frame, and objects must stay inside the room. A boost or health pickup needs
100 × 100 × 180 cm clear of cargo, other pickups and the 100 cm in front of each doorway, and an
enemy needs its own size. A hit does full damage if its
piercing is at least the armor and none otherwise
([ADR-0072](../../docs/adr/0072-entity-table.md)). Cargo on a breakable crate breaks with it, so
it must be breakable too and fit on the crate's top.

A map or room `seed` (0–65535) drives decoration. A room without one takes its template's, or one
mixed from the map's seed (default 0) and its ID.

## Lighting and decoration themes

A theme is a reusable set of lights and details for a room, corridor, stairs or ramp
([ADR-0047](../../docs/adr/0047-decoration-themes.md)). It never changes the rooms or connections.

### Fixtures

A fixture is up to 8 boxes, 8 round pipes and one [mesh](#meshes) in its own frame:

```json
{
  "version":1,"id":"pipe-pair",
  "boxes":[{"at":[0,0,0],"size":[30,14,90],"material":"trim","bevel":2}],
  "pipes":[{"at":[0,0,20],"radius":12,"length":360,"material":"pipe"}]
}
```

| Box field | Meaning |
|---|---|
| `at`, `size` | Centre of its base, and its extents: even X and Y, or [`"span"`](#filling-walls-and-ceilings) |
| `material` | `trim` (dark steel), `wall`, `pipe`, `lamp` (glowing underside), `strip` (glowing all round), `alarm` (always red), `concrete`, `rock`, `hazard`, `depth-840`, `depth-836` or `none` (not drawn) |
| `bevel` | Cuts the vertical edges by 2 or 4 cm (default 0) |
| `solid` | Whether it blocks the body (default: the fixture's `solid`, which defaults to false) |
| `rest` | Leaves a contact shadow, in a [baked](#the-baked-room) room only (default false) |
| `tile` | Its texture tiles in world space instead of fitting each face (default false) |
| `hide` | Faces nobody sees, left out of the mesh: `sides`, `bottom`, `top` |
| `repeat` | `{"count":79,"offset":[0,30,0]}`: that many copies in all (2–100), each moved by `offset` |

A pipe runs along Y. `at` is its centre, `radius` 1–100 and `length` even or `"span"`.
`"caps":true` closes its ends. It takes `material` and `repeat` as boxes do, and counts as the box
around it for `solid` and the placement rules.

#### Meshes

`mesh` names a recipe of [`assets/meshes`](../meshes/README.md). The mesh is drawn, and the box around
it stands for it everywhere else ([ADR-0116](../../docs/adr/0116-meshes-in-maps.md)):

```json
{"version":1,"id":"crate-panel","mesh":"crate","solid":true}
```

This is one record with 228 vertices and, with `solid`, one box of 120 × 120 × 120 cm.

- The mesh's origin lies on the fixture's. The box is rounded out to whole centimetres and even X and
  Y, follows the [rules](#themes) of placement as any other and blocks the body. Shots meet the triangles.
- For a tighter fit, or a contact shadow with `rest`, leave `solid` out of the fixture and add boxes of
  material `none` that have them.
- Cargo takes `"mesh":"crate"` in place of `size`, and `at` is the centre of the base of the box. It
  blocks, breaks and carries other cargo as a box of that size does.
- The meshes in a room, corridor, stairs or ramp have at most 2,400 vertices in all, cargo included.
  No phone has measured more. Every placement has its own vertices, also of the same mesh.
- `lens` does not glow on a mesh in a map, only on an enemy.

A light fixture adds `light`, and its first box carries the diffuser:

```json
"light":{"rgb":[100,180,255],"intensity":60,"radius":700}
```

| Light field | Meaning |
|---|---|
| `rgb` | 0–255 each, or a [colour's name](#extending-a-theme) |
| `tint` | In place of `rgb`: linear values from 0 to 1 in steps of 0.00125 |
| `intensity` | Percentage of the standard panel (1–400) |
| `radius` | Reach in centimetres (100–3000) |
| `at` | The emitter in the fixture's frame (default its base centre) |
| `shadows`, `breakable` | Whether it casts shadows and whether a shot can break it (default false) |

#### Fixture templates

A template in `fixture-templates/` holds what several fixtures share
([ADR-0118](../../docs/adr/0118-fixture-templates.md)). Parameters are written as in the
[fragments](../materials/README.md#fragments) of materials: `"$z"` stands for any whole number, and each
variant is a file in `fixtures/` that gives the numbers. The [vent](fixture-templates/vent.json) writes its
frame once, and its slats as one box:

```json
"parameters":{"z":"integer","thickness":"integer","count":"integer","spacing":"integer"}
```

```json
{"at":[6,0,"$z"],"size":[12,78,"$thickness"],"material":"pipe","tile":true,
 "repeat":{"count":"$count","offset":[0,0,"$spacing"]}}
```

```json
{"version":1,"id":"vent-3","template":"vent","args":{"z":145,"thickness":7,"count":3,"spacing":17}}
```

- `parameters` names each parameter that the file uses, and `{}` none. The only type is `integer`.
- `args` gives a number for every parameter, and no other. There are no defaults and no calculations.
- `extends` inherits from another fixture template. The nearest value of each field wins, as a unit, and
  a variant's own `solid` and `light` are the nearest. Each template names only the parameters that it
  writes itself, and `args` has those of all.
- The catalog lists templates in `fixtureTemplates`, 32 at most, and themes place variants as any fixture.
- A template is checked with the numbers of each variant, so one that no fixture uses is not checked in
  full. A mistake names the argument, or the variant and the template:

```text
assets/maps/fixtures/vent-3.json: args.count: 1 is outside 2..=100
assets/maps/fixtures/vent-5.json: template → assets/maps/fixture-templates/vent.json: boxes[0].material: unknown material `tin`
```

### Themes

```json
{
  "version":1,"id":"maintenance",
  "items":[
    {"op":"repeat","count":3,"offset":[0,400,0],
     "item":{"op":"light","fixture":"strip","anchor":[0,0,1],"at":[0,-400,-10]}},
    {"op":"prefab","id":"service-sign","anchor":[-1,0,-1],"at":[20,0,230],"solid":false}
  ]
}
```

| Operation | Fields |
|---|---|
| `light` | `fixture` (one with `light`), `at`, optional `anchor`, `turn`, `rgb` or `tint`, `intensity`, `flicker`, `embed` |
| `prefab` | `id` (a fixture without `light`), `at`, optional `anchor`, `turn`, `solid`, `embed` |
| `repeat` | `count` (1–32), `offset`: copies at 0, `offset`, 2 × `offset`, … |
| `scatter` | `count` (1–32), `spread`: each copy moves by a seeded offset within ±`spread` in 10 cm steps |
| `fill` | `along`, optional `every` or `between`, optional `skip`: [copies to fit the host](#filling-walls-and-ceilings) |
| `none` | `name`: removes that [inherited item](#extending-a-theme) |

`repeat` and `scatter` take one `item` and nest up to 4 deep. `fill` takes one `light` or
`prefab` and stands on its own in `items`. A theme expands to at most 48 details in a room or
corridor.

Each theme can have up to 20 items after inheritance. Place the [cut face](fixtures/cut-face.json),
[chevrons](fixtures/chevrons.json) and [depth boards](fixtures/depth-840.json)
as prefabs. They fit a region of the [station material](../materials/station.json)
to each vertical face. See [the entry corridor](themes/echo-corridor.json) for examples.

**Frames.** `at` is measured from an `anchor` of the clear volume: −1, 0 or 1 per axis for the low
side, the centre or the high side. The default `[0,0,-1]` is the floor centre and `[0,0,1]` the
ceiling's. A corridor's frame has +Y from `from` to `to` and −X on the left. `turn` turns the
fixture in that frame.

`flicker` makes a failing tube, in the [baked room](#the-baked-room) only. `embed` lets a fixture
overlap earlier details and run into a vault's arch.

**Rules.** An explicit placement that breaks one is an error. A scatter copy is drawn again, up to
8 times. The build chooses whether the page stores the copies or one rule for them
([ADR-0092](../../docs/adr/0092-scatter-runs.md)).

- Stay inside the clear volume, which in a vault reaches the flared walls.
- Keep out of the 100 cm in front of each connected doorway and at either end of a corridor,
  stairs or a ramp.
- Do not overlap a door, cargo, a boost or health pickup (100 × 100 × 180 cm), an enemy or an earlier detail.
- A solid box stands within 60 cm of a wall (a corridor's sides) or starts at least 200 cm above
  the floor.

**Lights.** A room whose theme places a light loses its default lamp. A light reaches its own room
or corridor and, within its radius, those its doorways open onto, but not through floors and walls.
Any number may reach each, but `npm run maps` warns above 6: every one costs time on a phone
([ADR-0106](../../docs/adr/0106-lamps-per-room.md)).

**Applying themes.** A room's `theme` overrides its template's. A corridor takes `theme` in its
operator, and so do [stairs and ramps](#stairs-and-ramps). A map's own `theme` dresses the enclosed
rooms, corridors, stairs and ramps that have none. Platforms take only a theme of their own.
Bridges and catwalks take none.

#### Filling walls and ceilings

`fill` works out positions and lengths, so one theme fits every size
([ADR-0076](../../docs/adr/0076-fill-walls-by-room-size.md)):

```json
[
  {"op":"fill","along":"sides","every":400,"skip":"blocked","item":{"op":"prefab","id":"rib"}},
  {"op":"fill","along":"walls","between":"rib","item":{"op":"prefab","id":"wall-strip","at":[0,0,112]}}
]
```

| Field | Values |
|---|---|
| `along` | `sides` (the two walls along local Y), `ends` (along local X), `walls` (both) or `ceiling`. A corridor has no ends |
| `every` | Copies this many cm apart, centred, as many as fit completely |
| `between` | One copy in each gap left by an earlier `fill` of that fixture on the same surface, and by corners and doorways |
| neither | One copy over each stretch free of doorways |
| `skip` | `"blocked"` drops a copy that hits a doorway, an object or an earlier detail, or is longer than its stretch. Without it that is an error |

On a wall, X = 0 is its face and +X points into the room, Y runs along it and Z starts at the
floor. On the ceiling, X = 0 is the centre line and Z = 0 the ceiling, so parts hang at negative
Z. The item takes no `anchor`, its `at` is optional and the fill sets its Y.

A size may be `"span"`, or `{"span":-92}` to subtract 92 cm. A pipe's `length` is its Y:

| Size | Spans |
|---|---|
| Y | The stretch being filled, with `between` or neither |
| Z | The clear height, also outside a `fill`. In a [vault](#vaults), up to the arch |
| X | The clear width, on the ceiling only |

`sides` run into the corners and `ends` stop short of them by the item's depth. A stretch under
20 cm stays empty. The listing has a `SKIPPED` line with the reason for everything left out.

#### Stairs and ramps

A theme works on stairs and ramps as in a corridor. The frame is centred, +Y runs in the written
direction and the ceiling is flat over the whole shaft
([ADR-0107](../../docs/adr/0107-themes-on-slopes.md)).

- An item measured from the floor stands on the lowest floor under its width, rounded down, so it
  never floats. A Z `"span"` runs from there to the ceiling.
- A box with a Y `"span"` that a `fill` puts on a wall climbs with the floor. It becomes a flat
  strip at its height above the floor, seen from both sides, where the box faces the room. It
  has no depth and cannot be `solid`.
- Pipes do not climb. A `fill` with a pipe of `"span"` length along a wall is left out and listed as
  `SKIPPED`.
- Items measured from the ceiling hang level.
- A solid box more than 60 cm from a side wall starts 200 cm above the highest floor under it.

A lamp in the middle of a shaft is close to the rooms at both ends. `echo-slope` uses one that
reaches 5 m, because one that reached 7 m without shadows would shine through the wall beside a doorway.

#### Extending a theme

`extends` starts from another theme's items and adds its own after them
([ADR-0080](../../docs/adr/0080-theme-inheritance.md)). `key` and `accent` are two colours that
lights use by name:

```json
{
  "version":1,"id":"service","extends":"base","accent":[20,60,200],
  "items":[
    {"name":"lamp","op":"light","fixture":"strip","anchor":[0,0,1],"at":[0,0,-10],"rgb":"accent"},
    {"name":"sign","op":"none"}
  ]
}
```

An item with the `name` of an inherited one replaces it in place, and `"op":"none"` removes it.
The nearest `key` and `accent` win and also colour the inherited items.

## Validation on foot

The build walks each map with the player's 35 cm radius, 180 cm height and 30 cm step
([ADR-0048](../../docs/adr/0048-map-validation.md)). It needs:

- room to stand at the start;
- a landing under every connected doorway: no sill above the step limit;
- every room, secrets included, reachable from every other once the gates have opened. A door
  opens if a weapon in hand pierces its armor. You hold the map's `loadout` (default: the modes
  `assets/weapons` equips) and each `weapon` pickup in a room you reached;
- a weapon in hand by then that pierces each breakable crate. The walk goes around the crates;
- with any one connection closed, exactly the rooms the graph still connects: no leaks through
  walls or floors, no blocked doorways or low ceilings;
- each branch of each declared route walkable both ways with the other branches closed.

Declare routes by the rooms each branch passes. Branches share only their first and last room:

```json
"routes":[{"id":"loop","branches":[["fork","cargo","join"],["fork","a","b","join"]]}]
```

## The shipped level

[level.json](level.json) is everything the page plays. It joins three assemblies:
[start](assemblies/start.json), from the corridor to the first bay, the
[terminal](assemblies/terminal.json), whose plan `npm run plan` draws, and the
[airlock](assemblies/airlock.json) to the island. Without an island the page needs exactly one
lift, written from south to north, one [baked room](#the-baked-room) and one door on a north or
south face. It has no weapon pickups yet.

`"island":{"seed":42}` grows an [island](../../src/applications/game/island.rs) outside the map's `exit`, from a seed
of 1–65535. The way there is an airlock ([ADR-0102](../../docs/adr/0102-places-behind-airlocks.md)):
a room at Z = 0 with two more lifts, again written from south to north, and no other way out. Behind
the outer lift lies the `exit`, a platform. All other rooms lie south of the inner lift, because
the page unloads what is south of it. The build refuses a map that breaks one of these rules.

To end another level with the island, give that map the `island` field, the `airlock` assembly and
one connection from its last room, as `level.json` does:

```json
"assemblies":[{"id":"airlock","assembly":"airlock","at":[0,6750,0]}],
"connections":[["terminal/vault.n","airlock/lock.s",{"op":"door","kind":"lift"}]]
```

The platform is the sill: make it as wide as the notch in the hill and taller than the hill there,
because the bulkhead behind it holds the hill up. The hill is shaped to cover the shipped terminal,
and a test fails if a room sticks out. The checks on foot end at the platform: the ground is
tested on its own, for several seeds.

To move the service bay 50 cm north, lengthen the corridor and shorten the passage behind the bay
in `start.json`. Walls, crates, lamp and lift follow:

```diff
-    {"id":"corridor","template":"start-corridor","at":[0,10,0]},
-    {"id":"service-bay","template":"service-bay","at":[0,1660,0]},
-    {"id":"passage-a","template":"passage","at":[0,2225,0]},
+    {"id":"corridor","template":"start-corridor","at":[0,35,0],"size":[1000,2470,620]},
+    {"id":"service-bay","template":"service-bay","at":[0,1710,0]},
+    {"id":"passage-a","template":"passage","at":[0,2250,0],"size":[300,200,460]},
```

## Example maps

| Map | Shows |
|---|---|
| [freight.json](freight.json) | Two routes between a fork and a join: a hall, or stairs, an upper tunnel and a ramp |
| [depot.json](depot.json) | The same loop from an extended template and an [assembly](assemblies/service.json), with a theme per route, a reinforced door and the launcher that opens it |
| [overpass.json](overpass.json) | Two bridges that cross at different heights without meeting |
| [gantry.json](gantry.json) | An [assembly](assemblies/gantry.json) of stairs, landings, a catwalk and a ramp, placed twice |
| [crossing.json](crossing.json) | Stacked corridors that do not light each other |
| [breach.json](breach.json) | The first rooms behind a reinforced door. `BREACH=1 npm run build` builds the page with it |
| [walker.json](walker.json) | The level with a strider on a route over stairs and a ramp. `WALKER=1 npm run build` builds the page with it |

[The core page](../../docs/spec/concept.md#the-core-page) has one room and its lamps in a folder of its own,
[assets/core-page/maps](../core-page/maps/core.json), with its own catalog. `npm run build:core` compiles it, and
`check_maps` does not.
