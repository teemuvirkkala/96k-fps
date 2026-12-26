# ADR-0034 — Heavy launcher from recipe data and graded impacts

Accepted for [#128](https://github.com/teemuvirkkala/96k-fps/issues/128).
The energy costs and impact grades below are superseded by
[ADR-0038](0038-shot-damage.md): the launcher now costs 15 units and deals
200 damage with piercing 3.
Builds on [ADR-0033](0033-compiled-weapons.md) and the
[one-gun rules](../spec/concept.md#one-gun-and-its-attachments).

## Decision

The launcher is the third mode in [the catalog](../../assets/weapons/catalog.json).
It keeps the Splitrail's frame, grip, stock, receiver, hardware, vents,
panels, display and wiring, and collapses the rails, lamp, lens, fasteners,
fins and collar that would pierce the tube. A new host assembly,
[`launcher()`](../../src/applications/game/attachments.js), places a 3.7-unit tube of radius
0.5, a beveled breech, a trim ring, four repeated bands and a hexagonal flare
with a stepped amber bore. Catalog rows add a reflex sight, two feed couplers
and a fore grip. The muzzle anchor sits on the bore axis at `[4.4, .2, 0]`.

Mode data sets the remaining behaviour: Scope at 2x, 40 m/s, a 1,500 ms
cycle, a 900 ms equip, the `charged` recoil track over 520 ms and a new
`launch` cue. Three new catalog fields are generic: `energy` per uncharged
shot (default 1, launcher 5), `impact` (`standard` or `heavy`) and the drawn
`caliber` (default 7.62 mm, launcher 9 cm).

Rust grades every hit. Normal bolts are 0, charged bolts 1 and heavy bolts 2.
A target damages only from its own grade. Cargo and standard doors need 1. A
reinforced door needs 2. Doors take damage equal to the grade, so a heavy
hit counts twice. The default level is unchanged. Its rear exit stays static
steel and immune to every hit. Its bay door now breaks with one heavy hit.

## Reproduce

Baseline `04e6978` (main after #140), Node 22.23.5, rustc and Cargo 1.97.0,
binaryen 132.0.0, esbuild 0.28.2 and Playwright 1.63.0 with its Chromium.

```sh
git switch --detach 04e6978 && npm ci
node tools/build.mjs --report /tmp/96k-base-size.json
git switch -        # this branch
npm ci && npm test
npm run compare-size -- /tmp/96k-base-size.json
BREACH=1 npm run build            # breaching fixture, then npm run build again
npm run shot -- --weapons         # dist/shots/weapon-<viewport>-<slot>-<aim|inspect>.png
```

![Splitrail, Longrail and launcher at aim (top) and inspect (bottom)](../views/launcher.webp)

## Measurements

Each step is the connected default page after the step and those above it.

| Step | Page bytes | Delta |
| --- | ---: | ---: |
| Baseline, Splitrail and Longrail | 41,260 | |
| A. Launcher recipe and `launch` cue, existing rules | 41,715 | +455 |
| A. Help text names three modes | 41,726 | +11 |
| B. `energy`, `impact` and `caliber` fields | 41,809 | +83 |
| C. Graded target resistance | 41,810 | +1 |
| C. Breaching fixture page (`BREACH=1`), not shipped | 41,814 | +4 |

The recipe alone costs 455 bytes, of which the WRC1 stream grows from 3,249 to
3,576 raw bytes. The whole change adds 550 bytes, leaving 56,494 of 98,304.

| Per mode | Before | After |
| --- | ---: | ---: |
| Vertices | 93,960 | 97,752 |
| GPU buffer bytes (7 floats) | 2,630,880 | 2,737,056 |
| Gun buffers in total | 2 × 2,630,880 | 3 × 2,737,056 = 8,211,168 |

The Wasm scratch buffer grows to one 2,737,056-byte buffer. The launcher adds
3,792 vertices, which leaves 2,248 under the 100,000-vertex WRC1 limit for
every further attachment.

## Report

| Check | Result |
| --- | --- |
| Recipe composed from data | Pass. `src/wrc1.rs`, `tools/wrc1.mjs`, `src/weapon_mesh.rs`, the shaders, the overlay and the renderer are unchanged. The new `launcher()` builder runs on the host and returns primitive rows and one repeat. |
| Existing firing rules (step A) | Pass as a weapon, fail as a breacher. It fired one-unit standard bolts. They hit the cargo and both doors and damaged nothing. Weight needed new rules. |
| Generic rule changes (step B) | `Rule` gains `shot` and `heavy`. `weapon_update` reports a heavy shot in bit 10, so charge uses bits 0 to 9. `weapon_rule(slot, 6)` reads shot energy. The bolt keeps its mode's caliber and passes its grade to `advance`. Input names the energy a short shot needs. |
| Breaching (step C) | Pass in the fixture. `trace` compares the grade with `BREACH_RESIST` for the fixed door and 1 elsewhere. `BREACH=1` reinforces the bay door. |
| Door prototype exercised | Yes. [The breach test](../../test/breach.test.mjs) builds the fixture. Normal and charged bolts are rejected and the player is held. One heavy hit rebuilds the mesh and collision together. The route then returns through every join. |
| Geometry | Finite, matching layouts and materials in all three modes, muzzle 0.02 units (2 mm) ahead of the bore ([test](../../test/attachments.test.mjs)). |
| Shared balance | A Longrail shot, five launcher shots, a refused sixth at four units, a base shot and an uninterrupted reload ([test](../../test/weapon.test.mjs)). No magazine of its own. |
| Switching and motion | Keys 1 to 3, Q, the wheel and the touch buttons select it. Reduced motion holds the old pose until equip ends. The packed page passes grade 2 to Rust ([test](../../test/build.test.mjs)). |

## Limitations and follow-ups

1. A heavy hit is a grade, not an explosion. Splash damage, knockback and a
   launcher-specific trail or blast are not implemented.
2. Below five units the launcher waits for a manual reload, because only an
   empty pool reloads automatically. Consider reloading when no mode can fire.
3. Only one breach door fits the frame (two `DOOR_DAMAGE` slots). The default
   rear exit stays static. Breaching it needs a third door slot and a target.
4. Two heavy hits now destroy the lift door, which takes three charged hits.
5. The scope overlay and the `charged` recoil track are shared with the rifles.
6. A fourth attachment has 2,248 vertices. A box-lifting utility attachment
   needs a lean recipe or a higher WRC1 limit, and a carry capability in Rust.
7. The level map still labels the reinforced fixture door as damaged.
