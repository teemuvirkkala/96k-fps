# ADR-0041 — Offer 256² maps and report startup time

Accepted. Extends [ADR-0036](0036-runtime-map-size.md). [ADR-0043](0043-progressive-maps.md) amends
it: every load starts at 256² and refines to the selected side in a worker.

## Decision

Let players select 256, 512 or 1024 in the pause menu on any device.
Keep 512 as the default. The page saves the side in `localStorage.maps`
and reloads. Read the old value 1 as 1024 and 0 as 512.
A blocked write restores the active choice and disables the selector.

Rust generates one resolution per load. If Wasm allocation fails, JS
retries the next smaller side and displays the side that succeeded.
The saved choice survives. Diagnostic captures still use the build default.
Changing map size leaves the detail tile, contact map and shadow resolution alone.

## Measurement

JS uses the browser performance clock. Ready runs from navigation through
input and renderer setup. Boot includes fetching and unpacking the page.
Generation includes the entire Wasm init call. Wait runs from setup to
the first unpaused frame and can include reading the menu or rotating the phone.
Draw ends after submission of the first frame, including initial shadows.
No GPU fence or readback is introduced. Drivers can defer shader or upload work.
Compare Ready across loads and report Draw separately.
