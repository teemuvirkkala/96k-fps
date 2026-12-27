// The descriptions of the recipes (#364, ADR-0113) against the recipes in assets/ and the
// compilers in Node. src/tests/recipe_schema.rs and recipes/src/tests/plants.rs hold those
// of host Rust against its own checkers.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mistakes, resolved, wrongs} from './json-schema.mjs';
import {readCues} from '../src/modules/audio/cues.js';
import {compileRows, compileSource} from '../tools/compile-materials.mjs';
import {describeMaterials} from '../tools/describe-materials.mjs';
import {describeSounds} from '../tools/describe-sounds.mjs';
import {describeWeapons} from '../tools/describe-weapons.mjs';
import {OPERATORS} from '../tools/operators.mjs';
import {compileWeapon} from '../tools/preview/weapons.mjs';
import {documentPaths, readRecipeAt, shapeOf} from '../tools/recipe-documents.mjs';
import {inWords, partsOf} from '../tools/recipe-format.mjs';

const RUST = ['plants', 'meshes', 'enemies', 'maps'].map(kind => [kind, JSON.parse(readFileSync(`recipes/schemas/${kind}.json`, 'utf8'))]);
const FORMATS = {materials: describeMaterials(), sounds: describeSounds(), weapons: describeWeapons(), ...Object.fromEntries(RUST)};
const defsOf = ({parts}) => Object.fromEntries(Object.entries(parts).map(([name, {schema}]) => [name, schema]));
const copy = value => structuredClone(value);

