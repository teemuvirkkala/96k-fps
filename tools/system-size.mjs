// Estimate ownership of the packed bytes: of the DEFLATE stream of the core page (ADR-0045)
// and of the two context-mixing streams of the game's (ADR-0117).
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {SourceMap} from 'node:module';
import {createInflateRaw} from 'node:zlib';
import {buildSync} from 'esbuild';
import {byteCosts, readSettings, MODELS} from './cm/pack.mjs';
import {NEEDS} from './modules.mjs';
import {OPTIMIZE} from './wasm.mjs';

// Order matches docs/spec/concept.md. Each detail belongs to exactly one row.
// The word is whose the part is (#339, #361, #380): the core's, a module's of src/modules/
// by its name, the game's, or `module` for what only the game has but is no rule of its play.
// A mixed part does work of the level module and of the game and counts as the game's until
// it is split. Only the core page (CORE=1), which has nothing of the game, counts it as the
// level's.
const systems = [
  ['Loader', 3, 5, {'HTML and boot': 'core', 'Loading screen': 'game', 'JS glue': 'core', 'Wasm metadata': 'core'}],
  ['Engine core', 15, 20, {'Shared code': 'core', 'Drawing helpers': 'core', 'World construction': 'level', 'Renderer': 'level', 'Shadow maps': 'shadows', 'Render targets': 'targets', 'Bloom and resolve': 'post',
    'Game passes': 'game', 'Reflections': 'game', 'Level state': 'level', 'Collision': 'collision', 'Movement': 'movement', 'Doors': 'animation',
    'Movement controls': 'input', 'Start, tick and frame': 'mixed', 'Init and lighting': 'lighting', 'Island': 'module', 'Airlock lock': 'game'}],
  ['Textures', 6, 10, {'Material generator': 'materials', 'Texture encoder': 'materials', 'Progressive textures': 'materials'}],
  ['Meshes', 8, 12, {'Boxes and quads': 'core', 'Building shapes': 'environment', 'Weapon meshes': 'module', 'Plant models': 'module'}],
  ['Shaders', 5, 8, {'Depth shader': 'core', 'Room shaders': 'level', 'Shadow shader': 'shadows', 'Post shaders': 'post', 'Gun and bolts': 'game', 'Island shaders': 'module'}],
  ['Audio', 5, 8, {'Playback': 'audio', 'Synth and cues': 'audio', 'Music': 'module', 'When sounds play': 'game'}],
  ['Game', 10, 15, {'Input and menus': 'game', 'Weapon overlay': 'game', 'Gameplay': 'game', 'Enemies': 'module', 'Frame feedback': 'game',
    'HUD': 'game', 'Bolts': 'game', 'Weapon helpers': 'game'}],
  ['Content data', 25, 35, {'Wasm data and constants': 'mixed', 'Anchors': 'game', 'Weapon rows': 'game', 'Recoil tracks': 'game'}],
];

const modules = {
  'refine.js': 'Progressive textures', 'render.js': 'Drawing helpers', 'island.js': 'Island', 'hack.js': 'Airlock lock', 'renderer.js': 'Renderer', 'scene.js': 'Renderer', 'shadows.js': 'Shadow maps', 'targets.js': 'Render targets', 'post.js': 'Bloom and resolve', 'reflections.js': 'Reflections', 'passes.js': 'Game passes', 'programs.js': 'Game passes', 'effects.js': 'Frame feedback', 'voices.js': 'Playback', 'audio.js': 'When sounds play',
  'input.js': 'Input and menus', 'walk.js': 'Movement controls', 'page.js': 'JS glue', 'overlay.js': 'Weapon overlay', 'hud.js': 'HUD', 'load.js': 'Loading screen',
  'bolt.js': 'Bolts', 'weapons.js': 'Weapon helpers', '<define:WEAPON_ANCHORS>': 'Anchors',
  '<define:WEAPON_ROWS>': 'Weapon rows', '<define:RECOIL_TRACKS>': 'Recoil tracks',
  '<define:FILL_SIZE>': 'Renderer',
};
// target/shaders.js has one shader a line, in the order of shaderNames in build.mjs.
const shaderLabel = (file) => /^island/.test(file) ? 'Island shaders' : /^(gun|bolt)/.test(file) ? 'Gun and bolts' :
  /^load/.test(file) ? 'Loading screen' : {depth: 'Depth shader', room: 'Room shaders', shadow: 'Shadow shader', post: 'Post shaders'}[file.split('.')[0]];

