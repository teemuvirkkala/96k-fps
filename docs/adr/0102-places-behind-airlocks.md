# ADR-0102: Swap places behind the doors of an airlock

**Status:** Accepted, 2026-12-24.

## Context

The island was made and uploaded with the level, and its daylight sat in the shaders that draw every
room. On a phone, unused code in a shader still slows down
every pixel ([ADR-0096](0096-phone-costs.md)). The game shall have more places and feel like one world.

## Decision

- **One place is loaded at a time.** Places meet in an airlock: a room between two lift doors that
  are never open together.
- **Behind the player the inner door locks.** Then the place they left goes: its mesh, solids,
  lamps and enemies.
- **The next place loads in slices while they play.** Rust makes one row per tick, and the page
  uploads or compiles one piece per frame.
- **The outer door has a lock to hack**, which fills the wait. It opens once the lock is solved and
  the page can draw what lies behind it. Rust decides both.
- **A place brings its own shaders.** The level's hold no daylight. The build keeps one source, and
  the page compiles it twice with a switch.
- **There is no way back.** A restart brings the first place again.

## Consequences

- An airlock belongs to the map recipe, so another level can end with it.
- The island is the only place so far that loads this way. A second level indoors needs its
  expansion and its light bake cut into slices too.
- A slice must stay short: the slowest tick or frame is what the player feels.
- What the split saves on a phone is not measured yet. The frame test has a run for it.
