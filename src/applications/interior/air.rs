//! The clear sky: sunlight that air, haze and ozone scatter towards the window, once and many times over
//! (after Hillaire's "A Scalable and Production Ready Sky and Atmosphere Rendering Technique"). The sun
//! stands still, so all of it is one table by height above the horizon. The page reads it as a texture (sky.glsl),
//! and the traced light of the room reads the same one.
use super::layout::{AIR_ROWS, AIR_SIDE};
use super::math::{mn, mx, sqr, Vec3, PI};
use super::scene::{dot, toward, SUN_AT};

/// The sun's light at the shore on what faces it, as SUNLIGHT in sky.glsl. The rest follows from it.
pub(super) const DAY: Vec3 = [5.6, 4.9, 4.];
/// Rows of the table: what air scatters once, what haze does, both without their phase, and what is
/// scattered more often. In w is the sun's light where the clouds are: red, green and blue.
pub(super) type Air = [[[f32; 4]; AIR_SIDE]; AIR_ROWS];

/// Kilometres: the earth's radius, how high air reaches, and the heights at which air and haze are thinner by e.
const EARTH: f32 = 6371.;
const TOP: f32 = 80.;
const THIN: [f32; 2] = [8., 1.2];
/// What a kilometre at sea level takes from the light: air, the haze of a fair day by the sea, and, at its
/// densest, ozone. Haze takes a little more than it scatters.
const AIR: Vec3 = [0.0058, 0.01356, 0.0331];
const HAZE: f32 = 0.05;
const HAZE_KEEPS: f32 = 0.93;
const OZONE: Vec3 = [0.00065, 0.00188, 0.000085];
/// Ozone lies around this height, up to this far from it.
const OZONE_AT: f32 = 25.;
const OZONE_WIDE: f32 = 15.;
/// How much of the light the sea sends back up.
const SEA: f32 = 0.08;
/// Where the clouds are.
const CLOUDS: f32 = 1.6;
/// Heights at which the light scattered many times is found.
const LAYERS: usize = 24;

/// e to the power of -x.
fn fade(x: f32) -> f32 {
    let x = mn(x, 80.) / 256.;
    let mut y = 1. / (1. + x * (1. + x * (0.5 + x / 6.)));
    for _ in 0..8 {
        y *= y;
    }
    y
}
fn densities(high: f32) -> [f32; 2] {
    THIN.map(|thin| fade(mx(high, 0.) / thin))
}
fn ozone(high: f32) -> f32 {
    let off = high - OZONE_AT;
    mx(0., 1. - mx(off, -off) / OZONE_WIDE)
}
/// What a kilometre at a height takes from the light.
fn taken(high: f32) -> Vec3 {
    let ([air, haze], ozone) = (densities(high), ozone(high));
    [0, 1, 2].map(|i| AIR[i] * air + HAZE * haze + OZONE[i] * ozone)
}
/// The share of the sun that gets down to a height, where it stands `rise` (a sine) above the horizon.
fn sun(high: f32, rise: f32) -> Vec3 {
    let [air, haze] = densities(high);
    // The ozone above.
    let t = mx(-1., mn(1., (high - OZONE_AT) / OZONE_WIDE));
    let above = OZONE_WIDE * if t < 0. { 1. - 0.5 * (1. + t) * (1. + t) } else { 0.5 * (1. - t) * (1. - t) };
    [0, 1, 2].map(|i| fade((AIR[i] * air * THIN[0] + HAZE * haze * THIN[1] + OZONE[i] * above) / mx(rise, 0.05)))
}

/// From `high` up along d, or down to the sea: calls `add` with each step's height, the sine of the sun's there,
/// the light that gets back from it, what it scatters of light from all around, and its length. Returns
/// what gets through, and whether it met the sea.
fn walk(high: f32, d: Vec3, steps: usize, mut add: impl FnMut(f32, f32, Vec3, f32)) -> (Vec3, bool) {
    let r = EARTH + high;
    let along = r * d[2];
    let reach = |radius: f32| along * along - r * r + radius * radius;
    let down = d[2] < 0. && reach(EARTH) > 0.;
    let far = if down { -along - sqr(reach(EARTH)) } else { sqr(reach(EARTH + TOP)) - along };
    let mut left = [1.; 3];
    let mut before = 0.;
    for i in 0..steps {
        // Short steps first, where the air is thick.
        let k = (i + 1) as f32 / steps as f32;
        let after = far * k * k;
        let (t, long) = (0.5 * (before + after), after - before);
        before = after;
        let at = [d[0] * t, d[1] * t, r + d[2] * t];
        let away = sqr(dot(at, at));
        let here = away - EARTH;
        let through = taken(here).map(|x| fade(x * long));
        // The mean over the step, not what arrives at its start.
        let mean = [0, 1, 2].map(|j| left[j] * (1. - through[j]) / mx(taken(here)[j] * long, 1e-6));
        add(here, dot(at, SUN_AT) / away, mean, long);
        for j in 0..3 {
            left[j] *= through[j];
        }
    }
    (left, down)
}

