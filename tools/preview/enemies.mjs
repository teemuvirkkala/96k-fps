// An enemy recipe in, its parts and a picture out.
import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {STATES, enemyPicture} from '../enemy-picture.mjs';
import {load} from './crate.mjs';
import {checkId, jsonFiles, readDocument} from './documents.mjs';
import {compileDraft} from './drafts.mjs';

export const enemies = () => jsonFiles('assets/enemies');

// source: a whole recipe that stands in for assets/enemies/<enemy>.json, or a new
// one. The game's own compiler checks it. If only a map refuses the result, such as
// for its size, `refused` says why. meshes: whole recipes by ID that stand in for
// those in assets/meshes, or new ones.
export function previewEnemy({enemy, state = 'repair', view, source, meshes = {}}) {
  checkId('enemy', enemy, enemies(), source);
  const documents = Object.fromEntries(Object.entries(meshes).map(([id, mesh]) => {
    checkId('meshes', id, [], true);
    return ['meshes/' + id, mesh];
  }));
  if (source) documents['enemies/' + enemy] = source;
  const {bytes, refused} = compileDraft(documents, ({draft, error}) => {
    const file = join(draft, enemy + '.enemy');
    if (!existsSync(file)) throw error;
    return {bytes: readFileSync(file), refused: error?.message};
  });
  const recipe = source ?? readDocument('enemies/' + enemy);
  if (recipe.legs && !['repair', 'dead'].includes(state)) throw new Error(`state: ${enemy} has legs and only walks, must be one of repair, dead`);
  const mesh = load().previewEnemy(bytes, STATES.indexOf(state));
  return {mesh, bytes: bytes.length, refused, picture: enemyPicture(mesh, recipe, view)};
}
