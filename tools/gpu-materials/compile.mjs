// Development only (#170): compiles a material program from src/modules/materials/materials.rs
// into GLSL ES 3.00 passes, and into a float32 JavaScript emulation of the
// same statements. Nothing here is part of the page (tools/build.mjs never
// imports it). The bytes come from the Rust build itself (bench_program_ptr),
// so the shaders follow the recipe and cannot drift from it.
//
//   compile(bytes, {layer, side, strategy, intermediate}) -> {pass1, pass2, vertex, info}
//   emulate(bytes, {side}) -> {albedo, normals, height, colour, mean}
//
// Each instruction becomes straight-line code on float registers r0..r7 and
// the colour c, evaluated per texel in Rust's operation order. Constants that
// Rust works out once (TO's a/255, NORMAL's slope, SB's scale and bias) are
// computed here in float32 and written as exact literals.
//
// Strategies for the per-texel arithmetic:
//   native: plain GLSL. +, - and * are correctly rounded in GLSL ES 3.00, but
//     division, sqrt and uint-to-float conversion may be approximate, and a
//     compiler may fuse a * b + c.
//   exact: products are rounded by an opaque bit round trip (XOR with a zero
//     uniform), and division, sqrt and uint-to-float conversion are corrected
//     with integer arithmetic to Rust's round-to-nearest-even results.
//   mul, div, sqrt, u2f, or parts joined by '+': only those corrections, to
//     find which native mismatch each one removes.
//
// Intermediates for the NORMAL pass, which needs neighbouring heights:
//   float: RGBA32F (height, metal byte, emission byte), EXT_color_buffer_float.
//   uint: RGBA32UI with the height's bits, renderable in core WebGL2.
//   recompute: one pass, which evaluates the height program at the four
//     neighbours too (no intermediate target).

const END = 0, NOISE = 1, CELLS = 2, BRICK = 3, ADD = 4, MUL = 5, MIX = 6, SB = 7, COLOR = 8, PAINT = 9,
  SHADE = 10, GLOSS = 11, EMIT = 12, NORMAL = 13, METAL = 14, STRIPE = 15, DOTS = 16, TO = 17, RECT = 18, WARP = 19, BLUR = 20, DISC = 21;
export const OPCODES = {END, NOISE, CELLS, BRICK, ADD, MUL, MIX, SB, COLOR, PAINT, SHADE, GLOSS, EMIT, NORMAL, METAL, STRIPE, DOTS, TO, RECT, WARP, BLUR, DISC};
export const PARAM_COUNT = [0, 4, 4, 7, 3, 3, 4, 4, 7, 8, 1, 1, 1, 2, 1, 3, 2, 3, 6, 3, 3, 5];
const NAMES = Object.fromEntries(Object.entries(OPCODES).map(([k, v]) => [v, k]));
const RECIPE_SIZE = 256;
const f32 = Math.fround;
const i8 = (b) => b << 24 >> 24;

// Decodes the program into instructions with the operand array a[0..8] that
// run() builds (bytes past the end read as zeros). Throws on what the GPU
// prototype does not cover: BLUR (other texels), registers read before any
// write (Rust keeps them from the previous layer), and more than one NORMAL.
export function decode(bytes) {
  const ops = [];
  const written = new Set();
  const read = (r, pc) => {
    if (!written.has(r & 7)) throw new Error(`register r${r & 7} read before written at byte ${pc}`);
  };
  let pc = 0, normals = 0;
  while (bytes[pc] != END) {
    const op = bytes[pc];
    if (op >= PARAM_COUNT.length) throw new Error(`invalid opcode ${op} at byte ${pc}`);
    if (op == BLUR) throw new Error('BLUR is not supported on the GPU prototype');
    if (pc + PARAM_COUNT[op] >= bytes.length) throw new Error(`truncated ${NAMES[op]} at byte ${pc}`);
    const a = Array.from({length: 8}, (_, k) => bytes[pc + 1 + k] ?? 0);
    const d = a[0] & 7;
    if ([ADD, MUL].includes(op)) [a[1], a[2]].forEach(r => read(r, pc));
    if (op == MIX) [a[1], a[2], a[3]].forEach(r => read(r, pc));
    if (op == SB) read(a[1], pc);
    if (op == WARP) [d, a[1]].forEach(r => read(r, pc));
    if (op == TO) [d, a[1]].forEach(r => read(r, pc));
    if (op == PAINT) [d, a[1]].forEach(r => read(r, pc));
    if ([COLOR, SHADE, GLOSS, EMIT, METAL, NORMAL].includes(op)) read(d, pc);
    if (op == NORMAL && ++normals > 1) throw new Error('only one NORMAL is supported');
    if (op == BRICK && (a[1] == 0 || a[2] == 0)) throw new Error('BRICK needs columns and rows');
    if ([NOISE, ADD, MUL, MIX, SB, TO, CELLS, BRICK, STRIPE, DOTS, RECT, DISC].includes(op)) written.add(d);
    ops.push({op, name: NAMES[op], a, pc});
    pc += PARAM_COUNT[op] + 1;
  }
  if (!normals) throw new Error('the program has no NORMAL');
  return ops;
}

