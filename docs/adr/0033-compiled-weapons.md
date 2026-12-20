# ADR-0033 — Compile the Splitrail catalog to WRC1

Accepted for [#127](https://github.com/teemuvirkkala/96k-fps/issues/127).
Supersedes the hand-maintained join and browser mesh generation in
[ADR-0031](0031-weapon-table.md). The [one-gun rules](../spec/concept.md#one-gun-and-its-attachments)
still govern energy and switching.

## Decision

Use variant C from [#131](https://github.com/teemuvirkkala/96k-fps/issues/131).
Author assemblies on the host. A dedicated Rust generator reads a versioned
numeric stream in Wasm at load time. The browser uploads meshes, selects buffers
and draws the HUD. Rust owns trigger acceptance, timing and the shared energy pool.

| Original experiment | HTML bytes | Scope |
| --- | ---: | --- |
| A, JS | 39,621 | Saved production baseline |
| B, direct Rust calls | 45,193 | Production |
| C, compact Rust recipes | 36,141 | Isolated generator |
| D, shared geometry | 38,641 | Isolated generator |

The isolated pages omitted game code. C kept the weapon-specific bevels,
cables and morph layout and encoded repeats without requiring world geometry
changes. We accepted the extra production bytes to keep one source for the
mode order and a bounded Rust implementation for future attachments.

## Add an attachment

Edit [the catalog](../../src/weapon-catalog.js). Append a mode with a unique
ID to `modes` and add its ID to `equipped`. For example, try this test mode
with `equipped: ['longrail', 'scout']`.

```js
{id: 'scout', extends: 'longrail', name: 'SCOUT', zoom: 4, cycle: 400,
  kick: ['standard', 120], cue: 'shot',
  additions: [
    {at: [-1, 1.2, 0], assembly: optic({length: 2.8, radius: .12, lens: .16,
      mounts: [[.8, .18], [1.6, .16]]})},
    {at: [4.6, .18, 0], assembly: brake({length: .32, radius: .075, rings: 2, spacing: .1})},
  ]},
```

The gun owns capacity and reload. The base ID always occupies slot zero.
Zero to three equipped IDs follow in list order. Inheritance replaces whole
fields, including lists. The example inherits Longrail's ordered warps,
speed and scope action. For flat geometry, supply `parts` as primitive rows.
Clear inherited mounts with `additions: []`. To omit base parts, select
`base: baseNames.filter(name => name !== 'fins')`. Retain the receiver.

One model unit is 10 cm. Mounts use forward, up and left coordinates after
warping. The optic origin is its ocular glass. Mount pairs give distance
along the tube and width. Brake rings step back from the muzzle by the given
spacing. Zoom is independent of geometry. Speed is m/s. Times are milliseconds.
Use named [tracks and cues](../../src/weapon-data.js). Scope requires zero
charge time and cost. High Power requires a positive charge time and energy cost.

## Build and verification

1. Run `npm ci` and `npm test`. Before Cargo, the [compiler](../../tools/compile-weapons.mjs)
   resolves references and validates the selected stream. For example,
   `longrail.warps[0]` identifies the first warp. Check its six fields, axis
   indices and nonzero interval after quantization. A vertex limit error
   includes all equipped additions, including hidden geometry.
2. Cargo tracks the authoring modules and runs the same Node compiler in
   `build.rs` to populate its private `OUT_DIR`. Direct
   `cargo test --locked --lib --target host-tuple` needs Node 22+ and the pinned
   toolchain. Generated files stay out of source control. The bundler compares
   all seven outputs before embedding only the selected presentation rows,
   recoil samples and precomputed anchors in JS. Rust includes the stream once,
   along with rules, cue data, omitted ranges and the scratch size.
3. [WRC1](../../src/wrc1.rs) uses signed fixed-point coordinates at 0.00001
   model units, bounded child blocks, up to 32 transforms, repeat counts up to
   32, depth up to eight and at most 100,000 expanded vertices. The same Rust
   traversal validates the full stream before emitting. `weapon_generate(slot)`
   returns a vertex count or zero on failure. `weapon_ptr()` points to seven
   floats per vertex (position, normal, material with motion group). Upload
   before generating the next slot. Absent geometry collapses to centres.
   Switching reuses the GPU buffers. No JS mesh generator ships.
4. Run `npm run shot` for desktop and touch. Check inspection, scope, both
   switching directions and reduced motion. The compiler tests compare the
   actual Wasm output against the previous JS reference and rebuild a clean
   fixture with zero and three attachments.

## Production measurements

Connected level, pinned Rust 1.97.0, baseline `19a4c91` after #126.
The complete page grew by 5,454 bytes to 45,117 of 98,304 bytes. Compressed
component sizes are diagnostic because the payload compresses together.

| Component | Before raw / packed | After raw / packed |
| --- | ---: | ---: |
| JS and shaders | 54,666 / 23,226 | 42,374 / 18,411 |
| Wasm | 26,274 / 13,875 | 48,902 / 23,819 |
| Final page | 39,663 | 45,117 |

The initial port used 45,844 bytes. Sharing validation and emission traversal
reduced this to 45,268. Baking anchors and pruning browser metadata brought
it to 45,117. Disabling repeat encoding cost about 370 bytes. Rounding inputs to
0.0001 saved five bytes but raised maximum float error to 0.0001001.
We retained the finer precision.

Each mode retains 93,960 vertices and 2,630,880 GPU bytes. The two uploads
reuse one 2,630,880-byte Wasm buffer. Maximum absolute differences against
the JS fixture were 0.0000528 for Splitrail and 0.0000372 for Longrail.
Material and motion IDs matched exactly. The muzzle anchors remain
`[2.78, .56, 0]` and `[4.8, .18, 0]`.
