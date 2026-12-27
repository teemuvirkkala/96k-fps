// Progressive material maps (issue #166, ADR-0044): the page starts at 256²
// and swaps in the selected side from a private Wasm instance. Checks the
// request sequences, staged uploads, failures and the swap, and that play
// across the swap matches a run that never refines.
import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {LAYERS, blockLayout, compression, createMaterials, produce, savedSide, workerProducer} from '../src/modules/materials/refine.js';
import {frameOf, layout, starter} from './frame.mjs';
import {asPage, openPage, readable, untilPlayable} from './page.mjs';

const {html, js, wasm} = openPage();
// The page's JS and its worker need the short export names, src/modules/materials/refine.js the readable ones.
const pageModule = new WebAssembly.Module(wasm);
const module = new WebAssembly.Module(readable(wasm));
const newGame = starter(module);
// PTR_ALBEDO, PTR_NORMALS and PTR_BLOCKS in the generated layout.
const PTRS = [0, 1, 10];
const ETC2 = {name: 'ETC2', etc: true, formats: [0x9279, 0x9272, 0x9272]};
const BC = {name: 'BC', etc: false, formats: [0x8C4F, 0x8DBD, 0x8DBD]};
const TEXTURE0 = 0x84C0, OUT_OF_MEMORY = 0x505;

// Records texture objects and their level-0 bytes. Other constants read as
// their names and other calls are recorded and ignored.
function fakeGL({oom = () => false, cost = () => {}, extensions = []} = {}) {
  const calls = [], live = new Set(), bound = {};
  let active = TEXTURE0, error = 0, lost = false, id = 0;
  const target = {
    TEXTURE0, TEXTURE9: TEXTURE0 + 9, OUT_OF_MEMORY,
    getProgramParameter: () => true,
    getInternalformatParameter: () => [4],
    getUniformLocation: (_, name) => name,
    createTexture() {
      const t = {id: ++id};
      live.add(t);
      return t;
    },
    deleteTexture: t => live.delete(t),
    activeTexture: unit => active = unit,
    bindTexture: (_, t) => bound[active] = t,
    texStorage3D(_, levels, format, side, h, depth) {
      if (levels == 1) return;
      // Compressed arrays keep each level's blocks by layer.
      Object.assign(bound[active], {levels, format, side}, typeof format == 'number' ? {blocks: {}, depth} :
        {data: new Uint8Array(side * side * depth * 4)});
      if (oom(side)) error = OUT_OF_MEMORY;
    },
    texSubImage3D(_, level, x, y, z, w, h, d, format, type, data) {
      const t = bound[active];
      // The bounce-light probes (texImage3D, re-uploaded when a panel changes)
      // are not material layers.
      if (!t.side) return;
      cost(h);
      assert.equal(data.length, w * h * d * 4);
      t.data.set(data, ((z * t.side + y) * t.side + x) * 4);
    },
    // The rules of the extensions: whole blocks, inside the level, in the
    // format of the storage. Every block may be written once.
    compressedTexSubImage3D(_, level, x, y, z, w, h, d, format, data) {
      const t = bound[active], side = t.side >> level, across = Math.ceil(side / 4);
      cost(h);
      assert.equal(format, t.format);
      assert.ok(level < t.levels && z < t.depth && x == 0 && w == side && d == 1 && y % 4 == 0);
      assert.ok(h % 4 == 0 || y + h == side, 'whole blocks or the edge');
      assert.ok(y + h <= side);
      assert.equal(data.length, 16 * across * Math.ceil(h / 4));
      const at = t.blocks[z + '/' + level] ??= {bytes: Buffer.alloc(16 * across * across), rows: 0};
      assert.equal(at.rows, y, 'bands follow each other');
      at.rows += h;
      at.bytes.set(data, y / 4 * across * 16);
    },
    getExtension: name => extensions.includes(name) ? {} : null,
    getError() {
      const e = error;
      error = 0;
      return e;
    },
    isContextLost: () => lost,
  };
  const gl = new Proxy(target, {get(o, k) {
    if (typeof k != 'string') return undefined;
    if (k in o) return typeof o[k] == 'function' ? (...a) => (calls.push([k, ...a]), o[k](...a)) : o[k];
    return /^[A-Z0-9_]+$/.test(k) ? k : (...a) => void calls.push([k, ...a]);
  }});
  const storage = () => calls.filter(c => c[0] == 'texStorage3D' && c[2] > 1).map(c => c[4]);
  return {gl, calls, live, bound, storage, lose: () => { lost = true; }};
}

// A producer whose replies the test delivers by hand.
function manual() {
  const log = [], p = {log, live: 0};
  p.make = (receive, fail) => {
    Object.assign(p, {receive, fail});
    p.live++;
    return {request: m => log.push(m), dispose: () => p.live--};
  };
  return p;
}
const reply = (m, side = m.side, n = 4 * side * side) =>
  ({...m, side, albedo: new ArrayBuffer(n), normals: new ArrayBuffer(n)});

// The real worker body with a private instance; messages wait for pump().
function inProcess() {
  const toWorker = [], toMain = [], stats = {inits: 0, live: 0};
  const make = (receive) => {
    const self = {postMessage: m => toMain.push(m)};
    produce(self);
    toWorker.push({module, ptrs: PTRS});
    stats.live++;
    let gone = false;
    stats.pump = () => {
      while (!gone && (toWorker.length || toMain.length)) {
        if (toWorker.length) self.onmessage({data: toWorker.shift()});
        else receive(toMain.shift());
      }
    };
    return {request: m => toWorker.push(m), dispose: () => (gone = true, stats.live--)};
  };
  return {make, stats};
}

