// Shows what 16-bit arithmetic does to a shader on a machine that ignores
// mediump, as desktops and SwiftShader do.
//
//   halve(source) -> {text, rounded, operations}
//
// text is the shader with every float operation that GLSL ES 3.00 lets run in
// mediump or lowp rounded to a half float. An operation takes the highest
// precision of its operands, and literals have none, so where a result is stored
// does not matter. rounded and operations count what it found.
//
// It takes the worst that GLSL allows: a phone may keep more bits, never fewer.
//   - results round to the nearest half, with the steps inside normalize(),
//     mix(), pow() and the like rounded too
//   - over 65504 becomes infinity, and under 2^-14 becomes 0
// Integers keep 32 bits, although GLSL lets mediump ones have 16.
import {join, parse, print, splitDirectives} from './glsl-min.mjs';

const VECTORS = ['vec2', 'vec3', 'vec4'], FLOATS = ['float', ...VECTORS];
const MATRICES = {mat2: 2, mat3: 3, mat4: 4, mat3x2: 3, mat3x4: 3, mat4x3: 4};

// Overloads let one name take every type, so the rewriter needs no types.
const HELPERS = [
  // Nearest, ties to even, on the bits: 10 of the 23 in the mantissa stay.
  // Without branches, since a software renderer compiles this at every use.
  // big has all its bits set where the result overflows; NaN stays NaN.
  ...[['float', 'uint', (a, b) => `${a}>=${b}`], ...VECTORS.map((t) => [t, 'u' + t, (a, b) => `greaterThanEqual(${a},${b})`])]
      .map(([t, u, atLeast]) => `${t} half_(${t} x) {
    ${u} b = floatBitsToUint(x), a = b & 0x7fffffffu, r = (a + 0xfffu + (a >> 13 & 1u)) & 0xffffe000u;
    ${u} big = ~(${u}(${atLeast('r', `${u}(0x47800000u)`)}) - 1u);
    r *= ${u}(${atLeast('r', `${u}(0x38800000u)`)});
    return uintBitsToFloat(r & ~big | max(a, 0x7f800000u) & big | b & 0x80000000u);
  }`),
  ...Object.entries(MATRICES).map(([t, columns]) =>
    `${t} half_(${t} m) { return ${t}(${Array.from({length: columns}, (_, i) => `half_(m[${i}])`)}); }`),
  ...['bool', 'int', 'uint'].flatMap((t) => [t, ...[2, 3, 4].map((n) => t[0] + 'vec' + n)])
      .map((t) => `${t} half_(${t} x) { return x; }`),
  // The built-ins that take several steps.
  `float half_dot(vec2 a, vec2 b) { return half_(half_(a.x * b.x) + half_(a.y * b.y)); }
  float half_dot(vec3 a, vec3 b) { return half_(half_dot(a.xy, b.xy) + half_(a.z * b.z)); }
  float half_dot(vec4 a, vec4 b) { return half_(half_dot(a.xyz, b.xyz) + half_(a.w * b.w)); }
  vec3 half_cross(vec3 a, vec3 b) { return half_(half_(a.yzx * b.zxy) - half_(a.zxy * b.yzx)); }
  float half_length(float a) { return abs(a); }`,
  ...VECTORS.map((t) => `float half_length(${t} a) { return half_(sqrt(half_dot(a, a))); }
  ${t} half_normalize(${t} a) { return half_(a * half_(inversesqrt(half_dot(a, a)))); }`),
  ...FLOATS.map((t) => `${t} half_pow(${t} a, ${t} b) { return half_(exp2(half_(b * half_(log2(a))))); }`),
  ...FLOATS.flatMap((t) => [...new Set([t, 'float'])].map((k) =>
    `${t} half_mix(${t} a, ${t} b, ${k} s) { return half_(a + half_(half_(b - a) * s)); }
  ${t} half_smoothstep(${k} a, ${k} b, ${t} x) {
    ${t} s = half_(clamp(half_(half_(x - a) / half_(b - a)), 0., 1.));
    return half_(half_(s * s) * half_(3. - half_(2. * s)));
  }`)),
].join('\n');
const STEPS = new Set(['dot', 'cross', 'length', 'normalize', 'pow', 'mix', 'smoothstep']);

const isFloat = (type) => /^(?:float|vec|mat)/.test(type), isSampler = (type) => type.includes('sampler');

// `low` is true for mediump and lowp, false for highp and null for a constant.
const highest = (...all) => all.includes(false) ? false : all.includes(true) ? true : null;

