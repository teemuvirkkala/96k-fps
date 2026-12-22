# ADR-0087: Show health on the gun and restart in place at 0 HP

**Status:** Accepted for the prototype (#273). Not checked on a real phone or played muted.

## Context

Enemies need something to hurt. #273 fixes the rules: 100 hit points, a shield that absorbs one hit
of any size, rare pickups, a restart at 0 HP, and none of it on a HUD. Rust owns every rule
([ADR-0077](0077-game-clock.md)).

## Decision

- **Rules.** `src/health.rs` counts lost hit points and ticks left, so a new game is all zeros. The
  shield recharges at the start of a tick, before anything can hit: a hit on that tick is absorbed.
- **Restart.** `init` and the restart share `State::start`, which resets everything play changes and
  rebuilds the level. The restart skips the materials and the bake. It sets the clock back to 0
  at its own tick, so what follows equals a new game whatever the frame rate. Held keys stay held,
  because the page only reports changes, but do nothing for the two seconds before.
- **Display.** Ten cells and a wider shield block replace the ruler on the gun's display, and the
  same function draws them in the lens. Fill and outline carry the state as well as the colour. The
  texture is uploaded only when a cell or one of the shield's eight steps changes.
- **View.** `post.frag` ripples the edge of the view when the shield breaks and fades it to black
  before the restart. The page knocks only the drawn view when health is lost. With reduced motion
  the ripple is a still tint and the view stays put.
- **Sound.** Each event is one bit in the frame and one cue. The breathing at 30 HP or less loops
  beside the music, outside the four voices.
- **Tests** hurt the player through an export of their own, `hurt`, as they shoot with `shoot`.
- A boost or health pickup in a doorway, on a crate or on another pickup now fails the build.

![Health at 100 and 30 HP, on the gun and in the lens](../suit-display.webp)

## Consequences

- Without HDR render targets there is no post pass, and so no ripple or fade: the gun's display
  carries the state alone.
- The cells are about four screen pixels wide on a Pixel 7. More detail would need a larger display.
- A restart takes one rebuild of the level's mesh in the frame it falls on.
