// The Wasm inside dist/index.html, for tests that exercise the page itself.
// Its exports have short names there (ADR-0071).
import {readFileSync} from 'node:fs';
import {readPage} from '../tools/cm/pack.mjs';
import {renameExports} from '../tools/wasm.mjs';

// The page as built, with its script and its Wasm as its own unpacker gives them.
export function openPage() {
  const html = readFileSync(new URL('../dist/index.html', import.meta.url)), {js, wasm} = readPage(html);
  return {html, js: js.toString(), wasm};
}

// Readable name -> name in the page.
export const names = JSON.parse(readFileSync(new URL('../target/exports.json', import.meta.url)));
const originals = Object.fromEntries(Object.entries(names).map(([name, short]) => [short, name]));

// The page's module with readable export names. All other bytes stay.
export const readable = wasm => renameExports(wasm, originals);
// Readable exports, or stand-ins for them, under the names the page's JS uses.
export const asPage = exports => Object.fromEntries(Object.entries(exports).map(([name, value]) => [names[name], value]));
