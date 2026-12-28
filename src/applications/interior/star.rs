//! The glass on the table: a star of four points, each of another colour, with a ground foot. The green one
//! points at the window. It tints the light that passes through it, and bends the sun's onto the table.
//! interior.frag follows the eye's rays through the same planes.
use super::geometry::Triangles;
use super::charts::vertex;
use super::layout::*;
use super::light::{sunlit, sunward};
use super::math::*;
use super::scene::*;

/// Where the middle of its foot is.
const FOOT: Vec3 = [STAR_X, STAR_Y, TOP];
/// How much of red, green and blue a metre of each point takes away: green, blue, red and yellow, clockwise from the
/// window. The shader has the same.
const TINT: [Vec3; 4] = [[75., 9., 50.], [90., 38., 6.], [6., 95., 90.], [4., 16., 110.]];
/// How much slower light is in it.
const DENSE: f32 = 1.52;

// A point of the star is half a pyramid on a rim, in axes of its own: out along it, across it and up. Its sides are the
// two slopes, the rim below each, the foot, and the two upright planes that it shares with its neighbours. Each has the
// way it looks and how far out it is.
const OUT: f32 = 1. / STAR_LONG;
const ACROSS: f32 = (1. - STAR_WIDE / STAR_LONG) / STAR_WIDE;
const UP: f32 = 1. / STAR_HIGH;
const RIDGE: f32 = 1. + STAR_RIM * UP;
const SIDES: [(Vec3, f32); 7] = [
    ([OUT, ACROSS, UP], RIDGE),
    ([OUT, -ACROSS, UP], RIDGE),
    ([OUT, ACROSS, 0.], 1.),
    ([OUT, -ACROSS, 0.], 1.),
    ([0., 0., -1.], 0.),
    ([-1., 1., 0.], 0.),
    ([-1., -1., 0.], 0.),
];
const BOTTOM: usize = 4;
/// How high the middle stands.
const TALL: f32 = STAR_RIM + STAR_HIGH;

/// A direction of the room in the axes of point `k`, and back.
fn into(k: usize, [x, y, z]: Vec3) -> Vec3 {
    [[y, x, z], [x, y, z], [-y, x, z], [-x, y, z]][k]
}
fn back(k: usize, [o, a, z]: Vec3) -> Vec3 {
    [[a, o, z], [o, a, z], [a, -o, z], [-o, a, z]][k]
}

/// Where a line enters and leaves point `k`, and through which sides.
fn clip(k: usize, q: Vec3, d: Vec3) -> Option<[(f32, usize); 2]> {
    let (q, d) = (into(k, q), into(k, d));
    let (mut from, mut to) = ((-1e9, 0), (1e9, 0));
    for (side, (n, far)) in SIDES.into_iter().enumerate() {
        let (left, pace) = (far - dot(n, q), dot(n, d));
        if pace == 0. {
            if left < 0. {
                return None;
            }
            continue;
        }
        let t = left / pace;
        if pace < 0. && t > from.0 {
            from = (t, side);
        } else if pace > 0. && t < to.0 {
            to = (t, side);
        }
    }
    if from.0 < to.0 { Some([from, to]) } else { None }
}

/// Whether the ray may meet the star at all.
fn close(q: Vec3, d: Vec3) -> bool {
    let (mut from, mut to) = (0f32, 1e9f32);
    for (a, (lo, hi)) in [(-STAR_LONG, STAR_LONG), (-STAR_LONG, STAR_LONG), (0., TALL)].into_iter().enumerate() {
        let k = if d[a] == 0. { 1e9 } else { 1. / d[a] };
        let (s, t) = ((lo - q[a]) * k, (hi - q[a]) * k);
        from = mx(from, mn(s, t));
        to = mn(to, mx(s, t));
    }
    from < to
}

/// What is left of light after `far` metres of point `k`.
fn faded(k: usize, far: f32) -> Vec3 {
    TINT[k].map(|x| {
        let mut left = mx(1. - x * far / 32., 0.);
        for _ in 0..5 {
            left *= left;
        }
        left
    })
}

