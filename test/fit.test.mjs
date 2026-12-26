// The recipe search (#213): it finds its way back to a known recipe, repeats itself,
// passes only valid programs to the generators and leaves the sources and page alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, mkdtempSync, readFileSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {cues} from '../src/applications/game/sound-cues.js';
import {compileRows, shippedMaterial} from '../tools/compile-materials.mjs';
import {USAGE, adopt, buildGenerators, confirm, fit, materialGenerator, pageChanges, parseArgs, prepare, problemOf, searchAll, sourceText, table} from '../tools/fit.mjs';
import {readPng, readWav, wav} from '../tools/fit/files.mjs';
import * as material from '../tools/fit/material.mjs';
import {randomFrom, search} from '../tools/fit/search.mjs';
import * as sound from '../tools/fit/sound.mjs';
import {clank, rust} from '../tools/fit/targets.mjs';
import {materialPicture, png} from '../tools/picture.mjs';

const generators = buildGenerators(), page = readFileSync('dist/game.wasm');
const args = (...list) => parseArgs([...list, '--no-page']);
const deck = shippedMaterial(0).rows;
// A cue of one sliding tone.
const slide = (ms, from, to, attack, release, noise) => ({ms, gain: .3, layers: [{kind: 'slide', ms, from, to, attack, release, gain: 1, noise}]});
// deepEqual would write out how two long lists differ, which takes gigabytes.
const alike = (a, b) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength));
// A recipe with numbers that a search has to find again.
function scrambled(start, change) {
  const random = randomFrom(5);
  for (let i = 0; i < 12; i++) start = change(start, random);
  return start;
}

test('a material with changed numbers finds its way back, the same way each time', async t => {
  const out = mkdtempSync(join(tmpdir(), 'fit-'));
  t.after(() => rmSync(out, {recursive: true, force: true}));
  const options = args('material', 'deck', '--target', 'deck', '--size', '64', '--steps', '400', '--candidates', '2', '--out', out);
  const prepared = {...prepare(options, generators), start: scrambled(deck, material.change)};
  const results = await searchAll(prepared), [start, best, second] = confirm(prepared, results);
  assert.ok(best.difference < .75 * start.difference, `${start.difference} to ${best.difference}`);
  assert.ok(best.difference <= second.difference);
  assert.deepEqual(results.map(({seed, steps}) => [seed, steps]), [[1, 400], [2, 400]]);
  assert.notDeepEqual(results[0].recipe, results[1].recipe);
  // The same seed again, without a Worker, and a shorter search as its beginning.
  const scores = [], problem = problemOf(prepared), repeat = steps => search(problem, {seed: 2, steps});
  assert.deepEqual({seed: 2, ...repeat(400)}, results[1]);
  for (const steps of [50, 100, 200]) scores.push(repeat(steps).score);
  assert.deepEqual(scores, scores.toSorted((a, b) => b - a));
  assert.ok(scores.at(-1) >= results[1].score);
});

test('a sound with changed numbers finds its way back', () => {
  const prepared = prepare(args('sound', 'crash', '--target', 'crash'), generators);
  prepared.start = scrambled(cues.crash, (cue, random) => { const next = sound.change(cue, random); try { sound.compile(next); return next; } catch { return cue; } });
  const problem = problemOf(prepared), found = search(problem, {seed: 1, steps: 800});
  assert.ok(found.difference < .5 * found.from, `${found.from} to ${found.difference}`);
  assert.deepEqual(search(problem, {seed: 1, steps: 800}), found);
});

test('the synth plays any cue exactly as the page would', () => {
  const play = sound.createSynth(new WebAssembly.Instance(generators).exports), e = new WebAssembly.Instance(new WebAssembly.Module(page)).exports;
  const shipped = id => new Float32Array(e.memory.buffer, e.synth(id), e.cue_len(id)).slice();
  Object.values(cues).forEach((cue, id) => assert.ok(alike(play(sound.compile(cue)), shipped(id)), 'cue ' + id));
  // Silence at both ends and no clipping, as test/audio.test.mjs asks of the cues.
  const random = randomFrom(3);
  for (const start of [cues.warning, cues.wreck]) {
    let cue = start, played = 0;
    for (let i = 0; i < 300; i++) {
      const next = sound.change(cue, random);
      let bytes;
      try { bytes = sound.compile(next); } catch { continue; }
      const pcm = play(bytes);
      assert.ok(pcm.length === next.ms * 32 && pcm[0] == 0 && pcm.at(-1) == 0 && pcm.every(v => Math.abs(v) <= next.gain + 1e-6), JSON.stringify(next));
      cue = next;
      played++;
    }
    assert.ok(played > 100 && cue.layers.length === start.layers.length && cue.id === start.id);
  }
});

