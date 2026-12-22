# ADR-0068: Bake the contact map only where footprints change

**Status:** Accepted (#229). Amends [ADR-0010](0010-contact-map.md), which baked the whole map
on every rebuild. Not measured on a real phone.

## Context

Every world change rebuilt the contact map: 131,072 texels against every footprint. Destroying
a crate took about 52 ms in Node on x86, nearly all of it this bake, and the game stuttered.
That crate changes 988 texels. Lamps, the bay door, the later rooms' cargo and the speed boost
have no footprint in the map, so their bake produced the same bytes. JS uploaded all 512 KiB
each time.

## Decision

- **Compare footprints as a set.** `rebuild` keeps the previous list and looks for footprints
  that are in only one of the two. Their order does not matter.
- **Bake one rectangle** around those footprints, grown by 0.32 m. Stored distances saturate
  there, so no texel outside it can change. A rectangle beside the map is empty.
- **A new game bakes the whole map.** `init` clears the list, and an empty list means there is
  nothing to compare with.
- **`CONTACT_CHANGED` (8) in `WORLD_CHANGES`** tells JS to upload the map. JS uploads the whole
  texture, and only then.

## Consequences

- Destroying that crate takes about 1.2 ms, measured the same way, and gives the same bytes.
  Breaking a lamp or the bay door, or collecting the boost, bakes and uploads nothing.
- Two changes far apart in one rebuild bake everything between them. No action does that today.
- A moving object with a footprint would bake and upload on every frame it moves. It still needs
  contact of its own, as ADR-0010 says.
- The page grows by 350 bytes.