// ------------------------------------------------------------------ backends

// A literal for a float32 value. Dyadic values with few digits are written in
// decimal, which every compiler parses exactly; others as their bits.
function glslLit(v) {
  v = f32(v);
  if (Object.is(v, -0)) return '(-0.0)';
  if (Number.isInteger(v * 4096) && Math.abs(v) < 2 ** 20) {
    const s = String(v);
    return s.includes('.') || s.includes('e') ? (v < 0 ? `(${s})` : s) : (v < 0 ? `(${s}.0)` : s + '.0');
  }
  const bits = new Uint32Array(Float32Array.of(v).buffer)[0];
  return `uintBitsToFloat(0x${bits.toString(16).padStart(8, '0')}u)`;
}
const isPow2 = (d) => d > 0 && Math.log2(d) % 1 == 0 && Math.abs(Math.log2(d)) < 100;

// Each backend turns the same expression calls into source text. Division by
// a power of two is a multiplication by its exact reciprocal in both.
const glsl = {
  lit: glslLit,
  add: (a, b) => `(${a}+${b})`,
  sub: (a, b) => `(${a}-${b})`,
  mul: (a, b) => `MUL(${a},${b})`,
  div: (a, d) => typeof d == 'number' && isPow2(d) ? `(${a}*${glslLit(1 / d)})` : `DIV(${a},${typeof d == 'number' ? glslLit(d) : d})`,
  floor: (a) => `floor(${a})`,
  sqrt: (a) => `SQRT(${a})`,
  min: (a, b) => `mn(${a},${b})`,
  clamp: (a) => `sat(${a})`,
  call: (f, ...args) => `${f}(${args.join(',')})`,
  decl: (v, e) => `float ${v}=${e};`,
  int: (e) => `int(${e})`,
  u: (n) => n + 'u',
  set: (v, e) => `${v}=${e};`,
};
const js = {
  lit: (v) => {
    v = f32(v);
    return Object.is(v, -0) ? '(-0)' : v < 0 ? `(${v})` : String(v);
  },
  add: (a, b) => `F(${a}+${b})`,
  sub: (a, b) => `F(${a}-${b})`,
  mul: (a, b) => `F(${a}*${b})`,
  div: (a, d) => typeof d == 'number' && isPow2(d) ? `F(${a}*${f32(1 / d)})` : `F(${a}/${d})`,
  floor: (a) => `Math.floor(${a})`,
  sqrt: (a) => `F(Math.sqrt(${a}))`,
  min: (a, b) => `mn(${a},${b})`,
  clamp: (a) => `sat(${a})`,
  call: (f, ...args) => `${f}(${args.join(',')})`,
  decl: (v, e) => `let ${v}=${e};`,
  int: (e) => `(${e})`,
  u: (n) => String(n),
  set: (v, e) => `${v}=${e};`,
};

// ------------------------------------------------------------------ statements

const lerp = (b, x, y, t) => b.add(x, b.mul(b.sub(y, x), t));
const fra = (b, x) => b.sub(x, b.floor(x));

