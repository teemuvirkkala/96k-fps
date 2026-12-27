# Page size

`dist/index.html` may be at most 98,304 bytes (96 KiB), and the build fails above that. These
places show the current size:

- **The page**, in the top-right corner, as the browser received it. The text is a link that
  downloads the unchanged file.
- **CI**, as a table in the summary of each run. A pull request also gets the difference from its
  base branch.
- **`npm run build`**, which prints the same table and writes it to `dist/size.json`.

`curl -s <address> | wc -c` gives the same number. The browser's *Save page as* gives a bigger
copy that does not run, because it stores the compressed payload as text
([ADR-0003](adr/0003-self-reading-page.md)).

## Compare two revisions

Save a report outside `dist/` on the first revision, then switch and compare. Keep Node, rustup,
the npm dependencies and the build options the same for both builds.

```sh
node tools/build.mjs --report /tmp/96k-base-size.json
git switch <next-revision>
npm run build
npm run compare-size -- /tmp/96k-base-size.json
```

The comparison reports the change of the final page in bytes and the raw and packed change of each
part. The parts are diagnostic. Those of the game add up to its page, because its JavaScript and Wasm
are packed one by one. A saved `index.html` also works as the baseline and gives only the final change. A
missing or invalid baseline makes the command fail.

## Architecture-only changes

Aim for zero growth. Add `--architecture` to the comparison, and report both page sizes and the
signed difference. Explain any increase. Above **+100 B**, also include the measured result of at
least one optimization attempt and why the remaining cost is worthwhile. That warning does not
fail the command.

## Where the bytes go

