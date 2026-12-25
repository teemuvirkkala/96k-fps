# ADR-0104: Spread the bloom through mips

**Status:** Accepted, 2026-12-25. Not timed on a phone. Amends [ADR-0012](0012-bloom.md).

## Context

ADR-0012 kept the halo within about 8 pixels for a restrained look and turned down a chain of
downsamples for its passes and code. Lamps then ended at a hard edge, as if they were stickers, and
nothing of their light hung in the air around them.

## Decision

- **The GPU makes the chain.** After the blur, `generateMipmap` halves the quarter-size glow down to
  one pixel.
- **One more pass at a quarter of the width and height** adds five of those mips to the blurred glow.
  It reads each at four points half a texel off its centre, which hides the squares of the small ones.
- The threshold, the strength of 0.08 per layer and the tone mapping stay as they were.

## Consequences

- A lamp's glow reaches a few hundred pixels at most and fades with distance.
- A large bright area glows up to six times as strongly as before, a small one hardly more. So a
  lamp's power now also sets how much it glows.
- A frame makes the mips and draws one more quarter-size pass. The full-size pass costs the same.
- The frame test has a row, **Wide glow**, that leaves the spread out. If a phone finds it too
  expensive, fewer mips are the first thing to cut.
