// The preview Wasm: this crate with the exports of src/applications/game/preview.rs. Every picture of a
// recipe that Rust generates comes from it.
import {readdirSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {cachedWasm, rustFiles} from '../cached-wasm.mjs';
import {createPreviewWasm} from '../preview-wasm.mjs';

const root = resolve(fileURLToPath(import.meta.url), '../../..');

// The preview Wasm for the Rust sources as they are now. Its recipes come from
// the caller, so an edited one needs no build. Only the catalog counts, since it
// sets how many weapons Rust has room for, and the music, which is compiled in.
export function previewWasm() {
  const music = readdirSync(join(root, 'assets/music')).filter(file => file.endsWith('.json')).sort().map(file => 'assets/music/' + file);
  return cachedWasm({name: 'game', what: 'The preview Wasm', target: 'target/preview-api', options: ['--features', 'preview-api'],
    inputs: ['build.rs', 'rooms.rs', 'assets/weapons/catalog.json', ...music, ...rustFiles('src'), ...rustFiles('recipes/src')]});
}

export const load = () => createPreviewWasm(new WebAssembly.Instance(new WebAssembly.Module(previewWasm())));