// The per-texel statements of every instruction up to (heightOnly) or
// including all of the program. Registers r0..r7, colour c0..c2, outputs
// gloss, metal, emit and the NORMAL height h. x and y are the texel centre.
function statements(b, ops, {heightOnly = false} = {}) {
  const out = [];
  const r = (k) => 'r' + (k & 7);
  // Where the next pattern reads: the texel, or where a WARP before it moved it.
  let x = 'x', y = 'y', warped = false;
  for (const {op, a} of ops) {
    const d = r(a[0]);
    if (op == WARP) {
      const by = (c, k) => b.call('unit', b.add(c, b.mul(b.sub(r(a[k]), b.lit(0.5)), b.lit(i8(a[2]) / 256))));
      out.push('{', b.decl('_x', by('x', 0)), b.decl('_y', by('y', 1)));
      [x, y, warped] = ['_x', '_y', true];
      continue;
    }
    if (op == NORMAL) {
      out.push(b.set('h', d));
      if (heightOnly) break;
      continue;
    }
    if (heightOnly && [COLOR, PAINT, SHADE, GLOSS, EMIT, METAL].includes(op)) continue;
    switch (op) {
      case BRICK: {
        const [c, rows, inset, bevel, shift, mode] = a.slice(1, 7);
        // brick_row: the row, its offset, then x * c + shift.
        const v = b.mul(y, b.lit(rows));
        const row = b.floor(v);
        const sh = b.div(b.mul(row, b.lit(shift)), 256);
        const u = b.add(b.mul(x, b.lit(c)), sh);
        if (mode) {
          out.push(b.set(d, b.call('rnd', b.call('wrapi', b.int(b.floor(u)), String(c)), b.int(row), b.u(77))));
          break;
        }
        const fx = fra(b, u), fy = fra(b, v);
        const ex = b.div(b.mul(b.min(fx, b.sub(b.lit(1), fx)), b.lit(RECIPE_SIZE)), c);
        const ey = b.div(b.mul(b.min(fy, b.sub(b.lit(1), fy)), b.lit(RECIPE_SIZE)), rows);
        out.push(b.set(d, b.clamp(b.div(b.sub(b.min(ex, ey), b.lit(inset)), bevel + 1))));
        break;
      }
      case DOTS: {
        const n = b.lit(a[1]);
        const u = b.sub(fra(b, b.mul(x, n)), b.lit(0.5));
        const v = b.sub(fra(b, b.mul(y, n)), b.lit(0.5));
        out.push('{', b.decl('_u', u), b.decl('_v', v),
          b.set(d, b.mul(b.lit(2), b.sqrt(b.add(b.mul('_u', '_u'), b.mul('_v', '_v'))))), '}');
        break;
      }
      case STRIPE: {
        const t = fra(b, b.add(b.mul(x, b.lit(i8(a[1]))), b.mul(y, b.lit(i8(a[2])))));
        out.push('{', b.decl('_t', t), b.set(d, b.mul(b.lit(2), b.min('_t', b.sub(b.lit(1), '_t')))), '}');
        break;
      }
      case RECT: case DISC: {
        // shape_row: the way from the centre, around the tile.
        const [cx, cy, width, ...rest] = a.slice(1), [high, bevel] = op == DISC ? [width, rest[0]] : rest;
        const away = (v, c) => b.mul(b.call('abs', b.sub(fra(b, b.add(b.sub(v, b.lit(c / RECIPE_SIZE)), b.lit(0.5))), b.lit(0.5))), b.lit(RECIPE_SIZE));
        out.push('{', b.decl('_u', away(x, cx)), b.decl('_v', away(y, cy)));
        const e = op == DISC ? b.sub(b.lit(width / 2), b.sqrt(b.add(b.mul('_u', '_u'), b.mul('_v', '_v')))) :
          b.min(b.sub(b.lit(width / 2), '_u'), b.sub(b.lit(high / 2), '_v'));
        out.push(b.set(d, b.clamp(b.div(e, bevel + 1))), '}');
        break;
      }
      case NOISE: out.push(b.set(d, b.call('noise', x, y, String(a[1]), String(a[2]), b.u(a[3])))); break;
      case CELLS: out.push(b.set(d, b.call('cells', x, y, String(a[1]), String(a[2]), b.u(a[3])))); break;
      case ADD: out.push(b.set(d, b.add(r(a[1]), r(a[2])))); break;
      case MUL: out.push(b.set(d, b.mul(r(a[1]), r(a[2])))); break;
      case MIX: out.push(b.set(d, lerp(b, r(a[1]), r(a[2]), r(a[3])))); break;
      case SB: {
        const scale = i8(a[2]), bias = i8(a[3]) / 32;
        out.push(b.set(d, b.clamp(b.add(b.div(b.mul(r(a[1]), b.lit(scale)), 8), b.lit(bias)))));
        break;
      }
      case TO: out.push(b.set(d, lerp(b, d, b.lit(f32(a[2] / 255)), b.clamp(r(a[1]))))); break;
      case COLOR: case PAINT: {
        const k = op == PAINT ? 2 : 1;
        const t = b.clamp(d), mask = op == PAINT ? b.clamp(r(a[1])) : b.lit(1);
        out.push('{', b.decl('_t', t), b.decl('_m', mask));
        for (let j = 0; j < 3; j++) {
          const target = b.div(lerp(b, b.lit(a[k + j]), b.lit(a[k + j + 3]), '_t'), 255);
          out.push(b.set('c' + j, lerp(b, 'c' + j, target, '_m')));
        }
        out.push('}');
        break;
      }
      case SHADE: for (let j = 0; j < 3; j++) out.push(b.set('c' + j, b.mul('c' + j, d))); break;
      case GLOSS: out.push(b.set('gloss', b.clamp(d))); break;
      case EMIT: out.push(b.set('emit', b.clamp(d))); break;
      case METAL: out.push(b.set('metal', b.clamp(d))); break;
      default: throw new Error('unsupported ' + NAMES[op]);
    }
    if (warped) {
      out.push('}');
      [x, y, warped] = ['x', 'y', false];
    }
  }
  return out;
}

