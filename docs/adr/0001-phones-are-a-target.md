# ADR-0001: Phones are a target, not only desktop

**Status:** Accepted, 2026-12-17. Frame rate target added 2026-12-23.

## Context

The concept left open whether the game runs on phones. Phones have touch screens only,
weaker GPUs that throttle when hot, less memory per tab, and no pointer lock.

## Decision

Every build must be playable in current Chrome on Android as well as on desktop browsers.

- Touch controls: the left half of the screen is a movement stick that starts where the
  finger lands; dragging on the right half turns the view.
- The render resolution is capped at 2 x the CSS pixel size.
- **The target is 60 fps on a OnePlus 8T (Adreno 650):** the normal runs of the
  [frame test](../development.md#where-the-time-goes) average at most 16.7 ms at the start of the
  level, at the default resolution. 120 fps, which its screen can show, would be nice but is not a
  target.
- `tools/shot.mjs` checks every build in a Pixel 7 viewport as well as a desktop one.

## Consequences

- Touch controls cost bytes in every build.
- Lighting and post-processing must stay cheap enough for mid-range phone GPUs. New
  effects need a phone frame-rate check on a real device before they are kept.
- The frame rate target is not met yet. Until it is, a change that makes the phone's frame longer
  says by how much and why it is worth it.
- Testing needs a secure origin for later APIs: see
  [Try it on an Android phone](../development.md#try-it-on-an-android-phone) for `adb reverse`.
