import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {openPage, readable} from './page.mjs';
import {drive} from './frame.mjs';
import {lampSizes, readLamps} from '../tools/lamps.mjs';
import {readLayout} from '../tools/layout.mjs';

// The lamps of the packed page (#217, #337, ADR-0106), walked with the real
// movement: which of them light each room, and that none switches on or off.
const layout = readLayout(readFileSync(new URL('../src/layout.rs', import.meta.url), 'utf8'));
const map = JSON.parse(readFileSync(new URL('../assets/maps/assemblies/terminal.json', import.meta.url)));
const rooms = Object.fromEntries(map.rooms.map(r => [r.id, r.at.map(v => v / 100)]));
const DOORWAY = 30.5, CHARGED = [100, 2];
const {js: source, wasm} = openPage();
const names = ['hall A', 'hall B', 'hall C', 'hall D', 'bay', 'passage 1', 'passage 2', 'stores',
  'fork', 'fork west', 'fork north', 'fork south', 'cargo north', 'cargo south',
  'join', 'join west', 'join north', 'join south', 'vault', 'vault back', 'a', 'node', 'store', 'b',
  'airlock', 'bay lab', 'cargo lab', 'corridor 1', 'corridor 2', 'stairs', 'strip a', 'strip b', 'ramp'];
// The failing tube, and the lamp behind the airlock's shut inner door.
const FLICKERS = 3, HIDDEN = 24;
// The rooms by their number among the lists: `npm run maps` prints them in this order.
const hosts = ['corridor', 'service-bay', 'passage-a', 'passage-b', 'first-bay', 'fork', 'cargo', 'join', 'vault', 'a', 'node', 'store', 'b', 'lock', 'porch', 'bay lab', 'cargo lab'];
// Live power of each lamp at full: 12 times the intensity its theme gives it.
const full = name => 12 * (/^(fork|join) west/.test(name) ? .5 : /^(fork|join) /.test(name) ? .3 : /^corridor /.test(name) ? .9 :
  {'bay lab': 4, 'cargo lab': 4, 'hall A': 4, 'hall B': 2, 'hall C': 3.5, bay: 1.8, 'passage 1': 3, 'passage 2': 3, fork: 2.4, join: 2.4, 'cargo north': 4, 'cargo south': 2, vault: 2, 'vault back': 4, stores: 3}[name] ?? 1.7);
const sizes = lampSizes();
const setOf = bits => names.filter((_, i) => bits[i >> 5] >>> i & 1);

function game() {
  const e = drive(new WebAssembly.Instance(new WebAssembly.Module(readable(wasm))).exports);
  e.init();
  const f = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_FRAME), layout.FRAME_LEN);
  const read = () => readLamps(new Uint32Array(e.memory.buffer, e.ptr(layout.PTR_LAMPS), sizes.words), sizes);
  // The lamps whose shadow maps the page draws again in this frame.
  const stale = () => setOf(new Uint32Array(e.memory.buffer, e.ptr(layout.PTR_STALE), 2));
  const step = (x = 0, y = 0, turn = 0) => e.step(.05, 0, x, y, turn, 0, 1);
  // Walks to a place, calling each() after every step.
  const go = ([x, y], each = () => {}) => {
    for (let i = 0; i < 800; i++) {
      const d = [x - f[16], y + f[18]], l = Math.hypot(...d);
      if (l < .02) return;
      const k = Math.min(1, l / .225) / l;
      step(d[0] * k, d[1] * k);
      each();
    }
    assert.fail(`blocked at ${f[16]}, ${f[18]} going to ${x}, ${y}`);
  };
  return {e, f, read, stale, step, go};
}

// The bay door blown open, and the player in front of it.
function open(g) {
  g.go([0, 11.75]);
  g.e.interact();
  for (let i = 0; i < 40; i++) g.step();
  g.go([0, 25.5]);
  assert.equal(g.e.shoot(...CHARGED), 0);
  assert.ok(g.e.shoot(...CHARGED) > 0);
  g.step();
}