- `npm run system-size` compares each system with the [rough budget](spec/concept.md#rough-budget)
  and saves the estimates in `target/system-size.json`. The total and the remaining bytes are
  exact. Shared compression and inlining make the breakdown approximate
  ([ADR-0045](adr/0045-system-size.md)). For the game it adds up the bits that the packer's model
  spends on each byte ([ADR-0117](adr/0117-ship-the-packer.md)).
- `npm run module-size` measures [each optional module](#the-optional-modules) with paired builds.
- `npm run asset-size` measures an asset, its variant and another placement
  ([ADR-0025](adr/0025-asset-size.md)).
- `npm run material-size` measures [a material, or an operator that several of them
  use](#materials-and-their-operators).
- `npm run live-assets` lists [what each page keeps of the recipes](#what-each-page-keeps).
- The same report says whose each part is, and adds them up: the **core**, each optional module, a sum
  named **module** for what may become one (weapon meshes, enemies, music, plants and the island) and the
  **game**. A **mixed** part does work of a module and of the game. It counts as the game's until it is
  split. A shader counts as one part, so what the game adds to the level's shaders counts as the level's.
- Every Wasm function needs a rule in `tools/system-size.mjs`. The report, and with it `npm test`,
  stops at a function that no rule knows. Add a rule for a new module or export.

## What each page keeps

The build decides this while it compiles. Nothing is looked up while a page runs. After
`npm run build:pages`, `npm run live-assets` prints every recipe and operator with whether it stays in
the game or the core page, and what keeps it there. `-- --json` gives the same as data. The walkable,
the interior and the minimal page take in no recipe.

| What | Stays if |
|---|---|
| Map, with its rooms, fixtures and themes | the build chose it (`level`, or `BREACH=1`, `WALKER=1` and `CORE=1`) |
| Enemy, mesh | the map has one |
| Kind of record, operator of meshes | a kept record or mesh uses it |
| Material | the page can draw its texture layer, see below |
| Operator of materials | a kept material uses it |
| Weapon | it is in the loadout |
| Music | it has an area |
| Sound, plant | always: the page chooses them by number while it runs |

The code that plays sounds, grows plants and builds weapons stays whole, whatever the recipes use.

**Materials.** `src/live.rs` expands the level's records as the page does and notes the material of each
face. The shader draws some materials with another layer: a straight wall also shows the two tall plates,
a lamp the light panel. The baked light reads the deck and the walls. A layer that none of these reach
gets an empty program, so the others keep their numbers in Rust, JavaScript and GLSL. Its texture is
still allocated.

**What is not certain stays.** The game's code names layers itself, for pickups and the airlock's lamps, so
the game keeps every material. So do the tools that load other maps or materials. Only the core page
leaves some out.

**What is left out is still checked.** The build compiles every map of the catalog, and every material,
enemy, mesh, plant, sound and weapon.

## Materials and their operators

```sh
node tools/material-size.mjs --material full-wall-plate --generator rect,disc
node tools/material-size.mjs --material full-wall-plate --fallback dark-metal,light-strip --json > /tmp/plate.json
```

The number of texture layers is fixed, so no layer of the [catalog](../assets/materials/catalog.json)
can go. The control is the same page with another shipped material in that layer: the
**fallback**, `dark-metal` unless `--fallback` names others. Both pages have the same layers and the
same uses of them. A cost is the page with the feature less the control, so a negative one means that
the control is larger.

- `--material` replaces a material, and `--generator` an operator's users: first all but the last in
  the catalog, then that one too. Several names have commas between them.
- **Code and data** are told apart with one more build, where the engine keeps the operator that no
  material uses any more. It differs from the control in nothing else. If its Wasm code is no larger,
  the operator's code did not leave the page, and the report says so.
- The report has the toolchain, every catalog that was built, the page and its SHA-256, the raw sizes of the
  Wasm code and data, and for each material the bytes of its JSON and of its compiled rows. `--json`
  prints all of it as data.
- A run takes about a minute. It builds in temporary copies, so the checkout and `dist/` stay as they
  are. It builds the baseline twice and stops if the two pages differ.
- **What it cannot measure** is refused before a build: an operator that no material uses, one that
  every material uses (`normal`), and a fallback that has the operator itself.
- Only materials of the catalog and their operators are supported. For others, use `npm run asset-size` or
  [`measure_cost`](wasm-preview.md).

### A worked report

On the sources of `54678af`, with Node 22.24.0, Rust 1.97.0, Binaryen 132.0.0 and esbuild 0.28.2, the baseline
is 81,264 bytes. Against `dark-metal`:

| Cost | Page | Wasm code | Wasm data |
|---|---:|---:|---:|
| `full-wall-plate`, 3,595 bytes of JSON and 259 compiled | +97 | 0 | +230 |
| `rect` in `wall-panels` and `station` | +462 | +96 | +1,112 |
| `rect` in `tall-wall-plates`, its last use | +218 | +383 | +260 |
| – of that, the code of `rect` | +111 | +383 | 0 |
| – of that, the data | +107 | 0 | +260 |
| `disc` in `wall-panels`, its only use | +217 | 0 | +416 |

- The plate is data alone, since other materials use all its operators.
- The code of `rect` leaves the page with its last use, and not before. The row above has some code
  too, because those two materials are also the last to use `mix`.
- `disc` shares its code with `rect`, which stays. So its 217 bytes are the whole material's and cannot be
  split.

**Why the fallback matters.** The control still has to store something in the layer, and the packer predicts
it from the rest of the Wasm. The same plate against three fallbacks:

| Fallback | Its compiled bytes | Cost of `full-wall-plate` |
|---|---:|---:|
| `dark-metal` | 31 | +97 |
| `light-strip` | 53 | +94 |
| `tall-wall-plates` | 288 | +29 |

A second copy of a fallback packs well, but it is not free, and a longer one takes more. That is why the plate
seems to cost least against `tall-wall-plates`, whose compiled rows are even longer than its own. A cost is
only valid with its fallback, and with the packer that made it: a change to the packer or its settings
changes them all. Compare two materials against the same fallback, and do not add costs up.

## The core page

`npm run build:core` builds [the core page](spec/concept.md#the-core-page) and prints its table and
budget. Its limit, `CORE_BUDGET` in `tools/budget.mjs`, is the size it first had plus 1,024 bytes.
The build fails above it, and so does `npm test`, which builds all pages. The CI summary has a
second table for it, with the change from the base branch.

- Its size is exact. The sums of the core and the level in the game's report are estimates, and
  differ: the game shares its dictionary between all parts, uses more of them, and counts mixed parts
  elsewhere.
- `npm run build:core -- --systems` gives the core page's own report, in
  `target/core/system-size.json`.
- esbuild gives its short names by how often each letter occurs in the source. A longer or shorter
  name, or one more use of it, can so move the game's page by a few bytes without a change in its
  code.

## The minimal page

`npm run build:minimal` builds [the minimal page](spec/concept.md#the-minimal-page): the loader and the
core around one box. Its limit, `MINIMAL_BUDGET`, is the size it first had plus 512 bytes. The goal is to
stay under 10 KiB. It has a table in the CI summary, and no report of its systems.

## The walkable page

`npm run build:walkable` builds [the walkable page](spec/concept.md#the-walkable-page): one room with the
movement and collision of the game. Its limit, `WALKABLE_BUDGET`, is its first measured size plus 512
bytes: 7,606 bytes in #380. The goal is to stay under 20 KiB. It has a table in the CI summary, and no
report of its systems.

## The interior page

[The interior page](spec/concept.md#the-interior-page) has no limit: it trades size for its picture, and its
Rust is compiled for speed. It still has a table in the CI summary, so that growth is seen.

## The optional modules

`npm run module-size` builds a page with and without each module, with the same scene, toolchain and
settings, in copies where the module's folder is gone. It takes about a minute, prints the packed bytes
that the page grows by and writes them to `target/module-size.json`. The changes to each copy are in
`tools/module-fixtures.mjs`, and a test checks that they still fit the sources. In #380:

| Module | Page | Needs | Packed bytes | Counted with it |
|---|---|---|---:|---|
| input | walkable | – | 974 | the page's key bindings |
| movement | walkable | collision | 914 | the clock loop and the four exports that input calls |
| collision | walkable | – | 482 | the lists of solids and supports |
| environment | walkable | – | 743 | the scene as records, against a table of its boxes |
| lighting | walkable | environment | 328 | basic light and tone mapping only: the lamps, probes and contacts come with a level |
| animation | walkable | collision, movement | 366 | one door that opens, without a slab to draw |
| audio | walkable | – | 1,532 | one sound |
| materials | walkable | – | 9,541 | one recipe and its texture lookups, less the shader's own pattern |
| shadows | core | lighting | 372 | the lookups in the light |
| post | core | lighting | 1,411 | – |
| shadows and post | core | lighting | 1,844 | – |

- A row holds the module, the page's use of it, and nothing that another row holds. What a module
  **needs** has to be there first, in the page or added with it.
- The costs depend on what else the page has, because all of it is compressed together. So the rows do not
  add up, and a module can cost more or less in another page.
- The lighting module costs more with a level: this row has only its basic light. Its lamps, baked probes
  and contact map, with the level module and all that it needs, make up most of the core page without
  shadows and post, 30,698 bytes. The level module has no row: a page with it has little else.
