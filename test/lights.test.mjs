import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inflateRawSync} from 'node:zlib';
import {names as exported, readable} from './page.mjs';
import {drive} from './frame.mjs';
import {readLayout} from '../tools/layout.mjs';

// The light slots of the packed page (#217, ADR-0064), walked with the real
// movement: which lights each view shades, and that none switches on or off.
const layout = readLayout(readFileSync(new URL('../src/layout.rs', import.meta.url), 'utf8'));
const map = JSON.parse(readFileSync(new URL('../assets/maps/assemblies/terminal.json', import.meta.url)));
const rooms = Object.fromEntries(map.rooms.map(r => [r.id, r.at.map(v => v / 100)]));
const SLOTS = layout.FRAME_LIGHTS_LEN / 8, BANK = layout.FRAME_LIGHTS_LEN / 2, DOORWAY = 30.5;
const CHARGED = [100, 2];
// Boxes per light can grow with the level, and then the frame grows at its end.
const html = readFileSync(new URL('../dist/index.html', import.meta.url));
const n = Number(/slice\(-(\d+)\)/.exec(html.toString('latin1'))[1]);
const payload = inflateRawSync(html.subarray(html.length - n));
const js = payload[0] | payload[1] << 8 | payload[2] << 16;
const source = payload.subarray(3, 3 + js).toString();
const LENGTH = Number(new RegExp(`new Float32Array\\([\\w$]+,[\\w$]+\\.${exported.ptr}\\(3\\),(\\d+)\\)`).exec(source)[1]);
const CLIPS = (LENGTH - layout.FRAME_CLIP_START) / SLOTS;
const names = ['hall A', 'hall B', 'hall C', 'hall D', 'bay', 'passage 1', 'passage 2', 'stores',
  'fork', 'fork west', 'fork north', 'fork south', 'cargo north', 'cargo south',
  'join', 'join west', 'join north', 'join south', 'vault', 'vault back', 'a', 'node', 'store', 'b',
  'airlock', 'corridor 1', 'corridor 2', 'strip a', 'strip b'];
// Live power of each lamp at full: 12 times the intensity its theme gives it.
const full = name => 12 * (/^(fork|join) west/.test(name) ? .5 : /^(fork|join) /.test(name) ? .3 : /^corridor /.test(name) ? .9 :
  {fork: 2.4, join: 2.4, 'cargo north': 4, 'cargo south': 2, vault: 2, 'vault back': 4, stores: 3}[name] ?? 1.7);
const BRIGHTEST = full('cargo north');

function game() {
  const e = drive(new WebAssembly.Instance(new WebAssembly.Module(readable(payload.subarray(3 + js)))).exports);
  e.init();
  const f = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_FRAME), LENGTH);
  // [light, live power, casts shadows, broken] per slot; light -1 when empty.
  const slots = () => Array.from({length: SLOTS}, (_, i) => {
    const row = layout.FRAME_CLIP_START + i * CLIPS;
    return [f[row + 11], f[layout.FRAME_LIGHTS_START + BANK + i * 4 + 3], f[row + 9], f[row + 10]];
  });
  const lit = () => slots().filter(s => s[1] > 0).map(s => names[s[0]]).sort();
  const wait = () => { for (let i = 0; i < 12; i++) e.step(.05, 0, 0, 0, 0, 0, 1); };
  return {e, f, slots, lit, wait};
}

