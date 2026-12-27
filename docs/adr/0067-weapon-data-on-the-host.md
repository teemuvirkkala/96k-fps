# ADR-0067: Author weapon finishes as recipes and check recipes only on the host

## Status

Accepted (#208), without a check on a real phone. Amends
[ADR-0033](0033-compiled-weapons.md), [ADR-0051](0051-weapon-pbr-finishes.md) and
[ADR-0059](0059-weapon-screen.md).

## Context

The gun's mesh was recipe data, but its colours, metalness, roughness and carved
grooves were constants in `gun.frag`, and a test kept the screens' centres in step by
hand. The page also validated its embedded recipe before drawing each gun, although
the host compiler had just validated the same bytes.

## Decision

1. **Finishes and carvings are JSON.** [finishes.json](../../assets/weapons/finishes.json)
   holds one finish per lit material and the grooves and screws cut into flat faces.
   [weapon-finishes.mjs](../../tools/weapon-finishes.mjs) checks every field and
   prints GLSL constants, which the build puts in `gun.frag` as it does
   `GLASS_AXIS`. The formulas stay in GLSL.
2. **Print choices, not tables.** The generated code is the same chain of tests the
   shader had. A constant array indexed per pixel can be slow on phone GPUs.
3. **Take the screens from the mesh.** The two material 9 blocks give both centres.
4. **Trust the embedded recipe.** `CHECK` in [wrc1.rs](../../src/applications/game/weapon_rows.rs) is off in
   the page, which draws only the bytes its own build validated. Tests, the
   `preview-api` feature and the generator benchmark take other bytes and keep it on.

## Results

Whole page, each row built on the one above.

| Change | Page | Delta |
|---|---:|---:|
| 0.37.1-alpha | 55,426 | |
| Screw rows (the compiled recipe is the same) | 55,426 | 0 |
| Remove the duplicate rail block | 55,420 | −6 |
| No runtime checks | 55,131 | −289 |
| Shared stripe filter | 55,110 | −21 |
| Finishes and carvings from JSON | 55,066 | −44 |

On 0.38.0-alpha the same changes save 336 bytes: 59,998 to 59,662.

Also measured and left out: one helper for the display-to-linear conversion (+8) and
sharing the world's sine with the generator (−14, but it ties the standalone
generator benchmark to the game crate).

## Consequences

- A new finish or groove needs no shader edit. Carvings still do not follow a part
  that moves, and only axis-aligned faces can carry them.
- A bug in the host compiler is no longer caught at load. `test/preview-api.test.mjs`
  compares the page's meshes with a checking build, byte for byte.
- On SwiftShader the shader gives the same float output, bit for bit, as before for
  every material on the carved faces, and the same pixels for all three guns.
