# Compiled rows that materials share

What the page would save if it stored the compiled rows that materials have in common once (#395). The answer:
nothing. Every form makes the page larger, so [materials.bin](../../tools/compile-materials.mjs) keeps each
program in full, one after the other.

```sh
npm run bench:shared-rows                              # every build, in about a minute and a half
npm run bench:shared-rows -- 'earlier rows'            # some of them, and the game as it is
npm run bench:shared-rows -- --matches                 # only the list of what repeats
```

It builds the game in temporary copies, so nothing in the checkout changes. The page has none of this:

- [tools/shared-rows.mjs](../../tools/shared-rows.mjs) finds the repeats and encodes them. It reads compiled
  programs, so the JSON of the materials and its [fragments](../../assets/materials/README.md#fragments) do not
  know about it.
- [unpack.rs](unpack.rs) is the decoder. It writes the flat rows to a buffer once, and the interpreter stays as it is.
- `test/shared-rows.test.mjs` checks that the changes still fit the sources, brings every program back byte for
  byte, and gives the decoder streams that are broken or cut short.

## What repeats

Runs of whole rows with the same operators, at least 20 bytes long, and the best one of each two materials. The
last columns count the bytes that differ, each of which needs a patch.

| Materials | From rows | Rows | Bytes | Other registers | Other values |
|---|---|---:|---:|---:|---:|
| 6 station, itself | 17, 55 | 38 | 304 | 1 | 32 |
| 8 tall-wall-plates, 9 full-wall-plate | 0, 0 | 41 | 208 | 45 | 9 |
| 1 wall-panels, 8 tall-wall-plates | 28, 18 | 21 | 99 | 14 | 1 |
| 1 wall-panels, 9 full-wall-plate | 28, 18 | 21 | 99 | 30 | 2 |
| 0 deck, 8 tall-wall-plates | 8, 17 | 8 | 45 | 8 | 13 |
| 0 deck, 1 wall-panels | 9, 28 | 7 | 37 | 8 | 6 |
| 1 wall-panels, itself | 57, 63 | 6 | 32 | 0 | 6 |
| 1 wall-panels, 8 tall-wall-plates | 34, 24 | 4 | 22 | exact | – |

Nine more have 20 to 28 bytes. The longest exact run is four rows. The two plates take 39 rows from one
fragment, but one of its values lives longer in the full plate. So the compiler gives most values after it
another register, and 45 of their bytes differ for that reason alone.

## The forms

| Form | A copy is | Patches add |
|---|---|---|
| `fragments` | The number of a fragment in a table at the start | A count, then the place and the value of each byte that differs |
| `earlier rows` | The place and length of rows that were already decoded, without a table | The same |

- **Whole rows only.** A copy starts and ends between two rows of one program. The ends of the programs, and
  with them the order of the layers, stay as they are.
- **Registers** are in the rows, so what comes back has those that the compiler gave.
- **Nothing nests.** A fragment cannot use another, a copy has at most 255 bytes and all writes stay within the
  buffer.
- **Checks:** the build of a page can check its stream before, so the page's decoder only stays within its
  buffers. The tests also refuse unknown fragments, places within a row, copies across the end of a program and
  patches of an operator. `checked` is a page with those checks.
- **What is taken:** all that saves raw bytes, the best first. That is only a filter, and the page decides.

## Results

On the sources of `0f9f042`, with Node 22.24.0, Rust 1.97.0, Binaryen 132.0.0 and esbuild 0.28.2. `Rows alone` is
the change of the packed Wasm if only the rows change, as if the decoder were free. The parts do not add up,
since code and data are packed together.

| Build | Rows, bytes | Fragments / copies | Page | Change | Rows alone | Wasm code | Wasm data |
|---|---:|---:|---:|---:|---:|---:|---:|
| The game | 2,241 | – | 81,135 | 0 | – | 0 | 0 |
| `decoder alone` | 2,242 | 0 / 0 | 81,237 | +102 | 0 | +341 | 0 |
| `fragments` | 1,896 | 17 / 80 | 81,270 | +135 | +3 | +342 | −348 |
| `fragments with patches` | 1,759 | 7 / 26 | 81,396 | +261 | +99 | +454 | −484 |
| `fragments with patches, checked` | 1,759 | 7 / 26 | 81,479 | +344 | +99 | +676 | −484 |
| `fragments with patches, plates only` | 2,149 | 1 / 2 | 81,296 | +161 | +12 | +454 | −92 |
| `earlier rows` | 1,965 | 0 / 55 | 81,296 | +161 | +11 | +270 | −276 |
| `earlier rows with patches` | 1,538 | 0 / 25 | 81,300 | +165 | +41 | +382 | −704 |
| `plates with the same registers` | 2,241 | – | 81,120 | −15 | – | 0 | 0 |
| `earlier rows with patches, same registers` | 1,492 | 0 / 24 | 81,267 | +132 | – | +382 | −752 |

Ten small materials without repeats, in place of those of the game:

| Build | Rows, bytes | Page | Change |
|---|---:|---:|---:|
| `flat, nothing repeats` | 171 | 80,215 | – |
| `fragments with patches, nothing repeats` | 172 | 80,336 | +121 |

- **The decoder alone costs 102 bytes** before it saves any.
- **Even a free decoder would not pay.** The rows get up to a third shorter and still pack 3 to 99 bytes worse.
  The page's packer ([ADR-0117](../../docs/adr/0117-ship-the-packer.md)) already predicts a repeat from the one
  before it, and copies and patches are numbers that it cannot predict.
- **Raw bytes mislead.** `fragments` has 358 more bytes of rows than `earlier rows with patches`, and the smaller page.
- **Textures** (colour, gloss, normals, metal, emission and the detail tile, at 512²) have the same bytes in every
  build with the game's materials.
- **Memory** is the same: 12.3 MiB, and 43.3 MiB once the level has started. The buffer of 2,241 bytes fits in what
  the module already takes.
- **Time:** the decoder takes 3 to 6 µs, of a start of about 700 ms in Node. That is less than two starts differ.
- **The two plates with the same registers** save 15 bytes without a new format. The compiler could choose
  registers with that in mind. The game does not do so yet.

## When to measure again

When the packer changes, or when materials share far more than now. Look at
`Rows alone` first: it has to save more than the decoder costs.
