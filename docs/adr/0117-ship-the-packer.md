# ADR-0117: Ship the game with the context-mixing unpacker

**Status:** Accepted, 2026-12-27. Amends step 3 of [ADR-0003](0003-self-reading-page.md),
[ADR-0045](0045-system-size.md) and the switch in [ADR-0062](0062-context-mixing-prototype.md). Not
timed on a phone with the present page.

## Context

The page reached the 90% of its budget that ADR-0062 set for the switch, and had less than 1 KB left.

## Decision

- **The game's payload is three parts:** the unpacker, deflated, then the script and the Wasm as two
  context-mixing streams. The browser still inflates the first with `DecompressionStream`. The unpacker
  does the rest and starts the script.
- **Eight models,** as ADR-0062 chose. `MODELS` in `tools/cm/pack.mjs` sets it.
- **The core, walkable and minimal pages keep deflate.** Their budgets come from their first sizes, and
  the smallest could not pay for the unpacker.
- **Tools and tests read the page through its own unpacker** (`tools/cm/read.js`), so they fail if
  it does not work.
- **Bytes belong to systems by estimated bits.** The report shares each stream out by what the model
  charges for each byte.

## Consequences

- The page shrinks by a sixth.
- It starts later. The unpacker's time follows the unpacked size, which has nearly doubled since
  ADR-0062 measured 413 ms on a phone. Fewer models are faster and pack less well.
- Unpacking blocks the main thread while the page says "loading".
- Saved settings fit one build. They stay correct as content changes but pack a little less well, so
  tune them before a release ([how](../../tools/cm/README.md)).
- The recipe search and the shader minifier still judge by deflate, as an estimate.
- An engine that rounds differently would unpack garbage. Only arithmetic that IEEE 754 fixes is used.
  Safari and Firefox are untested.
