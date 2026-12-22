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
part. The parts are diagnostic and do not add up to the page: JavaScript and Wasm compress
together. A saved `index.html` also works as the baseline and gives only the final change. A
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
  ([ADR-0045](adr/0045-system-size.md)).
- `npm run asset-size` measures an asset, its variant and another placement
  ([ADR-0025](adr/0025-asset-size.md)).
