# ADR-0111: Put what a page can leave out in optional modules

**Status:** Accepted, 2026-12-26 (#361). Amends [ADR-0109](0109-core-boundary.md).

## Context

ADR-0109 splits the core from the game. But the core also held sound, which the core page never
makes, and every build compiled the game's cues and weapons first. A page should carry, and need,
only what it uses.

## Decision

There are three layers:

- **The core**, `src/core/`, names neither modules nor applications.
- **Optional modules**, each a folder in `src/modules/`, use the core and the modules they say they
  need, without cycles. They never name an application or its assets. A module can hold Rust, JS, GLSL and
  the host code that compiles its content.
- **Applications**, the game and the core page, choose modules and bring the content, the entry points
  and the rules.

An application chooses with a `mod` line in its crate root, an `import` in its JS and its own step in the
build. There is no registry, no switch in the core and no package for each module.

Audio is the first module: the synth, the playback and the compiler of cues. Which cues there are, when
they play and which gives way stays the game's, and so does the music.

`build.rs` and `tools/build.mjs` choose their inputs before they run a generator. For the core page they
read no weapon and no cue.

## Consequences

- A module costs a page nothing until the page names it. A test builds the core page without the module's
  files and compares the bytes.
- Shared values in `src/layout.rs` have a section for each owner.
- Other parts of the core become modules when a page can leave them out, not before.
