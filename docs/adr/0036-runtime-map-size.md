# ADR-0036 — Choose the material map size at run time

Accepted. Builds on [ADR-0014](0014-material-detail.md), which kept 512² maps.

## Decision

`init(size)` takes the map side: 1024, or anything else for 512 (1024 in the
`large-maps` diagnostics build). The material maps and the generator's
registers no longer live in the static state. `init` grows Wasm memory for
them once and a later `init` at the same size reuses it. If memory cannot grow,
`init` returns 0 and the page retries at 512.

The pause menu's **1024 textures** button stores the choice in
`localStorage.maps` and reloads, on phones and desktops alike. It is off by
default.

## Consequences

- 512² output is byte-identical (`GOLDEN` unchanged) and Wasm memory stays at
  about 36 MiB.
- At 1024², Wasm memory is about 129 MiB, the two texture arrays about 107 MiB on
  the GPU, and generation about four times as long (1.2 s to 4.4 s in Node on a
  desktop CPU; more on phones). Phones with little memory may not cope, hence
  the opt-in and the fallback.
- The generator loops index with a run-time side: about 380 bytes more packed Wasm.
