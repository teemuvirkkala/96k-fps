# Weapon recipe files

All documents use JSON with `version` 1. Edit these files and run `npm run build`
from the repository root. Direct Cargo builds watch this directory too. Run
`npm test` to compare generated meshes, anchors, gameplay rules and the packed page.
To inspect the seven compiler outputs separately, run
`mkdir -p /tmp/weapon-out && node tools/compile-weapons.mjs /tmp/weapon-out`.

## Add a mode

Save this as `scout.json` next to the other modes.

```json
{
  "version": 1,
  "id": "scout",
  "extends": "longrail",
  "name": "SCOUT",
  "zoom": 4,
  "cycle": 400,
  "kick": ["standard", 120],
  "cue": "shot"
}
```

Append `"scout"` to `modes` in [catalog.json](catalog.json) and set
`equipped` to `["longrail", "scout"]`. Keeping the launcher too would exceed
the 100,000-vertex limit because Scout inherits the full optic and brake.
The file stem and ID must match. Use lowercase letters, digits, underscores
and hyphens, starting with a letter. The catalog owns capacity and reload time.
The base always occupies slot zero. Up to three attachments follow in equipped
order. Inheritance replaces entire fields, including lists. The example
reuses Longrail's mounts, warps and scope. Empty `additions` clears the mounts.

## Geometry and behavior

- [assemblies.json](assemblies.json) defines the shared mesh. Its explicit
  order fixes morph ranges. Each mode can retain a subset using its own
  `base` array. Always keep the receiver.
- The assemblies and a mode's own `parts` are [rows](#rows). A tube's `rim` and
  `bore` hollow out the optic's eyecup and objective ring, with the glass
  (material 8) sunk inside them. All glass must
  share one axis along X: the build passes it to `gun.frag`
  ([ADR-0057](../../docs/adr/0057-recessed-scope-glass.md)). Material 9 is the
  screen: a single centred block that faces the player. The build passes its
  height to `gun.frag` ([ADR-0059](../../docs/adr/0059-weapon-screen.md)). The
  flanks have no screen: it only repeated the rear one.
- [finishes.json](finishes.json) gives each material its display `color`,
  `metalness`, `roughness` and `wear` (0 to 1). `wear` is how much the room's
  detail map scuffs and stains the surface, 0 leaving it clean. Metal gets marks
  drawn out along it and bare bevels as well
  ([ADR-0110](../../docs/adr/0110-worn-weapons.md)). Materials 6 and 7 only glow,
  like lamps behind a lens, so they have none of these: a `rim` on a tube rounds
  the lens. `carvings` cuts grooves and screw heads into flat faces without
  geometry. `face` is `back`, `top` or `side` (both flanks). `material` and the
  `x`, `y` and `z` ranges choose the surfaces that carry it: `null` leaves an
  end open, and `z` is the distance from the centre plane. Points are in base
  coordinates, before warps, across and up the face: z, y on the back, x, z on
  top and x, y on the sides. A groove runs along a rounded box with `center`,
  `half` size, corner `radius` and half-`width`. A screw's `offset` repeats it
  on both sides of its `center`. Carvings do not move with a part: move both
  ([ADR-0067](../../docs/adr/0067-weapon-data-on-the-host.md)).
- [Longrail](longrail.json) applies ordered warps to the base, then mounts
  an optic and brake. Each mount selects an existing builder by name and
  supplies its parameters. Coordinates are forward, up and left in 10 cm
  units. Mounted muzzle coordinates already include the mount translation.
  [Launcher](launcher.json) also adds primitive rows in warped space.
- Every mode states `damage` and, optionally, `piercing` (default 0, at most 15) and
  `headshot`. A High Power mode adds `charged: {"damage", "piercing"}` and its
  `cost`. `energy` is the uncharged cost from the shared pool (default 1). The HUD
  shows energy divided by it. `accessories` lists `flashlight` and `scope`. A
  Scope secondary needs `scope`. Rust lets the player use only the active mode's
  list. See [ADR-0038](../../docs/adr/0038-shot-damage.md).
- Timing uses milliseconds, speed uses m/s and caliber uses metres.
  See [the field notes](../../src/applications/game/weapons.js), the
  [named recoil tracks](../../src/applications/game/weapon-data.js) and the [cues](../sounds/README.md).
- The host resolves references and validates the selected geometry before
  compiling the packed rows, Rust rules and presentation tables. Save the original JSON
  to retain editable operations. The production page excludes source files,
  the filesystem reader and assembly builders.

## Rows

A shape is a JSON row with an operator in `op`, a `material` from 0 to 9 and the
operator's fields, like the shapes in [assets/enemies](../enemies/README.md).
Lengths are in 10 cm units, as forward, up and left.

```json
{"op":"bevel","material":0,"at":[-1.23,-0.33,0],"size":[2.24,0.75,0.73],"cut":0.11}
```

| `op` | Fields |
|---|---|
| `block` | `at`, its centre, and `size`. `bevel` is the edge, 0.008 without it, and 0 leaves the edges sharp |
| `bevel` | A block with cut corners. `at` is the rear end, the bottom and the middle across. `size`, and `cut`, the size of the corners |
| `plate` | An outline of `points`, each `[forward, up]`, around the height `z` across. `depth` is its thickness and `bevel` its edge |
| `tube` | `at`, its centre, `radius` and `length`. `axis` is `x` (without it), `y` or `z`, and `sides` is 24 without it. `rim` chamfers both ends, by less than half the radius and half the length. `bore` is the inner radius of a hollow tube, less than the radius minus the rim |
| `cable` | `radius` and four `points` of a Bézier curve |
| `screw` | `at` and `radius`: a hex socket screw on a side face, pointing away from the middle. It has no `material`, and the build makes it from three tubes |

Any of them takes `"mirror": true`, which adds its mirror image on the other side.
Three more operators hold other rows:

| `op` | Fields |
|---|---|
| `repeat` | `count`, 1 to 32 copies of `rows`, each moved by `step` from the one before. 1 to 8 blocks, bevels or tubes |
| `ring` | `count`, 3 to 32 copies of the tube in `row`, on a circle of `radius` around its centre, across the barrel. Only in `assemblies.json` |
| `mirror` | `rows`, and then all their mirror images |

The build names the file, the row and the field of a mistake, such as
`Invalid assemblies.json rails[3].radius`.
