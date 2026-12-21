import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {corridorForward, corridorVector} from '../src/weapon-reflection.js';

const shader = readFileSync(new URL('../src/shaders/gun.frag', import.meta.url), 'utf8');

test('weapon reflections follow the corridor at neutral and quarter-turn camera poses', () => {
  const neutral = new Float32Array(16), diagonal = new Float32Array(16), quarterTurn = new Float32Array(16);
  neutral[14] = -1;
  diagonal[12] = Math.SQRT1_2;
  diagonal[14] = -Math.SQRT1_2;
  quarterTurn[12] = 1;
  const forward = corridorForward(neutral), halfway = corridorForward(diagonal), turned = corridorForward(quarterTurn);
  assert.deepEqual(forward, [0, -1]);
  assert.deepEqual(turned, [1, 0]);
  assert.ok(Math.abs(halfway[0] - Math.SQRT1_2) < 1e-6 && Math.abs(halfway[1] + Math.SQRT1_2) < 1e-6);

  assert.deepEqual(corridorVector([0, 1, 0], forward), [0, 1, 0]);
  assert.deepEqual(corridorVector([1, 0, 0], forward), [0, 0, -1]);
  assert.deepEqual(corridorVector([0, 0, 1], forward), [1, 0, 0]);
  const midway = corridorVector([1, 0, 0], halfway);
  assert.ok(Math.abs(midway[0] - Math.SQRT1_2) < 1e-6 && midway[1] == 0 && Math.abs(midway[2] + Math.SQRT1_2) < 1e-6);
  assert.deepEqual(corridorVector([1, 0, 0], turned), [1, 0, 0]);
  assert.deepEqual(corridorVector([0, 0, 1], turned), [0, 0, 1]);
  assert.match(shader, /vec3 corridorR=vec3\(forward\.x\*r\.x\+right\.x\*r\.z,r\.y,forward\.y\*r\.x\+right\.y\*r\.z\);/);
});

