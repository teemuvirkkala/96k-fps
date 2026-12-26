// Render the shipped weapon fragment shader at fixed normals and material IDs.
// Optional browser dependency: npm install --no-save --package-lock=false playwright
import {createRequire} from 'node:module';
import {mkdirSync, writeFileSync} from 'node:fs';
import {layout} from './capture.mjs';
import {fillShader} from './glsl.mjs';
import {finishConstants} from './weapon-finishes.mjs';

const {chromium} = createRequire(import.meta.url)('playwright');
// Glass is centred on the origin here; P.yz is its lens-local position.
const shader = fillShader('gun.frag', layout, {
  ...finishConstants(), GLASS_AXIS: 'vec2(0)',
  LAMP_COUNT: '1', LAMP_ROWS: '5', LAMP_WORDS: '1', CLIP_BOXES: '1', HOST_COUNT: '1',
  FILL_LEVEL: '0.', FILL_AT: 'vec2(0)', FILL_SIZE: 'vec3(1)',
  TERMINAL_START_Z: '-1e9', EXIT_Z: '-1e9', BAKED_FAR: '-1e8', BAKED_X: '4.5',
  PROBE_AT: 'vec3(-6, .3, -12)', PROBE_STEP: 'vec3(1.5, 1.18, 2)',
});
const browser = await chromium.launch({executablePath: process.env.CHROMIUM,
  args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});
