# ADR-0031 — Define weapons as rows over one shared base mesh

Accepted in 0.12.0-alpha. Extends [ADR-0023](0023-weapon-recipes.md) and
[ADR-0022](0022-shared-profiles.md).

> The [one-gun spec](../spec/concept.md#one-gun-and-its-attachments) supersedes
> the original magazine, slot and base mesh decisions below. The current example
> uses shared energy, a common reload timer and up to three attachments.

> [ADR-0033](0033-compiled-weapons.md) supersedes the JS mesh generator and manual rules join.

## Benchmark result before this change

The [weapon benchmark](../spec/concept.md#procedural-asset-target) failed at
0.11.0-alpha. Only kick and spread (`tracks` in `src/bolt.js`) and sounds
(`CUES` in `src/audio.rs`) were data. The mesh was code in `createOverlay`.
Ammo, cooldown and charge were constants in `Weapon`. Nothing selected a
second weapon, changed the rifle's shape, or zoomed the camera.

## Decision

Every weapon is the Splitrail's base mesh reshaped. A weapon is one row in
each of two tables, with the same index:

| Table | Holds | Owner |
|---|---|---|
| `RULES` in `src/gameplay.rs` | magazine, charged-shot cost, reload, charge, shot interval, switch time | Rust, which owns trigger, ammo and clock |
| `weapons` in `src/weapons.js` | name, warps, own parts, secondary (High Power or Scope), zoom, kick, cue, bolt speed, muzzle | the overlay and the loop |

A switch is accepted by Rust, which drops any charge or pending shot and
refuses shots for the switch time. Each weapon keeps its own magazine and
cooldown. `weapon_update` now packs ammo in bits 22–28 and the held slot in
bits 29–31. The build fails on a row with more than 127 rounds or past 8 rows.
`weapon_rule(slot, field)` lets JS read a row.

**Shape.** Warps are continuous piecewise-linear moves or scales along one
axis, applied in order. They stretch, slim or lengthen without tearing the
mesh. Own parts call the existing `plate`, `block`, `tube` and `bevel`
helpers in the weapon's warped coordinates. The overlay builds the base
mesh once and uploads one copy per weapon. Each copy holds the warped base,
the weapon's own parts and every other weapon's parts shrunk to their
centres. Each copy is about 94,000 vertices, or 2.6 MB of vertex memory.
Each switch rebinds two copies, with no upload.

**Switch.** `gun.vert` takes the old weapon in attributes 0–2 and the new
one in 3–4. It blends them as uniform `T` rises from 0 to 1 over the switch
time. The change sweeps from stock to muzzle, and parts glow while they
move. The ammo display, name plate and muzzle follow the same blend through
`warp()` and `sweep()` in `src/weapons.js`. Reduced motion swaps at the end
instead of blending.

**Scale.** A model unit is about 10 cm. The overlay draws the gun 4.7 units
from the eye with the world camera's focal length (435 per 600 units against
1.43 / 2), and a rifle sits about 47 cm from the eye. The grip, 1.1 by 0.39
units, matches a hand at that scale. The Longrail's scope has a 30 mm tube
and a 40 mm objective lens, and is 350 mm long.

**Scope.** A weapon with no charge time ignores the secondary trigger.
Holding the right mouse button or setting the touch mode switch to Scope
lowers the gun and scales the camera's clip x and y by up to `zoom`. Look
speed divides by the same factor. Bolts launch from the unscaled camera at
the screen centre. The scope view draws a duplex reticle, the range to the
aimed surface and the rounds left.

The gun's view depth in alpha now spans 4.9 units forward and 3.5 back, so
the Longrail's muzzle is not discarded. The post pass thresholds scale with it.

## Benchmark result after this change

The Longrail uses 4 warps, 20 parts, one rules row, one kick track and one
cue. A third weapon that reuses the existing mechanics is data only:

1. Add a row to `RULES` and an entry to `weapons`.
2. Optionally add a row to `tracks` and to `CUES` and name them in the
   entry. A cue attack under 10 ms sweeps like a shot.

The Q key, the wheel and the Tap controls Weapon button cycle through every
row. Drag controls show one button per row in a row above Fire, under the
right thumb. Digit keys select equipped modes. A secondary mode other
than charge or scope, new bolt behaviour on impact and per-assembly warps
require code changes. Warps move every vertex in their span.

## Add an attachment

The current [Longrail recipe](../../src/applications/game/weapons.js) composes two
[host-side builders](../../src/applications/game/attachments.js) into one selectable mode.
For example, this shorter optic and two-ring brake use the same operators.

```js
compose({
  name: 'SCOUT', secondary: 'Scope', zoom: 4, kick: [3, 420], cue: 5, speed: 250,
  warps: weapons[1].warps,
  additions: [
    {at: [-1, 1.2, 0], assembly: optic({length: 2.8, radius: .12, lens: .16,
      mounts: [[.8, .18], [1.6, .16]]})},
    {at: [4.6, .18, 0], assembly: brake({length: .32, radius: .075, rings: 2, spacing: .1})},
  ],
})
```

Evaluate this example after loading the existing modes. To add it to the
catalog, share the Longrail warp array in `recipes()` and add a matching
Rust rule. The fixture in `test/attachments.test.mjs` exercises both parameter
sets through the mesh generator and the experimental WRC1 encoder.

One unit is 10 cm. Axes point forward, up and left. The optic origin is the
ocular glass. Length measures the distance to the objective. Radius and lens
are the tube and objective radii. Each mount gives an axial distance from
the ocular glass and a width. Zoom is independent of these dimensions.
The brake origin is its muzzle anchor. Rings step back along the bore by
`spacing` per ring. Both origins are placed with `at` after the base warps.

By default every assembly is present. Pass e.g.
`base: baseNames.filter(name => name !== 'fins')` to omit the fins.
Selection always keeps the receiver and preserves base order. Hidden
assemblies collapse to their warped centres. Mounted additions collapse
per primitive in other modes. The renderer caches display and muzzle
positions at load time and interpolates them with the shader's sweep.
