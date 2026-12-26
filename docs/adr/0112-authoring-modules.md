# ADR-0112: Choose the recipe server's tools by module

**Status:** Accepted, 2026-12-26 (#363). Amends [ADR-0084](0084-recipe-previews-over-mcp.md).

## Context

One file held the protocol and all tools, and one other all previews. So a second application on the
core could not offer the material tools without the game's weapons, maps and enemies.

## Decision

- **The server knows no tool.** `tools/mcp/server.mjs` has the protocol, the checks of arguments and
  the Workers. It imports only Node and the parts of a reply.
- **Tools come in modules**, plain objects by kind of recipe. Those in `tools/mcp/` serve any
  application on the core, so far materials and meshes. Those in `tools/mcp/game/` are the game's.
- **An entry point chooses** with static imports and `serve(import.meta.url, [materials, meshes])`.
  The game's stays `tools/mcp.mjs`. There is no search of folders and no registry.
- **A tool says what it needs**: whether it may start Cargo, and its part of the instructions, which
  the server writes from the chosen tools. Two tools of one name stop the server at the start.
- **A Worker starts the entry point again**, so every call reads fresh modules.
- **Dependencies point one way**: compilers and previews never import the server, and a reusable module
  never imports the game's, not even through a helper.

## Consequences

- The game's tools and their replies are the same as before, and so is the page.
- A server of materials alone lists the operators without Cargo or any recipe.
- A picture still needs this crate with its recipes, because `src/preview.rs` runs materials and meshes
  in the game's module, and the map compiler checks meshes. A preview module of the core alone can
  follow when a second application needs it.
- A test lists every file that the reusable modules import.