// NORMAL's slope factor, as Rust computes it in float32.
const slope = (ops, side) => {
  const {a} = ops.find(o => o.op == NORMAL);
  return f32(f32(f32(a[1] / 8) * side) / RECIPE_SIZE);
};

// ------------------------------------------------------------------ GLSL

const HELPERS = `
uniform uint Z; // 0: an opaque operand that stops the compiler fusing products
float mn(float a, float b) { return a < b ? a : b; }
float sat(float x) { return x < 0.0 ? 0.0 : x > 1.0 ? 1.0 : x; }
float guard(float x) { return uintBitsToFloat(floatBitsToUint(x) ^ Z); }
// 64-bit products and comparisons on pairs of uints (hi, lo).
uvec2 mul64(uint a, uint b) {
  uint a0 = a & 0xffffu, a1 = a >> 16, b0 = b & 0xffffu, b1 = b >> 16;
  uint lo = a0 * b0, m1 = a1 * b0, m2 = a0 * b1, hi = a1 * b1;
  uint mid = (lo >> 16) + (m1 & 0xffffu) + (m2 & 0xffffu);
  return uvec2(hi + (m1 >> 16) + (m2 >> 16) + (mid >> 16), (lo & 0xffffu) | (mid << 16));
}
uvec2 shl64(uint a, int s) {
  return s == 0 ? uvec2(0u, a) : s < 32 ? uvec2(a >> (32 - s), a << s) : uvec2(a << (s - 32), 0u);
}
int cmp64(uvec2 a, uvec2 b) {
  return a.x != b.x ? (a.x < b.x ? -1 : 1) : a.y != b.y ? (a.y < b.y ? -1 : 1) : 0;
}
// |q| for a positive normal float: its mantissa with the hidden bit, and exponent.
uint mant(float v) { return floatBitsToUint(v) & 0x7fffffu | 0x800000u; }
int expo(float v) { return int(floatBitsToUint(v) >> 23 & 0xffu); }
bool normal(float v) { int e = expo(v); return e > 0 && e < 255; }
float up(float v) { return uintBitsToFloat(floatBitsToUint(v) + 1u); }
float down(float v) { return uintBitsToFloat(floatBitsToUint(v) - 1u); }
// The sign of x - m * d, where m is the midpoint (2M + 1) 2^(E-151) above q,
// all positive normals: compares (2M + 1) Md 2^(E + Ed - 301) with Mx 2^(Ex - 150).
int above(float x, float q, float d) {
  uvec2 p = mul64(2u * mant(q) + 1u, mant(d));
  int s = expo(x) - expo(q) - expo(d) + 151;
  if (s < 0 || s > 40) return s < 0 ? -1 : 1;
  return cmp64(shl64(mant(x), s), p);
}
// x / d rounded to nearest even, for finite x and positive normal d with a
// normal quotient; other cases keep the native quotient.
float divx(float x, float d) {
  float q = abs(x) / d, ax = abs(x);
  if (x == 0.0 || !normal(q) || !normal(d) || !normal(ax)) return x / d;
  for (int k = 0; k < 3; k++) {
    int c = above(ax, q, d);
    if (c > 0 || c == 0 && (mant(q) & 1u) == 1u) q = up(q);
    else {
      float l = down(q);
      int b = normal(l) ? above(ax, l, d) : 1;
      if (b < 0 || b == 0 && (mant(q) & 1u) == 1u) q = l; else break;
    }
  }
  return x < 0.0 ? -q : q;
}
// The sign of x - m^2 for the midpoint m above s: (2M + 1)^2 2^(2E - 302) against Mx 2^(Ex - 150).
int aboveSq(float x, float s) {
  uint m = 2u * mant(s) + 1u;
  // (2M+1)^2 has up to 50 bits: square the 25-bit value as (m >> 1) and its low bit.
  uvec2 p = mul64(m, m >> 1);
  p = uvec2(p.x << 1 | p.y >> 31, p.y << 1);
  uint add = m, lo = p.y + add;
  p = uvec2(p.x + (lo < p.y ? 1u : 0u), lo);
  int sh = expo(x) - 2 * expo(s) + 152;
  if (sh < 0 || sh > 40) return sh < 0 ? -1 : 1;
  return cmp64(shl64(mant(x), sh), p);
}
float sqrtx(float x) {
  float s = sqrt(x);
  if (!(x > 0.0) || !normal(x) || !normal(s)) return s;
  for (int k = 0; k < 3; k++) {
    int c = aboveSq(x, s);
    if (c > 0 || c == 0 && (mant(s) & 1u) == 1u) s = up(s);
    else {
      float l = down(s);
      int b = aboveSq(x, l);
      if (b < 0 || b == 0 && (mant(s) & 1u) == 1u) s = l; else break;
    }
  }
  return s;
}
// uint to float, rounded to nearest even like Rust's as f32.
float u2f(uint h) {
  if (h < 0x1000000u) return float(h);
  int e = 31; while ((h >> e) == 0u) e--;
  int drop = e - 23;
  uint m = h >> drop, rest = h & ((1u << drop) - 1u), hv = 1u << (drop - 1);
  if (rest > hv || rest == hv && (m & 1u) == 1u) m++;
  return float(m) * uintBitsToFloat(uint(127 + drop) << 23);
}
#if EXACT_MUL
#define MUL(a,b) guard((a)*(b))
#else
#define MUL(a,b) ((a)*(b))
#endif
#if EXACT_DIV
#define DIV(a,b) divx(a,b)
#else
#define DIV(a,b) ((a)/(b))
#endif
#if EXACT_SQRT
#define SQRT(a) sqrtx(a)
#else
#define SQRT(a) sqrt(a)
#endif
#if EXACT_U2F
#define U2F(h) u2f(h)
#else
#define U2F(h) float(h)
#endif
uint hash(uint x) {
  x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu;
  return x ^ (x >> 16);
}
uint rndRow(int y, uint s) { return hash(uint(y) + s * 0x85ebca6bu); }
float rndAt(int x, uint row) { return U2F(hash(uint(x) * 0x9e3779b1u ^ row)) * uintBitsToFloat(0x2f800000u); }
float rnd(int x, int y, uint s) { return rndAt(x, rndRow(y, s)); }
// ((i % n) + n) % n without GLSL's undefined % on negative operands.
int wrapi(int i, int n) { return i >= 0 ? i % n : n - 1 - (-i - 1) % n; }
float smooth3(float t) { return MUL(MUL(t, t), (3.0 - 2.0 * t)); }
// A warped coordinate, on the tile again.
float unit(float x) { x = x - floor(x); return x < 1.0 ? x : 0.0; }
float lerp(float a, float b, float t) { return a + MUL(b - a, t); }
float noise(float x, float y, int f, int o, uint seed) {
  float sum = 0.0, amp = 1.0, tot = 0.0;
  for (int i = 0; i < o; i++) {
    float u = MUL(x, float(f)), v = MUL(y, float(f));
    int xi = int(floor(u)), yi = int(floor(v));
    float fx = smooth3(u - float(xi)), fy = smooth3(v - float(yi));
    int x0 = wrapi(xi, f), y0 = wrapi(yi, f), x1 = wrapi(xi + 1, f), y1 = wrapi(yi + 1, f);
    uint s = seed + uint(i);
    sum = sum + MUL(amp, lerp(lerp(rnd(x0, y0, s), rnd(x1, y0, s), fx), lerp(rnd(x0, y1, s), rnd(x1, y1, s), fx), fy));
    tot = tot + amp;
    f *= 2;
    amp *= 0.5;
  }
  return DIV(sum, tot);
}
float cells(float x, float y, int n, int mode, uint seed) {
  float u = MUL(x, float(n)), v = MUL(y, float(n));
  float f1 = 9.0, f2 = 9.0, id = 0.0;
  int cx = int(floor(u)), cy = int(floor(v));
  for (int j = -1; j < 2; j++) for (int i = -1; i < 2; i++) {
    int gx = wrapi(cx + i, n), gy = wrapi(cy + j, n);
    float px = float(cx + i) + rnd(gx, gy, seed), py = float(cy + j) + rnd(gx, gy, seed + 99u);
    float d = SQRT(MUL(px - u, px - u) + MUL(py - v, py - v));
    if (d < f1) { f2 = f1; f1 = d; id = rnd(gx, gy, seed + 7u); }
    else if (d < f2) f2 = d;
  }
  return mode == 0 ? f1 : mode == 1 ? f2 - f1 : id;
}
`;

