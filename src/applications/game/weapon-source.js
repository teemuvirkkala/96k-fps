import {readFileSync} from 'node:fs';

// Only the host reads source files. The browser build replaces the catalog
// with compiled rows. An editor can supply its own in-memory document reader.
export function readRecipe(id) {
  const file = new URL('../../../assets/weapons/' + id + '.json', import.meta.url);
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(id + '.json: ' + error.message, {cause: error});
  }
}
