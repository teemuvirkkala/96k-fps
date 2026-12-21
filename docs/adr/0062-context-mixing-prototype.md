# ADR-0062: Keep deflate while a context-mixing unpacker is timed on phones

**Status:** Accepted for the development prototype and its tools. Shipping it in the page is a
proposal that needs phone timings and an ADR amending [ADR-0003](0003-self-reading-page.md).

## Context

The page's payload is one deflate stream. ADR-0003 expected a context-mixing packer to replace
it once the payload could pay for a custom unpacker. The packer only ever handles this page, so
its settings may be fitted to the page's own bytes.

## Decision

1. **The page is unchanged.** `npm run bench:cm-pack` reads `dist/index.html` and writes to
   `dist/cm/`. A test checks that the page does not contain the prototype.
2. **One model, two users.** `tools/cm/unpack.js` predicts each bit from several contexts, each a
   mask of the previous eight bytes, and mixes them with learned weights. The packer runs the
   same function with the known bits, so the two cannot drift apart. The JS with its shaders
   and the wasm are separate streams with their own settings.
3. **Exact arithmetic only.** Predictions use `+ - * /`, `Math.imul`, `Math.floor` and typed
   array stores, which every engine rounds alike. `Math.exp` and `Math.log` may differ between
   engines, and one different bit would corrupt everything after it. A test enforces this.
4. **Settings are saved, not searched in the build.** `tools/cm/settings.json` holds them.
   `npm run bench:cm-pack -- --tune 40` improves them by hill climbing. Stale settings still
   unpack exactly but pack less well.

## Results

Version 0.35.0-alpha. "Unpack" is the median of five fresh workers in headless Chromium with
Pixel 7 emulation on a cloud x86 machine, which is not phone speed.

| Page | HTML + unpacker | JS | Wasm | Page bytes | Change | Unpack |
|---|---:|---:|---:|---:|---:|---:|
| Deflate (current) | 764 | – | – | 53,738 | – | 2 ms |
| 4 models | 1,389 | 20,870 | 23,846 | 46,105 | −7,633 | 151 ms |
| 8 models | 1,403 | 19,687 | 22,898 | 43,988 | −9,750 | 252 ms |
| 12 models | 1,414 | 19,348 | 22,697 | 43,459 | −10,279 | 382 ms |

All three packed games boot in Chromium. The tables take 1.25 MiB per model for each stream.

## Consequences

- Eight models look like the best trade: twelve save 529 bytes more and take half as long again.
- `dist/cm/bench.html` times the unpackers on a phone. Engines other than V8 are untested.
- Unpacking would block the main thread at load unless it moves to a worker.
- `tools/system-size.mjs` attributes deflate bytes and would need a new method.
- Models that know wasm instruction layout or recipe fields are untested and could save more.
