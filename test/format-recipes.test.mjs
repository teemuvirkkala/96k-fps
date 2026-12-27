// The layout that npm run format:recipes gives, whatever a recipe looked like before.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {check, resolveConfig} from 'prettier';
import {formatRecipe} from '../tools/format-recipes.mjs';

const FILE = 'assets/materials/example.json';

test('every field has a line of its own, and short lists stay on one', async () => {
  const rows = '{"rows":[{"op":"color","in":"a{\\"b","from":[67,94,99]},\n\n{"use":"b","args":{}}]}';
  const formatted = `{
  "rows": [
    {
      "op": "color",
      "in": "a{\\"b",
      "from": [67, 94, 99]
    },

    {
      "use": "b",
      "args": {}
    }
  ]
}
`;
  assert.equal(await formatRecipe(rows, FILE), formatted);
  assert.equal(await formatRecipe(formatted, FILE), formatted);
  // The recipe-format check in CI runs Prettier alone.
  assert.ok(await check(formatted, {...await resolveConfig(FILE), filepath: FILE}));
});

test('formatting changes no value', async () => {
  for (const path of ['materials/station', 'maps/rooms/cell', 'weapons/assemblies', 'enemies/crawler']) {
    const file = `assets/${path}.json`, text = readFileSync(file, 'utf8');
    assert.equal(JSON.stringify(JSON.parse(await formatRecipe(text, file))), JSON.stringify(JSON.parse(text)), path);
  }
});
