# ADR-0095: Aim for 60 fps on a phone

**Status:** Accepted, 2026-12-23. The target is not met yet. Amends
[ADR-0001](0001-phones-are-a-target.md).

## Context

ADR-0001 asks for effects cheap enough for mid-range phone GPUs, but names no frame rate. Nothing
said when a change is too expensive or when the work on speed is done. The first
[measurements on a phone](../development.md#where-the-time-goes) take almost twice the time of a
60 fps frame (#290).

## Decision

**60 fps on a OnePlus 8T (Adreno 650).** The normal runs of the frame test average at most 16.7 ms
at the start of the level, at the default resolution.

- 120 fps, which that phone's screen can show, would be nice but is not a target.
- A lower resolution is not a way to reach it. The cap is 2 x the CSS pixel size, as in
  `src/game.js`, and no longer the 1.5 x of ADR-0001.

## Consequences

- Until the target is met, a change that makes the phone's frame longer says by how much and why it
  is worth it.
- Cheaper materials are not enough: the frame needs about 16.6 ms without any room shading. Lamps,
  multisampling and bloom have to get cheaper too.
- One phone stands for all. Another GPU, such as a Mali, may find other things expensive.
