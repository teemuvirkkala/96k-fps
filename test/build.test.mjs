import {launchRay} from '../src/applications/game/bolt.js';
import {weapons} from '../src/applications/game/weapons.js';
// Checks dist/index.html (run `npm test`, which builds first).
import {runInNewContext} from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {EXIT, drive, frameOf, layout, rayOf, sealIn, starter} from './frame.mjs';
import {exportNames} from '../tools/wasm.mjs';
import {asPage, names, openPage, readable, untilPlayable} from './page.mjs';
// Shot profiles from the recipes: [damage, piercing].
const NORMAL = [3, 0], CHARGED = [100, 2], SNIPER = [10, 1], HEAVY = [200, 3];

const BUDGET = 96 * 1024;
// Unpacked the same way as by its boot script.
const {html, js, wasm} = openPage();
const module = new WebAssembly.Module(readable(wasm));
// load() has no level yet, for tests of generation; newGame() has one.
const load = (now = 0) => drive(new WebAssembly.Instance(module).exports, now);
const newGame = starter(module);

// SHA-256 of the generated textures, vertices, bounce light and contact map. Content changes on purpose
// change it: update the value with the one this test prints.
const GOLDEN = '73b345559d17bb9488a698887d9293ea14710dc9bbc3983b21f1f94ff1fc3d06';

test('the page fits in 96 KiB', () => {
  assert.ok(html.length <= BUDGET, `${html.length} bytes`);
});

test('attachment builders and assembly names stay on the host', () => {
  assert.doesNotMatch(js, /invalid vent rings|invalid launcher bands|mount outside tube|invalid base assemblies|fasteners|weaponMeshes|\bwarps\b|\bparts\b|\bplate\b|\bbevel\b/);
});

test('the page holds each shader once, although the depth passes share some', () => {
  const {small} = JSON.parse(readFileSync(new URL('../target/shaders.json', import.meta.url)));
  for (const [file, text] of Object.entries(small)) assert.equal(js.split('`' + text + '`').length, 2, file);
});

test('#bilinear can switch off cubic magnification in room.frag', () => {
  // scene.js replaces this exact text (ADR-0055); the shader must keep it once.
  assert.equal(js.split('#define CUBIC 1.').length, 2);
  assert.match(js, /CUBIC 1",\s*"CUBIC "\s*\+\s*\+\(location\.hash\s*!=\s*"#bilinear"\)/);
});

test('the payload unpacks into the JS and a wasm module that needs no imports', () => {
  assert.match(js, /WebAssembly\.instantiate/);
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(wasm)), []);
});

test('the page shortens every Wasm export name, and nothing else differs from dist/game.wasm', () => {
  const built = readFileSync(new URL('../dist/game.wasm', import.meta.url));
  assert.ok(readable(wasm).equals(built));
  assert.deepEqual(exportNames(wasm), exportNames(built).map(name => names[name]));
  for (const [name, short] of Object.entries(names)) {
    // The page starts with raise and build, so init may have a longer one.
    assert.ok(short.length == 1 || name == 'init', name);
    assert.doesNotMatch(js, new RegExp(`\\.${name}\\b`));
  }
});

test('shared layout constants fold into production JS without runtime metadata', () => {
  for (const name of [...Object.keys(layout), 'LAMP_COUNT', 'LAMP_STRIDE', 'LAMP_BUFFER', 'SHADOW_COUNT', 'PART_ROWS', 'FILL_SIZE']) {
    assert.doesNotMatch(js, new RegExp(`\\b${name}\\b`));
  }
  assert.match(js, /new Float32Array\([^;]+,50\)/);
  assert.match(js, /new Float32Array\([^,]+,[^,]+,[A-Za-z_$][\w$]*\*9\)/);
});

// Fixed selectors, slots and geometry intentionally do not follow layout.rs.
test('production vertices encode a rib triangle at nine-float intervals', () => {
  const e = newGame(), count = e.mesh_count();
  assert.equal(count % 3, 0);
  const vertices = new Float32Array(e.memory.buffer, e.ptr(2), count * 9);
  const rib = Float32Array.of(
      5.65, 1, -8.3, -1, 0, 0, -4.15, 0, 2,
      5.65, 1, -7.7, -1, 0, 0, -3.85, 0, 2,
      5.65, 3.2, -7.7, -1, 0, 0, -3.85, 1, 2);
  // Positions are sums of centimetres, so they may round differently.
  const same = at => rib.every((v, i) => Math.abs(vertices[at + i] - v) < 1e-5);
  assert.ok(Array.from({length: count / 3}, (_, i) => i * 27).some(same));
});

test('five pipes clear the ribs and the low return runs through the buttresses', () => {
  const e = newGame(), count = e.mesh_count();
  const v = new Float32Array(e.memory.buffer, e.ptr(2), count * 9);
  let ends = 0, low = 0;
  for (let i = 0; i < v.length; i += 9) {
    if (v[i + 8] % layout.LAYER_SPAN !== 3 || Math.abs(v[i + 2]) !== 12) continue;
    if (v[i + 1] < 1) {
      assert.ok(Math.abs(Math.hypot(v[i] + 5.2, v[i + 1] - .55) - .18) < .001);
      low++;
      continue;
    }
    ends++;
    assert.ok(Math.abs(v[i]) < 5.57 && v[i + 1] > 2.1);
  }
  assert.equal(ends, 5 * 10 * 6);
  assert.equal(low, 10 * 6);

  // No buttress triangle may span the return's clearance at any crossing.
  for (const z of [-8, 0, 8]) {
    for (let i = 0; i < v.length; i += 27) {
      if (v[i + 8] % layout.LAYER_SPAN !== 2 || Math.abs(v[i + 2] - z) > .31) continue;
      const overlaps = (j, center, half) => {
        const a = v[i + j], b = v[i + j + 9], c = v[i + j + 18];
        return Math.min(a, b, c) < center + half && Math.max(a, b, c) > center - half;
      };
      assert.ok(!(overlaps(0, -5.2, .2) && overlaps(1, .55, .2)),
        `blocked return at z=${z}`);
    }
  }
});

test('production shot hits the front of the closed door', () => {
  const e = newGame();
  const f = frameOf(e);
  // Strafe right from spawn for 100 ms at 4.5 m/s, then aim straight down -Z.
  e.step(.1, 0, 1, 0, 0, 0, 1);
  e.settle();
  f.fill(NaN, 22, 25);
  e.shoot(...CHARGED);
  for (const [axis, expected] of [.45, 1.65, -12.1].entries()) {
    assert.ok(Math.abs(f[22 + axis] - expected) < .001, `hit axis ${axis}: ${f[22 + axis]}`);
  }
});

test('packed movement actions merge with the stick before normalization', () => {
  const e = newGame();
  const f = frameOf(e);
  e.step(.1, 1 | 4, .27, -.41, 0, 0, 1);
  e.settle();
  const x = 1.27, z = .59, length = Math.hypot(x, z);
  assert.ok(Math.abs(f[16] - .45 * x / length) < 1e-5, `x: ${f[16]}`);
  assert.ok(Math.abs(f[18] - (10 - .45 * z / length)) < 1e-5, `z: ${f[18]}`);
});

