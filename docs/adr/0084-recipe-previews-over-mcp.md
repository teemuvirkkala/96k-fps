# ADR-0084 — Let Claude preview recipes through a local MCP server

Accepted (issue #93, unsaved maps in #262, pictures of maps in #263). Replaces the visual node editor that #93 first asked
for. Builds on the preview API of #143.

## Context

Materials are byte programs and weapons are JSON, so a change could only be judged by building the
game and looking for the surface. The preview API ran the generators on any recipe, but returned
raw texels and vertices, and reported a mistake as a status number.

## Decision

- **A server over stdio**, `tools/mcp.mjs`, which the committed `.mcp.json` starts. It has five
  tools: `list_operators`, `preview_material`, `preview_weapon`, `preview_map` and `check_maps`.
- **No npm packages.** A fresh cloud container has no `node_modules` when the server starts, and
  the part of the protocol it needs is small.
- **Read-only.** No tool changes a source file. Claude edits recipes with its file tools, so every
  change is a diff. Build output goes to `target/`.
- **One Worker per call.** Node keeps every module and JSON import it has loaded. A new Worker
  reads them again, so an edited recipe counts at once. The server answers during a build,
  and a build's output cannot reach stdout, which carries the protocol.
- **The Wasm is built on the first preview** and kept in `target/preview/` under a hash of the Rust
  sources. An edited recipe needs no build, and a broken map does not stop a material preview.
- **One `cargo` runs alone first.** In a fresh container it makes rustup download the toolchain, and
  first calls made in parallel broke each other's download.
- **Rust checks the program, Node explains it.** `src/preview.rs` returns the instruction and
  operand it refused. `tools/operators.mjs` has the names and limits for the message. A test tries
  the values at and just past every limit, so the two cannot drift apart.
- **Pictures come from a small renderer in Node**, `tools/picture.mjs`, with one fixed light. They
  show shape, colour and relief. `npm run shot` remains the check of the real shading.
- **Unsaved maps compile from a copy** (#262). `check_maps` writes the given documents over a copy
  of `assets/maps` in `target/` and names it to `build.rs` in `MAPS_DIR`. The same compiler checks
  it, and errors still say `assets/maps/`. The copy is removed afterwards.
- **Such a run has its own target folder**, `target/map-draft`, and skips the map cache, so no
  other build can pick up a tried map. The listings go into the copy, so calls made in parallel
  read their own.
- **The limits come from Rust**, in a `Limits` line after each listing's `Budget`. Node only picks
  records out of the listing. A reply stays under 10 KB: the longest section is cut and says so.
- **Maps are drawn from the compiler's records** (#263). `preview_map` reads them from the listing
  and passes them to the preview Wasm as data, so an edited map needs no Wasm build. The page's own
  code expands them, and a test finds every triangle in the page's mesh.
- **The picture shows shape and placement**: a flat colour per material and one fixed light. From
  above, faces seen from behind are left out, and the ceilings with them. Node adds the tops of the
  walls, which the mesh lacks, lines at steps, and the names.
- **`inside` looks from the edge of the floor**, not from its centre as #263 proposed. From the
  centre, half the room is behind the eye: the service bay's east crate would not show.
- **Pictures and programs are modules of their own**, so a command or #213 can use them.

Two things go beyond the issue. `preview_material` without a program shows the one the game ships
and lists its instructions, because an author starts from those and the source has them as macros.
A program without `NORMAL` is drawn flat, where it used to keep the slopes of the preview before it.

## Consequences

- The page is byte for byte the same.
- A new operator needs a row in `tools/operators.mjs`: a test fails without it.
- The first unsaved map compiles the build script once more, for its own target folder.
- Weapon pictures leave out what `gun.frag` adds: carvings, the display's image and wear.
- Map pictures leave out the slabs of doors and the lift, pickups and enemies, which are not in the
  records. Node repeats two small rules of the host: the box of a crate and where the player
  starts. The tests compare both with the page.
- More equipped weapons than `assets/weapons/catalog.json` has cannot be tried without editing that
  file, since the generator is compiled for its number of slots.
