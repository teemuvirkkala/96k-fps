# ADR-0085: Build the whole level from map recipes

**Status:** Accepted (#234). Not measured on a real phone. Finishes the steps of
[ADR-0078](0078-level-map-file.md) and supersedes the hand-written builders of
[ADR-0018](0018-mesh-recipes.md), [ADR-0019](0019-mesh-prefabs.md),
[ADR-0020](0020-room-sections.md), [ADR-0024](0024-extrusions.md),
[ADR-0027](0027-nested-prefabs.md), [ADR-0028](0028-assembly-parameters.md) and
[ADR-0029](0029-surface-details.md).

## Context

The starting corridor, the lift and the service bay were Rust functions in `src/world.rs`, with
their own recipe, prefab and section formats. The map joined them at its `entry`. The walk on foot
began past them, and moving the bay meant changing constants in Rust and GLSL.

## Decision

**[assemblies/start.json](../../assets/maps/assemblies/start.json) holds the first rooms** and
[level.json](../../assets/maps/level.json) places it beside the terminal. The runtime expands one
list of records and has no code for a particular room.

Steps 2, 3 and 5 of ADR-0078 went together. A lift joins two rooms of the map, so the bay could not
move without the corridor.

### What the format gained

[assets/maps/README.md](../../assets/maps/README.md) documents the fields.

| Addition | For |
|---|---|
| Connection `{"op":"door","kind":"lift"}` | The lift |
| `shell.ribs` | The corridor's three ribs, which follow the arch |
| Port `lintel` | Steel over a doorway in a panelled wall |
| Fixture `copies`, `hide`, `solid`, `rest`, `tile` per box | Rungs, fins and bolts, unseen faces, and buttresses that are solid in part |
| Item `embed` | Pipes through brackets, a lamp hung from the vault |
| Item `tint` and `flicker` | The lamps' exact colours and the failing tube |
| Template `baked` | The one room with the corridor's directional probes and contact map |
| Map `spawnAt` | A start that is not the room's centre |

`entry` and `lights/start.json` are gone: nothing is left to join, and the lamps are theme items.

**The lift is a connection**, not the door object with a `motion` that ADR-0078 proposed. Its slab,
jambs, guide lights and bulkhead are one frame that belongs to neither room. The walk on foot
treats it as open, because anyone can raise it.

### Bounds from the host

`bounds()` in [rooms.rs](../../rooms.rs) works out the probe grid's place and spacing, the contact
map's corner, the baked room's walls, the lift's slot and the side walls of the rooms between, from
the compiled map. Rust reads them as constants and `tools/build.mjs` writes them into the shaders.
For the shipped level they equal the numbers that were written by hand.

The grids keep their sizes, so a longer baked room has sparser probes. The build refuses a deck
larger than the contact map.

### What the page can draw

The build names the room or object when a map has anything but one lift, written from south to
north, one door across Y and one baked room. That room must be a vault with four breakable lamps,
lie south of every other room and have the lift in its north wall.

## Consequences

- The walk on foot covers the level from the spawn to the vault, by both routes and both ways.
- Moving the bay 50 cm is three edits to `start.json`. A test does it and checks that mesh,
  collision, crates, lamp and lift moved.
- The generic format replaces three special ones, so the page shrinks although the level's data
  grew.
- Entities keep their order and places. The corridor's probes are the same to 3e-8.
- Details are placed in whole centimetres, which rounds some:
  - Tray rails and rungs are 4 cm wide (they were 3), hangers 2 cm, and the cables have radii of 2, 3
    and 4 cm.
  - The sealed door behind the spawn is 5 cm deeper and its jambs 5 cm wider. The bay's ribs are
    26 × 36 cm (25 × 35).
- The deck's texture in the corridor is turned by 90° to match every other room.
- The service bay's far wall is 10 cm nearer, like the first bay's since ADR-0078.
- The 3.5 m stub behind the sealed door is gone. Nobody could see it, and the checks refuse a room
  that cannot be reached.
- `HOST_SHADOWS` allows 5 shadow lights per room, not 4. The corridor always had its own four and
  the bay's.
- The check for solids in the way read a door's opening as a room number. It could fail on a map
  with more openings than rooms, and is fixed.