test('each view shades the lights ahead of it, first those of its own room', () => {
  const {e, f, slots, lit} = game();
  let last = null, worst = 0;
  const step = (x, y, turn = 0) => {
    e.step(.05, 0, x, y, turn, 0, 1);
    const now = slots();
    last?.forEach(([light, power], i) => {
      // The failing tube (3) really does switch.
      const [next, live] = now[i];
      const limit = BRIGHTEST * .126;
      if (light == next && light != 3) worst = Math.max(worst, Math.abs(power - live));
      if (light != next && light != 3) assert.ok(power < limit, `${names[light]} cut at ${power}`);
      if (light != next && next != 3) assert.ok(live < limit, `${names[next]} popped to ${live}`);
    });
    last = now;
  };
  // Stand still while lights fade, checked like any other step.
  const rest = () => { for (let i = 0; i < 12; i++) step(0, 0); };
  const go = ([x, y]) => {
    for (let i = 0; i < 800; i++) {
      const d = [x - f[16], y + f[18]], l = Math.hypot(...d);
      if (l < .02) return;
      const k = Math.min(1, l / .225) / l;
      step(d[0] * k, d[1] * k);
    }
    assert.fail(`blocked at ${f[16]}, ${f[18]} going to ${x}, ${y}`);
  };
  const at = (id, dx = 0, dy = 0) => [rooms[id][0] + dx, rooms[id][1] + DOORWAY + dy];

  step(0, 0);
  assert.deepEqual(lit().filter(l => l != 'hall D'), ['bay', 'hall A', 'hall B', 'hall C', 'passage 1']);
  go([0, 11.75]);
  e.interact();
  for (let i = 0; i < 16; i++) step(0, 0);
  // The lamp past the fork, 13 m ahead, not those behind the player.
  go([.4, 24.6]);
  for (let i = 0; i < 16; i++) step(0, 0);
  assert.ok(lit().includes('corridor 1'), `from the passage: ${lit()}`);
  go([0, 25.5]);
  assert.equal(e.shoot(...CHARGED), 0);
  assert.ok(e.shoot(...CHARGED) > 0);

  // The lights that reach the room. Those ahead of the player are always lit,
  // and so is the room's own first lamp. The rest may give way to one farther
  // ahead. After a turn the lights ahead have two fades to come up.
  const reach = {
    fork: ['fork', 'fork west', 'fork north', 'fork south', 'stores', 'corridor 1'],
    cargo: ['cargo north', 'cargo south', 'corridor 1', 'corridor 2'],
    join: ['join', 'join west', 'join north', 'join south', 'vault', 'corridor 2'], vault: ['join', 'join north', 'vault', 'vault back'],
    a: ['a', 'strip a'], node: ['node', 'store', 'strip a', 'strip b'], store: ['node', 'store'], b: ['b', 'strip b'],
  };
  const upper = ['a', 'b', 'node', 'store', 'strip a', 'strip b'];
  const seen = {};
  for (const id of ['fork', 'cargo', 'join', 'vault', 'join', 'b', 'node', 'store', 'node', 'a', 'fork', 'a', 'node', 'b', 'join', 'cargo', 'fork']) {
    go(at(id));
    const views = [];
    for (let turn = 0; turn < 4; turn++) {
      for (let i = 0; i < 16; i++) step(0, 0);
      const set = lit(), yaw = turn * Math.PI / 2;
      for (const [k, name] of reach[id].entries()) {
        const lamp = names.indexOf(name);
        const ahead = (e.light_at(lamp, 0) - f[16]) * Math.sin(yaw) - (e.light_at(lamp, 2) - f[18]) * Math.cos(yaw);
        if (k && ahead < 1) continue;
        assert.ok(set.includes(name), `${id}, turn ${turn} lacks ${name}: ${set}`);
        const [, power] = slots().find(s => names[s[0]] == name);
        assert.ok(Math.abs(power - full(name)) < 1e-3, `${name} at ${power}`);
      }
      views.push(set);
      step(0, 0, Math.PI / 2);
    }
    seen[id] = views;
  }
  assert.ok(!seen.cargo.flat().some(name => upper.includes(name)), 'no tunnel light in the hall');
  assert.ok(!seen.node.flat().some(name => !upper.includes(name)), 'no light from below in the tunnel');
  // Looking back from the fork, the passage's lamp has the slot of one behind.
  assert.ok(!seen.fork[0].includes('passage 2') && seen.fork[2].includes('passage 2'), `${seen.fork[2]}`);
  // 50 ms of a 0.4 s fade is an eighth of the brightest light.
  assert.ok(worst <= BRIGHTEST * .126, `largest step ${worst}`);
  rest();
  // The hall's floods cast shadows; the tunnel's strips do not.
  const shadows = prefix => slots().filter(s => names[s[0]]?.startsWith(prefix)).map(s => s[2]);
  for (const [stops, prefix, expected] of [[['cargo'], 'cargo', [1, 1]], [['join', 'b', 'node'], 'strip', [0, 0]]]) {
    for (const id of stops) go(at(id));
    rest();
    assert.deepEqual(shadows(prefix), expected);
  }
});

test('a shot corridor lamp goes dark alone, in its slot and in its diffuser', () => {
  const {e, f, slots, wait} = game();
  const glow = () => Array.from(new Float32Array(e.memory.buffer, e.ptr(layout.PTR_LAMPS), names.length * 3));
  wait();
  const before = slots(), diffusers = glow();
  // Aim at panel C (light 2) from the spawn point.
  const lamp = [0, 1, 2].map(k => e.light_at(2, k));
  const d = lamp.map((v, k) => v - f[16 + k]);
  e.step(0, 0, 0, 0, Math.atan2(d[0], -d[2]), -Math.atan2(d[1], Math.hypot(d[0], d[2])), 1);
  assert.equal(e.shoot(...CHARGED) > 0, true);
  assert.equal(e.broken_lights(), 1 << 2);
  e.step(0, 0, 0, 0, 0, 0, 1);
  const after = slots(), dark = glow();
  before.forEach(([light, power], i) => {
    const now = after.find(s => s[0] == light);
    assert.ok(now, `${names[light]} kept its slot`);
    assert.equal(now[3], +(light == 2), 'broken flag');
    if (light != 3) assert.equal(now[1], light == 2 ? 0 : power, names[light]);
  });
  names.forEach((name, i) => {
    if (i == 3) return;
    assert.deepEqual(dark.slice(i * 3, i * 3 + 3), i == 2 ? [0, 0, 0] : diffusers.slice(i * 3, i * 3 + 3), name);
  });
});

test('diffusers carry their lamp in the mesh, and the terminal probes hold light', () => {
  const {e} = game();
  const mesh = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_VERTICES), e.mesh_count() * layout.VERTEX_STRIDE);
  const found = new Set();
  for (let i = 0; i < mesh.length; i += layout.VERTEX_STRIDE) {
    const m = mesh[i + 8];
    assert.notEqual(m, 4, 'no diffuser without a lamp');
    if (m < 16) continue;
    const light = m - 16;
    found.add(light);
    for (const k of [0, 1, 2]) assert.ok(Math.abs(mesh[i + k] - e.light_at(light, k)) < 1, `diffuser of ${names[light]}`);
  }
  assert.deepEqual([...found].sort((a, b) => a - b), names.map((_, i) => i));
  const [w, h, d] = JSON.parse(/\[(20,30,2)\]/.exec(source)[0]);
  const fill = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_FILL), w * h * d * 4);
  for (let i = 0; i < fill.length; i += 4) assert.ok(fill[i] > 0 && fill[i + 1] > 0 && fill[i + 2] > 0);
});
