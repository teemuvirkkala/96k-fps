//! Experimental four-lane kernels for the streaming, colour and byte
//! material instructions (#168). Only built with `--features simd` and `-C target-feature=+simd128`
//! by tools/simd-bench.mjs; the page build compiles the scalar stubs below,
//! which return 0 and leave every texel to the scalar loops in `run`.
//!
//! Each kernel handles the texels [0, n & !3) and returns that count; `run`
//! finishes the scalar tail. Lane k of a block computes exactly the scalar
//! expression for texel i + k, with the same operations in the same order
//! (no fused multiply-add, no reassociation), so the bytes do not change.
//!
//! Pointers: every argument is the start of one of the 8 register planes that
//! `Materials::allocate` carved from fresh Wasm pages, each n texels long.
//! Two arguments are either the same plane (ADD,3,3,4 or TO,7,7) or disjoint
//! planes, never partially overlapping. A block reads all of its source lanes
//! into locals before it stores the destination lanes, so an in-place
//! destination sees the values it had before the instruction, as in the
//! scalar loop. No references are formed; `v128_load` and `v128_store` take
//! unaligned addresses, so plane alignment is not assumed.

#[cfg(all(feature = "simd", target_arch = "wasm32", target_feature = "simd128"))]
mod imp {
    use core::arch::wasm32::*;

    // clamp01 as `if x < 0 { 0 } else if x > 1 { 1 } else { x }`: pmax and
    // pmin are the same comparisons and select, NaN and -0 included.
    #[inline(always)]
    fn clamp01(x: v128) -> v128 {
        f32x4_pmin(f32x4_pmax(x, f32x4_splat(0.0)), f32x4_splat(1.0))
    }

    // Runs f on the four-lane blocks of planes of n texels. SAFETY: the caller
    // passes planes as described in the module comment.
    #[inline(always)]
    unsafe fn blocks(d: *mut f32, n: usize, mut f: impl FnMut(usize) -> v128) -> usize {
        let end = n & !3;
        let mut i = 0;
        while i < end {
            let v = f(i);
            // SAFETY: i + 4 <= n, inside plane d.
            unsafe { v128_store(d.add(i).cast(), v) };
            i += 4;
        }
        end
    }

    // SAFETY (all loads): i + 4 <= n inside a plane of n texels.
    #[inline(always)]
    fn at(p: *mut f32, i: usize) -> v128 {
        unsafe { v128_load(p.add(i).cast()) }
    }

    pub(in crate) fn add(d: *mut f32, a: *mut f32, b: *mut f32, n: usize) -> usize {
        unsafe { blocks(d, n, |i| f32x4_add(at(a, i), at(b, i))) }
    }

    pub(in crate) fn mul(d: *mut f32, a: *mut f32, b: *mut f32, n: usize) -> usize {
        unsafe { blocks(d, n, |i| f32x4_mul(at(a, i), at(b, i))) }
    }

    // lerp(a, b, t) = a + (b - a) * t
    pub(in crate) fn mix(d: *mut f32, a: *mut f32, b: *mut f32, t: *mut f32, n: usize) -> usize {
        unsafe {
            blocks(d, n, |i| {
                let (a, b, t) = (at(a, i), at(b, i), at(t, i));
                f32x4_add(a, f32x4_mul(f32x4_sub(b, a), t))
            })
        }
    }

    // clamp01(x * scale / 8 + bias)
    pub(in crate) fn sb(d: *mut f32, x: *mut f32, scale: f32, bias: f32, n: usize) -> usize {
        let (s, e, b) = (f32x4_splat(scale), f32x4_splat(8.0), f32x4_splat(bias));
        unsafe { blocks(d, n, |i| clamp01(f32x4_add(f32x4_div(f32x4_mul(at(x, i), s), e), b))) }
    }

    // lerp(d, to, clamp01(mask))
    pub(in crate) fn to(d: *mut f32, mask: *mut f32, to: f32, n: usize) -> usize {
        let to = f32x4_splat(to);
        unsafe {
            blocks(d, n, |i| {
                let (v, t) = (at(d, i), clamp01(at(mask, i)));
                f32x4_add(v, f32x4_mul(f32x4_sub(to, v), t))
            })
        }
    }

    // The colour plane holds n texels of [r, g, b]. Four texels are three
    // vectors: [r0 g0 b0 r1] [g1 b1 r2 g2] [b2 r3 g3 b3]. spread() repeats
    // the four per-texel lanes of v in that pattern, and rgb() a channel
    // constant c.
    #[inline(always)]
    fn spread(v: v128) -> [v128; 3] {
        [i32x4_shuffle::<0, 0, 0, 1>(v, v), i32x4_shuffle::<1, 1, 2, 2>(v, v), i32x4_shuffle::<2, 3, 3, 3>(v, v)]
    }
    #[inline(always)]
    fn rgb(c: [f32; 3]) -> [v128; 3] {
        [f32x4(c[0], c[1], c[2], c[0]), f32x4(c[1], c[2], c[0], c[1]), f32x4(c[2], c[0], c[1], c[2])]
    }