const run = (materials, frames, pump = () => {}) => {
  for (let i = 0; i < frames; i++) pump(), materials.frame();
};

test('the saved choice maps legacy, missing and blocked storage', () => {
  const read = v => () => v;
  assert.deepEqual(['256', '512', '1024', '1', '0', undefined, '', '2048', 'x'].map(v => savedSide(read(v))),
      [256, 512, 1024, 1024, 512, 512, 512, 1024, 512]);
  assert.equal(savedSide(() => { throw new Error('SecurityError'); }), 512);
});

test('2048 is a choice only where it is offered', () => {
  assert.equal(savedSide(() => '2048', true), 2048);
  assert.equal(savedSide(() => '2048', false), 1024, 'the largest choice left');
  assert.equal(savedSide(() => '1024', true), 1024);
  assert.equal(savedSide(() => undefined, true), 512, 'it stays opt-in');
  const etc = 'WEBGL_compressed_texture_etc', s3tc = 'WEBGL_compressed_texture_s3tc_srgb', rgtc = 'EXT_texture_compression_rgtc';
  const offer = (extensions, memory) => compression(fakeGL({extensions}).gl, memory);
  assert.deepEqual(offer([etc], 8), ETC2);
  assert.deepEqual(offer([etc, s3tc, rgtc], 32), ETC2);
  assert.deepEqual(offer([s3tc, rgtc], 8), BC);
  for (const [extensions, memory] of [[[etc, s3tc, rgtc], 4], [[etc], undefined], [[], 8], [[s3tc], 8], [[rgtc], 8]])
    assert.equal(offer(extensions, memory), undefined, `${extensions} with ${memory} GB`);
});

test('refinement requests one layer at a time and swaps both arrays together', () => {
  for (const side of [512, 1024]) {
    const {gl, live, bound, storage} = fakeGL(), p = manual();
    const m = createMaterials(gl, () => {}, p.make, () => 0);
    m.fill(256, new Uint8Array(10 * 256 * 256 * 4), new Uint8Array(10 * 256 * 256 * 4));
    const initial = [bound[TEXTURE0], bound[TEXTURE0 + 1]];
    m.refine(side);
    assert.equal(m.text, `Textures ${side}² loading. `);
    for (const layer of LAYERS) {
      assert.deepEqual(p.log.at(-1), {job: 1, side, layer}, 'the next layer follows an upload');
      p.receive(reply(p.log.at(-1)));
      // A paused game (menu or portrait) calls no frames: nothing more is requested.
      assert.equal(p.log.length, LAYERS.indexOf(layer) + 1, 'one outstanding layer');
      run(m, 40);
      assert.deepEqual([bound[TEXTURE0], bound[TEXTURE0 + 1]], m.side == 256 ? initial : [bound[TEXTURE0], bound[TEXTURE0 + 1]]);
    }
    assert.equal(m.side, side);
    assert.deepEqual(storage(), [256, 256, side, side], 'no other base size is allocated');
    assert.equal(bound[TEXTURE0].side, side);
    assert.equal(bound[TEXTURE0 + 1].side, side);
    assert.equal(bound[TEXTURE0].format, 'SRGB8_ALPHA8');
    assert.equal(bound[TEXTURE0 + 1].format, 'RGBA8');
    assert.equal(bound[TEXTURE0].levels, Math.log2(side) + 1);
    assert.equal(live.size, 2, 'the 256 pair is released');
    assert.equal(p.live, 0, 'the producer is released');
    assert.match(m.text, new RegExp(`^Textures ${side}² at \\d+ ms: generation \\d+ ms, uploads \\d+ ms, mipmaps \\d+ ms\\. $`));
  }
});

test('the swap happens at one frame boundary after both mip chains are built', () => {
  const {gl, calls, bound} = fakeGL(), p = manual();
  const m = createMaterials(gl, () => {}, p.make, () => 0);
  m.fill(256, new Uint8Array(10 * 256 * 256 * 4), new Uint8Array(10 * 256 * 256 * 4));
  const old = bound[TEXTURE0];
  m.refine(512);
  const frames = [];
  for (let i = 0; i < 500 && m.side == 256; i++) {
    if (!p.log.at(-1).sent) p.log.at(-1).sent = p.receive(reply(p.log.at(-1))) ?? 1;
    calls.length = 0;
    m.frame();
    frames.push(calls.map(c => c[0]).filter(k => k != 'activeTexture'));
  }
  const swap = frames.pop(), mip = frames.pop();
  assert.deepEqual(swap, ['bindTexture', 'bindTexture', 'bindTexture', 'deleteTexture', 'deleteTexture'], 'all bindings switch together');
  assert.equal(bound[TEXTURE0 + 12], bound[TEXTURE0 + 1], 'the surface unit repeats the RGBA8 normals');
  assert.deepEqual(mip, ['bindTexture', 'generateMipmap', 'bindTexture', 'generateMipmap'], 'mip chains before the swap');
  const uploads = frames.filter(f => f.includes('texSubImage3D'));
  assert.ok(uploads.every(f => f.filter(k => k == 'texSubImage3D').length == 2), 'each band reaches both arrays');
  assert.ok(frames.every(f => !f.includes('generateMipmap') && !f.includes('deleteTexture')));
  assert.equal(m.side, 512);
  assert.notEqual(bound[TEXTURE0], old);
  calls.length = 0;
  m.frame();
  assert.deepEqual(calls, [], 'nothing left to do');
});

