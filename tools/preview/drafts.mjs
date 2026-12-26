// The map compiler (build.rs) on recipes that are not saved. It also checks and compiles
// the meshes and enemies.
import {cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {cargoError} from '../cached-wasm.mjs';
import {compileMaps} from '../maps.mjs';

const root = resolve(fileURLToPath(import.meta.url), '../../..');

// The map compiler's output, or its error.
export function compiled(draft) {
  try {
    return {built: compileMaps(root, 'pipe', draft)};
  } catch (error) {
    return {error: cargoError(error)};
  }
}

// Runs the map compiler on a copy of its sources and gives use() the folder that
// holds it, with the output and the error if there was one. documents: by path
// under assets, without .json.
export function compileDraft(documents, use) {
  mkdirSync(join(root, 'target'), {recursive: true});
  const folder = mkdtempSync(join(root, 'target/map-source-')), draft = join(folder, 'maps');
  try {
    // The compiler reads the enemies' and meshes' recipes from folders next to the maps.
    for (const name of ['maps', 'enemies', 'meshes']) cpSync(join(root, 'assets', name), join(folder, name), {recursive: true});
    for (const [id, document] of Object.entries(documents)) writeFileSync(join(folder, id + '.json'), JSON.stringify(document));
    return use({draft, ...compiled(draft)});
  } finally {
    rmSync(folder, {recursive: true, force: true});
  }
}
