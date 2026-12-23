# ADR-0092: Walk on legs that are only drawn

**Status:** Accepted for the prototype (#215). Not checked on a real phone, and no level has a walker yet.

Extends [ADR-0090](0090-simulated-enemies.md), whose enemies stay on the flat floor of one room.

## Decision

- **One body for all enemies.** A walker is the crawler's rigid body. It also has a height: that of
  the ground below it, found as for the player. Its boxes for shots and collision stand on it.
- **It may leave its room.** A map gives it a route of connected rooms, and the build turns that
  into points through the doorways.
- **Legs are drawn and nothing else.** A foot stays planted until it is too far from below its hip,
  then steps along an arc while the other groups stand. Two-bone inverse kinematics in closed form
  bend the leg. No pose changes what a shot hits.
- **Feet find the drawn steps** in the stair records, since the supports of stairs are smooth.
- **Legs are recipe fields.** Until #277 brings shapes into recipes, the drawn body follows from the
  recipe's sizes.
- **A walker only walks.** It has no warning or attack, and its recipe refuses those fields.

![A strider on the floor, the stairs and the ramp](../strider.webp)

## Consequences

- A level without walkers pays nothing: the build leaves their code out.
- The first walker costs about 3.9 kB of page and the second close to nothing.
- Each leg adds two draw calls. Set a limit for visible walkers from phone timings.
- It finds no way round what blocks it, the player included, and opens no doors.
- Without a shadow its feet may look slightly afloat.
- `WALKER=1 npm run build` builds the level with one.