// everything: takes all floats as mediump, whatever the shader says. That breaks
// the picture, which shows that a comparison would notice.
export function halve(source, {everything = false} = {}) {
  const {directives, macros, body} = splitDirectives(source), {program} = parse(body, macros);
  // What a fragment shader starts with.
  const defaults = {float: false, sampler2D: true, samplerCube: true};
  const symbols = new Map(), functions = new Map(), given = new Set();
  let rounded = 0, operations = 0, returns = null;

  const lowOf = ({qualifiers, type}) => {
    if (!isFloat(type) && !isSampler(type)) return null;
    if (everything) return true;
    const own = qualifiers.find((q) => /^(?:high|medium|low)p$/.test(q));
    return own ? own != 'highp' : defaults[isFloat(type) ? 'float' : type] ?? false;
  };
  const half = (e) => {
    rounded++;
    return {k: 'call', callee: 'half_', args: [e], low: true};
  };
  const halfIf = (low, e) => low ? half(e) : e;

  // Rewrites an expression from the inside and notes its precision. target: it
  // is written to, so it must stay as it is.
  function expression(e, target) {
    if (!e) return e;
    const set = (low) => Object.assign(e, {low});
    switch (e.k) {
      case 'number': case 'bool': return set(null);
      case 'name':
        set(typeof e.symbol == 'object' ? symbols.get(e.symbol) ?? null : e.symbol.startsWith('gl_') ? false : null);
        return halfIf(!target && given.has(e.symbol), e);
      case 'index':
        e.object = expression(e.object, true);
        e.index = expression(e.index);
        return halfIf(!target && e.object.low, set(e.object.low));
      case 'field':
        e.object = expression(e.object, target);
        return set(e.object.low);
      case 'unary': case 'post':
        e.value = expression(e.value, /\+\+|--/.test(e.op));
        return set(e.value.low);
      case 'comma':
        e.left = expression(e.left);
        e.right = expression(e.right);
        return set(e.right.low);
      case 'ternary':
        for (const key of ['test', 'yes', 'no']) e[key] = expression(e[key]);
        return set(highest(e.yes.low, e.no.low));
      case 'binary':
        e.left = expression(e.left);
        e.right = expression(e.right);
        if (!/^[-+*/]$/.test(e.op)) return set(null);
        set(highest(e.left.low, e.right.low));
        operations++;
        return halfIf(e.low, e);
      case 'assign': {
        e.left = expression(e.left, true);
        e.right = expression(e.right);
        set(e.left.low);
        if (!e.low) return e;
        // a op= b stores the rounded a op b.
        if (e.op != '=') {
          operations++;
          e.right = {k: 'binary', op: e.op.slice(0, -1), left: e.left, right: e.right};
          e.op = '=';
        }
        e.right = half(e.right);
        return e;
      }
      case 'call': {
        e.args = e.args.map((a) => expression(a));
        if (typeof e.callee == 'object') {
          const {parameters, low} = functions.get(e.callee);
          e.args = e.args.map((a, i) => halfIf(parameters[i], a));
          return set(low);
        }
        if (e.callee == 'textureSize') return set(null);
        const sampled = /^(?:texture|texelFetch)/.test(e.callee);
        set(sampled ? e.args[0].low : highest(...e.args.map((a) => a.low)));
        operations++;
        if (e.low && STEPS.has(e.callee)) e.callee = 'half_' + e.callee;
        return halfIf(e.low, e);
      }
      default: throw Error('Unknown expression ' + e.k);
    }
  }

  function declare(s) {
    const low = lowOf(s);
    for (const d of s.list) {
      symbols.set(d.symbol, low);
      // An array is rounded where it is read. A constant outside a function may
      // not call one.
      if (returns != null && d.init) {
        d.init = expression(d.init);
        if (!s.dims.length && !d.dims.length) d.init = halfIf(low, d.init);
        if (low) s.qualifiers = s.qualifiers.filter((q) => q != 'const');
      }
      // Values from outside have not been rounded yet.
      if (low && isFloat(s.type) && s.qualifiers.some((q) => q == 'in' || q == 'uniform') && !s.dims.length && !d.dims.length) given.add(d.symbol);
    }
  }

  function statement(s) {
    switch (s?.k) {
      case 'precision': {
        const [word, precision, type] = s.text.split(' ');
        if (word == 'precision' && type in {float: 1} || isSampler(type ?? '')) defaults[type] = precision != 'highp';
        break;
      }
      case 'function':
        functions.set(s.symbol, {low: lowOf(s), parameters: s.params.map(lowOf)});
        for (const p of s.params) if (p.symbol) symbols.set(p.symbol, lowOf(p));
        returns = lowOf(s) ?? false;
        statement(s.body);
        returns = null;
        break;
      case 'declare': declare(s); break;
      case 'uniforms': s.members.forEach(declare); break;
      case 'block': s.body.forEach(statement); break;
      case 'if': s.test = expression(s.test); statement(s.yes); statement(s.no); break;
      case 'for':
        statement(s.init);
        s.test = expression(s.test);
        s.step = expression(s.step);
        statement(s.body);
        break;
      case 'do': statement(s.body); s.test = expression(s.test); break;
      case 'return': if (s.value) s.value = halfIf(returns, expression(s.value)); break;
      case 'expression': s.value = expression(s.value); break;
    }
  }
  program.forEach(statement);
  return {text: [...directives, 'precision highp float;', HELPERS, join(print(program))].join('\n'), rounded, operations};
}
