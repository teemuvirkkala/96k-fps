# ADR-0053: Smooth weapon normals by role and chamfer tube rims

## Status

Accepted

## Context

[src/wrc1.rs](../../src/applications/game/weapon_rows.rs) gave each weapon triangle its own face
normal. Tubes, the launcher barrel and cables showed facet bands, and the
narrow chamfers that plates, blocks and bevels already emit lit as flat strips
with a hard line on each side. Tubes had no chamfer at all. The shared mesh
holds 97,752 of its 100,000 vertices, so a second support ring on every
chamfer was out of reach (#181).

## Decision

Each primitive tags its vertices in the normal slots while it emits them: its
id, the ring point and a role. Walls of plates and blocks, and all caps, are
hard. Tube and cable walls are smooth. The cap chamfers are chamfers, and so
are the cut corners of a `bevel` profile.

After the warps, and before any collapse, Rust replaces the tags with
angle-weighted unit normals, primitive by primitive. Each triangle is weighted
by its corner angle, so a ring point gets the same share from both quads beside
it. A hard vertex averages only coplanar faces (cosine above 0.999), so faces
and caps stay flat. A smooth vertex averages smooth faces within 42 degrees,
clear of the 40 and 45 degree steps of 9- and 8-segment rings. A chamfer vertex
takes the non-chamfer faces within 63 degrees: the wall at one edge and the cap
at the other. The highlight then rolls across the chamfer from the wall to the
cap. Faces wound against their neighbours count with their sign reversed. A
vertex with no usable face gets +Y. The arc cosine is the Abramowitz and Stegun
polynomial, so generation stays import-free and deterministic.

A tube may carry a rim chamfer as its eighth argument. WRC1 sets the high bit
of the segment count and follows it with the chamfer width, so existing streams
decode unchanged. The optic's two bells, the brake and the launcher barrel use
it, adding 1,056 vertices (98,808 in all).

## Consequences

Flat housings keep a flat centre with a narrow edge highlight. Tubes, cables and
rims read as round, without new vertices except on the four rims. Vertex counts
and order still match across modes, so morphs and collapsed parts are
unchanged. Generation in Node takes 2.2, 4.1 and 2.4 ms for the three slots,
against 2.2, 3.9 and 2.3 ms before. The page grows by 1,204 packed bytes.

The JS reference mesh in `bench/weapon-mesh/reference.mjs` applies the same
rules in double precision. Where a face lies within 2e-4 of a threshold, single
and double precision can decide differently, so the test skips those normals:
83 of 98,808 in the Longrail, none in the other modes.

Recessed panel lines and new fasteners are not added: the remaining 1,192
vertices leave room for very little geometry.
