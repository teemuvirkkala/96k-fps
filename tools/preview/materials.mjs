// Material rows in, texels and pictures out.
import {compileMaterial, compileSource, readCatalog} from '../compile-materials.mjs';
import {LAYERS} from '../operators.mjs';
import {materialPicture} from '../picture.mjs';
import {untried} from '../recipe-tree.mjs';
import {load} from './crate.mjs';
import {checkId, idsOf, needsChanges} from './documents.mjs';

const KIND = 'materials/';

// The material and the layer that a call means: an ID alone has the layer that the
// catalog gives it, and a layer alone its material. One in no layer needs both.
function chosen({material: id, layer}, tree) {
  const layers = readCatalog(id => tree.text(KIND + id));
  if (id === undefined) {
    if (layer === undefined) throw new Error('layer: missing, or give material');
    if (!layers[layer]) throw new Error(`layer ${layer} (${LAYERS[layer]}) has no material: pass rows`);
    return {id: layers[layer], layer};
  }
  checkId('material', id, idsOf(tree, 'materials').filter(id => id !== 'catalog' && !id.includes('/')));
  const own = layers.indexOf(id);
  if (own < 0 && layer === undefined) throw new Error(`layer: missing, since no layer of assets/materials/catalog.json has ${id}`);
  if (own >= 0 && layer !== undefined && layers[layer] !== id) throw new Error(`layer: is ${layer}, but ${id} covers layer ${own}. Give one of them`);
  return {id, layer: layer ?? own};
}

// trees: from tryRecipes(). rows: as in assets/materials/<id>.json, in place of changes,
// or none for the file of the material or the layer. The file is compiled here, so the
// Wasm may be older than it. before: the material on disk too, if there is one.
export function previewMaterial({material, layer, rows, changes, channels = [], before = false}, {disk, tried} = untried()) {
  if (rows && changes?.length) throw new Error('changes: not together with rows');
  if (before) needsChanges({source: rows, changes});
  if (rows && layer === undefined && material === undefined) throw new Error('layer: missing, or give material');
  const api = load(), of = rows && material === undefined ? {layer} : chosen({material, layer}, tried);
  const show = compiled => {
    const texels = api.previewMaterial(compiled.bytes, of.layer);
    return {...compiled, texels, picture: materialPicture(texels), channels: channels.map(name => ({name, picture: materialPicture(texels, name)}))};
  };
  const read = tree => id => tree.text(KIND + id), compile = (id, tree) => compileMaterial(id, read(tree));
  const after = show(rows ? compileSource(rows, read(tried)) : compile(of.id, tried));
  // The changes may give the layer another material.
  const old = before ? material ?? readCatalog(id => disk.text(KIND + id))[of.layer] : undefined, found = old && disk.has(KIND + old);
  return {layer: of.layer, ...after, isNew: before && !found, before: found ? show(compile(old, disk)) : undefined};
}