function jsLabels(options, jsBytes, shaders) {
  const {outputFiles} = buildSync({...options, sourcemap: 'external', outfile: 'bundle.js'});
  const [mapping, bundle] = outputFiles;
  assert(jsBytes.equals(bundle.contents), 'Source mapping changed the bundle');
  const source = JSON.parse(mapping.text);
  const map = new SourceMap(source);
  const game = source.sourcesContent[source.sources.findIndex(s => s.endsWith('/game.js'))]?.split('\n');
  // The main module starts the page, then runs the frame loop. Anchor the
  // boundary to a statement so line shifts are harmless.
  const feedback = game?.findIndex(line => line.includes('createOverlay(c,'));
  assert(!game || feedback >= 0, 'Update game.js system boundaries');
  const labels = [];
  let line = 0, column = 0;
  for (const char of bundle.text) {
    const {originalSource, originalLine: row} = map.findEntry(line, column);
    const file = originalSource?.split('/').pop();
    let label = file ? modules[file] : 'JS glue';
    if (file === 'game.js') {
      label = row < feedback ? 'JS glue' : 'Frame feedback';
    } else if (file === 'shaders.js') label = shaderLabel(shaders[row]);
    assert(label, 'Classify bundled module ' + file);
    for (let i = 0; i < Buffer.byteLength(char); i++) labels.push(label);
    if (char === '\n') { line++; column = 0; }
    else column += char.length; // source map columns count UTF-16 code units
  }
  return labels;
}

// The first rule that knows a function names its part. Rust's mangled names hold
// the module's name behind its length, as in 4game6encode6blocks. The core page's
// crate is core_page, and its functions count as those of the game's. A new module or
// export needs a rule: without one the report stops.
const functions = [
  [/hack|airlock/, 'Airlock lock'],
  [/island/, 'Island'],
  [/game5plant/, 'Plant models'],
  [/game6encode|^encode_layer$/, 'Texture encoder'],
  [/game9materials|material_(program|end)|^(generate_layer|texture_size)$/, 'Material generator'],
  [/game11weapon_mesh|^weapon_generate$/, 'Weapon meshes'],
  [/game5music|^music(_len)?$/, 'Music'],
  [/game5synth|^synth$|^cue_/, 'Synth and cues'],
  // mesh.rs builds sculpted models. Maps can place them too, but enemies had them first.
  [/game(5enemy|6walker|4mesh)|^mesh_count$/, 'Enemies'],
  [/game(8gameplay|6health|5trace|7nearest|6launch|3fly|10draw_bolts)|5State(4hurt|6report)/, 'Gameplay'],
  [/^(weapon_|projectile_|aim_)|^(shoot|advance|ray_ptr|hurt|interact|boost_time|broken_lights|light_at)$/, 'Gameplay'],
  [/game9collision/, 'Collision'],
  [/game(8movement|5clock)|^(look|walk|pause|resume)$/, 'Movement'],
  [/game4door/, 'Doors'],
  [/game(7contact|8lighting|6lights|5lamps|10light_pack)|^(init|raise|build)$/, 'Init and lighting'],
  // Before the modules that hold parts of the level's state.
  [/9Collision|game(3ray|5state|7visible)/, 'Level state'],
  // The core's own shapes, whose list of triangles the page brings.
  [/8geometry(9Triangles|Nt\w*_6Cuboid)/, 'Boxes and quads'],
  [/6shapes|9structure|7scatter|9part_pack/, 'Building shapes'],
  [/game(5world|5level|5store|6entity)/, 'World construction'],
  [/^frame$|game10advance_to|5State(5start|4step|4view)/, 'Start, tick and frame'],
  [/game(4walk|4look|7tick_ms|4down)|^ptr$/, 'Level state'],
  [/game(4math|4simd|6camera)/, 'Shared code'],
  // Rust's own library, unless it names one of the modules above.
  [/^_R(?!.*game(\d|Nt)).*_4core/, 'Shared code'],
];

export function functionLabel(name) {
  const known = name.replaceAll('9core_page', '4game'), label = functions.find(([rule]) => rule.test(known))?.[1];
  assert(label, `No rule for the Wasm function ${name}: add it to functions in tools/system-size.mjs`);
  return label;
}

// Wasm sections, name subsections and function bodies all use length-prefixed blobs.
function reader(bytes, start = 0) {
  let pos = start;
  function uint() {
    let n = 0;
    for (let shift = 0; shift <= 28 && pos < bytes.length; shift += 7) {
      const b = bytes[pos++];
      n += (b & 127) * 2 ** shift;
      if (b < 128) return n;
    }
    throw Error('Invalid Wasm length');
  }
  function blob() {
    const length = uint();
    assert(pos + length <= bytes.length);
    const start = pos;
    pos += length;
    return bytes.subarray(start, pos);
  }
  return {uint, blob, get pos() { return pos; }};
}

// The sections of a Wasm file by their id. 10 is the code and 11 the data.
export function sections(bytes) {
  const r = reader(bytes, 8), result = new Map();
  while (r.pos < bytes.length) {
    const start = r.pos, id = r.uint(), data = r.blob();
    result.set(id, {start, data, end: r.pos});
  }
  return result;
}

