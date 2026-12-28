//! The glass on the table: a star of four points, each of another colour, with a ground foot. The green one
//! points at the window until the player turns it (dial.rs). It tints the light that passes through it, and bends the
//! sun's onto the table. Its planes stay where they are: whatever meets it is turned the other way instead. The light of the
//! room (light.rs) is traced without it.
//! interior.frag follows the eye's rays through the same planes.
use super::geometry::Triangles;
use super::charts::vertex;
use super::layout::*;
use super::light::{sunlit, sunward, BRIGHT};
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

/// The cosine and sine of its turn: a place or a direction of the star in the room, and back.
pub(super) type Turn = [f32; 2];
fn turned([c, s]: Turn, [x, y, z]: Vec3) -> Vec3 {
    [c * x - s * y, s * x + c * y, z]
}
fn unturned([c, s]: Turn, v: Vec3) -> Vec3 {
    turned([c, -s], v)
}

/// A direction of the star in the axes of point `k`, and back.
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

/// How much of the light that comes to `q` against `d` gets through the star, as if it went straight on.
fn stain(q: Vec3, d: Vec3) -> Vec3 {
    let mut left = [1.; 3];
    if close(q, d) {
        for k in 0..4 {
            if let Some([(from, _), (to, _)]) = clip(k, q, d) {
                let from = mx(from, 0.);
                if to > from {
                    let part = faded(k, to - from);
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
/// Then what it leaves of all other light (`soften`).
pub(super) type Cast = [[f32; 4]; CAST_SIDE * (CAST_SIDE + SOFT_SIDE)];
/// Metres between its texels, and its corner seen from the star's foot.
const TEXEL: f32 = CAST_WIDE / CAST_SIDE as f32;
const CORNER: [f32; 2] = [-0.5 * CAST_WIDE, CAST_Y - STAR_Y - 0.5 * CAST_WIDE];

fn place(i: usize, j: usize, a: f32, b: f32) -> Vec3 {
    [CORNER[0] + (i as f32 + a) * TEXEL, CORNER[1] + (j as f32 + b) * TEXEL, 0.]
}

/// How much sun there would be without the star, which never changes.
pub(super) fn bare(out: &mut Cast) {
    for (at, texel) in out[..CAST_SIDE * CAST_SIDE].iter_mut().enumerate() {
        let (i, j) = (at % CAST_SIDE, at / CAST_SIDE);
        *texel = [0.; 4];
        if place(i + 1, j, 0., 0.)[0] + STAR_X < BLOCKS[0].lo[0] {
            continue; // beside the table
        }
        // From the texel's corners first, and with more rays if they differ.
        for (n, rays) in [(2, 4.), (8, 64.)] {
            let mut sum = 0.;
            for r in 0..n * n {
                let [a, b] = [r % n, r / n].map(|k| if n == 2 { k as f32 } else { (k as f32 + 0.5) / n as f32 });
                let d = sunward(hash(r as u32));
                sum += sunlit(along(along(place(i, j, a, b), d, 1.5e-3), FOOT, 1.), d) as u32 as f32 / rays;
            }
            texel[3] = sum;
            if sum == 0. || sum == 1. {
                break;
            }
        }
    }
}

/// The rest of it with the star turned by `turn`, after `bare`. `rays`: of the sun along each side of a texel.
pub(super) fn cast(out: &mut Cast, turn: Turn, rays: usize) {
    soften(&mut out[CAST_SIDE * CAST_SIDE..], turn);
    for texel in &mut out[..CAST_SIDE * CAST_SIDE] {
        *texel = [texel[3]; 4];
    }
    // Rays towards every place that it can shade, however it is turned.
    let shade = TALL / SUN_AT[2];
    let (lo, hi) = ([-STAR_LONG - shade * SUN_AT[0], -STAR_LONG - shade * SUN_AT[1]], STAR_LONG);
    let index = |x: f32, a: usize| ((x - CORNER[a]) / TEXEL) as usize;
    let part = 1. / (rays * rays) as f32;
    for (i, j) in (index(lo[1], 1)..index(hi, 1) + 1).flat_map(|j| (index(lo[0], 0)..index(hi, 0) + 1).map(move |i| (i, j))) {
        let sun = out[j * CAST_SIDE + i][3];
        if sun == 0. {
            continue;
        }
        let mut met = 0;
        for r in 0..rays * rays {
            let [a, b] = [r % rays, r / rays].map(|k| (k as f32 + 0.5) / rays as f32);
            let up = sunward(hash((r + rays * rays * (i + CAST_SIDE * j)) as u32));
            let d = unturned(turn, up.map(|x| -x));
            let from = unturned(turn, along(place(i, j, a, b), up, 1.));
            let Some((t, k, n)) = meet(from, d) else { continue };
            met += 1;
            let Some((q, left)) = follow(along(from, d, t), d, k, n) else { continue };
            // Shared by the four texels around where it ends.
            let q = turned(turn, q);
            let [x, y] = [0, 1].map(|a| (q[a] - CORNER[a]) / TEXEL - 0.5);
            if x < 0. || y < 0. || x >= (CAST_SIDE - 1) as f32 || y >= (CAST_SIDE - 1) as f32 {
                continue;
            }
            let (s, t) = (fract(x), fract(y));
            let at = y as usize * CAST_SIDE + x as usize;
            for (at, k) in [(at, (1. - s) * (1. - t)), (at + 1, s * (1. - t)), (at + CAST_SIDE, (1. - s) * t), (at + CAST_SIDE + 1, s * t)] {
                for c in 0..3 {
                    out[at][c] += left[c] * k * sun * part;
                }
            }
        }
        for c in &mut out[j * CAST_SIDE + i][..3] {
            *c = mx(*c - met as f32 * part * sun, 0.);
        }
    }
}

/// Rays from a place on the table to what lights it but for the sun: to the window, to the lamp's shade, and to everywhere else.
const SOFT: [usize; 3] = [16, 8, 24];
const RAYS: usize = SOFT[0] + SOFT[1] + SOFT[2];
/// How much of that light comes from the window by day, from the lamp by night, and from the window under an overcast sky.
const FROM_WINDOW: f32 = 0.6;
const FROM_LAMP: f32 = 0.8;
const FROM_GREY: f32 = 0.7;

/// What the star leaves of all light but the sun's around it, for each of the three lights beside each other. That light is wide, so the
/// same few directions do for every place, and the picture has no noise.
fn soften(out: &mut [[f32; 4]], turn: Turn) {
    let mut rays = [([0.; 3], [0.; LIGHTS]); RAYS];
    let mut sum = [0.; LIGHTS];
    for (r, (d, share)) in rays.iter_mut().enumerate() {
        let spread = |i: usize, n: usize| [(i as f32 + 0.5) / n as f32, fract(i as f32 * 0.618034)];
        let to = |p: Vec3, normal: Vec3| {
            let to = along(p, FOOT, -1.);
            let d = unit(to);
            (d, d[2] * ab(dot(d, normal)) / dot(to, to))
        };
        let far;
        if r < SOFT[0] {
            let ([a, b], [[x0, x1], [z0, z1]]) = (spread(r, SOFT[0]), BRIGHT);
            (*d, far) = to([x0 + (x1 - x0) * a, HANG, z0 + (z1 - z0) * b], [0., 1., 0.]);
            // What of it is below the table gives nothing.
            share[0] = mx(far, 0.);
            share[2] = share[0];
        } else if r < SOFT[0] + SOFT[1] {
            let [a, b] = spread(r - SOFT[0], SOFT[1]);
            (*d, share[1]) = to(along(DOME, toward(2. * PI * b, 0.), DOME_R * sqr(a)), [0., 0., 1.]);
        } else {
            let [a, b] = spread(r - SOFT[0] - SOFT[1], SOFT[2]);
            let turn = 2. * PI * b;
            *d = [cs(turn) * sqr(a), sn(turn) * sqr(a), sqr(1. - a)];
        }
        sum = [0, 1, 2].map(|n| sum[n] + share[n]);
        *d = unturned(turn, *d);
    }
    for (r, (_, share)) in rays.iter_mut().enumerate() {
        let part = [FROM_WINDOW, FROM_LAMP, FROM_GREY];
        *share = [0, 1, 2].map(|n| if r < SOFT[0] + SOFT[1] { share[n] / sum[n] * part[n] } else { (1. - part[n]) / SOFT[2] as f32 });
    }
    for (j, i) in (0..SOFT_SIDE * SOFT_SIDE).map(|i| (i / SOFT_SIDE, i % SOFT_SIDE)) {
        let mut left = [[0.; 4]; LIGHTS];
        for (r, &(d, share)) in rays.iter().enumerate() {
            // From all over the texel, so that edges come out smooth.
            let [x, y] = [(i, 0.7548777), (j, 0.5698403)].map(|(i, step)| ((i as f32 + fract(r as f32 * step)) / SOFT_SIDE as f32 - 0.5) * SOFT_WIDE);
            if d[2] > 0. {
                let part = stain(unturned(turn, [x, y, 1e-3]), d);
                for (left, share) in left.iter_mut().zip(share) {
                    for k in 0..3 {
                        left[k] += part[k] * share;
                    }
                }
            }
        }
        for (n, left) in left.into_iter().enumerate() {
            out[j * CAST_SIDE + n * SOFT_SIDE + i] = left;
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
