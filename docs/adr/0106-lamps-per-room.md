# ADR-0106: Give each room its own list of lamps

**Status:** Accepted, 2026-12-25. Not timed on a phone. Amends [ADR-0064](0064-one-light-table.md).

## Context

A frame shaded six lamps in slots that Rust gave out near the player. Where more were in view, they
faded in and out as the player walked. The map compiler refused a seventh lamp in a room.

## Decision

- **A list per room.** At load Rust notes in each room and connector every lamp that shines into it,
  with the metre in which light fades past an open doorway. The only limit is the level's 64
  lamps.
- **A room per triangle.** The vertex's material number also holds the rooms its triangle faces. One in
  a doorway faces two and takes both lists, each lamp once. Vertices stay nine floats.
- **One uniform buffer** holds all lamps and lists. The shader loops over the lamps in the list.
- What moves takes the list of the room it is in: the weapon by the eye, an enemy by each of its parts.
- **A shadow map per lamp** that casts shadows, of 512² instead of 1024². Rust names the maps to draw
  again: those of the lamps that shine where something moved.

## Consequences

- No lamp changes as the player walks or turns, unless it flickers, is shot or hangs behind the
  airlock's shut door.
- Lamps cost time in the rooms they light. `npm run maps` lists them per room and warns above six.
- Shadow maps take 17 MiB instead of 24, and a lamp with shadows adds 1 MiB. Edges are a little
  softer. All are drawn in the first frame.
- If a phone is more than 0.5 ms slower at the start or in the fork, this is decided again.