for (const [kind, format] of Object.entries(FORMATS)) test(`the format of ${kind} fits its files and its examples, and has words`, () => {
  const {shapes, parts} = format, defs = defsOf(format), used = new Set();
  // As it goes to a client.
  assert.deepEqual(JSON.parse(JSON.stringify(format)), format);
  for (const path of documentPaths(kind)) {
    const {document} = readRecipeAt(path), shape = shapeOf(format, path, document);
    assert.ok(shape, `${path} has a shape`);
    assert.deepEqual(mistakes(shapes[shape].schema, document, defs), [], path);
  }
  for (const [name, entry] of [...Object.entries(shapes), ...Object.entries(parts)]) {
    const {about, schema, example} = entry;
    assert.ok(about, name);
    if (example !== undefined) assert.deepEqual(mistakes(schema, example, defs), [], `the example of ${name}`);
    const words = inWords(name, entry);
    for (const field of Object.keys(schema.properties ?? {})) assert.match(words, new RegExp(`^ *- ${field}: `, 'm'), name);
    assert.doesNotMatch(words, /undefined|NaN|\[object/, name);
  }
  for (const {schema} of Object.values(shapes)) for (const name of partsOf(parts, schema)) used.add(name);
  assert.deepEqual(Object.keys(parts).filter(name => !used.has(name)), [], 'every part is in some file');
});

test('every field and operator of the Node tables has a meaning and an example', () => {
  for (const [name, {schema, example}] of Object.entries(FORMATS.materials.parts)) if (schema.properties?.op?.const) assert.equal(example.op, schema.properties.op.const);
  assert.deepEqual(FORMATS.materials.parts.row.schema.oneOf.map(({$ref}) => $ref.split('.')[1]), [...Object.keys(OPERATORS), 'use']);
  for (const [name, {schema}] of Object.entries(FORMATS.sounds.parts)) for (const [field, {description}] of Object.entries(schema.properties ?? {}))
    if (!['id', 'kind'].includes(field)) assert.ok(description, `${name} ${field}`);
  for (const {parts} of [FORMATS.materials, FORMATS.sounds, FORMATS.weapons]) for (const [name, {schema, example}] of Object.entries(parts))
    assert.ok(example !== undefined || schema.oneOf, `${name} has an example`);
});

// Every example goes through the compiler. Then each of its values goes wrong in every way
// that the schema knows, and the compiler has to refuse that too.
async function agree(schema, document, defs, compile) {
  assert.deepEqual(mistakes(schema, document, defs), []);
  await compile(document);
  const missed = [];
  for (const [path, what, wrong] of wrongs(schema, document, defs)) {
    assert.notDeepEqual(mistakes(schema, wrong, defs), [], `${path}: ${what}`);
    try {
      await compile(wrong);
      missed.push(`${path}: ${what}`);
    } catch {
      // Refused, as the schema says.
    }
  }
  assert.deepEqual(missed, [], 'the schema refuses more than the compiler');
}

test('the compiler of the materials agrees with their format', async () => {
  const {shapes: {material, fragment}, parts} = FORMATS.materials, defs = defsOf(FORMATS.materials);
  await agree(material.schema.properties.rows, material.example.rows, defs, compileRows);
  // The values that the examples read, each from a pattern.
  const given = ['height', 'grain', 'mask', 'shine'].map((id, seed) => ({id, op: 'noise', cells: 4, octaves: 1, seed}));
  for (const [name, {schema, example}] of Object.entries(parts)) if (schema.properties?.op?.const) {
    const rows = row => [...given.filter(({id}) => id !== row?.id), row, {op: 'normal', in: 'height', strength: 1}];
    await agree(schema, example, defs, row => compileRows(rows(row)));
    if (schema.properties.warp) await agree(schema, {...example, ...name === 'row.noise' && {octaves: 1}, warp: ['height', 'mask', .1]}, defs, row => compileRows(rows(row)));
    // What the schema takes at its limits, the compiler does too.
    for (const end of ['minimum', 'maximum']) {
      const limits = Object.entries(schema.properties).filter(([, field]) => field.minimum !== undefined || field.items?.minimum !== undefined)
        .map(([field, {items, ...one}]) => [field, items ? Array(3).fill(items[end]) : one[end]]);
      compileRows(rows({...example, ...Object.fromEntries(limits)}));
    }
  }
  // A fragment, the row that uses it and one row in it.
  const plate = fragment.example, uses = parts['row.use'].example, row = parts['fragment-row'];
  const compile = (use, document) => compileSource([given[2], use], () => JSON.stringify(document));
  await agree(fragment.schema, plate, defs, document => compile(uses, document));
  await agree(parts['row.use'].schema, uses, defs, use => compile(use, plate));
  await agree(row.schema, row.example, defs, row => compile({use: 'plate', args: {shadow: 'mask'}}, {...plate, parameters: {shadow: 'value'}, exports: [], rows: [row]}));
});

test('the compiler of the sounds agrees with their format', async () => {
  const {shapes: {cues}, parts} = FORMATS.sounds, defs = defsOf(FORMATS.sounds);
  const compile = document => readCues(document, 'cues.json');
  await agree(cues.schema, cues.example, defs, compile);
  for (const [name, {schema, example}] of Object.entries(parts)) if (name.startsWith('layer.'))
    await agree(schema, {...example, at: 20}, defs, layer => compile({version: 1, cues: [{...cues.example.cues[0], layers: [layer]}]}));
});

test('the compiler of the weapons agrees with their format', async () => {
  const {shapes, parts} = FORMATS.weapons, defs = defsOf(FORMATS.weapons);
  // The examples are one small set of weapons, and this has them all in hand.
  const set = {catalog: shapes.catalog.example, assemblies: shapes.assemblies.example, finishes: shapes.finishes.example,
    rifle: shapes.mode.example, scout: shapes['extended-mode'].example};
  const build = async change => { for (const weapon of ['rifle', 'scout']) await compileWeapon(weapon, {...set, ...change}); };
  for (const [shape, file] of Object.entries({catalog: 'catalog', assemblies: 'assemblies', finishes: 'finishes', 'extended-mode': 'scout', mode: 'rifle'}))
    await agree(shapes[shape].schema, set[file], defs, document => build({[file]: document}));
  const scope = {...set.rifle, secondary: 'Scope', cost: 0, charge: 0, accessories: ['scope'], energy: 2, piercing: 1, caliber: .01, headshot: 9, muzzle: [3, .5, 0],
    base: ['receiver'], warps: [[1, 2, 0, .4, 1.4, .7]]};
  delete scope.charged;
  await agree(shapes.mode.schema, scope, defs, rifle => build({rifle}));
  for (const [name, {schema, example}] of Object.entries(parts)) if (example !== undefined) {
    const assemblies = row => ({...copy(set.assemblies), assemblies: {...set.assemblies.assemblies, rails: [row]}});
    const finishes = change => ({...set.finishes, ...change}), carving = change => finishes({carvings: [{...parts.carving.example, ...change}]});
    const place = name.startsWith('row.') ? row => ({assemblies: assemblies(row)}) :
      name.startsWith('addition.') ? addition => ({rifle: {...set.rifle, additions: [addition]}}) :
      name === 'finish' ? finish => ({finishes: finishes({finishes: {...set.finishes.finishes, 0: finish}})}) :
      name === 'carving' ? carving => ({finishes: finishes({carvings: [carving]})}) :
      name === 'carving.groove' ? groove => ({finishes: carving({grooves: [groove]})}) : screw => ({finishes: carving({screws: [screw]})});
    await agree(schema, example, defs, value => build(place(value)));
  }
});