test('uploads stay within the measured budget and cover every row once', () => {
  // Each upload costs 1 ms per 64 rows: a 4 ms budget settles at 256 rows.
  let clock = 0;
  const {gl, calls} = fakeGL({cost: rows => clock += rows / 64}), p = manual();
  const m = createMaterials(gl, () => {}, p.make, () => clock, 4);
  m.fill(256, new Uint8Array(10 * 256 * 256 * 4), new Uint8Array(10 * 256 * 256 * 4));
  m.refine(1024);
  p.receive(reply(p.log.at(-1)));
  const bands = [];
  while (p.log.length == 1) {
    calls.length = 0;
    m.frame();
    bands.push(calls.filter(c => c[0] == 'texSubImage3D').map(c => [c[4], c[7]])[0]);
  }
  bands.reduce((y, [at, h]) => (assert.equal(at, y), y + h), 0);
  assert.equal(bands.reduce((a, [, h]) => a + h, 0), 1024, 'every row of the layer once');
  // Two arrays per band: 128 rows each keep the frame at 4 ms.
  assert.ok(bands.slice(1, -1).every(([, h]) => h == 128), 'bands follow the budget: ' + bands.map(b => b[1]));
});

test('failures keep the working pair and release partial resources', () => {
  const cases = {
    error: p => p.receive({...p.log.at(-1), error: 'allocation'}),
    'wrong length': p => p.receive(reply(p.log.at(-1), 1024, 100)),
    'wrong side': p => p.receive(reply(p.log.at(-1), 512)),
    'not buffers': p => p.receive({...p.log.at(-1), albedo: [], normals: []}),
    'worker crash': p => p.fail('worker'),
    'context lost': (p, m) => m.cancel('context lost'),
  };
  for (const [name, inject] of Object.entries(cases)) for (const after of [0, 3]) {
    const {gl, live, bound, storage} = fakeGL(), p = manual();
    const m = createMaterials(gl, () => {}, p.make, () => 0);
    m.fill(256, new Uint8Array(10 * 256 * 256 * 4), new Uint8Array(10 * 256 * 256 * 4));
    const initial = bound[TEXTURE0];
    m.refine(1024);
    for (let i = 0; i < after; i++) p.receive(reply(p.log.at(-1))), run(m, 40);
    inject(p, m);
    run(m, 5);
    assert.equal(m.side, 256, name);
    assert.equal(bound[TEXTURE0], initial, name);
    assert.equal(live.size, 2, name + ': partial arrays are deleted');
    assert.equal(p.live, 0, name + ': the producer is released');
    assert.match(m.text, /^Textures stay 256² \(.+\)\. $/, name);
    assert.ok(!storage().includes(512), name + ': no 512 fallback');
    // A late reply after the failure is rejected and changes nothing.
    const requests = p.log.length;
    p.receive(reply({job: 1, side: 1024, layer: LAYERS[after]}));
    run(m, 40);
    assert.equal(p.log.length, requests, name);
    assert.equal(live.size, 2, name);
  }
});

test('stale, duplicate and unexpected replies are rejected', () => {
  const {gl, live} = fakeGL(), p = manual();
  const m = createMaterials(gl, () => {}, p.make, () => 0);
  m.fill(256, new Uint8Array(10 * 256 * 256 * 4), new Uint8Array(10 * 256 * 256 * 4));
  m.refine(512);
  m.refine(512); // A second request replaces the first job.
  assert.deepEqual(p.log.map(q => q.job), [1, 2]);
  p.receive(reply({job: 1, side: 512, layer: 0}));
  p.receive(reply({job: 2, side: 512, layer: 6}));
  p.receive(reply({job: 2, side: 512, layer: 1}));
  p.receive(null);
  assert.equal(m.rejected, 4);
  p.receive(reply({job: 2, side: 512, layer: 0}));
  p.receive(reply({job: 2, side: 512, layer: 0}));
  assert.equal(m.rejected, 5, 'a duplicate is rejected');
  for (let i = 0; i < 200 && m.side == 256; i++) {
    m.frame();
    const q = p.log.at(-1);
    if (q.layer != 0 && !q.done) q.done = p.receive(reply(q)) ?? 1;
  }
  assert.equal(m.side, 512);
  assert.equal(live.size, 2);
});

test('allocation failure and a producer that cannot start keep 256', () => {
  const {gl, live, storage} = fakeGL({oom: side => side == 1024}), p = manual();
  const m = createMaterials(gl, () => {}, p.make, () => 0);
  m.fill(256, new Uint8Array(10 * 256 * 256 * 4), new Uint8Array(10 * 256 * 256 * 4));
  m.refine(1024);
  p.receive(reply(p.log.at(-1)));
  run(m, 3);
  assert.equal(m.text, 'Textures stay 256² (allocation). ');
  assert.equal(live.size, 2);
  assert.deepEqual(storage(), [256, 256, 1024, 1024], 'no smaller retry');
  m.refine(1024);
  assert.equal(p.log.length, 2, 'the player may retry; nothing retries on its own');
  const broken = createMaterials(gl, () => {}, () => { throw new DOMException('blocked'); }, () => 0);
  broken.fill(256, new Uint8Array(10 * 256 * 256 * 4), new Uint8Array(10 * 256 * 256 * 4));
  broken.refine(512);
  assert.equal(broken.text, 'Textures stay 256² (worker). ');
});

