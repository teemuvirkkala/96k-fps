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
- The same report says whose each part is, and adds them up: the **core**, each optional module, a sum
  named **module** for what may become one (weapon meshes, enemies, music, plants and the island) and the
  **game**. A **mixed** part does work of a module and of the game. It counts as the game's until it is
  split. A shader counts as one part, so what the game adds to the level's shaders counts as the level's.
- Every Wasm function needs a rule in `tools/system-size.mjs`. The report, and with it `npm test`,
  stops at a function that no rule knows. Add a rule for a new module or export.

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