test('diagnostic hooks and diagnostic wasm exports stay out of the packed game', () => {
  assert.doesNotMatch(js, /\bcapture\b|DIAGNOSTICS/);
  // Parameter names can disappear while a runtime hook survives minification.
  assert.match(js, /\.shaderSource\(/);
  assert.doesNotMatch(js, /\.shader\(/);
  const e = load();
  assert.equal(e.texture_size, undefined);
  assert.equal(e.ptr(7), e.ptr(6), 'production height selector falls back to contact');
  assert.equal(e.ptr(-1), e.ptr(6), 'unknown selector falls back to contact');
});

test('256 maps use compact layers and reuse memory', () => {
  const e = load();
  const vertices = e.init(256);
  assert.ok(vertices > 0);
  assert.equal(e.ptr(1) - e.ptr(0), 10 * 256 ** 2 * 4);
  const bytes = e.memory.buffer.byteLength;
  const deck = () => new Uint8Array(e.memory.buffer, e.ptr(0), 256 ** 2 * 4);
  const first = deck().slice();
  assert.ok(first.some(Boolean));
  assert.equal(e.init(256), vertices);
  assert.equal(e.memory.buffer.byteLength, bytes);
  assert.deepEqual(deck(), first);
});

test('1024 maps are opt-in and a new game reuses their memory', () => {
  const small = load(), large = load();
  small.init();
  large.init(1024);
  const bytes = (e) => e.memory.buffer.byteLength, layer = (e, side) =>
    new Uint8Array(e.memory.buffer, e.ptr(0), side * side * 4);
  assert.ok(bytes(large) > bytes(small) + 3 * 10 * 512 * 512 * 8, 'only the 1024 choice grows the maps');
  const grown = bytes(large);
  large.init(1024);
  assert.equal(bytes(large), grown, 'a new game at the same size reuses the maps');
  // Every 2 x 2 block of the 1024 deck averages close to the 512 texel it covers.
  const a = layer(small, 512), b = layer(large, 1024);
  let error = 0;
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
    let sum = 0;
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) sum += b[((2 * y + dy) * 1024 + 2 * x + dx) * 4 + 1];
    error += Math.abs(sum / 4 - a[(y * 512 + x) * 4 + 1]);
  }
  assert.ok(error / 512 ** 2 < 12, `mean green difference ${error / 512 ** 2}`);
});

// The same hash at the other texture sizes. #167 recorded them from the
// interpreter that dispatched per texel; update them with GOLDEN.
const SIZE_GOLDEN = {
  256: 'e9abe9ce324d4efb043cc3b4f88422cea9de6e2f0a8cefa6bb1ca90662558780',
  512: GOLDEN,
  1024: '293af3e1fd9e353bfcc38834a87050bd18966815990be125ebcdaea62dd18657',
};

// The first plant of each block of the island, as src/applications/game/island.rs lists them: block by
// block the tall ones, then the low ones. No export has the list, but the plants do.
function blockStarts(plants) {
  const {ISLAND_SIDE, ISLAND_ROW, ISLAND_STEP, ISLAND_SEAM, ISLAND_BLOCK} = layout, across = ISLAND_SIDE / ISLAND_BLOCK;
  const starts = new Uint16Array(2 * across * across + 1);
  let last = 0;
  for (let i = 0; i < plants.length; i += 4) {
    const y = -plants[i + 2] - EXIT, column = plants[i] / ISLAND_STEP + ISLAND_SIDE / 2, row = (y < 0 ? y + ISLAND_SEAM - ISLAND_STEP : y) / ISLAND_STEP + ISLAND_ROW;
    let block = Math.floor(row / ISLAND_BLOCK) * across + Math.floor(column / ISLAND_BLOCK);
    if (block < last) block += across * across;
    while (last < block) starts[++last] = i / 4;
  }
  return starts.fill(plants.length / 4, last + 1);
}

const contentHash = (e, nv, side) => {
  const mem = new Uint8Array(e.memory.buffer), textureBytes = 10 * side * side * 4;
  const hash = createHash('sha256')
      .update(mem.subarray(e.ptr(0), e.ptr(0) + textureBytes))
      .update(mem.subarray(e.ptr(1), e.ptr(1) + textureBytes))
      .update(mem.subarray(e.ptr(5), e.ptr(5) + 256 * 256 * 4))
      .update(mem.subarray(e.ptr(2), e.ptr(2) + nv * 9 * 4))
      .update(mem.subarray(e.ptr(4), e.ptr(4) + 27 * 6 * 13 * 4 * 4))
      .update(mem.subarray(e.ptr(6), e.ptr(6) + 256 * 512 * 4))
      .update(mem.subarray(e.ptr(9), e.ptr(9) + 20 * 25 * 2 * 4 * 4)); // the terminal's bounce light (ADR-0064)
  // The island outside (#157), which grows once the player is shut in the airlock.
  sealIn(e);
  return hash
      .update(mem.subarray(e.ptr(13), e.ptr(13) + 512 * 512 * 4 * 4))
      .update(mem.subarray(e.ptr(14), e.ptr(14) + 512 * 512 * 2))
      .update(mem.subarray(e.ptr(15), e.ptr(15) + e.island_count(0) * 4 * 4))
      .update(new Uint8Array(blockStarts(new Float32Array(e.memory.buffer, e.ptr(15), e.island_count(0) * 4)).buffer))
      .update(mem.subarray(e.ptr(18), e.ptr(18) + e.island_count(1) * 12 * 4)) // the plants' models
      .update(mem.subarray(e.ptr(19), e.ptr(19) + e.island_count(2) * 2))
      .digest('hex');
};

test('generation gives the same bytes every time', () => {
  const hashes = [0, 1].map(() => {
    const e = load();
    return contentHash(e, e.init(), 512);
  });
  assert.equal(hashes[0], hashes[1]);
  assert.equal(hashes[0], GOLDEN, `generated content changed: ${hashes[0]}`);
});

for (const side of [256, 512, 1024]) {
  test(`${side}² generation matches its recorded bytes, also on a new game`, () => {
    const e = load();
    for (let pass = 0; pass < 2; pass++) {
      const hash = contentHash(e, e.init(side), side);
      assert.equal(hash, SIZE_GOLDEN[side], `generated content changed at ${side}², pass ${pass}: ${hash}`);
    }
  });
}

// The compressed blocks (ADR-0066) of every layer at 256², and of a wall layer
// at 2048², where a whole set takes too long for this suite. Update them with
// GOLDEN, or when the encoder changes on purpose.
const BLOCK_GOLDEN = {
  ETC2: '95cb3cd62fa367a520431722cdee7bd0df16a7f62f143551a41d9bd035ff50cb',
  BC: '3a93b9f89dec9fd012d815107510eb35cadfb43528869a28d9a09135a3ce5cea',
};
for (const [name, etc] of [['ETC2', 1], ['BC', 0]]) test(`${name} blocks match their recorded bytes`, () => {
  const e = load(), hash = createHash('sha256');
  for (const [side, layer] of [...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(l => [256, l]), [2048, 8]]) {
    const n = e.encode_layer(side, layer, etc);
    assert.ok(n > 0);
    hash.update(new Uint8Array(e.memory.buffer, e.ptr(10), n));
  }
  const hex = hash.digest('hex');
  assert.equal(hex, BLOCK_GOLDEN[name], `compressed content changed: ${hex}`);
});