test('repeated attempts leak no textures or producers', () => {
  const {gl, live} = fakeGL(), p = manual();
  const m = createMaterials(gl, () => {}, p.make, () => 0);
  m.fill(256, new Uint8Array(10 * 256 * 256 * 4), new Uint8Array(10 * 256 * 256 * 4));
  for (let k = 0; k < 6; k++) {
    m.refine(512);
    for (let i = 0; i < k; i++) p.receive(reply(p.log.at(-1))), run(m, 40);
    if (k % 2) m.cancel('reload');
  }
  m.refine(512);
  for (const _ of LAYERS) p.receive(reply(p.log.at(-1))), run(m, 40);
  run(m, 2);
  assert.equal(m.side, 512);
  assert.equal(live.size, 2);
  assert.equal(p.live, 0);
});

test('the worker body gives the bytes of direct generation and rejects bad requests', () => {
  const direct = new WebAssembly.Instance(module).exports;
  for (const side of [512, 1024]) {
    const {gl, bound} = fakeGL(), {make, stats} = inProcess();
    const m = createMaterials(gl, () => {}, make, () => 0);
    m.fill(256, new Uint8Array(10 * 256 * 256 * 4), new Uint8Array(10 * 256 * 256 * 4));
    m.refine(side);
    run(m, 200, () => stats.pump());
    assert.equal(m.side, side);
    assert.ok(direct.init(side));
    const n = 10 * side * side * 4;
    for (const i of [0, 1]) {
      const expected = new Uint8Array(direct.memory.buffer, direct.ptr(PTRS[i]), n);
      assert.ok(Buffer.from(bound[TEXTURE0 + i].data).equals(expected), `array ${i} at ${side}² matches direct generation`);
    }
  }
  const out = [], self = {postMessage: m => out.push(m)};
  produce(self);
  self.onmessage({data: {module, ptrs: PTRS}});
  for (const [side, layer] of [[2048, 0], [512, 6.5], [512, 10], [512, -1], [300, 1]])
    self.onmessage({data: {job: 1, side, layer}});
  assert.deepEqual(out.map(m => m.error), Array(5).fill('request'));
  self.onmessage({data: {job: 3, side: 512, layer: 9}});
  self.onmessage({data: {job: 4, side: 512, layer: 9}});
  assert.ok(Buffer.from(out[5].albedo).equals(Buffer.from(out[6].albedo)), 'repeated layers match');
  assert.equal(out[5].albedo.byteLength, 4 * 512 * 512);
});

// 2048² (#200, ADR-0066): blocks in the ETC2 or BC layout, no RGBA8 and no
// generateMipmap. Replies are blank: the encoder has its own tests.
const packedReply = (m, n = blockLayout(m.side)[1]) => ({...m, blocks: new Uint8Array(n).fill(m.layer + 1).buffer});
const start = (options, now = () => 0) => {
  const fake = fakeGL(options), p = manual(), m = createMaterials(fake.gl, () => {}, p.make, now);
  m.fill(256, new Uint8Array(10 * 256 * 256 * 4), new Uint8Array(10 * 256 * 256 * 4));
  return {...fake, p, m};
};

test('2048 uploads compressed layers and mips and swaps three arrays', () => {
  for (const packed of [ETC2, BC]) {
    const {calls, live, bound, storage, p, m} = start();
    const initial = bound[TEXTURE0];
    calls.length = 0;
    m.refine(2048, packed);
    for (const layer of LAYERS) {
      assert.deepEqual(p.log.at(-1), {job: 1, side: 2048, layer, etc: packed.etc});
      assert.equal(bound[TEXTURE0], initial, 'the 256 maps draw until the swap');
      p.receive(packedReply(p.log.at(-1)));
      m.frame();
    }
    run(m, 2);
    assert.equal(m.side, 2048);
    assert.equal(live.size, 3, 'the 256 pair is released');
    assert.equal(p.live, 0);
    assert.deepEqual(storage(), [2048, 2048, 1024]);
    assert.match(m.text, new RegExp(`^Textures 2048² at 0 ms: ${packed.name}, generation 0 ms, uploads 0 ms, mipmaps 0 ms\\. $`));
    assert.ok(!calls.some(c => c[0] == 'generateMipmap' || c[0] == 'texSubImage3D'));
    let bytes = 0;
    for (const [unit, side, format] of [[0, 2048, packed.formats[0]], [1, 2048, packed.formats[1]], [12, 1024, packed.formats[2]]]) {
      const t = bound[TEXTURE0 + unit];
      assert.deepEqual([t.side, t.format, t.levels], [side, format, Math.log2(side) + 1]);
      for (const layer of LAYERS) for (let level = 0; level < t.levels; level++) {
        const {bytes: b, rows} = t.blocks[layer + '/' + level];
        assert.equal(rows, side >> level, 'every row once');
        assert.ok(b.every(v => v == layer + 1));
      }
      assert.equal(Object.keys(t.blocks).length, LAYERS.length * t.levels, 'every layer uploads');
      for (let level = 0; level < t.levels; level++) bytes += 10 * 16 * Math.ceil((side >> level) / 4) ** 2;
    }
    assert.ok(bytes < 121 * 2 ** 20, `${bytes} bytes of textures`);
  }
});

test('compressed uploads stop at the budget and go on in the next frame', () => {
  // A band of 256 rows costs 2 ms: two fit in a frame's 4 ms.
  let clock = 0;
  const {calls, p, m} = start({cost: rows => clock += rows / 128}, () => clock);
  m.refine(2048, ETC2);
  p.receive(packedReply(p.log.at(-1)));
  while (p.log.length == 1) {
    calls.length = 0;
    const before = clock;
    m.frame();
    assert.ok(clock - before < 6, 'at most one band past the budget');
  }
  assert.ok(clock >= (2048 * 4 + 1024 * 2 - 3) / 128);
});

