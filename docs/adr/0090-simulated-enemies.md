# ADR-0090: Simulate enemies as rigid bodies and draw them as moving parts

**Status:** Accepted for the prototype (#273). Not checked on a real phone or played muted.

The cable crawler is the first thing that moves by itself.

## Decision

- **States decide, physics moves.** The states in `src/enemy.rs` set a track speed, a heading and the
  charge's impulse. A rigid body does the rest in game ticks: tracks with limited grip, friction, and
  impulses from walls, crates, the player and bolts.
- **The body is flat.** It moves and turns on its room's floor. Lean, lamp and cutter are drawn
  springs.
- **The player is an immovable disc to it,** so player movement stays as it was.
- **Its room's bounds act as walls,** doorways included.
- **Shots and sight use the recipe's boxes,** never the drawn pose.
- **Drawing.** Rigid parts share one vertex buffer, uploaded once. Rust writes a transform, a vertex
  range and a glow per part, and `room.vert` applies them. They cast no shadow, so the shadow maps
  stay cached ([ADR-0007](0007-shadow-maps-on-demand.md)).
- **Sound.** When all voices are busy, a shot or the lift gives way first.
- **Recipes** in [`assets/enemies/`](../../assets/enemies/README.md) hold one kind's rules, driving, shapes
  and poses (#277). All kinds share the states and springs, which are code. The build limits vertices
  per kind until a phone is measured.

![The crawler at work, warning, charging and as a wreck](../crawler.webp)

## Consequences

- Another crawler is one line in a map and another shape a recipe. Another behaviour needs code.
- Without a shadow it looks slightly afloat under a bright panel.
- It heads straight for its target and does not look for a way round a crate.
- The host's walk through each map ignores enemies, since they block nothing.
