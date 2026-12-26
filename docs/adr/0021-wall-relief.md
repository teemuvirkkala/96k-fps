# ADR-0021: Compose wall relief before generating normals

**Status** Accepted

## Decision

Use one explicit instruction in the shared wall program in
[materials.rs](../../src/modules/materials/materials.rs). Opcode 18 takes two bytes, a height
register (0–7) and a border inset (7–54 recipe units). The socket radius
requires seven units at the edge. The inner channel needs ten units before
the panel midpoint at 64. One metre is 128 units at both map resolutions.

Keep face selection in the generator. Compile the small shape expressions
directly into Rust so they can share the folded coordinates and use exact
f32 coefficients. The ridge mask takes a distance, centre and half-width.
It makes the diagonal braces, periodic ribs and both frame bands. The inset
operation takes two triples of mask, height strength and tone strength.
It adds the rise minus the depression to the height field and returns a
single colour multiplier. The hatch and bolt use different masks with the
same composition. The lower plates omit the raised part.

The interpreter still adapts the 2×2 BRICK masks and suppresses vents for
tall and full plates. RELIEF runs after paint and grime. NORMAL reads the
finished height field in a separate pass, including wrapped neighbours.

## Worked variant

Replace the end of the wall program with

```rust
RELIEF, 6, 16, NORMAL, 6, 20, END,
```

This moves the bolt centres and outer frame from 12 to 16 units inward
(3.125 cm farther in), with the channel following six units inside the frame.
The moved_border test checks a bolt and the adjacent panel's frame.

## Alternatives and cost

A repeated rib could start with STRIPE + SB + MUL (4 + 5 + 4 bytes)
given a live interior mask. It still needs panel selection, height and
tone composition. TO caps the target at 1 instead of 1.2, and SB clamps
and quantizes coefficients. A second mask interpreter would duplicate
dispatch. The fused operation trades arbitrary bytecode combinations for
one register and no extra scratch maps.

Against 1ab7894 the wall program grows from 271 to 274 bytes (all programs
862 to 865). Raw optimized Wasm shrinks by 25 bytes, so the net change
outside program data is −28 bytes including length metadata and layout.
Separate Wasm compression saves 3 bytes. The combined page saves 3 bytes.
Compression is measured on whole streams.

## Adding an instruction

Append the opcode and its operand count to PARAM_COUNT (at most eight
operands). Implement the texel operation in Materials::run. Both runtime
scans advance by one plus that count. In the test scanner declare the
leading register count and guard other operand ranges. Add a valid sample,
test every truncated prefix, and reject an out-of-range operand as in
moved_border and invalid_operands. Run npm test and compare diagnostics at
both resolutions before changing a golden value.