test('2048 failures and stale replies keep the working pair', () => {
  const cases = {
    allocation: p => p.receive({...p.log.at(-1), error: 'allocation'}),
    short: p => p.receive(packedReply(p.log.at(-1), 16)),
    'uncompressed reply': p => p.receive(reply(p.log.at(-1))),
    'wrong side': p => p.receive({...packedReply(p.log.at(-1)), side: 1024}),
    crash: p => p.fail('worker'),
    'context lost': (p, m) => m.cancel('context lost'),
  };
  for (const [name, inject] of Object.entries(cases)) for (const after of [0, 2]) {
    const {live, bound, storage, p, m} = start();
    const initial = bound[TEXTURE0];
    m.refine(2048, BC);
    for (let i = 0; i < after; i++) p.receive(packedReply(p.log.at(-1))), m.frame();
    inject(p, m);
    run(m, 5);
    p.receive(packedReply({job: 1, side: 2048, layer: LAYERS[after]}));
    run(m, 5);
    assert.deepEqual([m.side, bound[TEXTURE0], live.size, p.live, m.rejected], [256, initial, 2, 0, 1], name);
    assert.match(m.text, /^Textures stay 256² \(.+\)\. $/, name);
    assert.deepEqual(storage(), after ? [256, 256, 2048, 2048, 1024] : [256, 256], name + ': no smaller retry');
  }
  const {live, storage, p, m} = start({oom: side => side == 2048});
  m.refine(2048, ETC2);
  p.receive(packedReply(p.log.at(-1)));
  run(m, 3);
  assert.equal(m.text, 'Textures stay 256² (allocation). ');
  assert.equal(live.size, 2);
  assert.deepEqual(storage(), [256, 256, 2048, 2048, 1024]);
});

test('the worker body encodes blocks in the layout the page uploads', () => {
  const out = [], self = {postMessage: (m, transfer) => {
    assert.deepEqual(transfer, m.error ? undefined : m.blocks ? [m.blocks] : [m.albedo, m.normals]);
    out.push(m);
  }};
  produce(self);
  self.onmessage({data: {module, ptrs: PTRS}});
  const ask = (side, layer, etc) => (self.onmessage({data: {job: 1, side, layer, etc}}), out.at(-1));
  for (const side of [256, 512, 1024]) assert.equal(ask(side, 4, true).blocks.byteLength, blockLayout(side)[1]);
  const etc = ask(256, 1, true).blocks, bc = ask(256, 1, false).blocks;
  assert.ok(!Buffer.from(etc).equals(Buffer.from(bc)));
  // Compressed and plain requests may follow each other on one instance.
  const plain = ask(256, 1).albedo;
  assert.ok(Buffer.from(ask(256, 1, true).blocks).equals(Buffer.from(etc)));
  assert.ok(Buffer.from(ask(256, 1).albedo).equals(Buffer.from(plain)));
  for (const [side, layer] of [[4096, 0], [128, 0], [2048.5, 0], ['2048', 0], [2048, 6.5], [2048, 10], [2048, -1], [2048, null]])
    assert.deepEqual(ask(side, layer, true), {job: 1, side, layer, error: 'request'});
});

// A whole 2048² layer never exists as RGBA8: the worker holds a band of it.
test('encode_layer needs less memory at 2048 than generate_layer at 1024', () => {
  const size = f => {
    const e = new WebAssembly.Instance(module).exports;
    f(e);
    return e.memory.buffer.byteLength;
  };
  const packed = size(e => assert.equal(e.encode_layer(2048, 4, 1), blockLayout(2048)[1]));
  // 6 MiB of it are the island's tables, which only the game's own instance fills.
  assert.ok(packed < 42 * 2 ** 20, `${packed} bytes`);
  assert.ok(packed < size(e => e.generate_layer(1024, 4)));
});

