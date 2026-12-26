import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const shader = readFileSync(new URL('../src/applications/game/shaders/gun.frag', import.meta.url), 'utf8');

// Runs a scalar GLSL function from gun.frag as JavaScript, so the tests check
// what it computes instead of how it is spelled.
const builtins = {
  min: Math.min, max: Math.max, fract: x => x - Math.floor(x), mix: (a, b, t) => a + (b - a) * t,
  smoothstep: (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  },
};
function glsl(name, scope = {}) {
  const [, args, body] = new RegExp(`^float ${name}\\(([^)]*)\\)\\{([^]*?)^\\}`, 'm').exec(shader);
  const all = {...builtins, ...scope};
  return Function(...Object.keys(all), `return (${args.replace(/\bfloat /g, '')}) => {${body.replace(/\bfloat /g, 'let ')}}`)(...Object.values(all));
}
const detailVisibility = glsl('detailVisibility'), stripe = glsl('stripe', {detailVisibility});

test('detail fades out between 0.3 and 1 pattern per pixel', () => {
  assert.equal(detailVisibility(.3), 1);
  assert.ok(Math.abs(detailVisibility(.65) - .5) < 1e-12);
  assert.equal(detailVisibility(1), 0);
});

test('stripes are sharp up close, repeat, soften with the pixel and end at their mean', () => {
  // The grip's ribs: dark for half the period, then bright.
  const grip = (c, w) => stripe(c, w, .5, .5, .5);
  for (const n of [-3, 0, 7]) {
    assert.equal(grip(n + .4, .001), 0);
    assert.equal(grip(n + .6, .001), 1);
  }
  assert.ok(grip(.4, .29) > 0 && grip(.4, .29) < .5, 'the edge is as wide as the pixel');
  // The cable's braid: a ramp over most of the period.
  const braid = (c, w) => stripe(c, w, .05, .93, .88);
  assert.equal(braid(.04, .001), 0);
  assert.ok(Math.abs(braid(.49, .001) - .5) < 1e-6);
  assert.equal(braid(.94, .001), 1);
  for (const c of [0, .3, .5, .9]) for (const w of [1, 5]) {
    assert.equal(grip(c, w), .5);
    assert.equal(braid(c, w), .88);
  }
  // A still surface has no footprint; the smoothstep must keep a width.
  assert.ok(Number.isFinite(grip(.5, 0)));
});

test('derivatives come before the material branches, and there is no random noise', () => {
  const body = shader.slice(shader.indexOf('void main'));
  assert.ok(body.lastIndexOf('fwidth(') < body.indexOf('if(M==1.){'));
  assert.equal(shader.match(/\bfwidth\(/g).length, body.match(/\bfwidth\(/g).length, 'no helper hides one');
  assert.doesNotMatch(shader, /\b(?:noise|hash|rand)\w*\(/i);
  // The seam filters its two edges itself.
  assert.match(shader, /mix\(\.012,seamInner,seamVisibility\)/);
  assert.match(shader, /mix\(\.0015,\.15\*\(seamOuter-seamInner\),seamVisibility\)/);
});
