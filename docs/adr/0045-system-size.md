# ADR-0045 Estimate packed bytes by system

Accepted.

The [rough budget](../spec/concept.md#rough-budget) groups code and data by
purpose. Compressing each part separately loses the shared dictionary.

## Decision

Run `npm run system-size` or read the report from `npm test` in
`target/system-size.json`. Keep the report outside the published page.
The ordinary build still measures the exact page without doing this analysis.

- Count the HTML prefix directly. Attribute the three length bytes to JS glue.
- Map bundled JS to modules with esbuild. Split the main loop at source
  statements and identify inlined GLSL by matching the compiled shader strings.
- Match Wasm bodies by index to a second optimized build with names. Require
  identical code sections and identical mapped and production JS bytes.
  Count static data including constants as content. Count shared Rust helpers
  under engine core and module headers and exports under the loader.
- Feed the actual payload to the inflater one byte at a time. Charge each byte
  to the next output position before decoding it, or the final position for
  trailing bits. Check the decoded bytes and reconcile the rows to the page.

## Consequences

The split depends on dictionary matches, block headers, compiler inlining and
source layout. World construction includes some level content. Initialization
includes material work and lighting. Use `npm run compare-size` on two builds
to measure actual savings. Keep toolchains fixed for comparisons.

Update the module table, main-loop boundaries and Rust name rules in
`tools/system-size.mjs` as responsibilities move. New JS modules require a
classification. Unrecognized Rust functions count as shared engine code.
The tests compare the budget ranges with the spec in table order.