// The worker body over generate_layer (#169): one private instance takes
// shuffled, repeated layers across size changes, and every reply equals the
// layer of a direct init at that side. The live game's instance, memory and
// views are untouched.
test('generate_layer replies equal direct generation in any order and size', () => {
  const live = new WebAssembly.Instance(module).exports;
  assert.ok(live.init(256));
  const liveBuffer = live.memory.buffer, frame = frameOf(live),
      liveAlbedo = new Uint8Array(liveBuffer, live.ptr(PTRS[0]), 10 * 256 * 256 * 4);
  const before = [Buffer.from(liveAlbedo), Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength)];
  const direct = {};
  for (const side of [256, 512, 1024]) {
    const e = new WebAssembly.Instance(module).exports;
    assert.ok(e.init(side));
    direct[side] = PTRS.map(p => Buffer.from(e.memory.buffer, e.ptr(p), 10 * side * side * 4));
  }
  const out = [], self = {postMessage: (m, transfer) => {
    assert.deepEqual(transfer, m.error ? undefined : [m.albedo, m.normals], 'exactly the two copies are transferred');
    out.push(m);
  }};
  produce(self);
  self.onmessage({data: {module, ptrs: PTRS}});
  const shuffled = [7, 2, 9, 0, 5, 8, 1, 4, 6, 3];
  const requests = [
    ...shuffled.map(layer => [512, layer]),
    [512, 9], [512, 9], [256, 9], // repeated, then a size change on the same layer
    ...LAYERS.map(layer => [256, layer]),
    ...[...shuffled].reverse().map(layer => [1024, layer]),
    [1024, 1], [512, 0],
  ];
  let job = 0;
  for (const [side, layer] of requests) {
    self.onmessage({data: {job: ++job, side, layer}});
    const m = out.at(-1), n = 4 * side * side;
    assert.deepEqual([m.job, m.side, m.layer, m.error], [job, side, layer, undefined]);
    assert.ok(m.albedo instanceof ArrayBuffer && m.normals instanceof ArrayBuffer);
    assert.equal(m.albedo.byteLength, n);
    assert.equal(m.normals.byteLength, n);
    for (const i of [0, 1])
      assert.ok(Buffer.from([m.albedo, m.normals][i]).equals(direct[side][i].subarray(layer * n, layer * n + n)),
          `${['albedo', 'normals'][i]} layer ${layer} at ${side}² (request ${job})`);
  }
  for (const side of [256, 512, 1024]) {
    for (const layer of LAYERS) assert.ok(requests.some(r => r[0] == side && r[1] == layer), `${side}/${layer} covered`);
  }
  const bad = [[2048, 0], [128, 0], [0, 0], [300, 1], [512.5, 1], ['512', 1], [NaN, 1], [undefined, 1],
    [512, 6.5], [512, 10], [512, -1], [512, 1.5], [512, '1'], [512, null], [2 ** 32 + 512, 1], [512, 2 ** 32 + 1]];
  for (const [side, layer] of bad) {
    self.onmessage({data: {job: ++job, side, layer}});
    assert.deepEqual(out.at(-1), {job, side, layer, error: 'request'}, `side ${side}, layer ${layer}`);
  }
  // The live game's memory never grew or detached, and its maps and frame are unchanged.
  assert.equal(live.memory.buffer, liveBuffer);
  assert.ok(liveAlbedo.byteLength > 0 && frame.length == layout.FRAME_LEN);
  assert.ok(Buffer.from(liveAlbedo).equals(before[0]));
  assert.ok(Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength).equals(before[1]));
});

test('generate_layer reserves one layer of output and scratch, not ten', () => {
  const bytes = f => {
    const e = new WebAssembly.Instance(module).exports;
    f(e);
    return e.memory.buffer.byteLength;
  };
  const empty = bytes(() => {});
  for (const side of [512, 1024]) {
    const tp = side * side, layer = bytes(e => assert.equal(e.generate_layer(side, 9), 4 * tp)),
        full = bytes(e => assert.ok(e.init(side)));
    // One albedo and one normals slot, three shared wall noise planes, eight
    // float registers and the RGB colour plane.
    assert.ok(layer - empty <= tp * (8 + 12 + 32 + 12) + 65536, `${side}²: ${layer - empty} bytes`);
    // init keeps nine more layers of both maps, less the borrowed noise planes.
    assert.ok(full - layer >= tp * (9 * 8 - 3 * 4), `${side}²: ${full} bytes after init, ${layer} after generate_layer`);
  }
});

test('the worker reports allocation failure, a missing module and a failed instance', () => {
  // Without the module the request fails as an error reply, never silently.
  const missing = [], idle = {postMessage: m => missing.push(m)};
  produce(idle);
  idle.onmessage({data: {job: 1, side: 512, layer: 0}});
  assert.match(missing[0].error, /TypeError/);
  // An instance that cannot grow its memory: both exports return 0.
  const tiny = {generate_layer: () => 0, encode_layer: () => 0, memory: {buffer: new ArrayBuffer(0)}, ptr: () => 0};
  const out = [], self = {postMessage: m => out.push(m)};
  const Instance = WebAssembly.Instance;
  WebAssembly.Instance = function () { return {exports: tiny}; };
  try {
    produce(self);
    self.onmessage({data: {module, ptrs: PTRS}});
    self.onmessage({data: {job: 2, side: 1024, layer: 8}});
    self.onmessage({data: {job: 3, side: 2048, layer: 2, etc: true}});
  } finally {
    WebAssembly.Instance = Instance;
  }
  assert.deepEqual(out, [{job: 2, side: 1024, layer: 8, error: 'allocation'}, {job: 3, side: 2048, layer: 2, error: 'allocation'}]);
  // A module that will not instantiate (it imports a memory) throws in the
  // worker, which the page sees as an error event.
  const importing = new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 2, 8, 1, 1, 97, 1, 98, 2, 0, 1]));
  const broken = {postMessage() {}};
  produce(broken);
  assert.throws(() => broken.onmessage({data: {module: importing, ptrs: PTRS}}), TypeError);
});

test('the worker producer releases its worker and URL on every path', () => {
  const saved = {Worker: globalThis.Worker, Blob: globalThis.Blob, URL: globalThis.URL};
  const made = [], revoked = [], workers = [];
  let mode;
  globalThis.Blob = class { constructor(parts) { this.text = parts.join(''); } };
  globalThis.URL = {
    createObjectURL() {
      if (mode == 'blob') throw new DOMException('blocked', 'SecurityError');
      return made[made.push('blob:' + made.length) - 1];
    },
    revokeObjectURL: u => revoked.push(u),
  };
  globalThis.Worker = class {
    constructor(url) {
      if (mode == 'denied') throw new DOMException('denied', 'SecurityError');
      Object.assign(this, {url, sent: [], terminated: 0});
      workers.push(this);
    }
    postMessage(m) {
      if (mode == 'clone' && m.module) throw new DOMException('clone', 'DataCloneError');
      this.sent.push(m);
    }
    terminate() { this.terminated++; }
  };
  try {
    for (mode of ['blob', 'denied', 'clone']) {
      assert.throws(() => workerProducer(module, PTRS)(() => {}, () => {}), DOMException, mode);
      assert.deepEqual(revoked, made, mode + ': the object URL is revoked');
      assert.ok(workers.every(w => w.terminated == 1), mode + ': a started worker is terminated');
    }
    mode = 'ok';
    const failures = [], replies = [];
    const p = workerProducer(module, PTRS)(m => replies.push(m), why => failures.push(why)), w = workers.at(-1);
    assert.deepEqual(w.sent, [{module, ptrs: PTRS}], 'the module goes first, alone');
    p.request({job: 1, side: 512, layer: 0});
    w.onmessage({data: {job: 1}});
    w.onerror();
    w.onmessageerror();
    assert.deepEqual([replies, failures], [[{job: 1}], ['worker', 'worker']]);
    assert.equal(w.terminated, 0);
    p.dispose();
    assert.equal(w.terminated, 1);
    assert.deepEqual(revoked, made);
  } finally {
    Object.assign(globalThis, saved);
  }
});