// The corrections of the exact strategy. A strategy that names parts, such
// as 'div' or 'div+u2f', applies only those (to attribute native mismatches).
export const PARTS = ['mul', 'div', 'sqrt', 'u2f'];

const VERTEX = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }
`;

// The byte that Rust stores for a value in [0, 1] (truncation), and the
// value that a UNORM target stores as that byte (round to nearest).
const BYTE = `
uint byteOf(float v) { return uint(MUL(v, 255.0)); }
float unorm(uint b) { return float(b) / 255.0; }
`;

export function compile(bytes, {layer = 0, side, strategy = 'native', intermediate = 'float'} = {}) {
  if (![256, 512, 1024].includes(side) && !(side > 0 && side <= 4096)) throw new Error('side');
  const parts = {native: [], exact: PARTS}[strategy] ?? strategy.split('+');
  if (!parts.every(p => PARTS.includes(p))) throw new Error('strategy ' + strategy);
  if (!['float', 'uint', 'recompute'].includes(intermediate)) throw new Error('intermediate ' + intermediate);
  const ops = decode(bytes);
  const k = slope(ops, side);
  const head = `#version 300 es
precision highp float;
precision highp int;
${PARTS.map(p => `#define EXACT_${p.toUpperCase()} ${+parts.includes(p)}`).join('\n')}
${HELPERS}${BYTE}
// sRGB byte -> the linear value that an SRGB8_ALPHA8 target encodes back to it (256 x 1 R32F).
uniform highp sampler2D L;
float lin(uint b) { return texelFetch(L, ivec2(int(b), 0), 0).x; }
`;
  const regs = 'float r0=0.0,r1=0.0,r2=0.0,r3=0.0,r4=0.0,r5=0.0,r6=0.0,r7=0.0,c0=0.5,c1=0.5,c2=0.5,gloss=0.0,metal=0.0,emit=0.0,h=0.0;';
  const texel = (body) => `  float x = MUL(gl_FragCoord.x, ${glslLit(1 / side)}), y = MUL(gl_FragCoord.y, ${glslLit(1 / side)});\n  ${regs}\n  ${body.join('\n  ')}`;
  const albedoOut = `uint a0 = byteOf(sat(c0)), a1 = byteOf(sat(c1)), a2 = byteOf(sat(c2));
  albedo = vec4(lin(a0), lin(a1), lin(a2), unorm(byteOf(gloss)));`;
  // Normal bytes from wrapped central differences, as run()'s NORMAL.
  const normalOf = `
