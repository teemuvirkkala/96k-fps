# ADR-0039 — Rust owns the scope, zoom and aim sensitivity

Accepted for [#158](https://github.com/teemuvirkkala/96k-fps/issues/158).
Supersedes the scope pose that JavaScript reported through `aim_pose` in
[ADR-0038](0038-shot-damage.md).

## Context

`src/game.js` animated the scope and, under reduced motion, snapped it. It wrote
the drawn zoom to `input.zoom`, and `src/input.js` divided mouse and touch look
deltas by that value before accumulating them for the next frame. Aim
sensitivity therefore depended on presentation and on when frames were drawn:
the same drag during a scope transition turned the camera by different amounts
with reduced motion on or off, or at another frame rate.

## Decision

**Recipe.** Each mode's `zoom` (Longrail 10, Launcher 2, Splitrail 1) is compiled
into `Rule::zoom` by [compile-weapons.mjs](../../tools/compile-weapons.mjs).

**Actions.** JavaScript forwards scope edges to `weapon_event` with their
timestamps. Rust decides what each does:

| Kind | Action |
|---:|---|
| 3 / 2 | Secondary press / release. On a mode without a charge it holds the scope |
| 128 | The Scope switch (Power on a mode without a charge) toggles a latch |
| 256 / 512 | Inspect starts / ends; it lowers the scope |
| 8 | Reset (pause, blur, hidden page) also releases a held scope |

A switch drops the hold and the latch and starts the new mode's equip time.
Only a mode with the `scope` accessory raises it.

**Progress.** The scope travels from rest to full in 1/7 s, and only after the
mode's equip time ends; before that a raised scope keeps lowering. Rust stores
the progress at the last scope action and evaluates `scope(t)` from it, so the
value is a pure function of the action timestamps. Reading it from a frame
never changes it. Zoom is `1 + (zoom - 1) · progress²`.

**Look.** `look(dyaw, dpitch, at)` receives device-normalized radians at 1×
(mouse 0.0025 per count, touch drag 0.006 per pixel, tap arrows 0.06 per step)
the moment each event arrives. Rust divides by the zoom at `at`. At 1× a
0.02 rad input turns 0.02 rad, at 10× it turns 0.002 rad. Tap arrow steps are
now divided by the zoom too, so a step moves the same share of the view at any
magnification. `frame` no longer receives look deltas in play; its two angle
arguments remain the absolute pose for diagnostics capture.

**Shots.** A committed `Shot` snapshots the scope progress at commit time to
place the muzzle. `aim_pose(narrow)` reports the layout only.

**Drawing.** `weapon_scope(now, field)` returns the progress (0) or zoom (1).
JavaScript scales the uploaded view matrix by that zoom, as before. Under
reduced motion it hands the overlay 0 or 1 instead of the in-between pose; the
world zoom, crosshair, range readout and hit ray all follow Rust's value.

## Consequences

- `test/replay.test.mjs` replays look, scope, fire and switch actions under
  several frame schedules and compares yaw, pitch, zoom, aim distance and hits
  at matched timestamps. Camera and zoom match exactly; hit points within
  1e-5 m. A legacy mode that scales by the zoom drawn at frame time fails the
  same check. The browser path is replayed with mouse and touch, reduced
  motion on and off.
- Under reduced motion the world zoom still eases over 1/7 s, because it is
  the simulation's projection. Only the gun overlay snaps.
- The page grew by 197 bytes.
