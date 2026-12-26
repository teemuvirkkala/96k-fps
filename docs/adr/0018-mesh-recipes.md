# ADR-0018: Share wall assemblies as validated mesh recipes

**Status** Superseded by [ADR-0085](0085-level-from-map-recipes.md): map recipes replaced this code. What follows describes the code as it was.

## Decision

The two service panels share one fixed frame in `src/recipe.rs`.
Keep placement in world construction and the variable fin loop in
[geometry.rs](../../src/core/geometry.rs). Both paths use the same wall transform
and cuboid emitter. This lets us edit the assembly in data while keeping
the existing face order, normals, winding, UVs and shading. ADR-0016 still
applies to independent crate placements.

## Authoring a wall asset

Define a constant with `Recipe::new` in the recipe module. For example, a single post
can be written as

```rust
pub(super) const POST: Recipe = Recipe::new(&[
    BOX | 2, 15, 138, -42i8 as u8, 56, 4,
    END,
]);
```

The same program in hexadecimal is `12 0f 8a d6 38 04 00`.

| Byte | Meaning | Range |
|---|---|---|
| 12 | High nibble 1 selects box, low nibble 2 selects dark metal on all faces | Layers 0–5 and 7–9 |
| 0f | Front depth into the room from the wall | 1–255 cm |
| 8a | Bottom above floor, along +Y | 0–255 cm |
| d6 | Center offset along world +Z on either wall, here −42 cm | −128…127 cm |
| 38 | Height | 1–255 cm |
| 04 | Half-width along Z | 1–255 cm |
| 00 | End at an instruction boundary | Exactly once, last |

Each field occupies one byte. Only the center offset uses signed two's complement.
Author whole centimetres. Each integer converts exactly to f32, then division by
100 rounds to nearest with ties to even. Add the offset to placement Z before
adding or subtracting half-width. Add height to bottom after conversion.
The back sits 2 cm inside the wall. The front is at wall sign × (RW − depth).
Flags default to zero, giving world UVs, square corners and no solids or footprints.

To widen the post from 8 to 12 cm, change the last operand from 4 to 6.
To place a new asset call `recipe::POST.emit(available, &mut part)` with
the remaining vertex slots and a wall-local callback like the one in
`service_panel`. Compute available space before borrowing the mesh in the callback.
Only emit during construction or rebuild.

## Validation and extension

The private constructor checks all static instructions during constant evaluation.
Before the first callback, emission checks space for every box (36 vertices each).
The current frame needs 180 slots. The largest world, with all cargo intact,
uses 11,592 of 32,768 vertices, 21 of 32 solids and 20 of 32 footprints.

For another primitive, allocate a high nibble, define its operands and validate
their ranges in the constructor. For example, a paired box could use the same
width and emit at ±Z. Account for 72 vertices per pair in the preflight and
dispatch to the existing callback twice. If widths differ, replace the fixed
chunk walk with a shared instruction-length table. Include any new collision
writes in preflight. Test truncated input, exact capacity and one slot short.

## Measurements

Base f5edde0 and candidate used Node 24.22.3, Rust 1.97.0 and the same npm lockfile.
Temporary fixtures changed both implementations identically. One placement kept
the +X panel. Sixteen used both walls at Z = −7, −5, …, 7 m with five and three
fins respectively. The plate fixture omitted all four rails on both panels.

| Fixture | Direct Wasm | Recipe Wasm | Direct HTML | Recipe HTML | HTML delta |
|---|---:|---:|---:|---:|---:|
| Plate only | 21,509 | 21,529 | 32,471 | 32,484 | +13 |
| One frame | 21,672 | 21,632 | 32,538 | 32,527 | −11 |
| Two frames (production) | 21,695 | 21,668 | 32,572 | 32,553 | −19 |
| Sixteen frames | 21,727 | 21,700 | 32,587 | 32,569 | −18 |

In production the optimized Wasm code section shrank from 20,192 to 20,132
bytes including the decoder. The data section grew from 1,096 to 1,129 bytes
for a 31-byte stream plus layout overhead. Both implementations share code
across placements. The five-box assembly already saves space at one placement.
There was no further crossover with placement count. Compression combines JS
and Wasm, so only the whole-page delta measures packed savings.

Temporary Wasm probes compared active vertex bytes and counts, cargo ranges,
solid rectangles, footprints and the full contact map at init and after applying
each destruction mask in ID order. All eight snapshots matched. Chromium
SwiftShader captures at 1280 × 720 also matched byte for byte with eyes at
(±4.9, 1.65, ±4), yaw ±π/2 and pitch zero.
