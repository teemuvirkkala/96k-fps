// The depth pass of ADR-0091: what drawVisible asks of WebGL, and that the two
// programs of a pass place their vertices alike.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {drawVisible} from '../src/modules/level/scene.js';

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
    const draw = () => draws.push({...now});
    drawVisible(gl, 'depth', draw, () => {
      gl.useProgram('shade');
      draw();
    });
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

test('the two room programs share out every material, by the same list', () => {
  // room.vert drops a program's other surfaces, and room.frag finishes layers 2
  // and 3, which slabs (6 and 8) use too.
  const {plain} = JSON.parse(readFileSync(new URL('../target/shaders.json', import.meta.url)));
  const [, test, metal] = /if\((F\*\((.*?)\?1\.:-1\.\)<0\.)\)gl_Position=vec4\(2,2,2,1\);/.exec(plain['room.vert']);
  assert.ok(test);
  const picks = Function('l', `return ${metal}`);
  const finished = Array.from({length: 45}, (_, m) => m).filter((m) => picks(m));
  assert.deepEqual(finished, [2, 3, 6, 8]);
  assert.match(plain['room.frag'], /#define METAL true\n/);
  assert.match(plain['room.frag'], /bool slab=METAL&&\(M==6\.\|\|M==8\.\);mediump float K=1\.;float layer=slab\?2\.:M>=9\.\?7\.:M;/);
});