test('the generator makes the page\'s own texture at full size', () => {
  const e = new WebAssembly.Instance(new WebAssembly.Module(page)).exports;
  assert.ok(e.init(512));
  const {albedo} = materialGenerator(generators, 0, 512)(shippedMaterial(0).bytes);
  assert.ok(Buffer.from(e.memory.buffer).includes(Buffer.from(albedo.subarray(0, 512 * 512 * 4))));
});

test('every candidate is a valid program, and a refused one never runs', () => {
  const run = materialGenerator(generators, 0, 64), random = randomFrom(9);
  let rows = deck, ran = 0, refused = 0;
  const ops = new Set();
  for (let i = 0; i < 1500; i++) {
    const next = material.change(rows, random, {operators: true});
    let bytes;
    try { bytes = material.compile(next); } catch { refused++; continue; }
    // The generator checks each program again, by its own rules.
    assert.doesNotThrow(() => run(bytes));
    assert.deepEqual(compileRows(JSON.parse(JSON.stringify(next))), bytes);
    next.forEach(({op}) => ops.add(op));
    ran++;
    // Not too far from a deck, so the walk does not run out of rows.
    rows = i % 50 ? next : deck;
  }
  assert.ok(ran > 500 && refused > 0, `${ran} ran, ${refused} refused`);
  assert.ok(ops.has('cells') && ops.has('stripe') && ops.has('mix') && ops.has('rect') && ops.has('blur'));

  // search() itself: what compile() refuses is counted and not measured.
  const measured = [];
  const found = search({start: [5], change: ([v], random) => [v + random.steps(3)],
    compile: ([v]) => { if (v % 2 === 0) throw new Error('even'); return [v]; },
    measure: ([v]) => { measured.push(v); return {difference: Math.abs(v - 31), cost: 0}; }}, {seed: 1, steps: 300});
  assert.ok(found.invalid > 0 && measured.every(v => v % 2));
  assert.deepEqual([found.recipe, found.difference, found.steps], [[31], 0, 300]);
  // A mistake in the measuring is no invalid recipe: it stops the search.
  assert.throws(() => search({start: [1], change: () => [2], compile: v => v, measure: ([v]) => ({difference: v > 1 ? NaN : 1, cost: 0})}, {seed: 1, steps: 2}), /not a number/);
});

test('a changed row keeps its warp, and the values in it', () => {
  const start = [{id: 'drift', op: 'noise', cells: 4, octaves: 2, seed: 11}, {id: 'spots', op: 'dots', count: 4},
    {id: 'streak', op: 'noise', cells: 16, octaves: 3, seed: 12, warp: ['drift', 'drift', .1]},
    {id: 'sum', op: 'add', a: 'streak', b: 'spots'}, {op: 'normal', in: 'sum', strength: 12}];
  const random = randomFrom(6), seen = new Set();
  for (let i = 0; i < 400; i++) {
    const next = material.change(start, random, {operators: true}), warp = next.find(row => row.warp)?.warp;
    try { material.compile(next); } catch { continue; }
    if (!warp) continue;
    warp.slice(0, 2).forEach(id => assert.ok(next.some(row => row.id === id)));
    seen.add(warp.join());
  }
  assert.ok(seen.has('drift,drift,0.1'));
});

test('kept rows stay as they are', () => {
  const keep = ['plate', 'dots', 'bumps'], random = randomFrom(4), own = rows => keep.map(id => rows.find(row => row.id === id));
  let rows = deck;
  for (let i = 0; i < 600; i++) {
    const next = material.change(rows, random, {operators: true, keep});
    assert.deepEqual(own(next), own(deck));
    try { material.compile(next); rows = next; } catch {}
  }
  assert.notDeepEqual(rows, deck);
});

