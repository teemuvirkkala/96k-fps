# ADR-0069: Skip groups of triangles a ray cannot hit, and test sight against collision

**Status:** Accepted (#233). Not measured on a real phone.

## Context

Every ray projected all 17,424 vertices of the level: one ray per bolt in flight and frame, up
to 32 at once, and one for a raised scope. A ray took about 0.25 ms in Node on x86. Enemies that
look for the player need many more checks, and do not need the drawn mesh.

## Decision

- **Bound every 64 triangles** in buffer order, low and high corner, in a fixed array
  (`Mesh::bound` in `src/ray.rs`). `rebuild` does this last. Neighbours in the buffer are mostly
  neighbours in space, so there is no tree and no sorting.
- **Skip a group by the ray's own clip rows.** A box that lies wholly on one side of the ray in
  clip x or y, or beyond either end of the segment, holds no hit. The usual ray-box test needs
  the ray's direction, but the frame's forward vector is only close to it: `sn` and `cs` are off
  by up to 0.1%, which is 6 cm at 60 m and more than the margin.
- **Grow bounds by 1 cm** against rounding, and by the lift's full height for the lift door's
  triangles, which move without a rebuild.
- **Shots keep hitting the drawn mesh**, trim included. Groups run in buffer order, so ties
  resolve as before.
- **Sight uses the collision instead.** `Collision::clear(a, b)` tests the line against solids
  and supports in gameplay coordinates. Trim, such as pipes and handrails, does not block it.

## Consequences

- 1,050 fixed rays from every room test 9.5% of the triangles. One ray takes about 0.02 ms,
  measured the same way.
- Tests compare thousands of rays with the loop over every triangle, for both distance and
  triangle.
- Code that changes triangles without `rebuild` must call `bound` again. The lift is the only
  exception.
- The railings of platforms and bridges are solid bars 1 m tall, unlike the handrails of
  stairs. Sight passes over them but not through them.
- `rebuild` puts the lift's solid back at rest until the next `frame` raises it. Check sight
  after `frame`, not between the two.
- Sight ends at a support's surface. Under a stair or ramp nothing blocks it, though treads are
  drawn there.
- The page grows by 374 bytes. `clear` adds none until something calls it.
