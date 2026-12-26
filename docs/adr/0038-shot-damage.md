# ADR-0038 — Damage, piercing, armor and Rust-owned launches

Accepted for [#149](https://github.com/teemuvirkkala/96k-fps/issues/149).
Supersedes the impact grades of [ADR-0034](0034-heavy-launcher.md) and the
browser-supplied muzzle of [ADR-0035](0035-wasm-projectiles.md).
[ADR-0069](0069-shots-leave-at-the-press.md) moves the commit and launch from
`weapon_update` to `weapon_event`. [ADR-0072](0072-entity-table.md) moves hit
points and armor into the entity table.

## Decision

Every Splitrail mode states its shot in the recipes. One 30-unit pool funds all modes.

| Shot | Energy | Full HUD | Damage | Piercing |
|---|---:|---:|---:|---:|
| Normal | 1 | 30 | 3 | 0 |
| High Power | 10 | 30 | 100 | 2 |
| Longrail | 3 | 10 | 10 body, 50 head | 1 |
| Launcher | 15 | 2 | 200 | 3 |

**Recipes.** A mode sets `energy`, `damage`, `piercing` and an optional
`headshot`. A High Power mode also sets `charged: {damage, piercing}` next to
its `cost`. `accessories` lists names from `accessories` in
[src/weapon-data.js](../../src/applications/game/weapon-data.js): Normal allows only `flashlight`.
Longrail and the launcher keep `flashlight` and `scope` until their inventories
are specified. The host rejects unknown or repeated names, and a Scope secondary
without `scope`. [compile-weapons.mjs](../../tools/compile-weapons.mjs) writes a
`Hit` per shot, an accessory bitmask and each mode's muzzle anchor into the Rust
rules.

**Energy.** Rust deducts once per committed shot. `weapon_event` answers
ignored (0), accepted (1), charging (2), cancelled (3) or insufficient energy (4).
An unaffordable press is refused, so leftover energy stays for a cheaper mode. A
cancelled or early charge costs nothing. Only an empty pool reloads by itself.
`weapon_update` reports energy and a separate reload bit (bit 10, formerly the
heavy flag). `weapon_hud` reports the displayed count and capacity, energy divided
by the active mode's uncharged cost, rounded down. The base therefore shows energy
directly, High Power included. Input names the shortfall only after Rust refuses
it, and shows Cooling only from the reload bit.

**Launch.** Rust commits a shot in `weapon_update` and launches its bolt in the same
call. It uses the frame's camera and aspect, the compiled muzzle anchor, and the
layout and scope pose that JavaScript reports through `aim_pose(narrow, scope)`
(the scope pose moved into Rust with [ADR-0040](0040-rust-scope.md)).
Rust places the muzzle as the overlay draws the gun at rest. Recoil and the switch
animation only change the drawing. So reduced motion and frame rate never change a
shot. `projectile_spawn` is gone: drawing cannot fire a bolt.

**Damage.** Each bolt snapshots its `Hit` at launch, so a bolt keeps its
mode's damage after a switch. Every mesh target has hit points and an armor
rating:

| Target | HP | AR |
|---|---:|---:|
| Cargo and light fixtures | 100 | 2 |
| Lift door | 300 | 2 |
| Fixed bay door | 300 | 2, or 3 when reinforced |

A hit deals full damage when its piercing is at least the armor rating and
nothing otherwise. A head hit uses the head value. No current target has a head
zone, so only the Rust unit test exercises it. HP drops with saturating subtraction,
and destruction runs once, on the transition to zero. Any hit still darkens a light.
Level data states pre-damage in hit points. In the default level the bay door
starts at 200 HP (`breach_damage: Some(100)`). The `BREACH=1` fixture uses an
intact reinforced door (`Some(0)`, AR 3). Door cracks still draw in units of 100 HP.

Consequences: three High Power hits or two launcher hits break a fresh normal
door. High Power never damages the reinforced door, and two launcher hits break it.
Normal and Longrail bolts damage no current target. The pre-damaged bay door takes
two charged hits or one launcher hit (200 damage).

## Reproduce

```sh
npm ci && npm test
BREACH=1 npm run build   # reinforced fixture, then npm run build again
npm run shot -- --weapons
```

## Measurements

Default connected page against `main` at `f0b7a1c`:

| Part | Before | After | Delta |
|---|---:|---:|---:|
| JS + shaders, packed | 18,237 | 18,329 | +92 |
| wasm, packed | 22,390 | 22,725 | +335 |
| **dist/index.html** | **43,389** | **43,806** | **+417** |

## Limitations

1. Head zones need enemies. `Hit::against` takes a head flag that no current
   target sets.
2. Longrail and launcher accessory lists repeat the old behaviour and are not
   yet specified.
