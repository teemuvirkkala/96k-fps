# Variant C: compact numeric Rust weapon recipes

This directory is an isolated experiment for issue #134. It is not imported by
the normal `src/game.js` build, so the playable page remains variant A.

Run the connected experiment with the repository toolchain:

```sh
CONNECTED=1 npm run bench:weapon -- --runs 7
```

The runner compiles the pinned Rust/Wasm generator, writes the compact stream,
generates one configuration at a time into a reusable Wasm scratch buffer, and
saves:

- `c-latest.json` — raw measurements and A/C geometry checks;
- `c-latest.html` — the base-plus-Longrail isolated C page;
- `c-base.html` — the base-only isolated C page;
- `c-recipe.bin` and `c-latest.wasm` — the exact inputs used by the report.

## Stream format

The `WRC1` header contains a version, recursion limit and payload length. The
payload is a bounded instruction stream. Numeric values are signed zig-zag
varints at 1/100,000-unit precision. The instruction set includes:

| Opcode | Operation |
| --- | --- |
| `MATERIAL` | material and motion-group state |
| `PLATE`, `BLOCK`, `TUBE`, `CABLE` | mesh primitives |
| `TRANSFORM` | ordered per-weapon base warp |
| `MIRROR` | bounded reflected child stream |
| `REPEAT` | bounded translated child stream |
| `PART` | owned mounted-part child stream |

The host compiler validates opcode references, dimensions, materials, motion
groups, transforms, recursion/repeat bounds and the expanded 7-float vertex
count before the stream is written. The Rust decoder repeats the structural
validation before it emits anything. A failed generation leaves the previous
scratch buffer intact.

The exported ABI is deliberately small:

```text
weapon_validate(ptr, len) -> 0/1
weapon_generate(ptr, len, configuration) -> vertex count or -1
weapon_ptr() -> pointer to [position, normal, material] vertices
weapon_count() -> current vertex count
```

JavaScript copies the returned `Float32Array` before the next configuration is
generated, which is the upload-before-scratch-reuse contract required by the
experiment.

The saved report records the A comparison, deterministic hashes, finite normal
and winding checks, group IDs, anchor correspondence, maximum float error, cold
generation time, Wasm memory, observed JS heap delta, GPU bytes, raw/packed
components, final page bytes and signed base-to-Longrail delta. The isolated
page is evidence for #131 only; it does not select an architecture by itself.
