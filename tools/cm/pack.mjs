// Host side of the context-mixing experiment (ADR-0062): encoder, estimator and page writer.
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {deflateRawSync, inflateRawSync} from 'node:zlib';
import {transformSync} from 'esbuild';
import {model} from './unpack.js';

export const settingsPath = fileURLToPath(new URL('settings.json', import.meta.url));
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

// Packed size without packing. Only the search uses it, so Math.log2 is safe.
export function estimate(data, settings) {
  let bits = 0;
  known(data, settings, (p, bit) => { bits -= Math.log2(bit ? p : 1 - p); });
  return bits / 8;
}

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

// Split the built page into its head, game script and wasm.
export function readPage(html) {
  const text = html.toString('latin1');
  const n = Number(/slice\(-(\d+)\)/.exec(text)[1]);
  const raw = inflateRawSync(html.subarray(html.length - n));
  const jsLength = raw[0] | raw[1] << 8 | raw[2] << 16;
  return {
    head: html.subarray(0, html.length - n).toString(),
    js: raw.subarray(3, 3 + jsLength), wasm: raw.subarray(3 + jsLength),
  };
}

// The unpacker as a minified function expression's source. source() is
// everything the page runs after it has the payload bytes in b.
export function unpacker() {
  const code = readFileSync(new URL('unpack.js', import.meta.url), 'utf8').replaceAll('export ', '');
  // The assignment keeps esbuild from dropping an unused expression.
  const {code: min} = transformSync(`globalThis.u=(()=>{${code};return unpack})()`, {minify: true, target: 'es2022'});
  return min.trim().replace(/^globalThis\.u=/, '').replace(/;$/, '');
}
const literal = settings => settings.map(x => JSON.stringify(x)).join();

export function buildPage(html, settings) {
  const {head, js, wasm} = readPage(html);
  const a = pack(js, settings.js), w = pack(wasm, settings.wasm);
  const run = `let u=${unpacker()};Function('W',new TextDecoder().decode(u(b,0,${js.length},${literal(settings.js)})))(u(b,${a.length},${wasm.length},${literal(settings.wasm)}))`;
  const minified = transformSync(run, {minify: true, target: 'es2022'}).code.trim();
  const stub = deflateRawSync(minified, {level: 9});
  const data = Buffer.concat([a, w]), tail = stub.length + data.length;
  // Either inflate the unpacker with the browser first, or inline it.
  const boots = [
    [`fetch('').then(r=>r.arrayBuffer()).then(b=>(Z=b.byteLength,new Response(new Blob([b.slice(-${tail},-${data.length})]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text().then(s=>Function('b',s)(new Uint8Array(b.slice(-${data.length})))))).catch(e=>h.textContent=e)`, stub],
    [`fetch('').then(r=>r.arrayBuffer()).then(b=>{Z=b.byteLength;b=new Uint8Array(b.slice(-${data.length}));${minified}}).catch(e=>h.textContent=e)`, Buffer.alloc(0)],
  ];
  const pages = boots.map(([boot, extra]) =>
    Buffer.concat([Buffer.from(head.replace(/<script>[^]*<\/script>/, () => `<script>${boot}</script>`)), extra, data]));
  const page = pages.sort((x, y) => x.length - y.length)[0];
  return {page, js: a, wasm: w, stub: stub.length, overhead: page.length - data.length};
}
