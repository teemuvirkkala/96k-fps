// Material rows in, texels and pictures out.
import {compileRows, shippedMaterial} from '../compile-materials.mjs';
import {LAYERS} from '../operators.mjs';
import {materialPicture} from '../picture.mjs';
import {load} from './crate.mjs';

// rows: as in assets/materials/<id>.json, or none for the file of the layer. The
// file is compiled here, so the Wasm may be older than it.
export function previewMaterial({layer, rows, channels = []}) {
  const shipped = rows ? {rows, bytes: compileRows(rows)} : shippedMaterial(layer);
  if (!shipped) throw new Error(`layer ${layer} (${LAYERS[layer]}) has no material: pass rows`);
  const texels = load().previewMaterial(shipped.bytes, layer);
  return {...shipped, texels, picture: materialPicture(texels),
    channels: channels.map(name => ({name, picture: materialPicture(texels, name)}))};
}