test('the difference hears and sees what a person would', () => {
  const run = materialGenerator(generators, 0, 128), look = rows => material.describe(run(compileRows(rows)));
  const target = look(deck), apart = rows => material.difference(target, look(rows));
  const other = apart(shippedMaterial(5).rows), seeds = apart(deck.map(row => row.seed ? {...row, seed: row.seed + 100} : row));
  const plates = apart(deck.map(row => row.op === 'brick' ? {...row, columns: 4} : row));
  assert.equal(apart(deck), 0);
  // The same dirt in other places hardly counts, another material does.
  assert.ok(seeds * 4 < other && seeds < plates && plates < other, [seeds, plates, other].join());
  // What the target does not show counts for less.
  const flat = look(deck.map(row => row.op === 'normal' ? {...row, strength: 0} : row));
  assert.ok(material.difference(target, flat, ['colour']) < material.difference(target, flat));

  const play = sound.createSynth(new WebAssembly.Instance(generators).exports), hear = cue => sound.describe(play(sound.compile(cue)));
  const crash = hear(cues.crash), far = cue => sound.difference(crash, hear(cue)), longer = {...cues.crash, ms: cues.crash.ms + 20};
  assert.equal(far(cues.crash), 0);
  assert.ok(far(longer) < far(cues.rush));
  // A rising whistle once passed for a clank, for all the silence they share.
  const struck = sound.describe(clank()), from = cue => sound.difference(struck, hear(cue));
  assert.ok(from(slide(288, 106, 86, 1, 280, .25)) < from(slide(420, 26, 4440, 1, 416, .05)));
});

test('pictures and sounds read back as written, and wrong files are named', () => {
  const rgb = Uint8Array.from({length: 48}, (_, i) => i * 5), picture = png(4, 4, rgb);
  assert.deepEqual(readPng(picture, 'a.png'), {name: 'a.png', width: 4, height: 4, rgb});
  assert.throws(() => readPng(Buffer.from('GIF89a'), 'a.gif'), /^Error: a\.gif: is not a PNG picture$/);
  const palette = Buffer.from(picture);
  palette[25] = 3;
  assert.throws(() => readPng(palette, 'a.png'), /no palette/);

  const pcm = clank(), file = wav(pcm), read = readWav(file, 'a.wav');
  assert.equal(read.length, pcm.length);
  assert.ok(read.every((v, i) => Math.abs(v - pcm[i]) < 1e-4));
  // The same samples at 96 kHz last a third as long.
  const fast = Buffer.from(file);
  fast.writeUInt32LE(96000, 24);
  const third = readWav(fast, 'a.wav');
  assert.equal(third.length, Math.floor(pcm.length / 3));
  assert.ok(third.every((v, i) => Math.abs(v - (pcm[3 * i] + pcm[3 * i + 1] + pcm[3 * i + 2]) / 3) < 1e-3));
  assert.throws(() => readWav(Buffer.from('OggS'), 'a.ogg'), /^Error: a\.ogg: is not a WAV sound$/);

  // A picture of the material's own colours, upright, is the material.
  const texels = materialGenerator(generators, 0, 512)(compileRows(deck)), start = materialGenerator(generators, 2, 128)(shippedMaterial(2).bytes);
  const target = material.pictureTexels({colour: readPng(materialPicture(texels, 'albedo'), 'deck.png')}, start);
  const own = (x, y) => [...texels.albedo.subarray((y * 512 + x) * 4, (y * 512 + x) * 4 + 3)];
  assert.deepEqual([...target.albedo.subarray((9 * 128 + 5) * 4, (9 * 128 + 5) * 4 + 3)], own(5 * 4 + 2, 9 * 4 + 1));
  assert.equal(target.albedo[3], start.albedo[3]);
  assert.throws(() => material.pictureTexels({colour: {name: 'b.png', width: 100, height: 100, rgb}}, start), /b\.png: is 100 by 100, must be square/);
});

// Everything a fit must leave alone.
function fingerprint() {
  const hash = createHash('sha256');
  for (const folder of ['src', 'assets']) for (const file of readdirSync(folder, {recursive: true}).sort())
    if (/\.\w+$/.test(file)) hash.update(file).update(readFileSync(join(folder, file)));
  for (const file of ['dist/index.html', 'dist/game.wasm']) hash.update(readFileSync(file));
  return hash.digest('hex');
}