    // COLOR (mask null, a mask of 1) and PAINT: for each channel j,
    // c = lerp(c, lerp(lo[j], hi[j], clamp01(t)) / 255, clamp01(mask)),
    // where lo[j] = a[k + j] and hi[j] = a[k + j + 3], k being 1 or 2.
    // SAFETY: c holds 3n floats, t and mask (unless null) n; i + 4 <= n.
    pub(in crate) fn paint(c: *mut f32, t: *mut f32, mask: *mut f32, a: &[u8; 8], k: usize, n: usize) -> usize {
        let channel = |o: usize| [0, 1, 2].map(|j| a[(k + j + o) & 7] as f32);
        let (lo, hi, k) = (rgb(channel(0)), rgb(channel(3)), f32x4_splat(255.0));
        let end = n & !3;
        let mut i = 0;
        while i < end {
            let tv = spread(clamp01(at(t, i)));
            let mv = spread(if mask.is_null() { f32x4_splat(1.0) } else { clamp01(at(mask, i)) });
            for q in 0..3 {
                let p = c.wrapping_add(3 * i + 4 * q);
                let v = at(p, 0);
                let to = f32x4_div(f32x4_add(lo[q], f32x4_mul(f32x4_sub(hi[q], lo[q]), tv[q])), k);
                // SAFETY: as above, the q-th vector of the block.
                unsafe { v128_store(p.cast(), f32x4_add(v, f32x4_mul(f32x4_sub(to, v), mv[q]))) };
            }
            i += 4;
        }
        end
    }

    // SHADE: every channel times the register.
    pub(in crate) fn shade(c: *mut f32, d: *mut f32, n: usize) -> usize {
        let end = n & !3;
        let mut i = 0;
        while i < end {
            let dv = spread(at(d, i));
            for q in 0..3 {
                let p = c.wrapping_add(3 * i + 4 * q);
                // SAFETY: as paint().
                unsafe { v128_store(p.cast(), f32x4_mul(at(p, 0), dv[q])) };
            }
            i += 4;
        }
        end
    }

    // GLOSS, EMIT and METAL: byte 0 of every 4-byte texel from p is
    // (clamp01(x) * 255) as u8. The truncating, saturating conversion gives
    // the same bytes as `as u8`, 0 for NaN. SAFETY: p + 4n bytes in a layer.
    pub(in crate) fn bytes(p: *mut u8, x: *mut f32, n: usize) -> usize {
        let end = n & !3;
        let mut i = 0;
        while i < end {
            let v = i32x4_trunc_sat_f32x4(f32x4_mul(clamp01(at(x, i)), f32x4_splat(255.0)));
            unsafe {
                v128_store8_lane::<0>(v, p.add(4 * i));
                v128_store8_lane::<4>(v, p.add(4 * i + 4));
                v128_store8_lane::<8>(v, p.add(4 * i + 8));
                v128_store8_lane::<12>(v, p.add(4 * i + 12));
            }
            i += 4;
        }
        end
    }
}

#[cfg(not(all(feature = "simd", target_arch = "wasm32", target_feature = "simd128")))]
mod imp {
    #[inline(always)]
    pub(in crate) fn add(_: *mut f32, _: *mut f32, _: *mut f32, _: usize) -> usize {
        0
    }
    #[inline(always)]
    pub(in crate) fn mul(_: *mut f32, _: *mut f32, _: *mut f32, _: usize) -> usize {
        0
    }
    #[inline(always)]
    pub(in crate) fn mix(_: *mut f32, _: *mut f32, _: *mut f32, _: *mut f32, _: usize) -> usize {
        0
    }
    #[inline(always)]
    pub(in crate) fn sb(_: *mut f32, _: *mut f32, _: f32, _: f32, _: usize) -> usize {
        0
    }
    #[inline(always)]
    pub(in crate) fn to(_: *mut f32, _: *mut f32, _: f32, _: usize) -> usize {
        0
    }
    #[inline(always)]
    pub(in crate) fn paint(_: *mut f32, _: *mut f32, _: *mut f32, _: &[u8; 8], _: usize, _: usize) -> usize {
        0
    }
    #[inline(always)]
    pub(in crate) fn shade(_: *mut f32, _: *mut f32, _: usize) -> usize {
        0
    }
    #[inline(always)]
    pub(in crate) fn bytes(_: *mut u8, _: *mut f32, _: usize) -> usize {
        0
    }
}

pub(super) use imp::*;
