# ADR-0078 — Let themes extend a base and name their colours

Accepted (issue #220). Extends the themes of [ADR-0047](0047-decoration-themes.md).

## Decision

A theme takes three optional fields, worked out on the host when the catalog loads.
[assets/maps/README.md](../../assets/maps/README.md#extending-a-theme) documents them.

- **`extends`** starts from another theme's items and adds this theme's own after them.
- **`name`** on an item lets an extending theme replace it in place, or remove it with
  `"op":"none"`.
- **`key` and `accent`** are two colours. A light or a light fixture can say
  `"rgb":"key"`. The nearest definition along `extends` wins, for inherited items too.

Defaults:

- Only items at the top of a theme have names, and a theme uses each name once.
- Every listed theme must work on its own, so a base has to define the colours it uses.
- A theme that extends another may leave out `items`, to change only its colours.
- The limits of 16 items and 48 details apply after inheritance.
- Each mistake is reported once, in the file that makes it. An inherited item that does
  not fit names the base's file and the host it was placed in.

## Consequences

- Names and inheritance end at load. Placement, checks and records stay as they were,
  so existing maps compile to the same records.
- `npm run maps` prints the chain, such as `theme=echo-service<echo-base`.
