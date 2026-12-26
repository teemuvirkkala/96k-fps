// core has no stable floor or sqrt for f32. LLVM turns these libm calls into
// the f32.floor and f32.sqrt instructions, so the module still imports nothing.
unsafe extern "C" {
    pub(super) safe fn floorf(x: f32) -> f32;
    pub(super) safe fn sqrtf(x: f32) -> f32;
}

pub(super) type Vec3 = [f32; 3];

pub(super) const PI: f32 = 3.14159265;
pub(super) fn flo(x: f32) -> f32 {
    floorf(x)
}
pub(super) fn fra(x: f32) -> f32 {
    x - flo(x)
}
pub(super) fn ab(x: f32) -> f32 {
    x.abs()
}
pub(super) fn sqr(x: f32) -> f32 {
    sqrtf(x)
}
// Sharing these short helpers saves packed bytes even after wasm-opt.
#[inline(never)]
pub(super) fn mn(a: f32, b: f32) -> f32 {
    if a < b { a } else { b }
}
#[inline(never)]
pub(super) fn mx(a: f32, b: f32) -> f32 {
    if a > b { a } else { b }
}
#[inline(never)]
pub(super) fn sat(x: f32) -> f32 {
    if x < 0.0 {
        0.0
    } else if x > 1.0 {
        1.0
    } else {
        x
    }
}
pub(super) fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}
pub(super) fn smooth(t: f32) -> f32 {
    t * t * (3.0 - 2.0 * t)
}

// sin(x) to about 0.1% with a refined parabola (Bhaskara-style).
pub(super) fn sn(x: f32) -> f32 {
    let mut x = x * (1.0 / (2.0 * PI));
    x -= flo(x + 0.5); // x in [-0.5, 0.5)
    let y = 8.0 * x - 16.0 * x * ab(x);
    y + 0.225 * (y * ab(y) - y)
}
pub(super) fn cs(x: f32) -> f32 {
    sn(x + PI / 2.0)
}

pub(super) fn hash(mut x: u32) -> u32 {
    x ^= x >> 16;
    x = x.wrapping_mul(0x7feb352d);
    x ^= x >> 15;
    x = x.wrapping_mul(0x846ca68b);
    x ^ (x >> 16)
}
// Random value in [0, 1) for integer lattice point (x, y) and seed s.
pub(super) fn rnd(x: i32, y: i32, s: u32) -> f32 {
    rnd_at(x, rnd_row(y, s))
}
// rnd in two steps, so a row of lattice points hashes its y and seed once.
pub(super) fn rnd_row(y: i32, s: u32) -> u32 {
    hash((y as u32).wrapping_add(s.wrapping_mul(0x85ebca6b)))
}
pub(super) fn rnd_at(x: i32, row: u32) -> f32 {
    hash((x as u32).wrapping_mul(0x9e3779b1) ^ row) as f32 * (1.0 / 4294967296.0)
}
pub(super) fn wrap(i: i32, n: i32) -> i32 {
    // SAFETY: n is a lattice size from a material program (1 to 255), doubled
    // at most four times by noise's octaves.
    unsafe { core::hint::assert_unchecked(n > 0) };
    ((i % n) + n) % n
}

#[cfg(test)]
#[path = "tests/math.rs"]
mod tests;
