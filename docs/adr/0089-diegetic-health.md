# ADR-0089: Show health on the gun and restart in place at 0 HP

**Status:** Accepted for the prototype (#273). Not checked on a real phone or played muted.

Enemies need something to hurt. #273 fixes the rules and keeps health and shield off the HUD.

## Decision

- **Rules** live in `src/health.rs`. The shield recharges at the start of a tick, before anything can
  hit, so a hit on that tick is absorbed.
- **Restart.** `init` and the restart share `State::start`, which rebuilds the level but skips the
  materials and the bake. It sets the clock back to 0, so what follows equals a new game. Held
  keys stay held, because the page only reports changes.
- **Display.** Ten cells and a wider shield block replace the ruler on the gun's display. The same
  function draws them in the lens. Fill and outline carry the state as well as the colour. The
  texture is uploaded only when a cell or one of the shield's eight steps changes.
- **View.** `post.frag` ripples the edge when the shield breaks and fades to black before the
  restart. The page knocks only the drawn view when health is lost. With reduced motion the
  ripple is a still tint and the view stays put.
- **Sound.** Each event is one bit in the frame and one cue. The breathing at low health loops
  beside the music, outside the four voices.

![Health at 100 and 30 HP, on the gun and in the lens](../suit-display.webp)

## Consequences

- Without HDR render targets there is no ripple or fade: the gun's display carries the state alone.
- The cells are about four screen pixels wide on a Pixel 7. More detail needs a larger display.
- A restart rebuilds the level's mesh within one frame.