test('a start in steps, with frames in between, gives the same bytes as init', () => {
  const whole = load(), steps = load(), count = whole.init(256), layers = [];
  assert.equal(steps.raise(256), count);
  steps.raw.pause(steps.now);
  for (let i = 0; i < layout.BUILD_STEPS; i++) {
    layers.push(steps.build(i));
    // The loading screen draws while the lamps have no baked light yet.
    if (i % 5 == 0) steps.raw.frame(steps.now, 1);
  }
  assert.deepEqual(layers.filter(l => l >= 0).sort(), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 'says which layer is new');
  // Colours, normals and gloss, the detail tile, the mesh, the baked light and the terminal's.
  const side = 256 * 256 * 4, parts = [[0, 10 * side], [1, 10 * side], [5, side], [2, count * 36], [4, 27 * 6 * 13 * 16], [9, 20 * 25 * 2 * 16]];
  for (const [at, length] of parts) {
    const [a, b] = [whole, steps].map(e => Buffer.from(e.memory.buffer, e.ptr(at), length));
    assert.ok(a.equals(b), 'ptr ' + at);
    assert.ok(a.some(byte => byte), 'there is something to compare');
  }
});

test('the dark steel map is flat: room.frag draws its seams and rivets', () => {
  const e = load(), side = 256;
  e.init(side);
  const layer = 2 * side * side * 4, normals = new Uint8Array(e.memory.buffer, e.ptr(1) + layer, side * side * 4);
  assert.ok(normals.every((v, i) => i % 4 > 1 || v == 127), 'soft relief under the sharp one');
});

test('corridor lights keep their gains when the failing tube flickers', () => {
  const e = newGame();
  const f = frameOf(e);
  const lamps = new Float32Array(e.memory.buffer, e.ptr(8), 4 * 32), gains = [4, 2, 3.5, 2.5];
  let on = false, off = false;
  for (let step = 0; step < 200; step++) {
    e.step(.05, 0, 0, 0, 0, 0, 16 / 9);
    const dark = lamps[3 * 32 + 7] === 0;
    off ||= dark;
    on ||= !dark;
    for (let i = 0; i < 4; i++) {
      assert.equal(lamps[32 * i + 3], 12);
      const power = i === 3 && dark ? 0 : 12 * gains[i];
      assert.ok(Math.abs(lamps[32 * i + 7] - power) < 1e-5);
    }
  }
  assert.ok(on && off);
});

test('the player stays in the corridor and out of buttresses and cargo', () => {
  const e = newGame();
  const f = frameOf(e);
  for (let turn = 0; turn < 16; turn++) {
    e.step(0, 0, 0, 0, .4, 0, 1);
    for (let i = 0; i < 300; i++) {
      e.step(1 / 60, 0, Math.sin(i / 20), 1, 0, 0, 16 / 9);
      const [x, z] = [f[16], f[18]];
      assert.ok(Math.abs(x) <= 5 - .35 + 1e-4 && z >= -11.4 - 1e-4 && z <= 15.15 + 1e-4, `outside: ${x}, ${z}`);
      for (const pz of [-8, 0, 8]) assert.ok(!(Math.abs(x) > 4.6 - .34 && Math.abs(z - pz) < .3 + .34), `in a buttress: ${x}, ${z}`);
    }
  }
  assert.ok(f.slice(0, 48).every(Number.isFinite));
});

test('the contact map is dark only at contacts', () => {
  const e = newGame();
  const map = new Uint8Array(e.memory.buffer, e.ptr(6), 256 * 512 * 4);
  // Texel at (x, z) in metres, decoded as room.frag does.
  const at = (x, z) => {
    const i = 4 * (Math.floor((x + 6.4) / .05) + 256 * Math.floor((z + 12.8) / .05));
    return {floor: map[i] / 255 * .64 - .32, box: map[i + 1] / 255 * .64 - .32, height: map[i + 2] / 100};
  };
  const near = (a, b) => Math.abs(a - b) < .005;
  assert.ok(near(at(1.97, -6.4).floor, .025), 'floor beside a crate');
  assert.ok(near(at(0, 0).floor, .32), 'open floor');
  assert.ok(near(at(4.97, 3).floor, .025), 'floor at the kick plate');
  assert.ok(at(2.6, -6.4).floor < 0, 'under a crate');
  assert.ok(near(at(-3.88, 6.6).box, .025), 'lower crate beside the one on top');
  assert.ok(at(-3.4, 6.6).box < 0 && near(at(-3.4, 6.6).height, 2.1), 'top of the stack');
  assert.ok(near(at(-3.95, 6.6).height, 1.2) && near(at(-1, 6.6).height, 0), 'surface heights');
  assert.ok(near(at(2.6, -6.4).box, .32), 'nothing stands on a lone crate');
});

test('wall plates keep outer grooves and omit merged seams', () => {
  const e = newGame();
  const a = new Uint8Array(e.memory.buffer, e.ptr(0));
  for (const layer of [1, 8, 9]) {
    // Grooves fall below 60% of the base wall paint red channel.
    const dark = (x, y) => a[4 * ((layer * 512 + y) * 512 + x)] < 67 * .6;
    assert.ok(dark(0, 80) && dark(80, 0));
    assert.equal(dark(256, 80), layer !== 9);
    // Sample the plain right-hand panel to avoid the vent slots.
    assert.equal(dark(380, 256), layer === 1);
  }
});

test('seven wall profiles retain their characteristic contrast', () => {
  const e = newGame();
  const a = new Uint8Array(e.memory.buffer, e.ptr(0));
  // Compare red channel samples in the generator's 256-unit tile space.
  const red = (layer, x, y) => a[4 * ((layer * 512 + 2 * y) * 512 + 2 * x)];
  assert.ok(red(1, 12, 12) > red(1, 17, 12)); // bolt and socket
  assert.ok(red(1, 192, 12) > red(1, 192, 18)); // second frame
  assert.ok(red(1, 64, 192) < red(1, 64, 140)); // recess
  assert.equal(red(1, 154, 154), red(1, 192, 192)); // quiet painted face
  assert.ok(red(8, 40, 128) > red(8, 48, 128)); // rib
  assert.ok(red(8, 220, 128) > red(8, 226, 128)); // handle
  assert.ok(red(9, 64, 64) > red(9, 96, 64)); // diagonal brace
});

