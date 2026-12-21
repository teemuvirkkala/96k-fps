# ADR-0062: Keep deflate until 90% of the budget, then switch to a context-mixing unpacker

**Status:** Accepted for the development prototype and its tools. Shipping it in the page is a
proposal for when the page reaches 90% of its budget. It needs timings on an iPhone and a slower
Android phone, and an ADR amending [ADR-0003](0003-self-reading-page.md).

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
5. **The build says when to switch.** From 90% of the budget (88,474 bytes) it prints a warning,
   shown as an annotation in GitHub Actions, that points to
   [tools/cm/README.md](../../tools/cm/README.md). That guide covers tuning and the switch. The
   warning does not fail the build. Until then, 0.4 s more loading buys space nobody needs.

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

On an Android 14 phone (model KB2003) in the Claude app's Chrome 159 WebView, 2026-12-21, five
runs each. Every run unpacked the exact bytes.

| Page | Median | Runs |
|---|---:|---|
| Deflate (current) | 3 ms | 3, 7, 3, 2, 4 |
| 4 models | 223 ms | 224, 226, 219, 223, 216 |
| 8 models | 413 ms | 409, 409, 416, 422, 413 |
| 12 models | 732 ms | 710, 724, 738, 732, 758 |

## Consequences

- Eight models are the choice for the switch: on the phone, twelve save 529 bytes more for
  another 319 ms, and four give up 2,117 bytes to save 190 ms.
- `dist/cm/bench.html` times the unpackers on a phone. Engines other than V8, such as Safari's,
  are untested.
- No dependency or third-party code is added, so the repository's licences do not change.
- Unpacking would block the main thread at load unless it moves to a worker.
- `tools/system-size.mjs` attributes deflate bytes and would need a new method.
- Models that know wasm instruction layout or recipe fields are untested and could save more.
