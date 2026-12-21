# ADR-0035 — Simulate projectiles and classify impacts in Wasm

Accepted for [#142](https://github.com/teemuvirkkala/96k-fps/issues/142).
Builds on [compiled weapon rules](0033-compiled-weapons.md) and
[graded impacts](0034-heavy-launcher.md).
[ADR-0038](0038-shot-damage.md) replaces `projectile_spawn`: Rust launches each
committed shot itself, and events report damage instead of a grade.

## Decision

Rust/Wasm owns a fixed array of 32 reusable projectile records. After a shot is
accepted and its energy is charged, JavaScript passes the drawn muzzle position
to `projectile_spawn`. Rust snapshots the camera trajectory, weapon speed,
caliber and impact grade. A charged shot uses half its compiled mode speed;
normal, Longrail and launcher speeds compile to 125, 250 and 40 m/s. Switching
or moving the weapon after spawn cannot change an active trajectory.

Each active frame calls `projectile_advance(dt)` once. Rust advances the old
shots in spawn order, sweeps only the segment crossed this frame, resolves the
first hit against current world geometry, applies damage and rebuilds changed
world state. Shots expire at 60 m. Pausing stops frame calls; focus loss still
cancels unaccepted input in the weapon controller. When all 32 records are in
use, a newly accepted shot is dropped and its already accepted energy cost is
not refunded. Storage is fixed and reused.

The browser reads two borrowed Wasm views:

| Export | Count and row layout | Lifetime |
| --- | --- | --- |
| `projectile_ptr`, `projectile_count` | Six `f32`: world x/y/z, power, caliber, distance | Updated by the next `projectile_advance` |
| `projectile_event_ptr`, `projectile_event_count` | Five `f32`: impact x/y/z, impact grade, rebuilt vertex count (zero when no rebuild) | Cleared at the next `projectile_advance` |

JavaScript uses these values for bolt trails, flashes, recoil, sound, glass and
steam. It does not own projectile trajectories, lifetime, collision calls or
impact grades. Browser objects remain in JavaScript.

## Reproduction

Use Node 22 or newer and the pinned Rust 1.97.0 toolchain. Install dependencies
with `npm ci`, then run:

```sh
node tools/build.mjs --report /tmp/96k-base-142.json
npm test
npm run compare-size -- /tmp/96k-base-142.json --architecture
```

For the reinforced-door fixture, run `BREACH=1 npm run build` and then restore
the shipped default with `npm run build`. Packed browser coverage runs from
`test/build.test.mjs`; deterministic rule, weapon timing and launch-ray checks
run from the weapon and build tests.

## Measurements

Node 24.22.3, Rust/Cargo 1.97.0, `npm ci` on both revisions. The final packed
page is 42,300 bytes, up 484 bytes from the 41,816-byte baseline and 56,004
bytes below the 98,304-byte ceiling. JS and shaders shrink by 379 packed bytes;
Wasm grows by 850 packed bytes for bounded trajectory storage, launch
snapshotting, swept collision and typed render/impact views.

An attempted optimization packed the live and impact counts into the return
value of `projectile_advance` and removed two count exports. It increased the
packed page by 6 bytes, so the separate count exports remain.
