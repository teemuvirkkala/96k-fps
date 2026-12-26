// The recipe checker as the tools load it (ADR-0108). Its rules for plants have their
// tests in recipes/src/tests/plants.rs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {compileMaps} from '../tools/maps.mjs';
import {readPlants, recipeChecker} from '../tools/recipes.mjs';

const text = readFileSync('assets/plants/plants.json', 'utf8'), {check, describe} = recipeChecker();
const mistakes = change => {
  const document = JSON.parse(text);
  change(document.plants);
  try {
    check('plants', {plants: document});
  } catch (error) {
    return error;
  }
};

test('the Wasm module compiles the shipped plants to the bytes of the build', () => {
  const {out_dir} = compileMaps(), files = check('plants', {plants: text});
  assert.deepEqual(Object.keys(files), ['plants.rs', 'plants.json', 'plants.bin']);
  for (const [name, bytes] of Object.entries(files)) assert.ok(readFileSync(join(out_dir, name)).equals(bytes), name);
  // A parsed document is the same as its text.
  assert.deepEqual(check('plants', {plants: JSON.parse(text)}), files);
});

test('the tools get every mistake with its file and field', () => {
  const error = mistakes(plants => Object.assign(plants[3], {height: 90, colour: 1})), file = 'assets/plants/plants.json';
  assert.equal(error.message, `${file}: fern.height: 90 is outside 0.2..=60\n${file}: fern.colour: unknown field`);
  assert.deepEqual(error.mistakes, [{file, field: 'fern.height', message: '90 is outside 0.2..=60'}, {file, field: 'fern.colour', message: 'unknown field'}]);
  // The module goes on after a mistake.
  assert.equal(readPlants(JSON.parse(text)).pictures, 4);
});

test('numbers that JavaScript writes with an exponent reach the checker', () => {
  const at = height => mistakes(plants => { plants[0].height = height; }).mistakes;
  assert.deepEqual(at(1.25e-7), [{file: 'assets/plants/plants.json', field: 'emergent.height', message: '0.000000125 is outside 0.2..=60'}]);
  assert.match(at(-3e-9)[0].message, /^-0\.000000003 is outside/);
  assert.match(at(1e21)[0].message, /^1000000000000000000000\.0 is outside/);
  assert.equal(at(NaN)[0].message, 'expected a number, found null');
  assert.equal(mistakes(plants => { plants[0].load = 1e-7; }), undefined);
});

test('the guide names every field', () => {
  const guide = readFileSync('assets/plants/README.md', 'utf8');
  for (const [name] of Object.entries(describe('plants').parts.plant.schema.properties)) assert.ok(guide.includes('`' + name + '`'), name);
});