uvec2 normalBytes(float l0, float r0, float d0, float u0) {
  float dx = r0 - l0, dy = u0 - d0;
  float nx = -MUL(dx, ${glslLit(k)}), ny = -MUL(dy, ${glslLit(k)});
  float l = DIV(1.0, SQRT(MUL(nx, nx) + MUL(ny, ny) + 1.0));
  return uvec2(uint(MUL(MUL(MUL(nx, l), 0.5) + 0.5, 255.0)), uint(MUL(MUL(MUL(ny, l), 0.5) + 0.5, 255.0)));
}`;
  const wrapped = `ivec2 p = ivec2(gl_FragCoord.xy);
  int L0 = p.x == 0 ? ${side - 1} : p.x - 1, R0 = p.x == ${side - 1} ? 0 : p.x + 1;
  int D0 = p.y == 0 ? ${side - 1} : p.y - 1, U0 = p.y == ${side - 1} ? 0 : p.y + 1;`;
  const full = statements(glsl, ops);
  let pass1, pass2 = null;
  if (intermediate == 'recompute') {
    const heights = statements(glsl, ops, {heightOnly: true});
    pass1 = head + normalOf + `
float heightAt(int px, int py) {
  float x = MUL(float(px) + 0.5, ${glslLit(1 / side)}), y = MUL(float(py) + 0.5, ${glslLit(1 / side)});
  ${regs}
  ${heights.join('\n  ')}
  return h;
}
layout(location = 0) out vec4 albedo;
layout(location = 1) out vec4 normals;
void main() {
${texel(full)}
  ${albedoOut}
  ${wrapped}
  uvec2 n = normalBytes(heightAt(L0, p.y), heightAt(R0, p.y), heightAt(p.x, D0), heightAt(p.x, U0));
  normals = vec4(unorm(n.x), unorm(n.y), unorm(byteOf(metal)), unorm(byteOf(emit)));
}
`;
  } else {
    const uint = intermediate == 'uint';
    pass1 = head + `
