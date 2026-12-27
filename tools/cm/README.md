# Context-mixing packer

Packs the game's page about a sixth smaller than deflate, for a longer start: the page unpacks itself
in JavaScript. [ADR-0117](../../docs/adr/0117-ship-the-packer.md) has the decision and
[ADR-0062](../../docs/adr/0062-context-mixing-prototype.md) the design. `npm run build` uses it for the
game. The core, walkable and minimal pages use deflate.

| File | Holds |
|---|---|
| `unpack.js` | The model and the unpacker. The page ships it and the packer runs the same model |
| `boot.js` | Unpacks the page's two streams side by side, in a worker each, and counts on the loading screen |
| `pack.mjs` | The packer, the game's boot script, and `readPage`, which takes a built page apart |
| `read.js` | How Node and the phone's frame test run a page's own unpacker |
| `settings.json` | The settings of each number of models. `MODELS` in `pack.mjs` says which the page uses |
| `bench-page.mjs` | The speed test for phones |

## Compare and time it

```sh
npm run build
npm run bench:cm-pack
```

This prints the sizes and writes `dist/cm/`: the game packed with 4, 8 and 12 models, and
`bench.html`, which times the unpackers and deflate. Open that on a phone over HTTP(S). Aim for under
500 ms. If a phone needs longer, set `MODELS` to 4: it takes about half the time and packs less well.

## Tune it

The settings in `settings.json` are fitted to one build of the page. They always unpack
correctly, but pack less well as the content changes. Before a release, or when bytes run short:

1. Build the page you want to fit: `npm run build`.
2. Run `npm run bench:cm-pack -- --tune 40`. It searches for 40 seconds per stream, one per
   CPU core at a time, starting from the saved settings, and prints each before and after.
3. Repeat until a run gains only a few bytes. Each run tries different random changes.
4. Run `npm run build` again, then `node --test test/cm-pack.test.mjs`, and commit `settings.json`.

Each stream has `[masks, rate, limit, offset, weight]`:

| Setting | Meaning |
|---|---|
| `masks` | One per model: which previous bytes it looks at. Bit 0 is the last byte, bit 1 the one before, up to 8 back. 0 looks at none. |
| `rate` | How fast the mix of models learns. |
| `limit` | How many times a prediction is seen before its learning speed stops falling. Low adapts fast. |
| `offset` | How far the first bits seen move a prediction. Nearer 1 moves it further. |
| `weight` | Each model's starting share. |

More models pack better and load slower. To try another count, add an entry such as `"6"` to
`settings.json` with that many masks per stream, then tune.
