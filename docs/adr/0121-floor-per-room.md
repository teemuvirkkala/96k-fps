# ADR-0121: Measure wall panels and wear from the floor of their room

**Status:** Accepted, 2026-12-28 (#224). Not checked on a real phone. Extends
[ADR-0009](0009-panel-shuffle.md) and [ADR-0106](0106-lamps-per-room.md).

## Context

The grime, stripe and dirtier panels near the floor used the absolute height, so the upper route, 4 m up,
had none. Height alone cannot tell the floor: the cargo hall stands on the ground and is 6 m high. Only
walls that face along X had the arranged panels.

## Decision

- **A floor per room.** Wasm writes the lowest Z of each room's and connector's volume into its row of the
  lamp buffer, where two numbers were unused. The map data and the vertices stay as they are.
- **The rooms that a triangle faces give its floor,** as they give its lamps. Of two it takes the higher
  one: where the stairs and the ramp meet the upper bends, what shows belongs to the bend.
- **Stairs and ramps use their lower end.** Wear does not follow the slope.
- **Panels start at the floor** on flat walls, whose UV is their place in the world. The walls of a vault
  have a UV that starts at their foot already.
- **End walls of panels take the arranged layout** past `TERMINAL_START_Z`, where the terminal starts. The
  rooms before it keep theirs, so the start of the game looks as before. The airlock's end walls are concrete
  and do not change.

## Consequences

- A room at any height gets the wear of the starting corridor, with nothing to author.
- The probes' floors could not serve: rooms without probes, such as the starting corridor, have none.
- Whoever writes to the lists of lamps, as `npm run shot -- --lamps` does, must keep the floors beside them.