layout(location = 0) out vec4 albedo;
layout(location = 1) out ${uint ? 'uvec4' : 'vec4'} inter;
void main() {
${texel(full)}
  ${albedoOut}
  inter = ${uint ? 'uvec4(floatBitsToUint(h), byteOf(metal), byteOf(emit), 0u)' : 'vec4(h, float(byteOf(metal)), float(byteOf(emit)), 0.0)'};
}
`;
    pass2 = head + normalOf + `
uniform highp ${uint ? 'usampler2D' : 'sampler2D'} H;
out vec4 normals;
float at(int x, int y) { return ${uint ? 'uintBitsToFloat(texelFetch(H, ivec2(x, y), 0).x)' : 'texelFetch(H, ivec2(x, y), 0).x'}; }
void main() {
  ${wrapped}
  uvec2 n = normalBytes(at(L0, p.y), at(R0, p.y), at(p.x, D0), at(p.x, U0));
  ${uint ? 'uvec4' : 'vec4'} t = texelFetch(H, p, 0);
  normals = vec4(unorm(n.x), unorm(n.y), unorm(uint(t.y)), unorm(uint(t.z)));
}
`;
  }
  // Means (optional pass): each texel's diffuse and emitted contributions
  // before the bytes, as run()'s last loop, into two RGBA32F targets.
  const means = head + `
layout(location = 0) out vec4 diffuse;
layout(location = 1) out vec4 emitted;
void main() {
${texel(full)}
  float share = 1.0 - DIV(float(byteOf(metal)), 510.0), e = float(byteOf(emit));
  vec3 v = vec3(sat(c0), sat(c1), sat(c2));
  vec3 l = vec3(MUL(MUL(v.x, v.x), ${glslLit(1 / side ** 2)}), MUL(MUL(v.y, v.y), ${glslLit(1 / side ** 2)}), MUL(MUL(v.z, v.z), ${glslLit(1 / side ** 2)}));
  diffuse = vec4(MUL(l.x, share), MUL(l.y, share), MUL(l.z, share), 0.0);
  emitted = vec4(MUL(MUL(l.x, e), ${glslLit(f32(4 / 255))}), MUL(MUL(l.y, e), ${glslLit(f32(4 / 255))}), MUL(MUL(l.z, e), ${glslLit(f32(4 / 255))}), 0.0);
}
`;
  const reduce = `#version 300 es
