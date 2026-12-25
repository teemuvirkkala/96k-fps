# ADR-0103: Draw trees as models nearby and as pictures from afar

**Status:** Accepted, 2026-12-24. Not timed on a phone.

## Context

The first island drew every plant as the same pieces at any distance and shaded each pixel with
noise. Looking at the mountain drew most vertices in the game. A real forest canopy needs far more
trees, and each of them must look better.

## Decision

- **A tree is its model close by and a flat picture further off.** The page takes the pictures of
  every model from four heights while the island loads. Tone, light and haze are applied when drawn.
- **Limbs are rods on springs.** Rust solves how they hang and stores how far and how fast a wind
  moves each point ([recipes](../../assets/plants/README.md)). The vertex shader only applies a wind.
- **The GPU paints the textures** of leaves, bark and ground once, at load. They are cosmetic, so
  their bits may differ between GPUs, unlike everything Rust generates
  ([ADR-0004](0004-deterministic-generation.md)).
- **The sun's shadow map stays until the player has walked 7 m.** The next one is drawn in slices.
- **The ground is patches** whose cells grow with distance.

## Consequences

- The cost of a frame no longer grows with the number of trees far off but with the pixels they
  cover. Pixels cost more than before, vertices less.
- Another species is an entry in a recipe. Its picture needs a column of the atlas, which has eight.
- A storm can bend all plants by changing the wind, without a simulation. Breaking a limb would
  need one, for the trees nearby.
- Trees change from model to picture at 1.6 times their height, with a short overlap in which both are drawn.