// The packed page with a fake Worker that runs the real Blob source, once its loading screen is
// gone. The player's first frame is at 0, so everything before that has negative times.
async function page(maps, script = [], {memory, extensions, state = null} = {}) {
  const {gl, live, bound, storage, lose} = fakeGL({extensions});
  const live0 = newGame(256, -1500), inits = [], bits = [], steps = [];
  const e = {...live0.raw,
    // The game above starts at 256², the only side the page may ask for.
    raise: s => (inits.push(s), assert.equal(s, 256), live0.mesh_count()),
    build: i => (steps.push(i), i < 10 ? i : -1),
    frame: (...args) => (bits.push(live0.raw.frame(...args)), bits.at(-1)),
  };
  const blobs = [], toWorker = [], toMain = [], workers = [], texts = [];
  const worker = {inits: 0};
  class Blob { constructor(parts) { this.text = parts.join(''); } }
  class Worker {
    constructor(url) {
      // Structured clone into this realm, as a browser delivers it.
      this.self = {postMessage: (m, transfer) => toMain.push([this, structuredClone(m, {transfer})])};
      runInNewContext(blobs[url.slice(5)].text, {self: this.self, WebAssembly});
      workers.push(this);
    }
    postMessage(m) { toWorker.push([this, m]); }
    terminate() { this.dead = true; }
  }
  const pump = () => {
    while (toWorker.length || toMain.length) {
      if (toWorker.length) {
        const [w, m] = toWorker.shift();
        if (!w.dead) w.self.onmessage({data: m});
      } else {
        const [w, m] = toMain.shift();
        if (!w.dead) w.onmessage({data: m});
      }
    }
  };
  const noop = () => {};
  const gun = new Proxy({getProgramParameter: () => true, createRadialGradient: () => ({addColorStop: noop})},
      {get: (o, k) => o[k] ?? noop});
  const element = () => {
    const el = {style: {}, textContent: '', children: [], append: noop, remove: noop, setAttribute: noop, after: noop, querySelector: element,
      getContext: () => gun, clientWidth: 640, clientHeight: 360, addEventListener: noop};
    texts.push(el);
    return el;
  };
  // The WebGL canvas's listeners by event, and what they do to the tab.
  const listeners = {}, tab = {reloads: 0, history: {state, replaceState(s) { this.state = s; }}};
  const canvas = {...element(), getContext: () => gl, addEventListener: (type, f) => (listeners[type] ??= []).push(f)};
  const send = (type) => {
    const ev = {kept: false, preventDefault() { this.kept = true; }};
    listeners[type].forEach(f => f(ev));
    return ev.kept;
  };
  const window = {};
  const localStorage = maps === Error ? undefined : {maps};
  let tick;
  runInNewContext(js, {
    performance: {now: () => live0.now}, document: {hasFocus: () => true, querySelector: () => canvas, getElementById: element,
      createElement: element, body: {append: noop}},
    URLSearchParams, matchMedia: () => ({matches: false}), window, navigator: {deviceMemory: memory}, location: {hash: '', search: '', reload: () => tab.reloads++}, history: tab.history,
    // Cloned replies arrive as this realm's buffers: the page checks them against this ArrayBuffer.
    devicePixelRatio: 1, Blob, Worker, Z: html.length, ArrayBuffer,
    get localStorage() { if (!localStorage) throw new Error('SecurityError'); return localStorage; },
    URL: {createObjectURL: b => 'blob:' + (blobs.push(b) - 1), revokeObjectURL: noop},
    requestAnimationFrame: callback => { tick = at => callback(live0.to(at)); }, setTimeout: noop, // the island's programs, and the end of the loading screen's last words
    W: null, WebAssembly: {instantiate: () => ({then: cb => cb({module: pageModule, instance: {exports: asPage(e)}})})},
  });
  await untilPlayable(texts, live0, at => tick(at));
  assert.deepEqual(steps, Array.from({length: layout.BUILD_STEPS}, (_, i) => i), 'each step once, in order');
  const F = () => frameOf(live0).slice();
  const log = [];
  let swapped = -1;
  for (const [at, act] of script) {
    act?.(live0, window);
    tick(at);
    pump();
    log.push({at, frame: [...F()], bits: bits.at(-1), mesh: live0.mesh_count(), broken: live0.broken_lights(),
      bolts: live0.projectile_count()});
    if (swapped < 0 && bound[TEXTURE0].side > 256) swapped = at;
  }
  const status = texts.map(t => t.textContent).find(t => /^Ready at/.test(t ?? ''));
  return {menu: texts.map(t => t.innerHTML).find(Boolean), text: () => texts.map(t => t.textContent).join(' '),
    inits, toWorker, workers, storage, live, bound, log, swapped, status, pump, tick: at => tick(at), canvas, tab, send, lose, bits};
}

