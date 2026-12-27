// Host side of the context-mixing packer (ADR-0117): encoder, estimator, page writer and reader.
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {deflateRawSync, inflateRawSync} from 'node:zlib';
import {transformSync} from 'esbuild';
import {sections, unpackWith} from './read.js';
import {model} from './unpack.js';

export const settingsPath = fileURLToPath(new URL('settings.json', import.meta.url));
// The settings the page ships with: this many models.
export const MODELS = 8;
export const readSettings = () => JSON.parse(readFileSync(settingsPath, 'utf8'));

// Feed the model the known bits of data and report each probability.
function known(data, settings, seen) {
  let i = 0;
  model(data.length, ...settings, p => {
    const bit = data[i >> 3] >> (7 - (i & 7)) & 1;
    i++;
    seen(p, bit);
    return bit;
  });
}

// The bits that each byte of data takes. Only the search and the reports use them, so
// Math.log2 is safe.
export function byteCosts(data, settings) {
  const bits = new Float64Array(data.length);
  let i = 0;
  known(data, settings, (p, bit) => { bits[i++ >> 3] -= Math.log2(bit ? p : 1 - p); });
  return bits;
}

// Packed size without packing.
export const estimate = (data, settings) => byteCosts(data, settings).reduce((a, b) => a + b, 0) / 8;

export function pack(data, settings) {
  const out = [];
  let low = 0, high = 2 ** 32 - 1;
  known(data, settings, (p, bit) => {
    while (!((low ^ high) >>> 24)) {
      out.push(high >>> 24);
      low = low << 8 >>> 0;
      high = (high << 8 | 255) >>> 0;
    }
    const mid = low + Math.floor((high - low) * p);
    if (bit) high = mid;
    else low = mid + 1;
  });
  // Fewest bytes that stay in [low, high] whatever follows them.
  for (let shift = 24; ; shift -= 8) {
    const unit = 2 ** shift, v = Math.ceil(low / unit) * unit;
    if (v + unit - 1 <= high) {
      for (let s = 24; s >= shift; s -= 8) out.push(v / 2 ** s & 255);
      return Uint8Array.from(out);
    }
  }
}

// Split the built page into its HTML, game script and wasm, with its own unpacker.
export function readPage(html) {
  const {stub, data} = sections(html.toString('latin1'));
  const {js, wasm} = unpackWith(inflateRawSync(html.subarray(html.length - stub, html.length - data)).toString(), html.subarray(html.length - data));
  return {head: html.subarray(0, html.length - stub).toString(), js: Buffer.from(js), wasm: Buffer.from(wasm.buffer)};
}

// The unpacker as a minified function expression's source.
export function unpacker() {
  const code = readFileSync(new URL('unpack.js', import.meta.url), 'utf8').replaceAll('export ', '');
  // The assignment keeps esbuild from dropping an unused expression.
  const {code: min} = transformSync(`globalThis.u=(()=>{${code};return unpack})()`, {minify: true, target: 'es2022'});
  return min.trim().replace(/^globalThis\.u=/, '').replace(/;$/, '');
}
const literal = settings => settings.map(x => JSON.stringify(x)).join();

// The boot script and what follows the HTML in the game's page: the unpacker, deflated for
// the browser to inflate, then the script and the wasm as two streams. The unpacker runs
// with the streams in b.
export function packPage(js, wasm, settings = readSettings()[MODELS]) {
  const a = pack(js, settings.js), w = pack(wasm, settings.wasm);
  const run = transformSync(`let u=${unpacker()};Function('W',new TextDecoder().decode(u(b,0,${js.length},${literal(settings.js)})))(u(b,${a.length},${wasm.length},${literal(settings.wasm)}))`,
    {minify: true, target: 'es2022'}).code.trim();
  const stub = deflateRawSync(run, {level: 9}), data = a.length + w.length;
  const boot = `fetch('').then(r=>r.arrayBuffer()).then(b=>(Z=b.byteLength,new Response(new Blob([b.slice(-${stub.length + data},-${data})]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text().then(s=>Function('b',s)(new Uint8Array(b.slice(-${data})))))).catch(e=>h.textContent=e)`;
  return {boot, payload: Buffer.concat([stub, a, w]), js: a, wasm: w, stub: {raw: run.length, packed: stub.length}};
}

// The HTML of a built page with another end.
export const withBoot = (head, {boot, payload}) =>
  Buffer.concat([Buffer.from(head.replace(/<script>[^]*<\/script>/, () => `<script>${boot}</script>`)), payload]);

// The page again from what readPage gives, with another script, wasm or settings.
export function buildPage({head, js, wasm}, settings) {
  const packed = packPage(js, wasm, settings), page = withBoot(head, packed);
  return {page, js: packed.js, wasm: packed.wasm, overhead: page.length - packed.js.length - packed.wasm.length};
}
