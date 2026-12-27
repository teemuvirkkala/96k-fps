# ADR-0118: Share fixtures through templates with whole-number parameters

**Status:** Accepted, 2026-12-27 (#393). It extends the fixtures of
[ADR-0079](0079-fixture-parts.md) and follows the inheritance of [ADR-0080](0080-theme-inheritance.md).
[assets/maps/README.md](../../assets/maps/README.md#fixture-templates) documents the format.

## Decision

- **A template is a file of its own kind** in `assets/maps/fixture-templates`, which the catalog lists. A
  variant stays a file in `fixtures` with its own ID, so themes place it as before.
- **A parameter is a value, not an expression.** `{"param":"z"}` stands for one whole number that the
  variant gives. Nothing is calculated, so a recipe stays data that a tool can read and change.
- **What a template uses is what it takes.** It lists no parameters and has no defaults. A missing
  argument and one that nothing uses are both errors.
- **`extends` works as in rooms:** the nearest value of each field wins, as a unit.
- **The host expands a variant into an ordinary fixture** and gives it to the checks that fixtures already
  have. Nothing after that knows about templates.

## Consequences

- The map records and the page do not change, and Wasm, JavaScript and GLSL have nothing new.
- A mistake names the argument, or the variant and the template's field.
- A template that no fixture uses is only checked for its parameters, since its numbers are not known.
- The format has two descriptions of a box, with and without parameters. One function makes both.