function wasmLabels(wasm, named) {
  const module = new WebAssembly.Module(named);
  assert.equal(WebAssembly.Module.imports(module).length, 0, 'Expected import-free game');
  const names = new Map();
  const [section] = WebAssembly.Module.customSections(module, 'name');
  const custom = reader(Buffer.from(section));
  while (custom.pos < section.byteLength) {
    const id = custom.uint(), data = custom.blob();
    if (id !== 1) continue;
    const entries = reader(data);
    for (let n = entries.uint(); n; n--) names.set(entries.uint(), entries.blob().toString());
  }
  const prod = sections(wasm), code = prod.get(10), data = prod.get(11);
  assert(code.data.equals(sections(named).get(10).data), 'Named Wasm code differs from production');
  const labels = Array(wasm.length).fill('Wasm metadata');
  if (data) labels.fill('Wasm data and constants', data.start, data.end);
  const bodies = reader(wasm, code.end - code.data.length);
  const count = bodies.uint();
  for (let i = 0; i < count; i++) {
    const start = bodies.pos;
    bodies.blob();
    assert(names.has(i), 'Missing name for function ' + i);
    labels.fill(functionLabel(names.get(i)), start, bodies.pos);
  }
  assert.equal(bodies.pos, code.end);
  return labels;
}

// Charge each input byte to the next output position before it is consumed.
// A match can span owners. Charge any end marker to the last owner.
export async function attribute(payload, raw, labels) {
  assert.equal(labels.length, raw.length);
  const stream = createInflateRaw(), counts = new Map(), chunks = [];
  let offset = 0;
  stream.on('data', chunk => {
    chunks.push(chunk);
    offset += chunk.length;
  });
  await new Promise((resolve, reject) => {
    stream.on('error', reject);
    stream.on('end', resolve);
    let i = 0;
    function next() {
      if (i === payload.length) return stream.end();
      const owner = labels[Math.min(offset, labels.length - 1)];
      counts.set(owner, (counts.get(owner) ?? 0) + 1);
      stream.write(payload.subarray(i, i + 1), next);
      i++;
    }
    next();
  });
  assert(Buffer.concat(chunks).equals(raw), 'Payload mismatch');
  return counts;
}

// Shares the packed bytes of a context-mixing stream out by the bits that each byte of data
// takes. The rounding carries over from byte to byte, so the counts add up to the stream.
export function share(data, labels, packed, settings, counts = new Map()) {
  assert.equal(labels.length, data.length);
  const bits = byteCosts(data, settings), total = bits.reduce((a, b) => a + b, 0);
  let sum = 0, charged = 0;
  bits.forEach((cost, i) => {
    const next = Math.round((sum += cost) / total * packed);
    counts.set(labels[i], (counts.get(labels[i]) ?? 0) + next - charged);
    charged = next;
  });
  return counts;
}

// end is what packPage() or deflatePage() of tools/cm/pack.mjs gave.
export async function systemSize({options, compiled, shaders, core, at, jsBytes, wasm, end, html, budget}) {
  const named = execFileSync(at('node_modules/.bin/wasm-opt'), [...OPTIMIZE, '-g', compiled, '-o', '-']);
  const labels = {js: jsLabels(options, jsBytes, shaders), wasm: wasmLabels(wasm, named)};
  let counts, packed;
  if (end.raw) {
    counts = await attribute(end.payload, end.raw, Array(3).fill('JS glue').concat(labels.js, labels.wasm));
    packed = end.payload.length;
  } else {
    const settings = readSettings()[MODELS];
    counts = share(jsBytes, labels.js, end.js.length, settings.js);
    share(wasm, labels.wasm, end.wasm.length, settings.wasm, counts);
    packed = end.js.length + end.wasm.length;
  }
  counts.set('HTML and boot', html.length - packed);
  const owners = {core: 0, ...Object.fromEntries(Object.keys(NEEDS).map((name) => [name, 0])), module: 0, game: 0}, parts = {};
  const rows = systems.map(([name, minKiB, maxKiB, whose]) => {
    const details = Object.fromEntries(Object.keys(whose).map(part => [part, counts.get(part) ?? 0]));
    for (const [part, size] of Object.entries(details)) {
      parts[part] = whose[part];
      owners[whose[part] == 'mixed' ? core ? 'level' : 'game' : whose[part]] += size;
    }
    const bytes = Object.values(details).reduce((a, b) => a + b, 0);
    return {name, minKiB, maxKiB, bytes, details};
  });
  assert.equal(rows.reduce((sum, row) => sum + row.bytes, 0), html.length);
  const print = (name, bytes, note = '') => console.log(name.padEnd(32) +
    String(bytes).padStart(7) + (bytes / 1024).toFixed(2).padStart(9) + note.padStart(13));
  console.log(`\nEstimated system sizes${core ? ', core page' : ''}`.padEnd(33) + '  bytes      KiB   target KiB');
  for (const {name, bytes, minKiB, maxKiB, details} of rows) {
    print(name, bytes, minKiB + '–' + maxKiB + (bytes > maxKiB * 1024 ? ' over' : ''));
    for (const [part, size] of Object.entries(details)) if (size) print('  ' + part, size, parts[part]);
  }
  print('Total', html.length);
  print('Remaining', budget - html.length);
  console.log(`\nWhose they are${core ? '' : ' (mixed parts count as game)'}`);
  for (const [owner, size] of Object.entries(owners)) if (size) print('  ' + owner, size);
  return {budget, bytes: html.length, remaining: budget - html.length, systems: rows, owners, parts};
}