precision highp float;
uniform highp sampler2D S;
uniform int N; // block side
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) * N;
  vec4 s = vec4(0.0);
  for (int j = 0; j < N; j++) for (int i = 0; i < N; i++) s += texelFetch(S, p + ivec2(i, j), 0);
  o = s;
}
`;
  return {vertex: VERTEX, pass1, pass2, means, reduce,
    info: {layer, side, strategy, intermediate, slope: k, instructions: ops.map(o => o.name),
      passes: intermediate == 'recompute' ? 1 : 2}};
}

// ------------------------------------------------------------------ JS emulation

// Rust's results in float32 JavaScript, from the same statements: checks the
// compiler's reading of the program without a GPU.
export function emulate(bytes, {side}) {
  const ops = decode(bytes);
  const body = statements(js, ops);
  const fn = new Function('F', 'abs', 'mn', 'sat', 'noise', 'cells', 'rnd', 'wrapi', 'unit', 'x', 'y', `
    let r0=0,r1=0,r2=0,r3=0,r4=0,r5=0,r6=0,r7=0,c0=0.5,c1=0.5,c2=0.5,gloss=0,metal=0,emit=0,h=0;
    ${body.join('\n')}
    return [h, c0, c1, c2, gloss, metal, emit];`);
  const F = f32, mn = (a, b) => a < b ? a : b, sat = (x) => x < 0 ? 0 : x > 1 ? 1 : x;
  const hash = (x) => {
    x = (x ^ x >>> 16) >>> 0;
    x = Math.imul(x, 0x7feb352d) >>> 0;
    x = (x ^ x >>> 15) >>> 0;
    x = Math.imul(x, 0x846ca68b) >>> 0;
    return (x ^ x >>> 16) >>> 0;
  };
  const rnd = (x, y, s) => {
    const row = hash((y + Math.imul(s, 0x85ebca6b)) >>> 0);
    return F(F(hash((Math.imul(x, 0x9e3779b1) ^ row) >>> 0)) * 2 ** -32);
  };
  const wrapi = (i, n) => ((i % n) + n) % n;
  const unit = x => (x = F(x - Math.floor(x))) < 1 ? x : 0;
  const smooth = (t) => F(F(t * t) * F(3 - F(2 * t)));
  const lerpf = (a, b, t) => F(a + F(F(b - a) * t));
  const noise = (x, y, f, o, seed) => {
    let sum = 0, amp = 1, tot = 0;
    for (let i = 0; i < o; i++) {
      const u = F(x * f), v = F(y * f);
      const xi = Math.floor(u), yi = Math.floor(v);
      const fx = smooth(F(u - xi)), fy = smooth(F(v - yi));
      const [x0, y0, x1, y1] = [wrapi(xi, f), wrapi(yi, f), wrapi(xi + 1, f), wrapi(yi + 1, f)];
      const s = (seed + i) >>> 0;
      sum = F(sum + F(amp * lerpf(lerpf(rnd(x0, y0, s), rnd(x1, y0, s), fx), lerpf(rnd(x0, y1, s), rnd(x1, y1, s), fx), fy)));
      tot = F(tot + amp);
      f *= 2;
      amp *= 0.5;
    }
    return F(sum / tot);
  };
  const cells = (x, y, n, mode, seed) => {
    const u = F(x * n), v = F(y * n);
    let f1 = 9, f2 = 9, id = 0;
    const cx = Math.floor(u), cy = Math.floor(v);
    for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) {
      const gx = wrapi(cx + i, n), gy = wrapi(cy + j, n);
      const px = F(cx + i + rnd(gx, gy, seed)), py = F(cy + j + rnd(gx, gy, seed + 99));
      const d = F(Math.sqrt(F(F(F(px - u) * F(px - u)) + F(F(py - v) * F(py - v)))));
      if (d < f1) {
        f2 = f1; f1 = d; id = rnd(gx, gy, seed + 7);
      } else if (d < f2) f2 = d;
    }
    return mode == 0 ? f1 : mode == 1 ? F(f2 - f1) : id;
  };
  const tp = side * side, k = slope(ops, side);
  const height = new Float32Array(tp), colour = new Float32Array(tp * 3);
  const albedo = new Uint8Array(tp * 4), normals = new Uint8Array(tp * 4);
  const byte = (v) => Math.trunc(F(v * 255));
  for (let py = 0; py < side; py++) {
    const y = F((py + 0.5) / side);
    for (let px = 0; px < side; px++) {
      const i = py * side + px, x = F((px + 0.5) / side);
      const [h, c0, c1, c2, gloss, metal, emit] = fn(F, Math.abs, mn, sat, noise, cells, rnd, wrapi, unit, x, y);
      height[i] = h;
      colour.set([c0, c1, c2], i * 3);
      albedo.set([byte(sat(c0)), byte(sat(c1)), byte(sat(c2)), byte(gloss)], i * 4);
      normals[i * 4 + 2] = byte(metal);
      normals[i * 4 + 3] = byte(emit);
    }
  }
  const mean = new Float32Array(6), inv = F(1 / tp);
  const share = (x) => Number.isInteger(Math.log2(tp)) ? F(x * inv) : F(x / tp);
  for (let py = 0; py < side; py++) {
    for (let px = 0; px < side; px++) {
      const i = py * side + px;
      const right = px + 1 == side ? 0 : px + 1, left = px == 0 ? side - 1 : px - 1;
      const up = (py + 1) % side, down = (py + side - 1) % side;
      const dx = F(height[py * side + right] - height[py * side + left]);
      const dy = F(height[up * side + px] - height[down * side + px]);
      const nx = F(-dx * k), ny = F(-dy * k);
      const l = F(1 / F(Math.sqrt(F(F(F(nx * nx) + F(ny * ny)) + 1))));
      normals[i * 4] = Math.trunc(F(F(F(F(nx * l) * 0.5) + 0.5) * 255));
      normals[i * 4 + 1] = Math.trunc(F(F(F(F(ny * l) * 0.5) + 0.5) * 255));
      const metal = F(1 - F(normals[i * 4 + 2] / 510)), emit = normals[i * 4 + 3];
      for (let j = 0; j < 3; j++) {
        const v = sat(colour[i * 3 + j]), l2 = share(F(v * v));
        mean[j] = F(mean[j] + F(l2 * metal));
        mean[3 + j] = F(mean[3 + j] + F(F(l2 * emit) * F(4 / 255)));
      }
    }
  }
  return {albedo, normals, height, colour, mean};
}
