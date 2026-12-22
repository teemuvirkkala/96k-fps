# ADR-0051: Separate weapon finishes with metallic-roughness shading

## Status

Accepted. Its fixed key light and constant ambient are superseded by
[ADR-0060](0060-room-lit-weapon.md). The values now live in
[finishes.json](../../assets/weapons/finishes.json)
([ADR-0066](0066-weapon-data-on-the-host.md)).

## Context

The weapon's separate RGBA8 overlay used one diffuse tint, three specular
strengths and the analytic reflections from ADR-0049. Those controls made dark
polymer and rubber resemble metal. The room's PBR shader cannot shade this
separate mesh.

## Decision

`gun.vert` removes the animation tens digit before passing recipe material IDs
to `gun.frag`. IDs 0 and 2 use anodized gunmetal (metallic 0.90, perceptual
roughness 0.28); 1 uses steel (1, 0.20); 3 uses rubber (0, 0.78); 4 uses copper
(1, 0.24); and 5 uses polymer (0, 0.58). IDs 6 and 7 remain emissive, and 8
remains optical glass with roughness 0.06.

Decode the existing display palette before lighting. Use dielectric F0 0.04,
Schlick Fresnel, GGX with squared roughness and guarded Smith visibility.
Diffuse is reduced by both Fresnel and metalness. The room-fixed analytic
reflections broaden and dim with roughness. The single direct GGX lobe replaces
the extra stylized copper and teal highlights. Compress bright values and
encode the linear result for the overlay's display canvas. Keep roughness
constant within each finish and leave procedural surface noise disabled.

## Consequences

The weapon gets distinct satin metal, steel, copper, polymer and rubber without
changing mesh recipes, gameplay or room lighting. The environment is still an
analytic approximation, not a local probe. The separate overlay has no HDR
target, so its highlights are compressed before conversion to display colour.
`npm run shot:materials` renders fixed material and normal sweeps in a float
WebGL2 target, including grazing angles, and records the output in
`dist/shots/material-sweep.json`.