test('the lift door works from both sides and protects the threshold', () => {
  const e = newGame();
  const f = frameOf(e);
  const walk = (forward, steps, strafe = 0) => {
    for (let i = 0; i < steps; i++) e.step(.1, 0, strafe, forward, 0, 0, 1);
    return f[18];
  };
  e.step(0, 0, 0, 0, 0, 1);
  assert.equal(f[25] & 31, 0);
  e.interact(); // Out of reach at spawn.
  assert.ok(Math.abs(walk(1, 60) + 11.75) < .001);
  assert.equal(f[21], 1);
  e.interact();
  assert.ok(walk(1, 3) > -12);
  assert.equal(f[25] & 31, 1);
  assert.ok(f[20] > 0 && f[20] < 1.7);
  assert.ok(walk(1, 1) < -12);
  assert.equal(f[21], 0);
  e.interact(); // Standing under the door.
  walk(0, 8);
  assert.ok(f[20] > 3.7);
  walk(1, 3);
  assert.equal(f[21], -1);
  e.interact();
  walk(0, 8);
  assert.ok(Math.abs(walk(-1, 8) + 12.65) < .001);
  assert.equal(f[20], 0);
  e.interact();
  assert.ok(Math.abs(walk(1, 40) + 25.55) < .001);
  assert.equal(f[21], 0);
  assert.ok(walk(-1, 40) > -11);
});

test('only a full charge breaks cargo and clears its collision and contact', () => {
  const e = newGame(), count = e.mesh_count();
  const f = frameOf(e);
  const contact = new Uint8Array(e.memory.buffer, e.ptr(6), 256 * 512 * 4);
  const before = contact.slice();
  // f[25] is WORLD_CHANGES; bit 4 (PROBES_CHANGED) follows the failing tube.
  // Walk up to the single box to the right of spawn.
  for (let i = 0; i < 2; i++) e.step(.1, 0, 0, 1, 0, 0, 1);
  for (let i = 0; i < 8; i++) e.step(.1, 0, 1, 0, 0, 0, 1);
  assert.ok(Math.abs(f[16] - 2.95) < .001);
  e.step(0, 0, 0, 0, Math.PI / 2, .85, 1);
  assert.equal(e.shoot(...NORMAL), 0);
  assert.equal(f[25] & 3, 0);
  assert.equal(e.shoot(...SNIPER), 0);
  assert.equal(f[25] & 3, 0);
  assert.deepEqual(contact, before);
  const remaining = e.shoot(...CHARGED);
  assert.ok(remaining > 0 && remaining < count);
  assert.equal(f[25] & 11, 2 | 8); // bit 8 is CONTACT_CHANGED
  assert.notDeepEqual(contact, before);
  assert.equal(e.shoot(...CHARGED), 0);
  for (let i = 0; i < 3; i++) e.step(.1, 0, 0, 1, 0, 0, 1);
  assert.equal(f[25] & 11, 0);
  assert.ok(f[16] > 4);
  assert.equal(e.init(), count);
  assert.deepEqual(contact, before, 'a new game bakes the whole map again');
  // A lamp hangs clear of the floor: breaking it leaves the map alone.
  e.step(0, 0, 0, 0, 0, 0, 1);
  const [x, y, z] = [0, 1, 2].map(axis => e.light_at(3, axis) - f[16 + axis]);
  e.step(0, 0, 0, 0, Math.atan2(x, -z), -Math.atan2(y, Math.hypot(x, z)), 1);
  assert.equal(e.shoot(...CHARGED), count - 36);
  assert.equal(e.broken_lights(), 1 << 3);
  assert.equal(f[25] & 11, 2);
  assert.deepEqual(contact, before);
});

test('the moving door shields bay cargo until the aim ray clears it', () => {
  const e = newGame();
  for (let i = 0; i < 45; i++) e.step(.1, 0, 0, 1, 0, 0, 1);
  e.step(0, 0, 0, 0, .35, .15, 1);
  assert.equal(e.shoot(...NORMAL), 0);
  e.interact();
  for (let i = 0; i < 10; i++) e.step(.1, 0, 0, 0, 0, 0, 1);
  assert.ok(e.shoot(...CHARGED) > 0);
});

test('a stack can lose its top box alone or collapse from below', () => {
  const e = newGame();
  const aim = -Math.PI / 4;
  const count = e.mesh_count();
  const mesh = new Float32Array(e.memory.buffer, e.ptr(2), count * 9);
  const heights = (from, to) => {
    const ys = mesh.subarray(from * 9, to * 9).filter((_, i) => i % 9 === 1);
    return [Math.min(...ys), Math.max(...ys)];
  };
  e.step(0, 0, 0, 0, aim, 0, 1);
  const topGone = e.shoot(...CHARGED);
  assert.ok(topGone > 0);
  assert.deepEqual(heights(topGone, count), [Math.fround(1.2), Math.fround(2.1)]);
  assert.equal(e.shoot(...CHARGED), 0);
  e.step(0, 0, 0, 0, 0, .22, 1);
  const bothGone = e.shoot(...CHARGED);
  assert.ok(bothGone > 0 && bothGone < topGone);
  assert.deepEqual(heights(bothGone, topGone), [0, Math.fround(1.2)]);
  e.init();
  e.step(0, 0, 0, 0, aim, .22, 1);
  assert.equal(e.shoot(...CHARGED), bothGone);
  assert.deepEqual(heights(bothGone, count), [0, Math.fround(2.1)], 'both boxes survive in the dissolve range');
});

// One upload per weapon in src/applications/game/weapons.js: the shared base mesh reshaped
// for it, then each weapon's own parts. Another weapon's parts collapse to a
// point, so their triangles are degenerate and draw nothing.
const BASE_VERTICES = 89556;
function checkRifle(data, k) {
  assert.equal(data.length % 21, 0);
  const groups = new Set();
  let solid = 0;
  for (let i = 0; i < data.length; i += 21) {
    const [x,y,z,,,,id, bx,by,bz,,,,, cx,cy,cz] = data.subarray(i, i + 21);
    assert.ok(Number.isInteger(id) && id >= 0 && id < 39 && id % 10 <= 9);
    groups.add(Math.floor(id / 10));
    const u = bx-x, v = by-y, w = bz-z, r = cx-x, s = cy-y, t = cz-z;
    const a = v*t-w*s, b = w*r-u*t, c = u*s-v*r, point = !u && !v && !w && !r && !s && !t;
    for (let j = i; j < i + 21; j += 7) {
      // The Splitrail draws within its original box; other weapons may reach further forward.
      assert.ok(data[j] > -3.2 && data[j] < (k || point ? 4.8 : 3) && Math.abs(data[j+1]) < 1.6 && Math.abs(data[j+2]) < .8);
      assert.equal(data[j+6], id);
      assert.ok(Math.abs(Math.hypot(data[j+3], data[j+4], data[j+5]) - 1) < 1e-6);
      // Smoothed normals stay within about 63 degrees of their face (#181).
      if (!point) assert.ok(a*data[j+3] + b*data[j+4] + c*data[j+5] > .44 * Math.hypot(a,b,c));
    }
    if (!point) solid += 3;
  }
  if (!k) assert.equal(solid, BASE_VERTICES, 'the Splitrail draws only the base mesh');
  // A mode that selects fewer base assemblies draws fewer base triangles.
  else if (!weapons[k].omit) assert.ok(solid >= BASE_VERTICES + (weapons[k].parts.length ? 3 : 0), 'own parts add triangles');
  else assert.ok(solid > 0 && solid != BASE_VERTICES, 'selected assemblies and own parts');
  assert.deepEqual(groups, new Set([0,1,2,3]));
}

