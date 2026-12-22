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


test('the weapon takes its light from the room panels, not a fixed key light (ADR-0060)', () => {
  // The same light rows and live power as room.frag, one loop over every panel.
  assert.match(shader, /uniform vec4 L\[LIGHT_ROWS\];/);
  assert.match(shader, /uniform vec3 E;/);
  assert.match(shader, /for\(int i=0;i<LIGHT_COUNT;i\+\+\)\{/);
  assert.match(shader, /vec4 c=L\[i\+LIGHT_COUNT\];/);
  assert.match(shader, /c\.rgb\*c\.w\*/);
  // Panels reach weapon space through the same corridor basis as reflections.
  assert.match(shader, /vec3 s=vec3\(dot\(d\.xz,forward\),d\.y,dot\(d\.xz,right\)\)\/dist/);
  assert.doesNotMatch(shader, /vec3 sun=/);
  // Highlights aim at the nearest point of each panel, as in room.frag.
  assert.match(shader, /vec2 hp=clamp\(corridorR\.xz\*\(d\.y\/max\(corridorR\.y,\.001\)\)-d\.xz,-vec2\(\.6,\.3\),vec2\(\.6,\.3\)\);/);
  // Bounce light comes from the room's probes, mapped as room.frag maps them.
  assert.match(shader, /uniform highp sampler3D I;/);
  // Past the bay the frame's own value at the eye takes over (ADR-0063).
  assert.match(shader, /sh\[i\]=mix\(texture\(I,\(pg\+vec3\(i\*9,0,0\)\)\/vec3\(27,6,13\)\),vec4\(A\[i\],0,0,0\),A\.w\);/);
  assert.match(shader, /reflected\*=dot\(vec4\(1,0,0,0\)\*sh,/);
  const overlay = readFileSync(new URL('../src/overlay.js', import.meta.url), 'utf8');
  assert.match(overlay, /gl\.uniform4fv\(roomLights, frame, FRAME_LIGHTS_START, FRAME_LIGHTS_LEN\)/);
  const game = readFileSync(new URL('../src/game.js', import.meta.url), 'utf8');
  assert.match(game, /relit\(F\)/);
});
