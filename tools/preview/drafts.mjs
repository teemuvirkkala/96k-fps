// The map compiler (build.rs) on recipes that are not saved. It also checks and compiles
// the meshes and enemies.
import {existsSync, readFileSync, rmSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {cargoError} from '../cached-wasm.mjs';
import {compileMaps} from '../maps.mjs';
import {writeTree} from '../recipe-tree.mjs';

const root = resolve(fileURLToPath(import.meta.url), '../../..');

// The map compiler's output, or its error.
export function compiled(draft) {
  try {
    return {built: compileMaps(root, 'pipe', draft)};
  } catch (error) {
    return {error: cargoError(error)};
  }
}

// Runs the map compiler on a tree of tools/recipe-tree.mjs in a folder of its own and
// gives use() the folder of its maps, with the output, or the error if there was one.
// `mistakes` of the error are all that the compiler found in the meshes, enemies and
// maps, as {file, message}. Without them it failed for another reason.
export function compileDraft(tree, use) {
  const folder = writeTree(tree), draft = join(folder, 'assets/maps');
  try {
    const result = compiled(folder), noted = join(draft, 'mistakes');
    if (result.error && existsSync(noted)) {
      const parts = readFileSync(noted, 'utf8').split('\0').slice(0, -1);
      result.error.mistakes = parts.flatMap((file, i) => i % 2 ? [] : [{file, message: parts[i + 1]}]);
    }
    return use({draft, ...result});
  } finally {
    rmSync(folder, {recursive: true, force: true});
  }
}