test('packed shadow pass and vertex attributes use the production ABI before and after door movement', async () => {
  const e = load(-1500), texts = [], uploads = [], strides = [], arrays = [];
  let meshUploads = 0, contactUploads = 0, lampUploads = 0;
  let dissolves = 0, steam = 0;
  const location = {hash: '', search: ''};
  let tick;
  const noop = () => {};
  // Room and weapon share this context. The weapon and the crawler's model
  // have their own vertex arrays, created in this order.
  let vertexArray = null, model;
  const made = ['gun', 'crawler'], crawlerDraws = [], crawlerStrides = [];
  const gunStrides = [];
  let islandDraws = 0;
  let rifle, initial;
  const fingerprint = () => createHash('sha256').update(rifle).digest('hex');
  let gunUploads = 0, gunDraws = 0;
  let morph, range, orb;
  const gunShaders = [];
  const gl = new Proxy({
    getProgramParameter: () => true,
    getInternalformatParameter: () => [4],
    getUniformLocation: (_, name) => name,
    shaderSource(_, source) { gunShaders.push(source); },
    createVertexArray: () => made.shift(),
    bindVertexArray(v) { vertexArray = v; },
    drawArrays(_, first, count) {
      if (vertexArray == 'crawler') crawlerDraws.push([first, count]);
      else if (vertexArray) {
        assert.equal(first, 0);
        assert.equal(count * 7, rifle.length);
        gunDraws++;
      } else if (first == e.mesh_count()) dissolves++; // the removed objects lie behind the mesh
    },
    drawElementsInstanced: () => islandDraws++,
    drawArraysInstanced: () => islandDraws++,
    uniform1f(name, value) {
      if (name === 'W' && value < 0) steam++;
      if (name === 'T') morph = value;
    },
    bufferData(_, data) {
      if (vertexArray == 'crawler') return assert.equal(model, undefined), model = data;
      if (data.byteOffset === e.ptr(8)) return assert.equal(data.length, 33 * 32 + 34 * 4), lampUploads++;
      if (data.byteOffset !== e.weapon_ptr()) return meshUploads++;
      checkRifle(data, gunUploads++);
      rifle = data;
      assert.equal(data.buffer, e.memory.buffer);
      initial = fingerprint();
      assert.ok(data.length > 0 && data.length % 21 === 0);
      assert.ok(data.every(Number.isFinite));
    },
    texSubImage2D: () => contactUploads++,
    texStorage3D: (_, levels, format, w) => levels > 1 && arrays.push([levels, w]),
    vertexAttribPointer: (_, size, type, normalized, stride, offset) =>
      ({gun: gunStrides, crawler: crawlerStrides}[vertexArray] ?? strides).push([size, stride, offset]),
    uniform3fv(name, data, offset, length) {
      if (name === 'E') return; // the weapon's eye position
      assert.equal(name, 'Q');
      uploads.push(Array.from(data.subarray(offset, offset + length)));
    },
  }, {get: (target, key) => target[key] ?? noop});
  const pen = new Proxy({
    fillText(text) { if (String(text).endsWith(' M')) range = text; },
    translate(x, y) { orb = [x, y]; },
    createRadialGradient: () => ({addColorStop: noop}),
  }, {get: (target, key) => target[key] ?? noop});
  const element = () => {
    const made = {
      style: {}, textContent: '', children: [], append: noop, remove: noop, setAttribute: noop, after: noop, querySelector: element, getContext: () => pen,
      clientWidth: 640, clientHeight: 360,
    };
    texts.push(made);
    return made;
  };
  // Run the real packed loop synchronously with the production Wasm instance.
  // Rust launches every bolt; record the shots its frames report.
  const launches = [];
  let browserCollisionCalls = 0, within;
  const page = {...e.raw,
    // Lets the test act inside the page's next frame, before it reads the changes.
    frame: (...args) => {
      const bits = e.raw.frame(...args);
      if (bits & 1 << 21) launches.push(bits >>> 29);
      within?.();
      within = null;
      return bits;
    },
    advance: (...args) => { browserCollisionCalls++; return e.advance(...args); },
  };
  assert.equal(e.projectile_spawn, undefined, 'the page cannot spawn a bolt');
  const later = [], window = {}, reduced = {matches: false}, canvas = {...element(), getContext: () => gl, addEventListener: noop};
  // Input timestamps, frame times and the test's own steps share one clock.
  runInNewContext(js, {
    performance: {now: () => e.now}, document: {hasFocus: () => true, querySelector: () => canvas, getElementById: element, createElement: element, body: {append: noop}},
    URLSearchParams, matchMedia: () => reduced, window, navigator: {}, location, devicePixelRatio: 1,
    requestAnimationFrame: callback => { tick = at => callback(e.to(at)); }, setTimeout: callback => later.push(callback),
    W: wasm, Z: html.length,
    WebAssembly: {instantiate: () => ({then: callback => callback({instance: {exports: asPage(page)}})})},
  });
  await untilPlayable(texts, e, at => tick(at));
  assert.equal(meshUploads, 2, 'the loading screen uploads the mesh once, and the game once');
  assert.equal(gunDraws, 0, 'the weapon comes with the controls');
  meshUploads = 0;
  crawlerDraws.length = 0;
  const layout = [[3, 36, 0], [3, 36, 12], [2, 36, 24], [1, 36, 32]];
  assert.deepEqual(strides.splice(4), layout);
  assert.deepEqual(strides, layout);
  assert.deepEqual(crawlerStrides, strides);
  const y = Math.fround(4.38);
  // One shadow map per lamp that casts shadows, first those that light either side of the lift:
  // the corridor's, the bay's and the passage's. The light of the corridor's far pair ends before the lift.
  const either = [[-3, y, -4], [3, y, -4], [-3, y, 4], [3, y, 4], [0, y, -17], [0, y, -22.25], [0, y, -24.75]], moved = either.filter(([, , z]) => z < 4);
  tick(1);
  // The island's programs start after the first frame, and only then.
  const parts = () => gunShaders.filter((source) => /#define PART \d/.test(source)).length;
  assert.equal(parts(), 0);
  later.splice(0).forEach((callback) => callback());
  assert.equal(parts(), 16);
  // The page starts at 256². Without a Worker the 512 request fails and keeps them.
  assert.deepEqual(arrays, [[9, 256], [9, 256], [9, 256]], 'the loading screen\'s colours, then the game\'s pair');
  // Both halves of the switch blend start on the Splitrail.
  assert.deepEqual(gunStrides, [[3, 28, 0], [3, 28, 12], [1, 28, 24], [3, 28, 0], [3, 28, 12]]);
  assert.equal(islandDraws, 0, 'nothing of the island is drawn inside');
  assert.equal(gunDraws, 2, 'the weapon draws its depth, then its shading (ADR-0091)');
  // The crawler's four parts draw its whole model in the colour pass only, once
  // with the metal finish's program and once with the other (#293).
  assert.equal(crawlerDraws.length, 8);
  assert.deepEqual(crawlerDraws.splice(4), crawlerDraws);
  assert.equal(crawlerDraws.reduce((end, [first, count]) => (assert.equal(first, end), end + count), 0) * 9, model.length);
  // Check the production weapon shader without restricting procedural room textures.
  const finish = gunShaders.find(source => source.includes('flat in float M;uniform vec4 K;'));
  assert.ok(finish, 'missing weapon material shader');
  assert.doesNotMatch(finish, /\b(?:noise|hash|rand)\w*\(|floor\(P\*/i, 'weapon grain');
  const every = uploads.splice(0);
  assert.equal(every.length, 19);
  assert.deepEqual(every.slice(0, 7), either);
  assert.equal(lampUploads, 1);
  assert.equal(meshUploads, 0);
  assert.equal(contactUploads, 0);
  e.weapon_event(1, 1);
  tick(2);
  e.weapon_event(0, 3);
  assert.equal(meshUploads, 0, 'a shot that changes no geometry does not upload the mesh');
  assert.equal(contactUploads, 0, 'a shot that changes no geometry does not upload contacts');
  for (let i = 0; i < 60; i++) e.step(.1, 0, 0, 1, 0, 0, 1);
  tick(e.now + 50);
  assert.deepEqual(uploads.splice(0), [], 'movement draws no shadows again');
  assert.equal(meshUploads, 0, 'movement does not upload the mesh');
  assert.equal(contactUploads, 0, 'movement does not upload contacts');
  e.interact();
  tick(e.now + 100);
  assert.ok(frameOf(e)[20] > 0);
  assert.deepEqual(uploads, moved);
  assert.equal(meshUploads, 0, 'door motion only refreshes shadows');
  assert.equal(contactUploads, 0, 'door motion does not upload contacts');
  assert.equal(fingerprint(), initial);
  location.hash = '#shadows';
  tick(e.now + 1);
  uploads.splice(0);
  tick(e.now + 1);
  assert.deepEqual(uploads, every, '#shadows keeps refreshing shadows every frame');
  assert.equal(meshUploads, 0);
  assert.equal(contactUploads, 0);
  location.hash = '';

  // Aim at the single crate from the same position used by the Rust gameplay test.
  e.init(256); // The page's side: a new game reuses its memory and views.
  for (let i = 0; i < 2; i++) e.step(.1, 0, 0, 1, 0, 0, 1);
  for (let i = 0; i < 8; i++) e.step(.1, 0, 1, 0, 0, 0, 1);
  e.step(0, 0, 0, 0, Math.PI / 2, .85, 1);
  let t = e.now - 202;
  e.weapon_event(8);
  e.weapon_event(3);
  tick(t + 3000);
  // The overlay draws the charge at the muzzle. Rust launches from the same point.
  const muzzle = orb, launch = rayOf(e).slice();
  launchRay(launch, muzzle, e.aim_distance(), 16);
  e.weapon_event(2, t + 3202);
  tick(t + 3202);
  const bolt = new Float32Array(e.memory.buffer, e.projectile_ptr(), 6);
  assert.equal(e.projectile_count(), 1);
  for (let j = 0; j < 3; j++) assert.ok(Math.abs(bolt[j] - launch[16 + j]) < 1e-4, 'muzzle axis ' + j);
  assert.equal(meshUploads, 0, "launch leaves the crate intact");
  assert.equal(dissolves, 0);
  tick(t + 4202);
  assert.equal(dissolves, 2, 'cargo remains visible at impact, a draw for each room program');
  tick(t + 4402);
  assert.equal(dissolves, 4);
  assert.ok(steam > 0, 'steam rises during the dissolve');
  steam = 0;
  tick(t + 4902);
  assert.equal(dissolves, 4, 'the dissolve ends before the steam');
  assert.ok(steam > 0);
  steam = 0;
  tick(t + 5302);
  assert.equal(steam, 0);
  assert.equal(meshUploads, 1, 'destruction uploads the mesh once');
  assert.equal(contactUploads, 1, 'destruction uploads contacts once');
  assert.equal(fingerprint(), initial);

  // Lamps, the bay door and the boost have no footprint in the contact map.
  const changes = (what, act) => {
    meshUploads = contactUploads = 0;
    within = act;
    tick(e.now + 1);
    assert.equal(meshUploads, 1, what + ' uploads the mesh once');
    assert.equal(contactUploads, 0, what + ' does not upload contacts');
  };
  const eye = rayOf(e).subarray(16);
  const walk = (x, y, n) => { for (let i = 0; i < n; i++) e.step(.05, 0, x, y, 0, 0, 1); };
  e.init(256);
  walk(0, 0, 1);
  const [lx, ly, lz] = [0, 1, 2].map(axis => e.light_at(3, axis) - eye[axis]);
  const yaw = Math.atan2(lx, -lz), pitch = Math.atan2(ly, Math.hypot(lx, lz));
  e.step(0, 0, 0, 0, yaw, -pitch, 1);
  changes('a broken lamp', () => assert.ok(e.shoot(...CHARGED) > 0));
  e.step(0, 0, 0, 0, -yaw, pitch, 1);
  walk(0, 1, 120);
  e.interact();
  walk(0, 0, 16);
  walk(0, 1, 80);
  assert.equal(e.shoot(...CHARGED), 0);
  changes('the broken bay door', () => assert.ok(e.shoot(...CHARGED) > 0));
  // Up the terminal's west route to the store, past its rooms' centres.
  const terminal = JSON.parse(readFileSync(new URL('../assets/maps/assemblies/terminal.json', import.meta.url)));
  const go = (x, y) => {
    for (let i = 0; i < 800; i++) {
      const d = [x - eye[0], y + eye[2]], l = Math.hypot(...d);
      if (l < .02) return;
      const k = Math.min(1, l / .225) / l;
      walk(d[0] * k, d[1] * k, 1);
    }
    assert.fail(`blocked at ${eye} going to ${x}, ${y}`);
  };
  for (const [id, dx] of [['fork', 0], ['a', 0], ['node', 0], ['store', .85]]) {
    const [x, y] = terminal.rooms.find(r => r.id === id).at;
    go(x / 100 + dx, y / 100 + 30.5);
  }
  assert.equal(e.boost_time(), 0);
  changes('the collected boost', () => {
    // Stop on the frame that collects it: the next one clears its changes.
    for (let i = 0; i < 20 && !e.boost_time(); i++) walk(-1, 0, 1);
    assert.ok(e.boost_time() > 0);
  });
  e.init(256);
  t = e.now - 5400;
  window.onkeydown({code: 'Digit2'});
  tick(t + 5500);
  tick(t + 5850);
  assert.ok(morph > 0 && morph < 1, 'normal switch interpolates');
  tick(t + 6300);
  assert.equal(morph, 1);
  reduced.matches = true;
  canvas.onmousedown({button: 2});
  tick(t + 6400);
  assert.equal(range, undefined, 'reduced motion does not skip the zoom Rust is still raising');
  tick(t + 6450);
  assert.match(range, / M$/, 'the scope draws its range');
  window.onmouseup({button: 2});
  window.onkeydown({code: 'KeyI'});
  tick(t + 6500);
  window.onkeydown({code: 'Digit1'});
  tick(t + 6600);
  tick(t + 6700);
  assert.equal(morph, 0, 'reduced motion holds Longrail until equip completes');
  tick(t + 7600);
  assert.equal(morph, 1);
  // The launcher switches the same way and Rust launches its heavy bolt.
  window.onkeydown({code: 'Digit3'});
  tick(t + 7700);
  tick(t + 8000);
  assert.equal(morph, 0, 'reduced motion holds the launcher until equip completes');
  tick(t + 8600);
  assert.equal(morph, 1);
  launches.splice(0);
  e.weapon_event(1, t + 60001);
  e.weapon_event(0);
  tick(t + 60002);
  assert.deepEqual(launches, [2], 'one launcher shot');
  const heavy = new Float32Array(e.memory.buffer, e.projectile_ptr(), 6 * e.projectile_count()).slice(-6);
  assert.ok(Math.abs(heavy[4] - .09) < 1e-6 && heavy.every(Number.isFinite), 'the bolt keeps the launcher caliber');
  tick(t + 60100);
  assert.equal(browserCollisionCalls, 0, 'the browser makes no per-bolt collision calls');
  window.onkeydown({code: 'Digit2'});
  tick(t + 60200);
  tick(t + 61100);
  assert.equal(morph, 1, 'back to the Longrail');
  assert.equal(gunUploads, weapons.length, 'all poses reuse one mesh per weapon');
  assert.ok(gunDraws > 1, 'the gun is drawn every frame');
});

test('a bolt retains its launch direction and only hits in the segment it crosses', () => {
  const e = newGame();
  e.step(0, 0, 0, 0, 0, 0, 1);
  const frame = frameOf(e);
  new Float32Array(e.memory.buffer, e.ray_ptr(), 19).set(frame.subarray(0, 19));
  e.step(0, 0, 0, 0, 1, 0, 1);
  assert.equal(e.advance(0, 22), -1);
  assert.equal(e.advance(22, 23), 0);
  assert.ok(Math.abs(frame[24] + 12.1) < .001);
});

// Fire the active mode through Rust's own weapon rules, then draw a frame at
// the same moment: the new bolt is at the muzzle.
function fire(e, at) {
  assert.equal(e.weapon_event(1, at), 1);
  e.weapon_event(0, at);
  assert.ok(e.draw(at, 16 / 9) & 1 << 21, 'shot reported at ' + at);
}

test('Wasm advances ordered in-flight shots, snapshots mode speed and emits impacts once', () => {
  const e = newGame();
  e.step(0, 0, 0, 0, 0, 0, 1);
  // Longrail first, so that the slower Splitrail bolt lands after it.
  assert.equal(e.weapon_select(1, 0), 1);
  fire(e, 700);
  assert.equal(e.projectile_count(), 1);
  const rows = new Float32Array(e.memory.buffer, e.projectile_ptr(), 12);
  assert.equal(rows[5], 0, 'a new bolt is drawn at the muzzle');
  e.draw(730);
  // Bolts are drawn a tick, 1/120 s, behind the clock.
  assert.ok(Math.abs(rows[5] - 250 * (.03 - 1 / 120)) < 1e-5, 'Longrail flies at 250 m/s');
  e.draw(900);
  assert.equal(e.projectile_event_count(), 1);
  const events = new Float32Array(e.memory.buffer, e.projectile_event_ptr(), 10);
  assert.equal(events[3], 10);
  assert.equal(e.weapon_select(0, 1000), 1);
  fire(e, 1700);
  fire(e, 1725);
  e.draw(1730);
  assert.equal(e.projectile_count(), 2);
  assert.ok(Math.abs(rows[5] - 125 * (.03 - 1 / 120)) < 1e-5, 'Splitrail flies at 125 m/s');
  assert.equal(rows[11], 0);
  const held = [...rows];
  e.step(0, 0, 0, 0, .8, 0, 1); // no time passes
  assert.deepEqual([...rows], held);
  e.draw(1930); // one long frame reports both impacts
  assert.equal(e.projectile_count(), 0);
  assert.equal(e.projectile_event_count(), 2);
  assert.deepEqual([events[3], events[8]], [3, 3], 'each bolt reports its own damage');
  e.draw(1940);
  assert.equal(e.projectile_event_count(), 0, 'each impact is reported once');
});

test('Wasm projectile storage holds a full pool of shots in flight', () => {
  const e = newGame();
  e.step(0, 0, 0, 0, 0, 0, 1);
  // A pool holds 30 shots and refills in 3 s, longer than any bolt flies. So
  // the array fills only when no tick comes between: at one instant.
  const raw = e.raw, shots = (n) => { for (let i = 0; i < n; i++) assert.equal(raw.weapon_event(1, 0), 1); };
  raw.init();
  raw.frame(0, 1);
  shots(30);
  assert.equal(raw.projectile_count(), 30);
  assert.equal(raw.weapon_event(1, 0), layout.ANSWER_INSUFFICIENT);
});

test('a bolt keeps the profile of the mode that fired it', () => {
  const e = newGame();
  e.step(0, 0, 0, 0, 0, 0, 1);
  assert.equal(e.weapon_select(2, 0), 1);
  fire(e, 900);
  assert.equal(e.weapon_select(0, 1000), 1);
  e.to(1700);
  e.draw();
  assert.equal(e.projectile_event_count(), 1);
  const event = new Float32Array(e.memory.buffer, e.projectile_event_ptr(), 5);
  assert.equal(event[3], 200, 'the launcher hit lands after the switch with launcher damage');
});

test('launch ignores frame rate and recoil; only the camera, mode and layout place it', () => {
  const start = (dts, narrow, scope) => {
    const e = newGame();
    for (const dt of dts) e.step(dt, 0, 0, 0, 0, 0, 16 / 9);
    e.step(0, 0, 0, 0, 0, 0, 16 / 9);
    e.aim_pose(narrow);
    // Rust raises the Longrail's scope from its Scope switch.
    if (scope) e.weapon_select(1), e.weapon_event(128);
    fire(e, 10000);
    return [...new Float32Array(e.memory.buffer, e.projectile_ptr(), 3)];
  };
  const reference = start([], 0, 0);
  assert.deepEqual(start(Array(30).fill(1 / 30), 0, 0), reference);
  assert.deepEqual(start(Array(144).fill(1 / 144), 0, 0), reference);
  assert.notDeepEqual(start([], 1, 0), reference, 'narrow screens move the gun in');
  const scoped = start([], 0, 1);
  const eye = (() => { const e = newGame(); e.step(0, 0, 0, 0, 0, 0, 16 / 9);
    return [...rayOf(e).subarray(16)]; })();
  assert.ok(Math.abs(scoped[0] - eye[0]) < 1e-6 && Math.abs(scoped[1] - eye[1]) < 1e-6, 'a raised scope fires from the eye axis');
});

test('the muzzle ray hits near cover outside the crosshair and converges on the launch target', () => {
  const e = newGame();
  const frame = frameOf(e);
  const ray = new Float32Array(e.memory.buffer, e.ray_ptr(), 19);
  for (const aspect of [2, 1, .6]) {
    e.step(0, 0, 0, 0, 0, 0, aspect);
    const range = e.aim_distance();
    ray.set(frame.subarray(0,19));
    launchRay(ray, [86,52], range, 16);
    const point = (j,d) => ray[16+j] + d * ray[4*j+3];
    assert.ok(Math.abs(point(0,0) - .4*86/429) < 1e-5);
    assert.ok(Math.abs(point(1,0) - (frame[17] - .4*52/429)) < 1e-5);
    assert.ok(Math.abs(Math.hypot(ray[3],ray[7],ray[11]) - 1) < 1e-6);
    assert.equal(e.advance(0,range-.41),-1);
    assert.equal(e.advance(range-.41,range),0);
    assert.ok(Math.abs(frame[22]) < .001);
    assert.ok(Math.abs(frame[23]-frame[17]) < .001);
    assert.ok(Math.abs(frame[24]+12.1) < .001);
  }

  // Put a 2 cm triangle in the bolt's path, clear of the eye ray.
  const target = [0,1,2].map(j => ray[16+j] + .02 * ray[4*j+3]);
  // Rays skip groups of 64 triangles by bounds taken at the last rebuild
  // (src/modules/level/ray.rs), so replace one in a group that already spans the target.
  const verts = new Float32Array(e.memory.buffer,e.ptr(2),e.mesh_count()*9);
  let at = 0;
  const spans = (j) => {
    const line = [];
    for (let i = at; i < Math.min(at + 192*9, verts.length); i += 9) line.push(verts[i+j]);
    return Math.min(...line) < target[j] - .02 && Math.max(...line) > target[j] + .02;
  };
  while (at < verts.length && ![0,1,2].every(spans)) at += 192*9;
  assert.ok(at < verts.length, 'a group spans the target');
  const mesh = verts.subarray(at, at+27);
  for (const [i,x,y] of [[0,-.01,-.01],[9,.01,-.01],[18,0,.01]]) {
    mesh.set([target[0]+x,target[1]+y,target[2]],i);
    mesh[i+8] = 0;
  }
  assert.ok(e.aim_distance() > 20);
  assert.equal(e.advance(0,.019),-1);
  assert.equal(e.advance(.019,.021),0);
  target.forEach((v,j) => assert.ok(Math.abs(frame[22+j]-v) < .00001));
});

test('both service frames have outward normals and matching triangle winding', () => {
  const e = newGame(), count = e.mesh_count();
  const v = new Float32Array(e.memory.buffer, e.ptr(2), count * 9);
  for (const wall of [-1, 1]) {
    // Identify the five dark-metal boxes by their wall-local bounds.
    let triangles = 0;
    for (let i = 0; i < v.length; i += 27) {
      if (v[i+8] % layout.LAYER_SPAN !== 2 || Math.abs(v[i] - wall * 6) > .19 ||
          Math.abs(v[i+1] - 1.66) > .35 || Math.abs(v[i+2] - wall * 4) > .49) continue;
      const axis = Math.floor(triangles % 12 / 4);
      const sign = triangles % 4 < 2 ? -1 : 1;
      const a = (axis + 1) % 3, b = (axis + 2) % 3;
      const edge = (j, k) => v[i + j * 9 + k] - v[i + k];
      assert.ok(sign * (edge(1, a) * edge(2, b) - edge(1, b) * edge(2, a)) > 0);
      for (let j = 0; j < 3; j++) {
        for (let k = 0; k < 3; k++)
          assert.equal(v[i + j * 9 + 3 + k], k === axis ? sign : 0);
      }
      triangles++;
    }
    assert.equal(triangles, 5 * 12);
  }
});

test('normal fire disables a fixture and high power removes its housing', () => {
  const e = newGame(), count = e.mesh_count();
  const f = frameOf(e);
  const yaw = Math.atan2(3, 6);
  e.step(0, 0, 0, 0, -yaw, -Math.atan2(2.75, Math.hypot(3, 6)), 1);
  const distance = e.aim_distance(), power = (lamp) => new Float32Array(e.memory.buffer, e.ptr(8))[lamp * 32 + 7];
  assert.ok(power(2) > 0);
  assert.equal(e.shoot(...NORMAL), 0);
  assert.equal(e.broken_lights(), 4);
  e.step(.1, 0, 0, 0, 0, 0, 1);
  assert.equal(power(2), 0);
  assert.equal(e.aim_distance(), distance);
  const remaining = e.shoot(...CHARGED);
  assert.equal(remaining, count - 36);
  assert.ok(e.aim_distance() > distance);
  e.step(0, 0, 0, 0, 2 * yaw, 0, 1);
  assert.equal(e.shoot(...CHARGED), remaining - 36);
  for (let i = 0; i < 50; i++) {
    e.step(.1, 0, 0, 0, 0, 0, 1);
    assert.equal(power(3), 0, 'flicker cannot restore a destroyed light');
    assert.ok(power(0) > 0);
  }
});

test('three charged hits remove the lift, its collision and its prompt', () => {
  const e = newGame(), count = e.mesh_count();
  const f = frameOf(e);
  const walk = () => e.step(.1, 0, 0, 1, 0, 0, 1);
  for (let i = 0; i < 45; i++) walk();
  // 300 HP, armor 2: normal and sniper bolts cannot pierce it.
  for (let i = 0; i < 20; i++) {
    assert.equal(e.shoot(...(i % 2 ? SNIPER : NORMAL)), 0);
    assert.equal(f[26], 0);
  }
  for (const stage of [1, 2]) {
    assert.equal(e.shoot(...CHARGED), 0);
    assert.equal(f[26], stage);
    assert.deepEqual(f.slice(28, 30), f.slice(22, 24));
    assert.equal(f[21], 0);
    e.interact();
    for (let i = 0; i < 10; i++) walk();
    assert.equal(f[20], 0);
    assert.equal(f[21], 0);
    assert.ok(Math.abs(f[24] + 12.1) < .001);
  }
  assert.equal(e.shoot(...CHARGED), count - 36);
  assert.equal(f[21], 0);
  e.interact();
  for (let i = 0; i < 10; i++) walk();
  assert.ok(f[18] < -14);
  assert.equal(f[20], 0);
  assert.equal(f[21], 0);
  assert.equal(f[27], 1); // The cargo-bay door starts with one hit.
  e.step(0, 0, 0, 0, Math.PI, 0, 1);
  assert.equal(e.shoot(...CHARGED), 0);
  assert.equal(f[27], 1); // The reinforced rear door cannot be damaged.
});

test('two heavy hits remove a fresh lift door; the destruction happens once', () => {
  const e = newGame(), count = e.mesh_count();
  const f = frameOf(e);
  for (let i = 0; i < 45; i++) e.step(.1, 0, 0, 1, 0, 0, 1);
  assert.equal(e.shoot(...HEAVY), 0);
  assert.equal(f[26], 2);
  assert.equal(e.shoot(...HEAVY), count - 36);
  assert.equal(f[26], 3);
  assert.equal(f[25] & 31, 2, 'one rebuild');
  e.step(0, 0, 0, 0, 0, 0, 1);
  // The next bolt passes the empty lift frame and breaks the bay door behind,
  // which starts at 200 HP. The lift is not destroyed again.
  assert.equal(e.shoot(...HEAVY), count - 36 - 30);
  assert.deepEqual([f[26], f[27]], [3, 3]);
});