/// How much of the light along a ray gets through the star, as if it went straight on.
pub(super) fn stain(o: Vec3, d: Vec3, far: f32) -> Vec3 {
    let q = along(o, FOOT, -1.);
    let mut left = [1.; 3];
    if close(q, d) {
        for k in 0..4 {
            if let Some([(from, _), (to, _)]) = clip(k, q, d) {
                let long = mn(to, far) - mx(from, 0.);
                if long > 0. {
                    let part = faded(k, long);
                    left = [0, 1, 2].map(|i| left[i] * part[i]);
                }
            }
        }
    }
    left
}

/// Where a ray from outside meets the star first: how far, which point, and the way that its side looks.
fn meet(q: Vec3, d: Vec3) -> Option<(f32, usize, Vec3)> {
    let mut first = None;
    if close(q, d) {
        for k in 0..4 {
            if let Some([(t, side), _]) = clip(k, q, d) {
                if t > 1e-5 && side < BOTTOM && first.is_none_or(|(s, _, _)| t < s) {
                    first = Some((t, k, facing(k, side)));
                }
            }
        }
    }
    first
}
fn facing(k: usize, side: usize) -> Vec3 {
    unit(back(k, SIDES[side].0))
}

/// Light that meets a surface looking its way: where it goes on and how much of it, or None if all of it turns back.
/// `eta`: how much denser what it leaves is.
fn bend(d: Vec3, n: Vec3, eta: f32) -> Option<(Vec3, f32)> {
    let c = -dot(d, n);
    let k = 1. - eta * eta * (1. - c * c);
    if k <= 0. {
        return None;
    }
    let k = sqr(k);
    let (a, b) = ((eta * c - k) / (eta * c + k), (eta * k - c) / (eta * k + c));
    Some((along(d.map(|x| x * eta), n, eta * c - k), 1. - 0.5 * (a * a + b * b)))
}

/// Follow sunlight into the star at `q`, through side `n` of point `k`. Returns where on the table it ends and how much is left.
fn follow(mut q: Vec3, mut d: Vec3, mut k: usize, n: Vec3) -> Option<(Vec3, Vec3)> {
    let (bent, share) = bend(d, n, 1. / DENSE)?;
    let mut left = [share; 3];
    d = bent;
    for _ in 0..12 {
        let (o, a) = (into(k, q), into(k, d));
        let (mut t, mut side) = (1e9, BOTTOM);
        for (i, (n, far)) in SIDES.into_iter().enumerate() {
            let pace = dot(n, a);
            if pace > 0. {
                let s = mx((far - dot(n, o)) / pace, 0.);
                if s < t {
                    (t, side) = (s, i);
                }
            }
        }
        q = along(q, d, t);
        let part = faded(k, t);
        left = [0, 1, 2].map(|i| left[i] * part[i]);
        if side == BOTTOM {
            // The foot is ground, so it spreads what arrives.
            return Some((q, left));
        }
        if side > BOTTOM {
            k = if side == BOTTOM + 1 { 1 - k % 2 } else { 3 - k % 2 };
            continue;
        }
        let n = facing(k, side);
        let Some((bent, share)) = bend(d, n.map(|x| -x), DENSE) else {
            d = along(d, n, -2. * dot(d, n));
            continue;
        };
        left = left.map(|x| x * share);
        d = bent;
        if let Some((t, next, n)) = meet(q, d) {
            let (bent, share) = bend(d, n, 1. / DENSE)?;
            (q, d, k) = (along(q, d, t), bent, next);
            left = left.map(|x| x * share);
            continue;
        }
        return if d[2] < 0. { Some((along(q, d, -q[2] / d[2]), left)) } else { None };
    }
    None
}

/// The sun on a square of the table around the star, against all of it: red, green and blue, and how much there would be
/// without the star. The curtains move, so the shader adds what they keep.
pub(super) type Cast = [[f32; 4]; CAST_SIDE * CAST_SIDE];
/// Metres between its texels, and its corner seen from the star's foot.
const TEXEL: f32 = CAST_WIDE / CAST_SIDE as f32;
const CORNER: [f32; 2] = [-0.5 * CAST_WIDE, CAST_Y - STAR_Y - 0.5 * CAST_WIDE];
/// Rays of the sun along each side of a texel, where the star is in their way.
const RAYS: usize = 5;