/// The light that arrives from all around at a height after two or more turns, for a sun of 1.
fn many(high: f32) -> Vec3 {
    const TURNS: usize = 8;
    let (mut twice, mut again) = ([0.; 3], [0.; 3]);
    for i in 0..TURNS * TURNS {
        let rise = ((i / TURNS) as f32 + 0.5) / TURNS as f32 * 2. - 1.;
        let [x, y, _] = toward(2. * PI * ((i % TURNS) as f32 + 0.5) / TURNS as f32, 0.);
        let wide = sqr(1. - rise * rise);
        let (left, down) = walk(high, [x * wide, y * wide, rise], 16, |here, up, back, long| {
            let ([air, haze], sun) = (densities(here), sun(here, up));
            for j in 0..3 {
                let sent = (AIR[j] * air + HAZE * HAZE_KEEPS * haze) * back[j] * long;
                twice[j] += sent * sun[j] / (4. * PI);
                again[j] += sent;
            }
        });
        if down {
            let sun = sun(0., SUN_AT[2]);
            for j in 0..3 {
                twice[j] += left[j] * sun[j] * SUN_AT[2] * SEA / PI;
            }
        }
    }
    let n = (TURNS * TURNS) as f32;
    [0, 1, 2].map(|j| twice[j] / n / (1. - again[j] / n))
}

/// Fill the table. Its columns are the square root of the sine of the height, dense at the horizon.
pub(super) fn build(out: &mut Air) {
    let mut layers = [[0.; 3]; LAYERS];
    let high = |i: usize| TOP * (i * i) as f32 / ((LAYERS - 1) * (LAYERS - 1)) as f32;
    for (i, layer) in layers.iter_mut().enumerate() {
        *layer = many(high(i));
    }
    let (shore, clouds) = (sun(0., SUN_AT[2]), sun(CLOUDS, SUN_AT[2]));
    // The sun above the air.
    let full = [0, 1, 2].map(|j| DAY[j] / shore[j]);
    for i in 0..AIR_SIDE {
        let t = i as f32 / (AIR_SIDE - 1) as f32;
        let rise = t * t;
        let mut sums = [[0.; 3]; 3];
        walk(0., [sqr(1. - rise * rise), 0., rise], 48, |here, _, back, long| {
            let ([air, haze], sun) = (densities(here), sun(here, SUN_AT[2]));
            let k = sqr(mx(here, 0.) / TOP) * (LAYERS - 1) as f32;
            let layer = (k as usize).min(LAYERS - 2);
            for j in 0..3 {
                let (a, b) = (AIR[j] * air * back[j] * long, HAZE * HAZE_KEEPS * haze * back[j] * long);
                let many = super::math::lerp(layers[layer][j], layers[layer + 1][j], k - layer as f32);
                sums[0][j] += a * sun[j];
                sums[1][j] += b * sun[j];
                sums[2][j] += (a + b) * many;
            }
        });
        for (row, sum) in out.iter_mut().zip(sums) {
            row[i] = [sum[0] * full[0], sum[1] * full[1], sum[2] * full[2], 0.];
        }
        for j in 0..3 {
            out[j][i][3] = clouds[j] * full[j];
        }
    }
}

/// The clear sky along d, as `air` in sky.glsl.
pub(super) fn clear(table: &Air, d: Vec3) -> Vec3 {
    let k = sqr(mx(d[2], 0.)) * (AIR_SIDE - 1) as f32;
    let i = (k as usize).min(AIR_SIDE - 2);
    let c = dot(d, SUN_AT);
    // Rayleigh's phase, and that of haze after Henyey and Greenstein.
    const G: f32 = 0.78;
    let lobe = 1. + G * G - 2. * G * c;
    let phases = [3. / (16. * PI) * (1. + c * c), (1. - G * G) / (4. * PI * lobe * sqr(lobe)), 1.];
    [0, 1, 2].map(|j| (0..3).map(|row| super::math::lerp(table[row][i][j], table[row][i + 1][j], k - i as f32) * phases[row]).sum())
}
