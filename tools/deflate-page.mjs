import {constants, deflateRawSync} from 'node:zlib';

// The boot script and what follows the HTML in the pages without the game, which could not pay
// for its unpacker (tools/cm/): a deflate stream of the script's length in three bytes, the script and the wasm.
export function deflatePage(js, wasm) {
  const raw = Buffer.concat([Buffer.from([js.length & 255, js.length >> 8 & 255, js.length >> 16]), js, wasm]);
  const payload = deflateRawSync(raw, {level: 9, memLevel: 9, strategy: constants.Z_DEFAULT_STRATEGY});
  const boot = `fetch('').then(r=>r.arrayBuffer()).then(b=>(Z=b.byteLength,new Response(new Blob([b.slice(-${payload.length})]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer())).then(b=>{b=new Uint8Array(b);let n=b[0]|b[1]<<8|b[2]<<16;Function('W',new TextDecoder().decode(b.subarray(3,3+n)))(b.subarray(3+n))}).catch(e=>h.textContent=e)`;
  return {boot, payload, raw};
}