pub(super) fn cast(out: &mut Cast) {
    let place = |i: usize, j: usize, a: f32, b: f32| [CORNER[0] + (i as f32 + a) * TEXEL, CORNER[1] + (j as f32 + b) * TEXEL, 0.];
    for (at, texel) in out.iter_mut().enumerate() {
        let (i, j) = (at % CAST_SIDE, at / CAST_SIDE);
        *texel = [0.; 4];
        if place(i + 1, j, 0., 0.)[0] + STAR_X < BLOCKS[0].lo[0] {
            continue; // beside the table
        }
        // What reaches the table past the star: from the texel's corners first, and with more rays if they differ.
        let mut sum = [0.; 4];
        for (n, rays) in [(2, 4.), (8, 64.)] {
            sum = [0.; 4];
            for r in 0..n * n {
                let [a, b] = [r % n, r / n].map(|k| if n == 2 { k as f32 } else { (k as f32 + 0.5) / n as f32 });
                let d = sunward(hash(r as u32));
                let q = along(place(i, j, a, b), d, 1.5e-3);
                let light = sunlit(along(q, FOOT, 1.), d) as u32 as f32 / rays;
                let free = !close(q, d) || (0..4).all(|k| clip(k, q, d).is_none_or(|[_, (to, _)]| to < 0.));
                for part in &mut sum[..3] {
                    *part += light * free as u32 as f32;
                }
                sum[3] += light;
            }
            if sum == [0.; 4] || sum == [1.; 4] {
                break;
            }
        }
        *texel = sum;
    }
    // What the star bends: rays towards every place that it shades.
    let shade = TALL / SUN_AT[2];
    let (lo, hi) = ([-STAR_LONG - shade * SUN_AT[0], -STAR_LONG - shade * SUN_AT[1]], STAR_LONG);
    let index = |x: f32, a: usize| ((x - CORNER[a]) / TEXEL) as usize;
    for (i, j) in (index(lo[1], 1)..index(hi, 1) + 1).flat_map(|j| (index(lo[0], 0)..index(hi, 0) + 1).map(move |i| (i, j))) {
        for r in 0..RAYS * RAYS {
            let [a, b] = [r % RAYS, r / RAYS].map(|k| (k as f32 + 0.5) / RAYS as f32);
            let up = sunward(hash((r + RAYS * RAYS * (i + CAST_SIDE * j)) as u32));
            let d = up.map(|x| -x);
            let from = along(place(i, j, a, b), up, 1.);
            let Some((t, k, n)) = meet(from, d) else { continue };
            let q = along(from, d, t);
            if !sunlit(along(along(q, n, 1e-3), FOOT, 1.), up) {
                continue;
            }
            let Some((q, left)) = follow(q, d, k, n) else { continue };
            // Shared by the four texels around where it ends.
            let [x, y] = [0, 1].map(|a| (q[a] - CORNER[a]) / TEXEL - 0.5);
            if x < 0. || y < 0. || x >= (CAST_SIDE - 1) as f32 || y >= (CAST_SIDE - 1) as f32 {
                continue;
            }
            let (s, t) = (fract(x), fract(y));
            let at = y as usize * CAST_SIDE + x as usize;
            for (at, k) in [(at, (1. - s) * (1. - t)), (at + 1, s * (1. - t)), (at + CAST_SIDE, (1. - s) * t), (at + CAST_SIDE + 1, s * t)] {
                for c in 0..3 {
                    out[at][c] += left[c] * k / (RAYS * RAYS) as f32;
                }
            }
        }
    }
}

/// Its eight slopes, and the rim below them. The foot lies on the table.
pub(super) fn draw(out: &mut impl Triangles) {
    for k in 0..4 {
        for (side, s) in [(0, 1.), (1, -1.)] {
            let quad = |side: usize, corners: [Vec3; 4]| {
                corners.map(|[o, a, z]| vertex(along(FOOT, back(k, [o, s * a, z]), 1.), facing(k, side), [0.; 2], MAT_STAR))
            };
            let [tip, notch] = [[STAR_LONG, 0., STAR_RIM], [STAR_WIDE, STAR_WIDE, STAR_RIM]];
            let low = |p: Vec3| [p[0], p[1], 0.];
            let peak = [0., 0., TALL];
            out.quad(&quad(side, [tip, notch, peak, peak]));
            out.quad(&quad(side + 2, [low(tip), low(notch), notch, tip]));
        }
    }
}
