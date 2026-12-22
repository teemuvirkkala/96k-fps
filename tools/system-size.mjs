// Estimate ownership in the single production DEFLATE stream (ADR-0045).
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {SourceMap} from 'node:module';
import {createInflateRaw} from 'node:zlib';
import {buildSync} from 'esbuild';
import {OPTIMIZE} from './wasm.mjs';

// Order matches docs/spec/concept.md. Each detail belongs to exactly one row.
const systems = [
  ['Loader', 3, 5, ['HTML and boot', 'JS glue', 'Wasm metadata']],
  ['Engine core', 15, 20, ['World construction', 'Renderer', 'Simulation and shared code', 'Init and lighting']],
  ['Textures', 6, 10, ['Material generator', 'Progressive textures']],
  ['Meshes', 8, 12, ['Geometry and recipes', 'Weapon meshes']],
  ['Shaders', 5, 8, ['GLSL']],
  ['Audio', 5, 8, ['Playback', 'Synth and cues']],
  ['Game', 10, 15, ['Input and menus', 'Weapon overlay', 'Gameplay', 'Frame feedback', 'HUD', 'Bolts', 'Weapon helpers']],
  ['Content data', 25, 35, ['Wasm data and constants', 'Anchors', 'Weapon rows', 'Recoil tracks']],
];

const modules = {
  'refine.js': 'Progressive textures', 'render.js': 'Renderer', 'audio.js': 'Playback',
  'input.js': 'Input and menus', 'overlay.js': 'Weapon overlay', 'hud.js': 'HUD',
  'bolt.js': 'Bolts', 'weapons.js': 'Weapon helpers', '<define:WEAPON_ANCHORS>': 'Anchors',
  '<define:WEAPON_ROWS>': 'Weapon rows', '<define:RECOIL_TRACKS>': 'Recoil tracks',
  '<define:FILL_SIZE>': 'Renderer',
};

function jsLabels(options, jsBytes) {
  const {outputFiles} = buildSync({...options, sourcemap: 'external', outfile: 'bundle.js'});
  const [mapping, bundle] = outputFiles;
  assert(jsBytes.equals(bundle.contents), 'Source mapping changed the bundle');
  const source = JSON.parse(mapping.text);
  const map = new SourceMap(source);
  const game = source.sourcesContent[source.sources.findIndex(s => s.endsWith('/game.js'))].split('\n');
  // Anchor the mixed-purpose main module to statements so line shifts are harmless.
  const [render, feedback, world] = ['const gl =', 'createOverlay(c,', 'const changes ='].map(
    marker => game.findIndex(line => line.includes(marker)));
  assert(render >= 0 && render < feedback && feedback < world, 'Update game.js system boundaries');
  const labels = [];
  let line = 0, column = 0;
  for (const char of bundle.text) {
    const {originalSource, originalLine: row} = map.findEntry(line, column);
    const file = originalSource?.split('/').pop();
    let label = file ? modules[file] : 'JS glue';
    if (file === 'game.js') {
      label = row < render ? 'JS glue' : row >= feedback && row < world ? 'Frame feedback' : 'Renderer';
    }
    assert(label, 'Classify bundled module ' + file);
    for (let i = 0; i < Buffer.byteLength(char); i++) labels.push(label);
    if (char === '\n') { line++; column = 0; }
    else column += char.length; // source map columns count UTF-16 code units
  }
  // esbuild attributes shader strings to their call sites. Match the minified GLSL itself.
  for (const value of Object.values(options.define)) {
    if (!value.startsWith('"#version')) continue;
    const shader = Buffer.from(JSON.parse(value));
    let offset = jsBytes.indexOf(shader);
    assert(offset >= 0, 'Cannot locate shader in bundle');
    while (offset >= 0) {
      labels.fill('GLSL', offset, offset + shader.length);
      offset = jsBytes.indexOf(shader, offset + shader.length);
    }
  }
  return labels;
}

export function functionLabel(name) {
  if (/materials|material_end|texture_size/.test(name)) return 'Material generator';
  if (/weapon_mesh|weapon_generate/.test(name)) return 'Weapon meshes';
  if (/Collision|movement/.test(name)) return 'Simulation and shared code';
  if (/geometry|recipe|structure/.test(name)) return 'Geometry and recipes';
  if (/world/.test(name)) return 'World construction';
  if (/^init$|lighting/.test(name)) return 'Init and lighting';
  if (/cue|synth/.test(name)) return 'Synth and cues';
  if (/gameplay|weapon_|projectile|shoot|look|aim_|interact|boost|trace/.test(name)) return 'Gameplay';
  return 'Simulation and shared code';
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
  function sections(bytes) {
    const r = reader(bytes, 8), result = new Map();
    while (r.pos < bytes.length) {
      const start = r.pos, id = r.uint(), data = r.blob();
      result.set(id, {start, data, end: r.pos});
    }
    return result;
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

export async function systemSize({options, at, jsBytes, wasm, raw, payload, html, budget}) {
  const named = execFileSync(at('node_modules/.bin/wasm-opt'), [
    ...OPTIMIZE, '-g', at('target/wasm32-unknown-unknown/release/game.wasm'), '-o', '-',
  ]);
  const labels = Array(3).fill('JS glue').concat(jsLabels(options, jsBytes), wasmLabels(wasm, named));
  const counts = await attribute(payload, raw, labels);
  counts.set('HTML and boot', html.length - payload.length);
  const rows = systems.map(([name, minKiB, maxKiB, parts]) => {
    const details = Object.fromEntries(parts.map(part => [part, counts.get(part) ?? 0]));
    const bytes = Object.values(details).reduce((a, b) => a + b, 0);
    return {name, minKiB, maxKiB, bytes, details};
  });
  assert.equal(rows.reduce((sum, row) => sum + row.bytes, 0), html.length);
  const print = (name, bytes, range = '') => console.log(name.padEnd(32) +
    String(bytes).padStart(7) + (bytes / 1024).toFixed(2).padStart(9) + range.padStart(13));
  console.log('\nEstimated system sizes            bytes      KiB   target KiB');
  for (const {name, bytes, minKiB, maxKiB, details} of rows) {
    print(name, bytes, minKiB + '–' + maxKiB + (bytes > maxKiB * 1024 ? ' over' : ''));
    for (const [part, size] of Object.entries(details)) print('  ' + part, size);
  }
  print('Total', html.length);
  print('Remaining', budget - html.length);
  return {budget, bytes: html.length, remaining: budget - html.length, systems: rows};
}
