# ADR-0085: Build the whole level from map recipes

**Status:** Accepted (#234). Not measured on a real phone. Finishes
[ADR-0078](0078-level-map-file.md).

## Decision

- **The first rooms are map data** in
  [assemblies/start.json](../../assets/maps/assemblies/start.json). The runtime expands one list of
  records and has no code for a particular room. The
  [map guide](../../assets/maps/README.md) documents the fields this added.
- **A lift is a connection**, not the door object with a `motion` that ADR-0078 proposed: its slab,
  jambs and bulkhead are one frame that belongs to neither room. The walk on foot treats it as
  open, because anyone can raise it.
- **The host works out the bounds** of the probe grid, contact map and lift slot (`bounds()` in
  [rooms.rs](../../rooms.rs)) for Rust and the shaders. The grids keep their sizes, so a longer
  baked room has sparser probes.
- **The page still draws one lift, one door and one baked room**, in fixed directions. The build
  refuses any other map and names the room or object.

## Consequences

- The page shrinks: one format replaces three.
- Whole centimetres round some details by about 1 cm. The sealed door is 5 cm deeper and its jambs
  5 cm wider, to keep the contact map's 5 cm grid.
- The corridor's deck texture turns 90° to match every other room, and the service bay's far wall
  is 10 cm nearer.
- The 3.5 m stub behind the sealed door is gone. Nobody could see it, and the checks refuse a room
  that cannot be reached.
- `HOST_SHADOWS` is 5, not 4: the corridor always had its own four and the bay's.
