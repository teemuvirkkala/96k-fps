# ADR-0092: Fit recipes to a target as an aid, not an author

**Status:** Accepted. The deck was trimmed with it, then finished by hand.

## Context

Recipes are small because people write them by hand, one number at a time. #213 asked whether a
search could find numbers that match a target picture or sound.
[Recipe fitting](../recipe-fitting.md) describes the tool and its first results.

## Decision

- **Use it for the colours and wear of a material**, with the rows of its layout kept. Then edit the
  result by hand. In a minute it found patches of worn plate that work in the game, for no bytes.
- **Do not adopt a result unseen.** Without kept rows the search rearranged the plates, because the
  comparison ignores positions. A better score is not always a better picture.
- **Do not fit sounds yet.** Every search ended at nearly the same sound: `synth` has one tone and
  noise, a struck beam has several tones. A second tone comes first, in its own issue.
- **Do not start on shapes.** #213 wanted them only if materials work without help.
- **Keep what scores better, nothing else.** Accepting worse steps for a while ended further away.

The generators run unchanged. Textures use the preview and benchmark exports. The synth has no
preview export, so the tool writes a cue over the table in Wasm memory and first checks that every
shipped cue still sounds exactly the same.

## Consequences

- The page is byte for byte the same.
- A change to `CUES` or `synth` in `src/audio.rs` can stop the sound search, with a message that says so.
- The fitted deck takes about 1.6 times as long to generate. The table shows the time, and the score
  ignores it.
