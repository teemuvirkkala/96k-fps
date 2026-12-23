# ADR-0091: Lay down depth before shading

**Status:** Accepted. It pays on a real phone.

## Context

The page draws the whole level every frame and leaves hidden surfaces to the depth test. That test
only saves work if it runs before the pixel is shaded:

- `room.frag` can `discard`, for crates that dissolve. While such a draw also writes depth, some phone
  GPUs shade first and test after, so every wall behind a wall costs as much as the one in front.
- The gun's parts lie over each other in any order. Each pixel it covers was shaded about four times.

## Decision

`drawVisible` in `src/render.js` draws the level, and the gun, twice: first the depth alone, with an
empty fragment shader, then the shading with depth writes off. Both programs share one vertex shader
with `invariant gl_Position`, so their depths are equal.

`#nodepth` in the address leaves the first draw out, to measure on a device what it saves.

**No culling of rooms out of sight.** Off screen a room costs only its vertices, and the level has fewer
than a third of the gun's.

## Consequences

- On an Adreno 650 it saves about 6.5 ms of a 37 ms frame
  ([measurements](../development.md#where-the-time-goes)). Other phone GPUs are not measured.
- Each pixel is shaded about once, whatever stands behind it, so a longer level costs little more.
- The vertices of the level and the gun are transformed twice.
- Where two surfaces lie in exactly the same place, the later one now shows instead of the earlier.
- Enemies, bolts and dissolving crates are drawn after the level, once, as before.
