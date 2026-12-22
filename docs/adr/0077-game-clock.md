# ADR-0077: Run the game on one pausable clock with fixed ticks

**Status:** Accepted (#231). Amends [ADR-0069](0069-shots-leave-at-the-press.md), whose bolts
waited at the muzzle for a frame, and [ADR-0040](0040-rust-scope.md), whose scope followed the
page's clock. Not checked on a real phone.

## Context

Each system kept its own time. After a 1 s hitch the player and doors had moved for 0.1 s, bolts
and weapons for 1 s. Weapons ran on `performance.now()` and went on through a pause. Movement was
read once a frame, so where a walk ended depended on the frame rate.

## Decision

- **One clock, in Rust.** `src/clock.rs` turns the page's timestamps into time played, in whole
  microseconds. They cross into Wasm as `f64`. A game starts at 0 on its first call after `init`,
  so the same input gives the same game however long the page has been open.
- **Every timestamped export advances first.** `walk`, `look`, `interact`, `weapon_event`,
  `weapon_select`, `pause`, `resume` and `frame` bring the game to their own time, then act.
  Events arrive in order, so there is no queue. A frame stamped before the last event changes
  nothing.
- **Ticks of 1/120 s**, counted as an integer. The player, the lift, the boost and the bolts
  advance only in whole ticks. Later enemies will too.
- **Weapons and the scope** keep the exact times of ADR-0069 on this clock. A bolt fired between
  two ticks flies only the rest of that tick.
- **Drawing.** `frame(now, aspect)` replaces `projectile_advance` and `weapon_update`: it returns
  the weapon's state and reports every impact and change since the last frame. The eye, the lift
  and the bolts are drawn between the last two ticks, and look applies at once. Rules read the
  last tick, never the drawn values.
- **Pause.** The menu, a lost focus, a hidden page and portrait on a phone all stop the clock. JS
  sends `pause` when the first of them begins and `resume` when the last one ends. It stops
  drawing in between.
- **Hitch.** One call catches up by at most 250 ms. The rest never happens, for any system.
- **Inputs.** JS sends the held directions and the stick when they change, and `interact` with
  its time.
- **Captures** set their pose with `pose`, which only the diagnostics build exports.

## Consequences

- The replay tests run the scripts of #231 with frames every 7, 16, 33 and 50 ms and at irregular
  times, starting at 0 and at 5 hours. Positions, the lift, hits and energy match bit for bit.
- What is drawn lags the game by up to a tick: 8 ms, or 4 cm at walking speed. A shot leaves from
  the last tick's eye, so its start can differ from the drawn eye by as much.
- The game now freezes when its window loses focus, even while it is visible. The next key or
  touch also resumes it, in case a browser sends no focus event.
- Below 4 frames per second the game runs slower than real time.
- A frame at 60 fps while walking takes about 5 µs instead of 4 µs in Node on x86.
- Tests drive the clock with `drive` in `test/frame.mjs`, which crosses long waits in steps that
  are too short to count as a hitch.
- The page grows by 668 bytes: about 500 in the Wasm and 160 in the JS.
