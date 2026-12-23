// The depth pass of ADR-0091: what drawVisible asks of WebGL, and that the two
// programs of a pass place their vertices alike.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {drawVisible} from '../src/render.js';

// The draws of one pass with the state each one saw, and the state it left.
function record(hash) {
  globalThis.location = {hash};
  const now = {colour: true, write: true, compare: 'LESS'}, draws = [];
  const gl = {
    LESS: 'LESS', LEQUAL: 'LEQUAL',
    useProgram: (p) => now.program = p,
    colorMask: (r, g, b, a) => now.colour = r && g && b && a,
    depthMask: (on) => now.write = on,
    depthFunc: (f) => now.compare = f,
  };
  try {
    drawVisible(gl, 'depth', 'shade', () => draws.push({...now}));
  } finally {
    delete globalThis.location;
  }
  return {draws, left: now};
}
const usual = {colour: true, write: true, compare: 'LESS', program: 'shade'};

test('depth goes first, and shading then writes none', () => {
  const {draws, left} = record('');
  assert.deepEqual(draws, [
    {colour: false, write: true, compare: 'LESS', program: 'depth'},
    {colour: true, write: false, compare: 'LEQUAL', program: 'shade'},
  ]);
  assert.deepEqual(left, usual);
});

test('#nodepth shades straight away', () => {
  const {draws, left} = record('#nodepth');
  assert.deepEqual([draws, left], [[usual], usual]);
});

test('both programs of a pass compute the same position', () => {
  const {plain, small} = JSON.parse(readFileSync(new URL('../target/shaders.json', import.meta.url)));
  for (const set of [plain, small]) for (const file of ['room.vert', 'gun.vert']) assert.match(set[file], /;invariant gl_Position;/, file);
});