try {
  const page = await browser.newPage();
  const result = await page.evaluate(({shader, depth}) => {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw Error('float WebGL2 target unavailable');
    const vertex = `#version 300 es
      precision highp float;
      uniform vec3 testN,testP;
      uniform float testM;
      out vec3 P,N,Q;
      out float G;
      flat out float M;
      flat out highp uvec2 list;
      void main(){
        vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
        gl_Position=vec4(p*2.-1.,0.,1.);
        P=testP;N=testN;G=0.;M=testM;list=uvec2(1,0);
        // The surface lies at the origin.
        Q=vec3(0);
      }`;
    const compile = (type, source) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, source); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
      return s;
    };
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, vertex));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, shader));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const tex = gl.createTexture(), fb = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 1, 1, 0, gl.RGBA, gl.FLOAT, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) != gl.FRAMEBUFFER_COMPLETE) throw Error('float framebuffer incomplete');
    gl.viewport(0, 0, 1, 1);
    // The display samples its own texture: one amber texel on unit 1.
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 198, 107, 255]));
    // An even detail map on unit 4, so that no wear hides a finish's own lobe.
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 1, 1, 0, gl.RGBA, gl.FLOAT, new Float32Array([.5, .5, .5, 1]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.uniform1i(gl.getUniformLocation(program, 'H'), 4);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(gl.getUniformLocation(program, 'D'), 1);
    gl.uniform4f(gl.getUniformLocation(program, 'K'), .32, .95, 0, depth);
    // Weapon and world axes coincide.
    gl.uniformMatrix3fv(gl.getUniformLocation(program, 'B'), false, [1, 0, 0, 0, 1, 0, 0, 0, 1]);
    gl.uniform1f(gl.getUniformLocation(program, 'q'), 0);
    gl.uniform1f(gl.getUniformLocation(program, 'l'), 0);
    // One white panel in the direction of the fixed key light gun.frag used
    // before it took the room's lights. It is 100 m away, so its 1.2 x 0.6 m
    // area and energy widening vanish and the widths compare the finishes'
    // lobes under a point. At a ceiling panel's 3 m, steel mirrors the
    // panel's whole image, wider than rubber's lobe, as it should. Its power
    // cancels light.glsl's falloff and leaves the corridor's typical 0.2.
    // The eye looks along v below.
    const key = [-.4, .84, .53].map(x => x / Math.hypot(-.4, .84, .53));
    gl.uniform3f(gl.getUniformLocation(program, 'E'), .32, .29, .95);
    // The panel shines everywhere.
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, gl.createBuffer());
    gl.bufferData(gl.UNIFORM_BUFFER, new Float32Array([...key.map(x => 100 * x), 1e4, 1, 1, 1, .2 * 10001 / key[1],
      0, 0, 0, 0, 1, 1, 1, 1, -9, 0, 0, 0, 0, 0, 0, 0]), gl.STATIC_DRAW);
    // Nothing casts a shadow: a far depth layer, number 0.
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, gl.createTexture());
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.DEPTH_COMPONENT24, 1, 1, 1, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, new Uint32Array([0xffffffff]));
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.uniform1i(gl.getUniformLocation(program, 'S'), 3);
    // Linear output: a point's peak on steel would saturate the display curve.
    gl.uniform1f(gl.getUniformLocation(program, 'X'), 1);
    // Uniform white bounce light: probe a + b.n with a = .24 / 9 and
    // b = (0, .1 / 9, 0) per channel, the corridor's typical bounce.
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_3D, gl.createTexture());
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA32F, 1, 1, 1, 0, gl.RGBA, gl.FLOAT, new Float32Array([.24 / 9, 0, .1 / 9, 0]));
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.uniform1i(gl.getUniformLocation(program, 'I'), 2);
    gl.activeTexture(gl.TEXTURE0);
    const nLoc = gl.getUniformLocation(program, 'testN'), mLoc = gl.getUniformLocation(program, 'testM'),
      pLoc = gl.getUniformLocation(program, 'testP');
    const sample = (id, normal, at = [-2, 0, 0]) => {
      gl.uniform1f(mLoc, id); gl.uniform3fv(nLoc, normal); gl.uniform3fv(pLoc, at);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const pixel = new Float32Array(4);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, pixel);
      if (gl.getError()) throw Error('WebGL draw/read error');
      return [...pixel].map(x => +x.toFixed(5));
    };
    const unit = a => a.map(x => x / Math.hypot(...a));
    const v = unit([.32, .29, .95]), sun = unit([-.4, .84, .53]);
    const h = unit(v.map((x, i) => x + sun[i]));
    const side = unit([h[2], 0, -h[0]]);
    const normal = angle => unit(h.map((x, i) => x * Math.cos(angle) + side[i] * Math.sin(angle)));
    const angles = Array.from({length: 33}, (_, i) => (i - 16) * .05);
    const ids = [0, 1, 2, 3, 4, 5, 6, 7, 8];
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    // Glass face-on and at grazing view, at its centre and near its rim,
    // with the lamp off and on.
    const lamp = gl.getUniformLocation(program, 'l'), glass = {};
    for (const on of [0, 1]) {
      gl.uniform1f(lamp, on);
      for (const [view, n] of [['face', v], ['grazing', unit([0, 1, -v[1] / v[2]].map((x, i) => x + v[i] * .18))]])
        for (const [place, at] of [['centre', [-2, 0, 0]], ['rim', [-2, .02, .14]]])
          glass[`${view}-${place}-${on ? 'lamp' : 'dark'}`] = sample(8, n, at);
    }
    gl.uniform1f(lamp, 0);
    // The rear screen's centre and its bezel, seen from behind.
    const screen = [sample(9, [-1, 0, 0], [-1.352, .61, 0]), sample(9, [-1, 0, 0], [-1.352, .61, .384])];
    return {angles, ids, glass, screen, sweep: Object.fromEntries(ids.map(id =>
      [id, angles.map(angle => sample(id, normal(angle)))])),
      renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)};
  }, {shader, depth: layout.GUN_DEPTH});
  // As on screen: exposure, the spill of bright light, ACES and gamma from tone.glsl.
  const rgb = p => {
    const c = p.slice(0, 3).map(x => x * 1.8), [r, g, b] = c.map(x => Math.max(x - 2, 0));
    return [c[0] + .35 * g, c[1] + .1 * (r + b), c[2] + .3 * g]
        .map(x => Math.min(1, x * (2.51 * x + .03) / (x * (2.43 * x + .59) + .14)) ** (1 / 2.2));
  };
  for (const [id, row] of Object.entries(result.sweep)) {
    for (const pixel of row) {
      if (!pixel.every(x => Number.isFinite(x) && x >= 0))
        throw Error(`material ${id}: non-finite or negative output ${pixel}`);
    }
  }
  const peak = id => result.sweep[id].map(p => Math.max(...p.slice(0, 3)));
  const width = id => {
    const values = peak(id), floor = Math.min(...values), ceiling = Math.max(...values);
    return values.filter(x => x > floor + (ceiling - floor) * .5).length;
  };
  const steel = width(1), rubber = width(3);
  if (steel >= rubber) throw Error(`steel highlight width ${steel} >= rubber ${rubber}`);
  const copper = rgb(result.sweep[4][8]);
  if (copper[0] <= copper[2]) throw Error('copper reflection is not warm');
  const polymer = result.sweep[5][16];
  if (rgb(polymer).reduce((a, b) => a + b) < .09) throw Error('polymer is unreadably dark');
  for (const id of [6, 7]) {
    const glow = rgb(result.sweep[id][16]);
    if (!(glow[0] > glow[1] && glow[1] > glow[2])) throw Error(`charge colour ${id} is lost`);
  }
  const glass = rgb(result.sweep[8][16]);
  if (glass[2] <= glass[0]) throw Error('optical glass lost its cool tint');
  const [lit, bezel] = result.screen.map(rgb);
  if (!(lit[0] > .9 && lit[0] > lit[1] && lit[1] > lit[2])) throw Error(`screen lost its amber: ${lit}`);
  if (Math.max(...bezel) > .5) throw Error(`bezel shows the screen image: ${bezel}`);
  const sum = key => rgb(result.glass[key]).reduce((a, b) => a + b);
  if (!(sum('face-centre-dark') < sum('face-rim-dark'))) throw Error('glass centre is not darker than its rim');
  if (!(sum('face-centre-dark') < sum('grazing-centre-dark'))) throw Error('glass does not brighten at grazing view');
  if (!(sum('face-centre-lamp') > sum('face-centre-dark'))) throw Error('the lamp is not readable on the glass');
  for (const [key, pixel] of Object.entries(result.glass))
    if (Math.max(...rgb(pixel)) > .8) throw Error(`glass ${key} is near white: ${pixel}`);
  const out = new URL('../dist/shots/material-sweep.json', import.meta.url);
  mkdirSync(new URL('../dist/shots/', import.meta.url), {recursive: true});
  writeFileSync(out, JSON.stringify({...result, steelWidth: steel, rubberWidth: rubber}, null, 2));
  console.log(`material sweep: steel width ${steel}, rubber width ${rubber}; ${out.pathname}`);
} finally {
  await browser.close();
}
