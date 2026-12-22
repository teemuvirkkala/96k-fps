# ADR-0088: Simulate enemies as rigid bodies and draw them as moving parts

**Status:** Accepted for the prototype (#273). Not checked on a real phone or played muted.

## Context

The cable crawler is the first thing in the game that moves by itself. #273 fixes what it does and
when. Its warning must be readable, its charge must be dodgeable, and the result must not depend
on the frame rate. The level is one static mesh with few free vertices, and its shadow maps are
only redrawn when it changes ([ADR-0007](0007-shadow-maps-on-demand.md)).

## Decision

- **States decide, physics moves.** `src/enemy.rs` runs the states of #273 in the ticks of
  [ADR-0077](0077-game-clock.md). They set a track speed, a heading and an impulse at the start of
  a charge. One rigid body on the floor does the rest: tracks with limited grip, friction, and
  impulses from walls, crates, the player and bolts. So it scrapes to a stop, bounces off what it
  rams, and a heavy hit on its flank turns a charge.
- **It is flat.** The body moves and turns on its room's floor only. Its lean, lamp and cutter are
  springs that its own acceleration throws, and a wreck drops and slides. Full 3D contacts would
  cost much more code for a machine that never leaves the floor.
- **It never pushes the player.** The player is an immovable disc to it, so player movement stays
  as it was. A living crawler does not block the way: whoever walks into it shoves it aside.
- **It stays home.** The host adds the room's bounds to the recipe. They act as walls, doorways
  included, and are resolved last.
- **Shots and sight use the recipe's boxes**, never the drawn pose. A bolt tests the body and the
  sensor beside the level's triangles, and the nearest wins. A bolt that the body moves into
  between two ticks hits as well.
- **Drawing.** Four rigid parts (chassis, lamp head, cutter arm, blade) share one vertex buffer
  that is uploaded once. Rust writes a transform, a vertex range and the lamp's glow per part, and
  `room.vert` applies it, so the parts take the room's materials and light. They cast no shadow,
  which keeps the shadow maps cached. The renderer knows nothing about crawlers: other moving
  objects can use the same rows.
- **Sound.** Each event is one bit in the frame and one cue, as for the suit
  ([ADR-0087](0087-diegetic-health.md)). When all four voices are busy, a shot or the lift gives way
  before the suit's and the crawler's.
- **Recipes** in [`assets/enemies/`](../../assets/enemies/README.md) hold size, armor, damage and
  timing. Grip, springs and the model are constants in `src/enemy.rs`, as only one enemy uses them.

![The crawler at work, warning, charging and as a wreck](../crawler.webp)

## Consequences

- Another crawler is one line in a map. An enemy of another shape or with other habits needs code.
- Without a shadow the crawler looks slightly afloat under a bright panel.
- It heads straight for the player and for its post. A crate in between stops it, and it does not
  look for a way round.
- The walk that checks each map on foot ignores enemies, since they block nothing.
