# ADR-0025 Measure adjacent packed pages for recipe changes

Accepted. The compressor sees the entire payload and the optimizer can remove
unreachable generators. Measure each complete page with the production build
and compare it only with its immediate predecessor. Never budget by adding
marginals from different experiments.

After `npm ci` in a Git checkout with the README toolchain, run

```sh
npm run asset-size
node tools/asset-size.mjs wall-panel
node tools/asset-size.mjs --json wall-panel striped-metal > /tmp/asset-costs.json
```

Each fixture gets a fresh temporary source copy and shares the installed
dependencies. Each stage keeps previous edits, runs the normal size gate and
checks the file length against both HTML counts in the production report.
The runner removes its copy even on failure. Use a clean commit for published
measurements. A dirty suffix means the working files may differ from HEAD.

## Worked example

Production sources at `59ee74637ffb93c62fa291fc0b6451ae1947178f`, Node
24.22.3, Rust 1.97.0, Binaryen 132.0.0, esbuild 0.28.2, locked release,
wasm-opt -Oz, minified ES2022 and raw deflate level 9 with memLevel 9.
Each cell gives HTML bytes and the change from the preceding row.

| Stage | wall-panel | striped-metal |
|---|---:|---:|
| baseline | 34,737 | 35,118 |
| reachable | 34,860 (+123) | 35,118 (0) |
| first | 35,120 (+260) | 35,128 (+10) |
| variant | 35,129 (+9) | 35,128 (0) |
| repeat | 35,131 (+2) | 35,127 (−1) |

The wall baseline removes the hall panels. A bare frame keeps the prefab
reachable and costs a placement too. The first finned panel can bring in fin
generation code. The material interpreter already runs, so the reachable
stage rebuilds the same page. The two finishes reuse occupied material slots.
The repeat assigns the pipe finish to an existing cargo box. A zero delta can
reflect compression or dead-code elimination. The negative delta shows why
even another use can shrink a page.

## Recipe-only changes

Freeze the engine and build scripts. Starting with the bare frame, add these
records to the hall panel list in rooms.rs, one per stage, in order of addition
(the manifest prepends each record).

```diff
+ Panel { side: -1, z: 800, fins: 6 },
+ Panel { side: 1, z: 1000, fins: 4 },
+ Panel { side: -1, z: 1200, fins: 6 },
```

For the independent material run, insert the first line before the cargo
NORMAL instruction and the second before the pipe NORMAL in src/materials.rs.
The final edit is in rooms.rs.

```diff
+ STRIPE, 0, 8, 0, PAINT, 0, 0, 20, 54, 60, 34, 132, 140,
+ STRIPE, 0, 12, 0, PAINT, 0, 0, 20, 54, 60, 34, 132, 140,
- cube(3, [200, 0, 500], 120, None),
+ Cargo { material: 3, ..cube(3, [200, 0, 500], 120, None) },
```

These examples depend on the existing panel prefab, room validation, material
slots and STRIPE/PAINT operations. New shapes or operations outside that
vocabulary still require code.

## Another room

Add a key such as `north-hall` in [the manifest](../../tools/asset-fixtures.mjs).
Give it a generator note and five arrays of `[file, exactText, replacement]`
triples. Each match must be unique. For example, start with an empty panel
list in the existing hall, use a bare frame for reachable, then add a bay of
panels, a mirrored bay with different fin counts and a translated copy of the
first bay. Keep the section openings and cargo IDs valid. Run
`node tools/asset-size.mjs north-hall`. Use an empty reachable array when
the generator already runs and explain that dependency in the note.
