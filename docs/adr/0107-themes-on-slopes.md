# ADR-0107: Let themes dress stairs and ramps

**Status:** Accepted, 2026-12-26 (issue #223). Not timed on a phone. Amends
[ADR-0081](0081-dress-the-terminal.md).

## Context

A theme placed its parts in a level box, so stairs and ramps stayed bare between dressed rooms.

## Decision

- Stairs and ramps take a `theme`, and a map's default theme covers them. Bridges and catwalks
  still take none.
- Their frame is a corridor's: centred, +Y in the written direction, 100 cm clear at each end. The
  ceiling is flat over the whole shaft.
- **Upright parts** stand on the lowest floor under their width, rounded down to a centimetre.
- **A box stretched along a wall** climbs with the floor. The host writes it as a `RAIL` record, the
  flat strip that draws handrails, so the page needs no new code. It has no depth and never blocks.
- **Pipes** do not climb yet. The build leaves them out and lists them.
- **Clearance** counts from the floor under each part, not from the bottom of the shaft.
- The terminal's two shafts take `echo-slope`: `echo-service` with a lamp that reaches 5 m instead
  of 7. [ADR-0106](0106-lamps-per-room.md) removed the limit that first asked for this, but a lamp
  without shadows that reaches 7 m also shines through the first bay's wall, and costs time in
  the fork and the join.

## Consequences

- Only the two shafts have one more lamp each, seven in place of six. `npm run maps` warns about them.
- The level has 1,272 more vertices, so a map may now have 36,000 (was 32,000) and the mesh
  36,864 (was 32,768). They are drawn again in each shadow map.
- Seen from above, a strip shows no thickness.
