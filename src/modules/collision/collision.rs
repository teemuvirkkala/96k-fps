//! What stops and carries a body: boxes, floors and slopes, and what a mover may ask about
//! them. Nothing here moves by itself, and the page brings the lists. Z is up, in metres: X
//! and Y are horizontal and a position is that of the feet.
use super::math::{mn, mx, sat, Vec3};

include!("limits.rs");

/// A box that blocks the body and supports it on its top:
/// low corner then high corner, `[x0, y0, z0, x1, y1, z1]`.
pub(super) type Solid = [f32; 6];
/// A walkable surface without thickness over the footprint `[x0, y0, x1, y1]`.
/// Its height runs linearly from `z_lo` at the low edge of `axis` (0 for X,
/// 1 for Y) to `z_hi` at the high edge, and stays level beyond them:
/// `[x0, y0, x1, y1, z_lo, z_hi, axis]`. A floor has equal heights, a ramp or
/// smoothed stairs do not. Each surface must have positive extent.
pub(super) type Support = [f32; 7];

/// A Y-up render box, as passed to `cuboid`, to a gameplay solid (`to_render` the other way).
pub(super) fn solid(x: f32, y: f32, z: f32, X: f32, Y: f32, Z: f32) -> Solid {
    [x, -Z, y, X, -z, Y]
}

/// The walkable surface over `lo..hi` in gameplay centimetres, `z[0]` high at the low edge
/// of `axis` and `z[1]` at the high edge.
pub(super) fn support(lo: [i32; 2], hi: [i32; 2], z: [i32; 2], axis: usize) -> Support {
    let m = |cm: i32| cm as f32 / 100.;
    [m(lo[0]), m(lo[1]), m(hi[0]), m(hi[1]), m(z[0]), m(z[1]), axis as f32]
}

fn overlaps(p: &[f32; 3], x0: f32, y0: f32, x1: f32, y1: f32) -> bool {
    const R: f32 = PLAYER_RADIUS;
    p[0] > x0 - R && p[0] < x1 + R && p[1] > y0 - R && p[1] < y1 + R
}

/// Over the footprint at `p`: the highest support at or below `reach`, and the
/// lowest underside above it. Surfaces above `reach` count as ceilings, so a
/// bridge overhead is never chosen as support.
pub(super) fn probe(solids: &[Solid], supports: &[Support], p: [f32; 3], reach: f32) -> (f32, f32) {
    let (mut floor, mut ceiling) = (-1e9, 1e9);
    for s in solids {
        if overlaps(&p, s[0], s[1], s[3], s[4]) {
            if s[5] <= reach {
                floor = mx(floor, s[5]);
            } else {
                ceiling = mn(ceiling, s[2]);
            }
        }
    }
    for s in supports {
        if overlaps(&p, s[0], s[1], s[2], s[3]) {
            let a = s[6] as usize;
            let h = |t: f32| s[4] + (s[5] - s[4]) * sat((t - s[a]) / (s[a + 2] - s[a]));
            let centre = h(p[a]);
            if centre <= reach {
                floor = mx(floor, centre);
            } else {
                ceiling = mn(ceiling, mn(h(p[a] - PLAYER_RADIUS), h(p[a] + PLAYER_RADIUS)));
            }
        }
    }
    (floor, ceiling)
}

/// Move the feet at `p` by `d` along one `axis` (0 for X, 1 for Y), up to the solids at the
/// body's height. The body stays where it was if it would not fit at the new support. One
/// call for each axis slides along a wall.
pub(super) fn slide(solids: &[Solid], supports: &[Support], p: &mut Vec3, axis: usize, d: f32) {
    const R: f32 = PLAYER_RADIUS;
    let (old, z) = (p[axis], p[2]);
    p[axis] = old + d;
    for s in solids {
        if overlaps(p, s[0], s[1], s[3], s[4]) && s[5] > z + STEP_HEIGHT && s[2] < z + BODY_HEIGHT {
            p[axis] = if d > 0. { s[axis] - R } else { s[axis + 3] + R };
        }
    }
    let (floor, ceiling) = probe(solids, supports, *p, z + STEP_HEIGHT);
    if ceiling < mx(floor, z) + BODY_HEIGHT {
        p[axis] = old;
    }
}

/// Whether solids and supports leave the line from `a` to `b` (gameplay
/// metres) free. Trim, such as pipes and handrails, never blocks it, and
/// neither does a surface that an end only touches.
pub(super) fn clear(solids: &[Solid], supports: &[Support], a: Vec3, b: Vec3) -> bool {
    let d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    // The part of the line, from 0 at `a` to 1 at `b`, inside a box on its
    // first `n` axes. Empty unless the first value is below the second.
    let span = |s: &[f32], n: usize| {
        let (mut from, mut to) = (0f32, 1f32);
        for k in 0..n {
            let (lo, hi) = (s[k] - a[k], s[k + n] - a[k]);
            if d[k] != 0. {
                from = mx(from, mn(lo / d[k], hi / d[k]));
                to = mn(to, mx(lo / d[k], hi / d[k]));
            } else if lo >= 0. || hi <= 0. {
                to = 0.;
            }
        }
        (from, to)
    };
    let blocked = |s: &Solid| {
        let (from, to) = span(s, 3);
        from < to
    };
    // A support is linear over its footprint, so the line crosses it
    // there when its ends lie on opposite sides.
    let crossed = |s: &Support| {
        let (from, to) = span(s, 2);
        let k = s[6] as usize;
        let above = |t: f32| a[2] + d[2] * t - s[4] - (s[5] - s[4]) * (a[k] + d[k] * t - s[k]) / (s[k + 2] - s[k]);
        from < to && above(from) * above(to) < 0.
    };
    !solids.iter().any(blocked) && !supports.iter().any(crossed)
}

#[cfg(test)]
#[path = "tests/collision.rs"]
mod tests;