test('each saved choice starts at 256 and requests only its own side', async () => {
  const rows = [['256', null], ['512', 512], ['1024', 1024], ['1', 1024], ['0', 512], [undefined, 512], [Error, 512]];
  for (const [maps, target] of rows) {
    const p = await page(maps);
    p.tick(1);
    assert.deepEqual(p.inits, [256], `${maps}: the live game generates 256 once`);
    const messages = p.toWorker.map(([, m]) => m.module ? 'module' : {...m});
    // The first frame starts the job: the module, then the first layer.
    assert.deepEqual(messages, target ? ['module', {job: 1, side: target, layer: 0}] : [], String(maps));
    assert.deepEqual(p.storage(), [256, 256, 256], 'the colours of the loading screen, then the game\'s pair');
  }
});

test('the page offers 2048 by memory and format and says so when it does not', async () => {
  const etc = ['WEBGL_compressed_texture_etc'], bc = ['WEBGL_compressed_texture_s3tc_srgb', 'EXT_texture_compression_rgtc'];
  for (const [options, side, format] of [
    [{memory: 8, extensions: etc}, 2048, {etc: true}], [{memory: 8, extensions: bc}, 2048, {etc: false}],
    [{memory: 4, extensions: etc}, 1024], [{memory: 8, extensions: []}, 1024], [{extensions: etc}, 1024],
  ]) {
    const p = await page('2048', [], options);
    p.tick(1);
    assert.deepEqual({...p.toWorker[1][1]}, {job: 1, side, layer: 0, ...format});
    assert.equal(p.menu.includes('<option>2048</option>'), side == 2048);
    assert.equal(/No 2048² textures: needs/.test(p.text()), side != 2048);
  }
});

// Charge at the crate, fire, open the door and walk, as in build.test.mjs. The
// first entry walks for a second.
const PLAY = [
  [1000, e => {
    for (let i = 0; i < 2; i++) e.step(.1, 0, 0, 1, 0, 0, 1);
    for (let i = 0; i < 8; i++) e.step(.1, 0, 1, 0, 0, 0, 1);
    e.step(0, 0, 0, 0, Math.PI / 2, .85, 1);
  }],
  [1201, e => (e.weapon_event(8, 1201), e.weapon_event(3, 1202))],
  ...Array.from({length: 60}, (_, i) => [1250 + i * 50]),
  [4202, e => e.weapon_event(2, 4202)],
  ...Array.from({length: 50}, (_, i) => [4250 + i * 50]),
  [6800, e => e.interact(6800)],
  [6850, (e, w) => w.onkeydown({code: 'KeyW'})],
  ...Array.from({length: 40}, (_, i) => [6900 + i * 50]),
  [8950, (e, w) => w.onkeyup({code: 'KeyW'})],
  [9000],
];

test('play across the swap matches a run that never refines', async () => {
  const control = await page('256', PLAY);
  assert.equal(control.swapped, -1);
  assert.ok(control.log.at(-1).mesh != control.log[0].mesh, 'the charged shot destroys cargo');
  assert.ok(control.log.some(r => r.bolts), 'a bolt flies');
  for (const maps of ['512', '1024']) {
    const p = await page(maps, PLAY);
    const side = +maps;
    assert.ok(p.swapped > 1201 && p.swapped < 4202, `${side}² swaps in while charging (${p.swapped} ms)`);
    assert.deepEqual(p.log, control.log, `${side}: player, weapon, damage and collision outputs match`);
    assert.equal(p.bound[TEXTURE0].side, side);
    assert.deepEqual(p.storage(), [256, 256, 256, side, side]);
    assert.equal(p.live.size - (control.live.size - 2), 2, 'the 256 pair is released');
    assert.ok(p.workers.every(w => w.dead), 'the worker is terminated');
    assert.match(p.status, new RegExp(`\\(256²\\)\\..*Frame submitted at -?\\d+ ms\\. Playable at -?\\d+ ms\\. Textures ${side}² at \\d+ ms`));
  }
  assert.match(control.status, /\(256²\)\..*Frame submitted at -?\d+ ms\. Playable at -?\d+ ms\. $/);
});

test('a lost context stops the game, says when, and loads the page again once', async () => {
  const p = await page('256');
  p.tick(1);
  const frames = p.bits.length;
  p.lose();
  assert.ok(p.send('webglcontextlost'), 'asks the browser for the context back');
  assert.ok(p.canvas.hidden, 'the blank canvas is hidden');
  assert.match(p.text(), /Graphics lost at \d+ ms\. Reload to try again\. Boot -?\d+ ms\. .*Draw \d+ ms/);
  p.tick(2000);
  assert.equal(p.bits.length, frames, 'the game stands still');
  assert.match(p.text(), /Graphics lost/, 'the frame rate does not replace the message');
  assert.equal(p.tab.reloads, 0, 'not before the browser can draw');
  p.send('webglcontextrestored');
  assert.deepEqual([p.tab.reloads, p.tab.history.state], [1, 1]);

  // The page loaded for that: lost at once it gives up, after a minute it tries again.
  const again = await page('256', [], {state: 1});
  again.tick(1);
  assert.ok(!again.send('webglcontextlost'), 'a context that is not asked for stays lost');
  assert.match(again.text(), /Graphics lost/);
  again.tick(60001);
  assert.ok(again.send('webglcontextlost'));
});
