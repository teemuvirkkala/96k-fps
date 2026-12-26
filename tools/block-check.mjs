// Decodes the compressed material maps (#200, ADR-0066) with the browser's
// WebGL2 driver and compares them with the RGBA8 maps, texel by texel. The Rust
// tests check the encoder with decoders of their own; this checks the formats,
// channel order and mip layout against an implementation we did not write.
// Runs in headless Chromium, 1024² by default, since generate_layer makes the
// RGBA8 maps at up to that side.
//
//   npm run test:blocks [-- --side 512]
import {createRequire} from 'node:module';
import {server} from './serve.mjs';
import {LAYERS, blockLayout, compression} from '../src/modules/materials/refine.js';

const {chromium} = createRequire(import.meta.url)('playwright');
const arg = process.argv.indexOf('--side');
const side = arg > 0 ? Number(process.argv[arg + 1]) : 1024;

async function check({side, layers, mips, bytes, source}) {
  const compression = Function('return ' + source)();
  const gl = document.createElement('canvas').getContext('webgl2');
  const e = (await WebAssembly.instantiateStreaming(fetch('game.wasm'))).instance.exports;
  const T = gl.TEXTURE_2D_ARRAY, D = gl.TEXTURE_2D;
  const p = gl.createProgram();
  for (const [type, text] of [[gl.VERTEX_SHADER, `#version 300 es
    void main() { gl_Position = vec4(gl_VertexID == 1 ? 3 : -1, gl_VertexID == 2 ? 3 : -1, 0, 1); }`],
  // Linear light back to the sRGB bytes of the RGBA8 maps.
  [gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float; precision highp sampler2DArray;
    uniform sampler2DArray A; uniform int level; uniform bool colour; out vec4 o;
    void main() {
      o = texelFetch(A, ivec3(gl_FragCoord.xy, 0), level);
      if (colour) o.rgb = mix(o.rgb * 12.92, 1.055 * pow(o.rgb, vec3(1. / 2.4)) - .055, step(.0031308, o.rgb));
    }`]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, text);
    gl.compileShader(s);
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  gl.useProgram(p);
  const target = gl.createTexture();
  gl.bindTexture(D, target);
  gl.texStorage2D(D, 1, gl.RGBA8, side, side);
  gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, D, target, 0);
  const read = (level, w, colour) => {
    gl.uniform1i(gl.getUniformLocation(p, 'level'), level);
    gl.uniform1i(gl.getUniformLocation(p, 'colour'), colour);
    gl.viewport(0, 0, w, w);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const out = new Uint8Array(4 * w * w);
    gl.readPixels(0, 0, w, w, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return out;
  };
  const rms = (a, b, pairs) => {
    let sum = 0;
    for (let i = 0; i < a.length; i += 4) for (const [j, k] of pairs) sum += (a[i + j] - b[i + k]) ** 2;
    return Math.sqrt(sum / (a.length / 4 * pairs.length));
  };
  // Without one family's extension the page's own choice falls to the other.
  const only = etc => ({getExtension: n => /_etc$/.test(n) == etc && gl.getExtension(n)});
  const rows = [];
  for (const packed of [compression(only(true), 8), compression(only(false), 8)]) for (const layer of layers) {
    // The RGBA8 maps with the driver's mips.
    const n = e.generate_layer(side, layer);
    const plain = [0, 1].map(i => {
      const t = gl.createTexture();
      gl.bindTexture(T, t);
      gl.texStorage3D(T, Math.log2(side) + 1, i ? gl.RGBA8 : gl.SRGB8_ALPHA8, side, side, 1);
      gl.texSubImage3D(T, 0, 0, 0, 0, side, side, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(e.memory.buffer, e.ptr(i), n));
      gl.generateMipmap(T);
      return t;
    });
    if (e.encode_layer(side, layer, packed.etc) != bytes) throw Error('length');
    const blocks = packed.formats.map((format, i) => {
      const t = gl.createTexture(), w = i < 2 ? side : side / 2;
      gl.bindTexture(T, t);
      gl.texStorage3D(T, Math.log2(w) + 1, format, w, w, 1);
      for (const [k, level, w, at] of mips) if (k == i) gl.compressedTexSubImage3D(T, level, 0, 0, 0, w, w, 1, format,
          new Uint8Array(e.memory.buffer, e.ptr(10) + at, 16 * Math.ceil(w / 4) ** 2));
      return t;
    });
    const at = (t, level, w, colour) => (gl.bindTexture(T, t), read(level, w, colour));
    const row = {format: packed.name, layer};
    for (const level of [0, 1, 3]) {
      const w = side >> level, a = [at(plain[0], level, w, true), at(blocks[0], level, w, true)],
          b = [at(plain[1], level, w, false), at(blocks[1], level, w, false)];
      row['colour ' + w] = rms(...a, [[0, 0], [1, 1], [2, 2]]);
      row['gloss ' + w] = rms(...a, [[3, 3]]);
      row['normal ' + w] = rms(...b, [[0, 0], [1, 1]]);
      // Metalness and emission: channels 2 and 3 against the surface map's 0 and 1.
      if (level) row['surface ' + w] = rms(b[0], at(blocks[2], level - 1, w, false), [[2, 0], [3, 1]]);
    }
    for (const t of [...plain, ...blocks]) gl.deleteTexture(t);
    rows.push(row);
  }
  return {rows, error: gl.getError()};
}

await new Promise(r => server.listen(0, r));
const browser = await chromium.launch({args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});
const page = await browser.newPage();
const url = `http://localhost:${server.address().port}/`;
await page.route(url + 'blocks', r => r.fulfill({contentType: 'text/html', body: '<!doctype html><body>'}));
await page.goto(url + 'blocks');
const [mips, bytes] = blockLayout(side);
const {rows, error} = await page.evaluate(check, {side, layers: LAYERS, mips, bytes, source: String(compression)});
await browser.close();
server.close();
console.log('RMS difference from the RGBA8 maps, in 1/255.');
console.table(rows.map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v == 'number' && k != 'layer' ? +v.toFixed(2) : v]))));
// A wrong format, channel order or offset is off by tens. Layer 7's LEDs are
// the encoder's weak case (src/modules/materials/encode.rs).
const worst = Math.max(...rows.flatMap(r => Object.entries(r).filter(([k]) => / /.test(k)).map(([, v]) => r.layer == 7 ? v / 2 : v)));
if (error || worst > 6) {
  console.error(`GL error ${error}, worst difference ${worst.toFixed(2)}`);
  process.exitCode = 1;
}
