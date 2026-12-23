import test from 'node:test';
import assert from 'node:assert/strict';
import {checkPrograms, startPrograms} from '../src/render.js';

test('every program starts before the first one is waited for', (t) => {
  const env = {DIAGNOSTICS: false, ISLAND: true, IV: '#define PART 0\n', IF: '#define PART 0\n', location: {hash: ''}, FS: '#define CUBIC 1.\n#define METAL true\n'};
  for (const name of ['VS', 'GV', 'GF', 'SV', 'SF', 'PV', 'PF', 'BV', 'BF']) env[name] = name;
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
  assert.equal(calls.filter((name) => name == 'linkProgram').length, 12);
  assert.equal(sources.filter((s) => s.includes('METAL true')).length, 1);
  assert.equal(sources.filter((s) => s.includes('METAL false')).length, 1);
  // The island's four, with a vertex and a fragment shader each.
  for (const part of [0, 1, 2, 3]) assert.equal(sources.filter((s) => s.includes('PART ' + part)).length, 2);
  checkPrograms(gl, programs);
  assert.equal(calls.filter((name) => name == 'getProgramParameter').length, 12);
  // One of the two room programs, which sit in a list of their own.
  broken = programs.rooms[1];
  assert.throws(() => checkPrograms(gl, programs), (error) => error == 'log ' + broken);
});
