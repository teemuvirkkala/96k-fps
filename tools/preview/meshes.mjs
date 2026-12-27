// A mesh recipe in, its vertices and a picture out.
import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {meshRecipePictures} from '../picture.mjs';
import {untried} from '../recipe-tree.mjs';
import {load} from './crate.mjs';
import {checkId, idsOf, needsChanges, standIns} from './documents.mjs';
import {compileDraft} from './drafts.mjs';

// trees: from tryRecipes(). source: a whole recipe that stands in for
// assets/meshes/<mesh>.json, or a new one, in place of changes. The game's own compiler
// checks it. before: the mesh on disk too, if there is one. corners: those of its
// triangles as the host has them, three numbers each in centimetres.
export function previewMesh({mesh: id, view, source, changes, before = false}, trees = untried()) {
  if (before) needsChanges({source, changes});
  checkId('mesh', id, idsOf(trees.tried, 'meshes'), source);
  const {disk, tried} = standIns(trees, {['meshes/' + id]: source}, changes);
  const build = tree => {
    const {bytes, corners} = compileDraft(tree, ({draft, error}) => {
      const file = join(draft, id + '.mesh');
      if (!existsSync(file)) throw error;
      return {bytes: readFileSync(file), corners: new Float32Array(new Uint8Array(readFileSync(join(draft, id + '.corners'))).buffer)};
    });
    return {mesh: load().previewMesh(bytes), bytes: bytes.length, corners};
  };
  const after = build(tried), old = before && disk.has('meshes/' + id) ? build(disk) : undefined;
  const pictures = meshRecipePictures([after, ...old ? [old] : []].map(({mesh}) => mesh), view);
  return {...after, picture: pictures[0], isNew: before && !old, before: old && {...old, picture: pictures[1]}};
}
