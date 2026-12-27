import test from 'node:test';
import assert from 'node:assert/strict';
import {checkPrograms} from '../src/core/render.js';
import {startPrograms as startLevel} from '../src/modules/level/scene.js';
import {lit, outdoorPrograms, startPrograms} from '../src/applications/game/programs.js';

test('every program starts before the first one is waited for', (t) => {
  const env = {DIAGNOSTICS: false, IV: '#define PART 0\n', IF: '#define PART 0\n', location: {hash: ''}, FS: '#define CUBIC 1.\n#define METAL true\n#define SKY false\n#define REFLECT false\n', GF: 'gun\n#define SKY false\n#define REFLECT false\n'};
  for (const name of ['VS', 'GV', 'SV', 'DF', 'PV', 'PF', 'BV', 'BF']) env[name] = name;
  for (const [key, value] of Object.entries(env)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {configurable: true, writable: true, value});
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
  const calls = [], sources = [];
  let made = 0, broken;
  const gl = new Proxy({
    createProgram: () => ++made,
    shaderSource: (_, source) => sources.push(source),
    getProgramParameter: (p) => p != broken,
    getProgramInfoLog: (p) => 'log ' + p,
  }, {get: (o, k) => (...args) => (calls.push(k), o[k]?.(...args))});
  const programs = startPrograms(gl);
  // Any question about a shader or a program would wait for the driver.
  assert.deepEqual(calls.filter((name) => name.startsWith('get')), []);
  assert.equal(calls.at(-1), 'flush');
  assert.equal(calls.filter((name) => name == 'linkProgram').length, 8);
  assert.equal(sources.filter((s) => s.includes('METAL true')).length, 1);
  assert.equal(sources.filter((s) => s.includes('METAL false')).length, 1);
  // Nothing of the island, no daylight in what draws the level (ADR-0102), and no
  // reflections, which are a setting (reflections.js).
  assert.ok(!sources.some((s) => /PART|SKY true|REFLECT true/.test(s)));
  checkPrograms(gl, programs);
  assert.equal(calls.filter((name) => name == 'getProgramParameter').length, 8);
  // One of the two room programs, which sit in a list of their own.
  broken = programs.rooms[1];
  assert.throws(() => checkPrograms(gl, programs), (error) => error == 'log ' + broken);
  // A page without more starts the level's three alone.
  calls.length = 0;
  assert.deepEqual(Object.keys(startLevel(gl)).sort(), ['depth', 'rooms']);
  assert.equal(calls.filter((name) => name == 'linkProgram').length, 3);
  // With reflections: both rooms' and the gun's, in the order createReflections takes.
  const from = made;
  sources.length = 0;
  lit(gl, false, true).forEach((start, i) => assert.equal(start(), from + i + 1));
  assert.deepEqual(['METAL true', 'METAL false', 'gun', 'SKY true', 'REFLECT true'].map((s) => sources.filter((text) => text.includes(s)).length), [1, 1, 1, 0, 3]);
  // The island's, which src/applications/game/island.js starts after these: the rooms and the gun again in daylight,
  // then its own eight with a vertex and a fragment shader each.
  const before = made;
  sources.length = 0;
  outdoorPrograms(gl).forEach((start, i) => assert.equal(start(), before + i + 1));
  assert.deepEqual(['METAL true', 'METAL false', 'SKY true', 'SKY false', ...[0, 1, 2, 3, 4, 5, 6, 7].map((n) => 'PART ' + n)]
      .map((s) => sources.filter((text) => text.includes(s)).length), [1, 1, 3, 0, 2, 2, 2, 2, 2, 2, 2, 2]);
});