test('a run writes its recipes and previews and leaves the sources and the page alone', async t => {
  const out = mkdtempSync(join(tmpdir(), 'fit-')), before = fingerprint(), lines = [];
  t.after(() => rmSync(out, {recursive: true, force: true}));
  await fit(args('sound', 'crash', '--target', 'impact', '--steps', '30', '--candidates', '2', '--out', out), line => lines.push(line));
  assert.deepEqual(readdirSync(out).sort(), ['candidate-1.json', 'candidate-1.wav', 'candidate-2.json', 'candidate-2.wav', 'compare.png', 'report.json', 'start.json', 'start.wav', 'target.wav']);
  assert.match(lines.at(-1), /^candidate +difference +recipe bytes +page change +ms +seed +steps +refused\nstart .*\n#1 .*\n#2 /);
  // A candidate is a start for the next search.
  const again = prepare(args('sound', 'crash', '--target', 'impact', '--start', join(out, 'candidate-1.json')), generators);
  assert.deepEqual(again.start, JSON.parse(readFileSync(join(out, 'candidate-1.json'))));
  assert.equal(fingerprint(), before);

  // The page's change comes from copies with the recipe in its source file.
  const recipes = [deck.map(row => row.op === 'dots' ? {...row, count: 9} : row), deck], places = [];
  const changes = pageChanges({kind: 'material', id: 'deck'}, recipes, cwd => {
    places.push(cwd);
    return 1000 + JSON.parse(readFileSync(join(cwd, 'assets/materials/deck.json'))).rows.find(({op}) => op === 'dots').count;
  });
  assert.deepEqual(changes, [-15, 0]);
  const cue = slide(288, 106, 86, 1, 280, .25), cuesOf = cwd => JSON.parse(readFileSync(join(cwd, 'assets/sounds/cues.json'))).cues;
  const changed = [];
  pageChanges({kind: 'sound', id: 'crash'}, [cue], cwd => {
    places.push(cwd);
    changed.push(cuesOf(cwd));
    return 0;
  });
  assert.deepEqual(changed, [cuesOf('.'), cuesOf('.').map(entry => entry.id === 'crash' ? {...cue, id: 'crash'} : entry)]);
  assert.ok(places.every(place => !existsSync(place)));
  assert.ok(readFileSync('assets/sounds/cues.json', 'utf8').includes('\n  ' + sourceText({kind: 'sound', id: 'crash'}, cues.crash).trim()));
  assert.deepEqual(JSON.parse(sourceText({kind: 'material', id: 'deck'}, deck)), JSON.parse(readFileSync('assets/materials/deck.json')));
  assert.throws(() => adopt('.', {kind: 'sound', id: 'gone'}, cue), /cues\.json: has no cue gone/);
  assert.equal(fingerprint(), before);
  assert.match(table({kind: 'material'}, [{name: '#1', difference: .1, bytes: [1, 2], page: 5, recipe: Array(36), ms: 60, seed: 1, steps: 9, invalid: 0}]), /#1 +0\.1000 +2 +\+5 +36 +60 +1 +9 +0$/);
});

test('the self-made targets are the same each time', () => {
  const tile = rust(64);
  for (const [name, rgb] of Object.entries(rust(64))) assert.ok(alike(rgb, tile[name]), name);
  assert.deepEqual(Object.keys(tile), ['rust', 'rust-roughness', 'rust-metalness']);
  assert.ok(alike(clank(), clank()));
  assert.ok(clank().every(v => Math.abs(v) < 1));
});

test('wrong arguments are named', () => {
  for (const [list, message] of [
    [['shape', 'gun'], /Unknown kind "shape"/], [['material', 'lava'], /Unknown material "lava": expected deck,/], [['sound', 'bang'], /Unknown sound "bang"/],
    [['material', 'deck'], /--target: is missing/], [['material', 'deck', '--target'], /--target: needs a value/],
    [['material', 'deck', '--target', 'pipe', '--size', '100'], /--size: is 100, must be one of 64, 128, 256, 512/],
    [['sound', 'shot', '--target', 'hum', '--operators'], /--operators: is for materials only/],
    [['sound', 'shot', '--target', 'hum', '--steps', '0'], /--steps: is 0, must be a whole number/],
    [['sound', 'shot', '--target', 'hum', '--steps', '5', '--seconds', '5'], /not both/],
    [['material', 'deck', '--target', 'pipe', '--roughness', 'a.png'], /need a picture/], [['material', 'deck', '--fast'], /Unknown option "--fast"/],
  ]) assert.throws(() => parseArgs(list), message);
  const prepared = (...list) => () => prepare(args(...list), generators);
  assert.throws(prepared('material', 'deck', '--target', 'gone.png'), /gone\.png: does not exist/);
  assert.throws(prepared('material', 'deck', '--target', 'gone.json'), /gone\.json: does not exist/);
  assert.throws(prepared('material', 'deck', '--target', 'pipe', '--keep', 'plate,lava'), /--keep: no row has the id "lava"/);
  assert.throws(() => sound.compile(slide(100, 440, 440, 5, 200, 0)), /layers\[0\]\.release is 200, longer than its layer of 100 ms/);
  assert.equal(args('sound', 'shot', '--target', 'hum').seconds, 60);
  for (const option of ['--keep', '--seed', '--no-page', '--byte-cost']) assert.ok(USAGE.includes(option));
});
