# Map validation build benchmark (#190)

Measured against current `main` (`02680ae`, including the terminal map) on
the same Cloud worker with Rust 1.97.0, Node 24.22.3, a two CPU cgroup quota
(three CPUs visible to `nproc`) and 8 GiB of memory. Each wall time below is
the median of three `npm run maps`
invocations in milliseconds. Fresh builds used a new `target/` each time;
the other cases reused the target. An edit appended a distinct newline to
`freight.json` or `rooms/junction.json` before each run. Cache entries from
earlier edit contents were absent. Timing includes Cargo, the build script,
Wasm compilation when Cargo requires it, Node startup and listing output.

| Case | Original | #190 |
|---|---:|---:|
| Fresh target, cold build | 10,224 | 9,972 |
| Warm, no changes (Cargo skips `build.rs`) | 272 | 290 |
| Forced rerun, unchanged content | 3,368 | 1,667 |
| One map source edited | 3,446 | 1,933 |
| Shared room template edited | 3,204 | 2,188 |

Direct host library tests took 270.95 s to execute on `main` (112 passed)
and 175.80 s on the new code (114 passed, from the `npm test` host step).
The first standalone `main` invocation took 295.05 s including compilation.
The library tests execute the validator directly under the unoptimized test
library profile. The new build override speeds the build script; it does not
change the library test compiler flags.

With `MAP_CACHE=0`, three forced reruns took 2,259, 2,333 and 2,528 ms
(median 2,333 ms). With the cache enabled, the paired build series above
had a median of 1,667 ms. The warm Cargo run does not enter the validator
or the cache at all. An individual map edit compiled only that map and hit
the cache for the other five; a shared template edit compiled all six.

The map source JSON sizes are 841 B (freight, 5 rooms/5 connectors), 1,127 B
(depot, 5/5), 662 B (overpass, 5/4), 493 B (gantry, 10/9), 672 B
(crossing, 5/4) and 1,698 B (terminal, 8/8). The expanded 10 cm walking
grids are much larger than the source documents.

## Validator phases

The opt-in counters (`MAP_BENCH=1 cargo build --release -vv`) separate map
validation from Rust compilation. Timings are the middle of three measured
passes on the six unchanged maps, in milliseconds; they can vary with CPU
scheduling.

| Phase, summed across six maps | Original | #190 |
|---|---:|---:|
| Graph checks | 0 | 0 |
| Static geometry and column index | 0 | 23 |
| Gate searches | 112 (7 searches) | 61 (7 searches) |
| Per-room one-way phase | 434 (38 searches) | 0 (0 searches, 6 reverse traversals) |
| Connector closures | 584 (54 searches) | 405 (54 searches) |
| Routes | 87 (12 searches) | 63 (12 searches) |
| Total validation | 1,217 (111 searches) | 552 (73 searches) |

The final gate search records all legal directed transitions, including
transitions to already visited positions. Its reverse traversal reached the
representative position for every room on all six maps. A failed proof
still runs the old per-room checks. Across the searches, the original visited
3,531,987 nodes and the new validator visited 1,972,280. The largest map,
gantry, visited 607,483 nodes across 19 searches and the build script's
observed peak resident memory was about 41 MiB. The geometry probe, neighbor
order and exact `(column, feet_z)` identity remain unchanged.

A separate compile-only trial compared three sequential and three parallel
catalog passes on this two CPU worker. Medians were 572 ms and 402 ms:
parallelism saved about 170 ms before output collection or memory costs.
Build-time parallelism was omitted because the cache removes most repeated
catalog compilation, while parallel map searches increase peak memory.

## Correctness and reproduction

All six generated `.graph`, `.objects`, `.decor`, `.txt` and `.parts` files
were compared byte for byte with the original build. Complete diagnostic
lists also matched on five negative fixtures: a blocked tunnel, low beam,
locked doors, obstructed spawn and deck leak (including the first leak point).
The host validator tests cover ramps, stacked floors, step boundaries,
gates, one-way drops, blocked routes, leaks and source diagnostics. A new
test compares dense BFS order and parent paths against the original HashMap
search over full and overlaid geometry. Direct Cargo, `npm run maps` and
`npm run build` all rejected
a valid-to-invalid terminal edit at `assets/maps/terminal.json: version`.
Changing a cached payload or manifest forced recompilation, including for
the terminal.
Its generated level also matched with and without the cache. The production
page was 48,162 bytes before and after the change, 49.0% of its 98,304-byte
budget.

To repeat the wall times, use a fresh checkout for each version, install the
pinned Rust toolchain, and run:

```sh
time npm run maps                 # cold on a fresh target/, then warm
touch assets/maps/catalog.json   # force a build-script rerun without changing the key
time npm run maps
time env MAP_CACHE=0 npm run maps
MAP_BENCH=1 cargo build --release --locked -vv
time cargo test --locked --lib --target x86_64-unknown-linux-gnu
```

For edit tests, back up a source file, append a new newline before each timed
run, and restore the file afterwards. Edit `assets/maps/freight.json` for an
individual map and `assets/maps/rooms/junction.json` for a shared input.
`MAP_BENCH=1` prints phase timings, search counts, visited nodes, cache hits
and peak process RSS in verbose Cargo output. `MAP_CACHE=0` disables successful
entry reuse. Both settings cause Cargo to rerun the build script when changed.
