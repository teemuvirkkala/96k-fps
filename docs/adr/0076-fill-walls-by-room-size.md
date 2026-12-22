# ADR-0076 — Fill walls and ceilings by the room's size

Accepted (issue #219). Extends the themes of [ADR-0047](0047-decoration-themes.md).

## Decision

A theme operation, `fill`, places copies of one light or prefab along the side
walls, the end walls, all walls or the ceiling. The host works out how many fit
and how long they are. [assets/maps/README.md](../../assets/maps/README.md#filling-walls-and-ceilings)
documents the fields.

- `every` spaces copies evenly, `between` fills the gaps an earlier fill left,
  and with neither one copy covers each stretch free of doorways.
- A fixture box may use `"span"` for a size, so a rib reaches any ceiling, a beam
  crosses any room and a strip fills any gap.
- `fill` only decides positions and lengths. Each copy then passes the same checks
  as any other detail. The page still gets plain records and no new code.

Defaults:

- `sides` run into the corner. `ends` stop short of it by the depth of the item.
- A doorway takes its opening's width out of a stretch if the item overlaps the
  opening's height. This also holds for a doorway in the next wall, whose 100 cm
  of clear space can reach an item that stands off its own wall. Such an item
  stops at that space instead of failing the build.
- A corridor's run leaves out the 100 cm kept clear at each end. A corridor has no
  end walls, so `ends` alone is an error there.
- A stretch under 20 cm stays empty.
- `"skip":"blocked"` drops only copies that hit a doorway, an object or an earlier
  detail, or are longer than their stretch. A copy that leaves the room or stands
  in the walking space is still an error, because the theme itself is wrong.
- The listing reports everything left out, with the reason.

## Measurements

The theme of #219 (ribs and beams every 400 cm, strips between the ribs) on every
room and corridor of the terminal, in a throwaway copy:

| Host | Details | Vertices |
|---|---|---|
| Cargo hall, 10 × 12 m | 21 | 972 |
| Vault, 8 × 7 m | 15 | 684 |
| Fork, join, 6 × 6 m | 15 | 684 |
| Upper bends, 6 × 6 m | 14 | 648 |
| Node, 4 × 6 m | 9 | 324 |
| Store, 4 × 4 m | 7 | 288 |
| Corridor, 6 m | 7 | 324 |
| Corridor, 3 m | 3 | 180 |

That is 5,940 vertices in all.

## Consequences

- No shipped map uses `fill` yet (#221), so every compiled map is byte for byte the
  same and the page changes only in its version number.
- Ribs are solid, two boxes each. Dressing the whole terminal like this needs 222
  solids with the rest of the level, and the runtime has 192. #221 must raise the
  limit or make some ribs trim.
- All four ribs of the node are skipped. It is 4 m wide with 3 m doorways, so a
  56 cm deep rib reaches the space kept clear in front of them. Its beams stay.
- `wall-strip` uses the `lamp` material until #218 adds `strip`. Pipes, and `"span"`
  for their length, come with #218 too.
