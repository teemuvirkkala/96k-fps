# ADR-0113: Describe each recipe format from its compiler's tables

**Status:** Accepted, 2026-12-26 (#364). Amends [ADR-0084](0084-recipe-previews-over-mcp.md).

## Context

An agent with only the recipe server could try a recipe, but not find one or learn its fields. The
READMEs say them in prose, which nothing compares with the compilers.

## Decision

- **The code that checks a kind describes it**, from the same constants and tables: JSON Schema for
  the fields, rules in words for what a schema cannot say, and a small example of every operation.
- **Every kind has one format of description**, whether Rust or Node checks it. Words are made from it.
- **Host Rust keeps its descriptions as files** in `recipes/schemas/`, so a server reads them
  without Cargo. A test fails if they are out of date.
- **The compiler still decides.** A schema never checks a recipe before it. References, budgets and
  order stay in the compiler, and Node repeats no rule of Rust.
- **Three tools serve them**: `list_recipes`, `get_recipe` and `describe_recipe`. They need no build.
  An entry point gives them the kinds it wants, so a server of materials shows only materials.
- **A path names a recipe**, never a file: the tools find it in the list of files under `assets/` and
  follow no symbolic link.

## Consequences

- A new field or limit is written once. Tests run every example through the real compiler, make each
  value wrong and compare the answers, and check every file in `assets/` against its schema.
- Replies carry data as well as text, for clients that read `structuredContent`.
- Music has no description yet.
- The page does not change.
