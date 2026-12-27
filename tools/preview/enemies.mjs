// An enemy recipe in, its parts and a picture out.
import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {STATES, enemyPictures} from '../enemy-picture.mjs';
import {untried} from '../recipe-tree.mjs';
import {load} from './crate.mjs';
import {checkId, idsOf, needsChanges, standIns} from './documents.mjs';
import {compileDraft} from './drafts.mjs';

// trees: from tryRecipes(). source: a whole recipe that stands in for
// assets/enemies/<enemy>.json, or a new one, in place of changes, and meshes: whole
// recipes by ID for assets/meshes. The game's own compiler checks them. If only a map
// refuses the result, such as for its size, `refused` says why. before: the enemy on
// disk too, if there is one, in the same state.
export function previewEnemy({enemy, state = 'repair', view, source, meshes = {}, changes, before = false}, trees = untried()) {
  if (before) needsChanges({source: {...source, ...meshes}, changes});
  const path = 'enemies/' + enemy;
  checkId('enemy', enemy, idsOf(trees.tried, 'enemies'), source);
  for (const id of Object.keys(meshes)) checkId('meshes', id, [], true);
  const {disk, tried} = standIns(trees, {[path]: source, ...Object.fromEntries(Object.entries(meshes).map(([id, mesh]) => ['meshes/' + id, mesh]))}, changes);
  const build = tree => {
    const {bytes, refused} = compileDraft(tree, ({draft, error}) => {
      const file = join(draft, enemy + '.enemy');
      if (!existsSync(file)) throw error;
      return {bytes: readFileSync(file), refused: error?.message};
    });
    const recipe = tree.read(path);
    if (recipe.legs && !['repair', 'dead'].includes(state)) throw new Error(`state: ${enemy} has legs and only walks, must be one of repair, dead`);
    return {recipe, mesh: load().previewEnemy(bytes, STATES.indexOf(state)), bytes: bytes.length, refused};
  };
  const after = build(tried);
  let old;
  try {
    old = before && disk.has(path) ? build(disk) : undefined;
  } catch (error) {
    throw new Error('before: ' + error.message, {cause: error});
  }
  const pictures = enemyPictures([after, ...old ? [old] : []], view);
  return {...after, picture: pictures[0], isNew: before && !old, before: old && {...old, picture: pictures[1]}};
}
