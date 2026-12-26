// A mesh recipe in, its vertices and a picture out.
import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {meshRecipePicture} from '../picture.mjs';
import {load} from './crate.mjs';
import {checkId, jsonFiles} from './documents.mjs';
import {compileDraft} from './drafts.mjs';

// source: a whole recipe that stands in for assets/meshes/<mesh>.json, or a new one.
// The game's own compiler checks it. corners: those of its triangles as the host has
// them, three numbers each in centimetres.
export function previewMesh({mesh: id, view, source}) {
  checkId('mesh', id, jsonFiles('assets/meshes'), source);
  const {bytes, corners} = compileDraft(source ? {['meshes/' + id]: source} : {}, ({draft, error}) => {
    const file = join(draft, id + '.mesh');
    if (!existsSync(file)) throw error;
    return {bytes: readFileSync(file), corners: new Float32Array(new Uint8Array(readFileSync(join(draft, id + '.corners'))).buffer)};
  });
  const mesh = load().previewMesh(bytes);
  return {mesh, bytes: bytes.length, corners, picture: meshRecipePicture(mesh, view)};
}
