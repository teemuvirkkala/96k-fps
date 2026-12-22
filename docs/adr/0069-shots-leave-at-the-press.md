# ADR-0069: Fire a shot at its own timestamp

**Status:** Accepted (#230). Amends [ADR-0038](0038-shot-damage.md) and
[ADR-0040](0040-rust-scope.md), which committed and launched a shot in the next
`weapon_update`. [ADR-0076](0076-game-clock.md) replaces its first step: a bolt now flies
from the press. Not checked on a real phone.

## Context

`weapon_event` only marked a shot as pending. The next frame spent its energy, started its
cooldown and launched it from that frame's camera. So the aim and the cooldown depended on the
frame rate, although ADR-0038 says that a shot does not:

| Case, on 0.37.0-alpha | Result |
|---|---|
| Press at 905 ms, turn 0.2 rad at 910 ms, 5 ms frames | Fires at yaw 0 |
| Same input, 16 ms frames | Fires at yaw 0.199 |
| Longrail, 900 ms cycle, 7 / 16 / 33 ms frames | A shot every 903–910 / 912 / 924 ms |

Two Splitrail taps within one frame gave one shot. The replay tests missed all this, because
they drew a frame at the time of every shot.

## Decision

- **Commit on acceptance.** `weapon_event` spends the energy, starts the cooldown
  (`at + cycle`) and an empty pool's reload (`at + RELOAD`), and launches the bolt before it
  returns.
- **Aim.** The bolt takes the yaw, pitch and scope of that moment. The eye, aspect and layout
  are the last frame's; position between frames belongs to #231. `frame` and `launch` share one
  `camera` function.
- **Refill.** A press completes a due reload before it checks the energy, so no frame has to
  come between the deadline and the shot.
- **First step.** A new bolt stays at the muzzle for its first `projectile_advance`. It is drawn
  there in the frame that shows the recoil, and flies from the next frame on.
- **Several shots in one frame** all launch. `weapon_update` reports them as one shot with the
  last one's power, for sound and recoil. It fires nothing.
- **Cancelling.** An accepted shot has left the gun. Switching, reloading or losing focus still
  cancels a charge, but no longer an accepted shot. Cancel on touch works as before: Normal is
  sent when Fire is released, so nothing has been fired while the finger is down.

## Consequences

- `test/replay.test.mjs` never draws a frame at the time of a shot. It compares launch point,
  direction, hits, energy and cooldown for 5, 7, 16, 33 and 50 ms frames. The previous code
  fails these tests.
- A launch searches the mesh for the crosshair's target inside the input handler instead of
  the frame. The work per shot is the same.
- After a shot and a switch within one frame, `weapon_update` reports the shot with the new
  mode's slot, so JS plays the new mode's sound and kick. The bolt keeps the old mode's profile.
- The page grows by 288 bytes.