test('no lamp changes on a walk through every doorway both ways', () => {
  const g = game(), {f, read, step, go, stale} = g;
  let steps = 0;
  const same = () => {
    for (const {light, power, broken} of read().lamps) {
      if (light == FLICKERS) continue;
      const expected = light == HIDDEN ? 0 : full(names[light]);
      assert.ok(Math.abs(power - expected) < 1e-3 && !broken, `${names[light]} at ${power} from ${f[16]}, ${-f[18]}`);
    }
    steps++;
  };
  step();
  same();
  open(g);
  const {lists} = read(), list = id => lists[hosts.indexOf(id)].map(i => names[i]);
  // Its own lamps, those of the rooms it opens onto and those that fade past a doorway.
  const fades = {
    corridor: ['hall A', 'hall B', 'hall C', 'hall D', 'bay', 'passage 1'],
    fork: ['fork', 'fork west', 'fork north', 'fork south', 'stores', 'corridor 1'],
    'service-bay': ['bay', 'bay lab'],
    cargo: ['cargo north', 'cargo south', 'cargo lab', 'corridor 1', 'corridor 2'],
    join: ['join', 'join west', 'join north', 'join south', 'corridor 2'],
    vault: ['vault', 'vault back', 'join', 'join north'],
    a: ['a', 'strip a'], node: ['node', 'store', 'strip a', 'strip b'], store: ['node', 'store'], b: ['b', 'strip b'],
  };
  for (const [id, lamps] of Object.entries(fades)) for (const lamp of lamps) assert.ok(list(id).includes(lamp), `${id} lacks ${lamp}`);
  const upper = ['a', 'b', 'node', 'store', 'strip a', 'strip b'];
  assert.ok(!list('cargo').some(name => upper.includes(name)), 'no tunnel light in the hall');
  assert.ok(!list('node').some(name => !upper.includes(name)), 'no light from below in the tunnel');
  // They cast no shadows, so they would shine through the walls beside a doorway.
  assert.ok(!hosts.some(id => list(id).some(name => ['stairs', 'ramp'].includes(name))), 'the lamps on the slopes stay there');
  // Walking and turning draw no shadow map again. Taking the health and the boost does:
  // each is gone from the level.
  const walked = () => {
    same();
    if (!(f[layout.WORLD_CHANGES] & layout.WORLD_REBUILT)) assert.deepEqual(stale(), [], `at ${f[16]}, ${-f[18]}`);
  };
  for (const id of ['fork', 'cargo', 'join', 'vault', 'join', 'b', 'node', 'store', 'node', 'a', 'fork', 'a', 'node', 'b', 'join', 'cargo', 'fork']) {
    go([rooms[id][0], rooms[id][1] + DOORWAY], walked);
    assert.equal(hosts[f[layout.ROOM]], id);
    for (let turn = 0; turn < 32; turn++) {
      step(0, 0, Math.PI / 16);
      walked();
    }
  }
  assert.ok(steps > 1000, `${steps} steps`);
  // The hall's floods cast shadows, each into a map of its own; the tunnel's strips do not.
  const layers = read().lamps.map(({layer}) => layer);
  assert.deepEqual(layers.filter(layer => layer >= 0), Array.from({length: sizes.shadows}, (_, i) => i));
  assert.ok(layers[names.indexOf('cargo south')] >= 0 && layers[names.indexOf('strip a')] < 0);
});

test('a shadow map is drawn again only when something moves in its light', () => {
  const g = game(), {step, go, stale, read} = g;
  step();
  // The first frame draws them all, and the next none.
  assert.deepEqual(stale(), names);
  for (let i = 0; i < 40; i++) {
    step();
    assert.deepEqual(stale(), []);
  }
  go([0, 11.75], () => assert.deepEqual(stale(), []));
  // The lift: while it moves, the lamps of both sides whose light gets as far as its slab.
  g.e.interact();
  const ride = new Set();
  let frames = 0;
  for (let i = 0; i < 60; i++) {
    step();
    stale().forEach(name => ride.add(name));
    frames += stale().length > 0;
  }
  assert.ok(frames > 3 && !stale().length, `${frames} frames`);
  const {lists, lamps} = read(), slab = {x: 1.5, z: [-12.3, -12.1]};
  const reaches = ({at: [x, , z], radius}) => Math.hypot(Math.max(0, Math.abs(x) - slab.x), Math.max(0, slab.z[0] - z, z - slab.z[1])) < radius * layout.SHADOW_REACH;
  const sides = ['corridor', 'service-bay'].flatMap(id => lists[hosts.indexOf(id)].filter(i => reaches(lamps[i])).map(i => names[i]));
  assert.deepEqual([...ride].sort(), [...new Set(sides)].sort());
  assert.ok(ride.size < 8 && ride.has('bay') && ride.has('hall A') && !ride.has('bay lab') && !ride.has('hall C') && !ride.has('fork'));
});

test('a shot corridor lamp goes dark alone', () => {
  const {e, f, read, step} = game();
  step();
  const before = read().lamps;
  // Aim at panel C (light 2) from the spawn point.
  const lamp = [0, 1, 2].map(k => e.light_at(2, k));
  const d = lamp.map((v, k) => v - f[16 + k]);
  e.step(0, 0, 0, 0, Math.atan2(d[0], -d[2]), -Math.atan2(d[1], Math.hypot(d[0], d[2])), 1);
  assert.equal(e.shoot(...CHARGED) > 0, true);
  assert.equal(e.broken_lights(), 1 << 2);
  e.step(0, 0, 0, 0, 0, 0, 1);
  read().lamps.forEach(({light, power, broken}, i) => {
    assert.equal(broken, +(light == 2), names[light]);
    if (light != FLICKERS) assert.equal(power, light == 2 ? 0 : before[i].power, names[light]);
  });
  const changes = f[layout.WORLD_CHANGES];
  assert.ok(changes & layout.LAMPS_CHANGED && changes & layout.ROOM_RELIT, `${changes}`);
});

test('diffusers carry their lamp in the mesh, and the terminal probes hold light', () => {
  const {e} = game();
  const mesh = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_VERTICES), e.mesh_count() * layout.VERTEX_STRIDE);
  const found = new Set();
  for (let i = 0; i < mesh.length; i += layout.VERTEX_STRIDE) {
    const m = mesh[i + 8] % layout.LAYER_SPAN;
    assert.notEqual(m, 4, 'no diffuser without a lamp');
    if (m < 16 || m >= 80) continue;
    const light = m - 16;
    found.add(light);
    for (const k of [0, 1, 2]) assert.ok(Math.abs(mesh[i + k] - e.light_at(light, k)) < 1, `diffuser of ${names[light]}`);
  }
  assert.deepEqual([...found].sort((a, b) => a - b), names.map((_, i) => i));
  const [w, h, d] = JSON.parse(/\[(22,30,2)\]/.exec(source)[0]);
  const fill = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_FILL), w * h * d * 4);
  for (let i = 0; i < fill.length; i += 4) assert.ok(fill[i] > 0 && fill[i + 1] > 0 && fill[i + 2] > 0);
});
