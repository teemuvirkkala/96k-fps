// Issue #396: a recipe names a detail map that the page has anyway, and how much of it to keep.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DETAILS, detailConstants} from '../tools/detail.mjs';
import {minify} from '../tools/glsl-min.mjs';
import {shaderSource} from '../tools/glsl.mjs';
import {withNeeds} from '../tools/modules.mjs';

const modules = withNeeds(['level']), FILES = ['room.vert', 'room.frag'];
const filled = names => {
  const constants = detailConstants(names, modules);
  return FILES.map(file => shaderSource(file).replace(/\bPART_[A-Z_]+\b/g, name => constants[name] ?? name).replace(/\/\/.*/g, ''));
};

test('a detail map is one that Rust takes too, made by a module of the page', () => {
  const [, names] = /DETAIL_SOURCES: \[&str; \d+\] = (\[.*?\]);/.exec(readFileSync('src/maps.rs', 'utf8'));
  assert.deepEqual(Object.keys(DETAILS), JSON.parse(names));
  assert.throws(() => detailConstants(['rust'], modules), /^Error: Unknown detail map rust, must be one of room-detail$/);
  assert.throws(() => detailConstants(['room-detail'], ['lighting']), /^Error: The detail map room-detail needs the module materials, which this page leaves out$/);
  assert.doesNotThrow(() => detailConstants([], []), 'a page without it asks for nothing');
});

test('no recipe that asks for less leaves the shaders as they were', () => {
  const [vertex, fragment] = filled([]);
  assert.match(vertex, /glow = Q\.x \* Q\.x \* mix/);
  assert.doesNotMatch(fragment, /uniform vec2 Q|kept/);
  assert.doesNotMatch(readFileSync('target/shaders.json', 'utf8'), /kept\(|PART_/);
});

test('a strength adds no sampler, read or varying, and one uniform that the vertices had', () => {
  const [off, on] = [[], ['room-detail']].map(filled);
  const count = (texts, pattern) => texts.map(text => text.match(pattern)?.length ?? 0);
  for (const pattern of [/\bsampler\w+/g, /\btexture\w*\(/g, /^(flat )?(in|out) /gm]) assert.deepEqual(count(on, pattern), count(off, pattern));
  assert.deepEqual(count(on, /uniform vec2 Q;/g), [1, 1]);
  assert.match(on[0], /glow = mod\(Q\.x, 2\.\) \* mod\(Q\.x, 2\.\) \* mix/);
  assert.match(on[1], /micro \*= kept\(\);/);
});

test('the small shaders keep the name that the page sets', () => {
  const {plain} = JSON.parse(readFileSync('target/shaders.json', 'utf8')), on = detailConstants(['room-detail'], modules);
  const edit = (text, from, to) => (assert.equal(text.split(from).length, 2, from), text.replace(from, () => to));
  const small = minify({
    'room.vert': edit(plain['room.vert'], 'Q.x*Q.x*', `${on.PART_GLOW}*${on.PART_GLOW}*`),
    'room.frag': edit(edit(plain['room.frag'], 'void main(){', on.PART_DETAIL_INPUT + 'void main(){'), 'micro=vec3(0);', 'micro=vec3(0);' + on.PART_DETAIL),
  });
  assert.match(small['room.vert'], /mod\(Q\.x,2\.\)/);
  assert.match(small['room.frag'], /floor\(Q\.x\*\.5\)/);
  for (const file of FILES) assert.match(small[file], /uniform vec2 ([^;]*,)?Q\b/);
});

test('a glow and a strength come apart again in the shader', () => {
  // As mod(Q.x, 2.) and kept() do, with the floats of Rust and the GPU.
  for (let strength = 0; strength <= 100; strength++) for (const glow of [0, .2, .5, .75, 1]) {
    const x = Math.fround(Math.fround(glow) + 2 * (100 - strength));
    assert.ok(Math.abs(x - 2 * Math.floor(x / 2) - glow) < 2e-5);
    assert.ok(Math.abs(1 - Math.floor(x * .5) * .01 - strength / 100) < 1e-9);
  }
});
