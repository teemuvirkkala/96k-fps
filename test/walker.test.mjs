import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {readLayout} from '../tools/layout.mjs';
import {starter} from './frame.mjs';

// Issue #215: enemies with legs. No level has one yet, so this builds the
// `walker` map (WALKER=1): the level with a strider that walks from the fork up
// the stairs, through the upper rooms, down the ramp and back through the hall.
const target = 'target/walker';
const messages = execFileSync('cargo', ['build', '--locked', '--release', '--target-dir', target,
  '--message-format=json-render-diagnostics'], {env: {...process.env, WALKER: '1'}, encoding: 'utf8'});
const {out_dir} = messages.trim().split('\n').map(line => JSON.parse(line)).find(m => m.reason == 'build-script-executed');
const layout = readLayout(readFileSync(out_dir + '/layout.rs', 'utf8'));
const newGame = starter(new WebAssembly.Module(readFileSync(target + '/wasm32-unknown-unknown/release/game.wasm')));
const {legs} = JSON.parse(readFileSync('assets/enemies/strider.json', 'utf8'));
const FOOT = .05; // FOOT in src/entity.rs
const FRAMES = [1000 / 120, 1000 / 60, 1000 / 30];

// The walker as the page draws it, in gameplay axes: its body, and per leg the
// hip, the knee, the lowest point of the foot and the vertices.
function walker(w) {
  const rows = new Float32Array(w.memory.buffer, w.ptr(layout.PTR_ENEMIES), 16 * (4 + 1 + 2 * legs.length)).slice(4 * 16);
  const row = i => rows.subarray(16 * i, 16 * i + 16);
  const point = (m, down) => [0, 2, 1].map(k => (m[9 + k] - m[3 + k] * down) * (k == 2 ? -1 : 1));
  return {
    rows,
    at: point(row(0), 0),
    legs: legs.map((leg, i) => {
      const [upper, lower] = [row(1 + 2 * i), row(2 + 2 * i)], foot = point(lower, leg.lower / 100);
      return {hip: point(upper, 0), knee: point(lower, 0), foot: [foot[0], foot[1], foot[2] - FOOT]};
    }),
  };
}
const distance = (a, b) => Math.hypot(...a.map((v, k) => v - b[k]));

test('walker: the same walk and the same hit at 30, 60 and 120 frames per second', () => {
  // The launcher kills it as it leaves its post, seen from the spawn.
  const d = [-.35 - 1.5, 34.5 - 32, .9 - 1.65];
  const shoot = [
    w => w.look(Math.atan2(d[0], d[1]), -Math.atan2(d[2], Math.hypot(d[0], d[1])), 1),
    w => w.weapon_select(2, 2),
    w => w.weapon_event(1, 950),
    w => w.weapon_event(0, 951),
  ];
  const play = (step, script) => {
    const w = newGame(256), log = [];
    let events = 0;
    const actions = [...script.map((act, i) => [[1, 2, 950, 951][i], act])];
    for (let i = 1; i * step < 14001; i++) {
      while (actions.length && actions[0][0] <= i * step) actions.shift()[1](w);
      w.draw(i * step);
      events |= new Float32Array(w.memory.buffer, w.ptr(layout.PTR_FRAME), layout.FRAME_LEN)[layout.ENEMY_EVENTS];
      // Frames of every rate fall on whole tenths of a second.
      if (Math.abs(i * step / 100 - Math.round(i * step / 100)) < 1e-6) {
        w.draw(Math.round(i * step));
        log.push([...walker(w).rows]);
      }
    }
    return {log, events};
  };
  const walks = FRAMES.map(step => play(step, []));
  assert.equal(walks[0].log.length, 140);
  assert.ok(distance(walks[0].log[0].slice(9, 12), walks[0].log.at(-1).slice(9, 12)) > 8, 'it walks');
  const kills = FRAMES.map(step => play(step, shoot));
  for (const [what, runs] of [['walk', walks], ['kill', kills]])
    for (const run of runs.slice(1)) assert.deepEqual(run, runs[0], what);
  assert.equal(walks[0].events, 0);
  assert.equal(kills[0].events, layout.CRAWLER_DIES);
  assert.deepEqual(kills[0].log.at(-1), kills[0].log.at(-10), 'a wreck lies still');
  assert.equal(kills[0].log.at(-1)[14], 0, 'and dark');
  assert.ok(kills[0].log.at(-1)[10] < -.4, 'on folded legs');
});

test('walker: it walks its whole route on planted feet and jointed legs', () => {
  const w = newGame(256);
  w.draw(w.now + 20);
  const home = walker(w).at;
  let before = walker(w), highest = 0, planted = 0, n = 0;
  for (let left = false; ; n++) {
    assert.ok(n < 60 * 120, `still on its way at ${before.at}`);
    w.draw(w.now + 1000 / 60);
    const now = walker(w), still = now.legs.map((leg, i) => distance(leg.foot, before.legs[i].foot) < 1e-3);
    assert.ok(now.rows.every(Number.isFinite));
    now.legs.forEach((leg, i) => {
      assert.ok(Math.abs(distance(leg.hip, leg.knee) - legs[i].upper / 100) < 1e-3, 'the upper limb keeps its length');
    });
    // The first frame after a landing still draws the end of the step.
    planted += still.some(Boolean);
    highest = Math.max(highest, now.at[2]);
    before = now;
    left ||= distance(now.at, home) > 10;
    if (left && distance(now.at, home) < .5) break;
  }
  assert.ok(Math.abs(highest - 4) < .05, `up to ${highest} m`);
  assert.ok(planted > .9 * n, `a foot stands in ${planted} of ${n} frames`);
});
