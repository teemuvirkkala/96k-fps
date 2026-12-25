# ADR-0105: Write the music from styles, a bar at a time

**Status:** Accepted, 2026-12-25. Amends [ADR-0026](0026-audio.md), whose music is one fixed loop.

## Context

One loop of 12 seconds played everywhere, whatever happened. A longer one costs bytes for its notes or
memory for its samples.

## Decision

- **A style is a recipe**: tempo, scale, chords, rhythms, form and a seed. Rust makes the notes of any
  bar from it, so a style costs a few dozen bytes however long it plays.
- **Rust decides everything that is heard.** The place picks the style. A level of intensity from 0
  to 2 follows the crawler, the shield and the health. Both take effect when a bar is begun.
- **The bar is the unit.** It is made a sixteenth at a time while the last one plays, one per frame,
  so no frame waits for it. The page only schedules it on the audio clock.
- **Bars overlap by a sixteenth.** There one drone fades out as the next fades in. Equal ones add up to
  the same tone, and different ones cross over.
- **Host Rust checks the styles** in the build.

## Consequences

- Only two bars of samples exist at a time, which takes less memory than the loop.
- The effects have their own buffer in Wasm, still 6 seconds long.
- A change of place or danger is heard at the next bar, or at the one after it if that is already being
  made. That is up to about four seconds inside.
- A frame that takes over half a second at the wrong moment leaves a gap.
- No test can tell whether a seed sounds good. Someone has to listen.
- Notes end with their bar.
