# ADR-0056: Recess the scope glass in bored rims and shade it as coated glass

## Status

Accepted

## Context

The Longrail's ocular faces the player in the aim view. It was a flat disk
behind a solid rubber ring, and `gun.frag` shaded material 8 as a blue colour
plus the environment, plus 1.0 whenever the lamp was on. The disk read as
flat blue paint and turned white with the lamp. The objective's disk shared a
plane with the cap of its ring, so the two could fight in depth (#182).

Tubes were solid prisms, so no primitive could hold the glass below its rim.

## Decision

A tube row may carry a bore radius as its tenth field, after the rim chamfer:
`["tube", material, x, y, z, radius, length, axis, segments, rim, bore]`. WRC1
sets bit 2 of the axis byte and follows the chamfer with the bore, so existing
streams decode unchanged. The bore must be positive and smaller than the
radius less the chamfer; Node and Rust both reject other values. A bored tube
bridges each cap ring to the bore ring with a flat annulus and lines the bore
with a smooth wall, `18 n` vertices in place of the two cap fans.

The optic's rubber eyecup and objective ring are bored and chamfered. Each
glass is a 16-sided disk sunk 0.045 and 0.03 units (4.5 and 3 mm) below the
rim face, with its edge hidden inside the rim wall. The glass keeps the scope
axis, and mounts and the 2D scoped view are unchanged. The optic's origin, the
ocular glass in [ADR-0033](0033-compiled-weapons.md), is now the ocular end of
the tube; the eyecup reaches 0.075 units past it towards the eye. The Longrail grows by
984 vertices, to 99,792 of 100,000.

The build reads the glass rows of the resolved modes, requires one shared axis
along X, and replaces `GLASS_AXIS` in `gun.frag` with it. Material 8 is a
dielectric: F0 0.04, metallic 0, roughness 0.06. Its colour is a dark interior
that lightens towards the rim with the lens-local radius, plus the same
environment reflection and Schlick term as the other finishes, tinted by a
blue-violet coating. The sun's GGX term is left out: the disk is flat, so its
peak would light the whole disk at once. With the lamp on, the glass gets a
small lift and a soft off-centre glint. Alpha still carries depth.

## Consequences

The ocular reads as glass in a housing: dark when seen face-on, brighter at
grazing angles, and never a white disk. `npm run shot:materials` checks that
the centre is darker than the rim, that grazing view is brighter, that the lamp
shows and that no glass sample nears white.

Only 208 vertices remain in the shared mesh. Further geometry on any mode needs
vertices reclaimed elsewhere first. The page grows by 342 packed bytes.
