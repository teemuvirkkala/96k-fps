// Pictures of plants for tools/preview/plants.mjs: the game's own shaders draw a model on
// flat, sunny ground in a headless browser, so leaves, bark, light and wind look as
// they do on the island. Needs Playwright, unlike the other previews.
import {createRequire} from 'node:module';
import {fillShader} from './glsl.mjs';

// Where each view looks from and what it fits into the picture.
export const PLANT_VIEWS = ['side', 'player', 'crown', 'foot', 'above'];
const FOOT = -.15, EYE = 1.65; // how deep a plant stands and the player's eye height, in metres

const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const cross = ([a, b, c], [x, y, z]) => [b * z - c * y, c * x - a * z, a * y - b * x];
const unit = (v) => v.map((x) => x / Math.hypot(...v));

// The model's corners in metres around its foot, y up, in still air and at this
// height: what island.vert makes of them, but for its turn.
export function grown({corners, height, crown}, size) {
  const scale = size / height, thick = 1 + (scale - 1) * crown, points = [];
  for (let i = 0; i < corners.length; i += 12)
    points.push([corners[i] * thick, Math.min(corners[i + 2], height) * scale + Math.max(corners[i + 2] - height, 0) * thick + FOOT, -corners[i + 1] * thick]);
  return points;
}

// The furthest a plant is drawn as a model (island.vert), before it starts to fade.
const reach = (size) => Math.max(22, size * 1.6) * .9;

// A camera that shows all `cells` of one view at the same scale: the eye and the
// rows of the matrix, for pictures `aspect` times as wide as high. cells: {points,
// size, from, roots}. A plant at 0, 0 turns by no angle of its own.
export function camera(view, cells, aspect, layout) {
  const wanted = cells.map(({points, size, from, roots}) => {
    const part = points.filter(([, y]) => view === 'crown' ? y > size * from * .97 + FOOT : view === 'foot' ? y < Math.max(roots[0] * 1.3, size * .03, .3) : true);
    return {part, low: Math.min(...part.map(([, y]) => y)), high: Math.max(...part.map(([, y]) => y)), wide: Math.max(...part.map(([x, , z]) => Math.hypot(x, z)))};
  });
  const low = Math.min(...wanted.map((w) => w.low)), high = Math.max(...wanted.map((w) => w.high)), wide = Math.max(...wanted.map((w) => w.wide));
  const most = Math.min(...cells.map(({size}) => reach(size))), extent = Math.max(high - low, 2 * wide);
  // The sun stands behind the camera's shoulder.
  const turn = Math.atan2(layout.SUN_Z, layout.SUN_X) + .9, out = ([along, up]) => [Math.cos(turn) * along, up, Math.sin(turn) * along];
  const all = wanted.flatMap((w) => w.part), centre = (k) => (Math.min(...all.map((p) => p[k])) + Math.max(...all.map((p) => p[k]))) / 2;
  const middle = [centre(0), (low + high) / 2, centre(2)];
  const [eye, at] = view === 'side' ? [out([Math.min(most, 2 * extent), Math.max(middle[1], .1)]), middle]
    : view === 'player' ? [out([Math.min(most, wide * .6 + high * .35 + .6), EYE]), [0, high < 3 ? high / 2 : high * .7, 0]]
    : view === 'above' ? [out([.01 * extent, high + 1.5 * extent]), middle]
    : [out([Math.min(most, 1.6 * extent), middle[1] + (view === 'crown' ? .1 : .35) * extent]), middle];
  const ahead = unit(sub(at, eye)), right = unit(cross(ahead, [0, 1, 0])), up = cross(right, ahead);
  let focal = layout.FOCAL;
  if (view !== 'player') {
    // All of it, and its foot on the ground, fits but for a margin.
    let half = 0;
    for (const point of all) {
      const p = sub(point, eye), depth = Math.max(dot(p, ahead), .05);
      half = Math.max(half, Math.abs(dot(p, right)) / depth / aspect, Math.abs(dot(p, up)) / depth);
    }
    focal = .88 / half;
  }
  const near = .05, far = 6000, row = (v, scale) => [...v.map((x) => x * scale), -dot(v, eye) * scale];
  const forward = row(ahead, 1), depth = forward.map((v, i) => v * (far + near) / (far - near) - (i === 3 ? 2 * far * near / (far - near) : 0));
  return {eye, rows: [row(right, focal / aspect), row(up, focal), depth, forward]};
}

// Where a height over the plant's foot shows, from 0 at the bottom to 1 at the top.
const shownAt = ({rows}, y) => .5 + .5 * (rows[1][1] * y + rows[1][3]) / (rows[3][1] * y + rows[3][3]);

// Marks for a ruler: at most nine, a round number of metres apart.
function marks(cam) {
  const [low, high] = [0, 1].map((edge) => { let a = -5, b = 200; for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if (shownAt(cam, m) < edge) a = m; else b = m; } return a; });
  const step = [.1, .2, .5, 1, 2, 5, 10, 20].find((s) => (high - low) / s <= 9);
  const list = [];
  for (let n = 0; n * step < high; n++) list.push({text: `${+(n * step).toFixed(1)} m`, at: shownAt(cam, n * step)});
  return list;
}

const SHEET = 1536, GAP = 4, SHAPE = 1.15; // its longest side, the line between cells, and a cell's height for its width

// cells: {name, view, model, size in metres, from, roots, wind}. model: as
// previewPlant() of tools/preview-wasm.mjs returns it. across: cells in a row.
// Those of one view share a scale if their plants are of about the same size, or have
// the same `scale`, the size to go by. One without a model stays empty. Returns the PNG.
export async function plantSheet(cells, across, layout) {
  let playwright;
  try {
    playwright = createRequire(import.meta.url)('playwright');
  } catch {
    throw new Error('preview_plant draws in a browser and Playwright is not installed, see docs/development.md');
  }
  const down = Math.ceil(cells.length / across);
  const width = Math.floor(Math.min(720, (SHEET - GAP * (across - 1)) / across, (SHEET - GAP * (down - 1)) / down / SHAPE)), height = Math.round(width * SHAPE);
  const ready = cells.map((cell) => ({...cell, scale: cell.scale ?? cell.size, points: cell.model && grown(cell.model, cell.size)})), drawn = ready.filter(({model}) => model);
  // A fern would not show at a tree's scale, so those under a quarter of its height get their own.
  const cameras = new Map();
  for (const [view, group] of Object.entries(Object.groupBy(drawn, ({view}) => view)))
    for (let left = group; left.length;) {
      const tallest = Math.max(...left.map(({scale}) => scale)), like = left.filter(({scale}) => scale >= tallest / 4);
      const shared = camera(view, like, width / height, layout);
      for (const cell of like) cameras.set(cell, shared);
      left = left.filter((cell) => !like.includes(cell));
    }
  const bytes = (array) => Buffer.from(array.buffer, array.byteOffset, array.byteLength).toString('base64');
  const winds = [...new Set(drawn.map(({wind}) => wind))];
  const shaders = winds.map((wind) => ['vert', 'frag'].map((kind) =>
    fillShader('island.' + kind, {...layout, WIND_X: layout.WIND_X * wind, WIND_Z: layout.WIND_Z * wind}, {EXIT_X: '0.', EXIT_Z: '0.', PICTURES: '1', OUTLINE_ROWS: '24'})));
  const models = [...new Set(drawn.map(({model}) => model))];
  const browser = await playwright.chromium.launch({executablePath: process.env.CHROMIUM, args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});
  try {
    const page = await browser.newPage();
    const data = await page.evaluate(draw, {across, down, width, height, gap: GAP, foot: FOOT, shaders, side: layout.ISLAND_SIDE, kind: layout.PLANT_KIND,
      models: models.map((m) => ({corners: bytes(m.corners), triangles: bytes(m.triangles), row: [m.height, m.ball, m.pulse, m.crown]})),
      cells: ready.map((cell) => !cell.model ? {name: cell.name, marks: []} : ({name: cell.name, size: cell.size, shader: winds.indexOf(cell.wind), model: models.indexOf(cell.model), ...cameras.get(cell),
        marks: cell.view === 'side' ? marks(cameras.get(cell)) : []}))});
    return Buffer.from(data.split(',')[1], 'base64');
  } finally {
    await browser.close();
  }
}

// Runs in the browser. It sets up what src/applications/game/island.js does, for one
// plant on a flat island: the PARTs are those of island.vert.
/* global document */
function draw({across, down, width, height, gap, foot, shaders, side, kind, models, cells}) {
  // Twice the pixels, as a phone's screen has, for leaflets finer than one.
  const canvas = document.createElement('canvas'), sheet = document.createElement('canvas'), wide = 2 * width, high = 2 * height;
  Object.assign(canvas, {width: wide, height: high});
  Object.assign(sheet, {width: across * (width + gap) - gap, height: down * (height + gap) - gap});
  const gl = canvas.getContext('webgl2', {alpha: false, antialias: true}), pen = sheet.getContext('2d');
  if (!gl) throw Error('the browser has no WebGL2');
  const D = gl.TEXTURE_2D, AR = gl.TEXTURE_2D_ARRAY, FB = gl.FRAMEBUFFER, PAINT = 512, LAYERS = 10, SHADE = 2048;
  const program = (part, [vert, frag]) => {
    const p = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, text.replace('PART 0', 'PART ' + part));
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
    gl.useProgram(p);
    [...'TGCABDFQ'].forEach((name, i) => gl.uniform1i(gl.getUniformLocation(p, name), i));
    return {p, at: Object.fromEntries([...'VEXSY'].map((name) => [name, gl.getUniformLocation(p, name)]))};
  };
  const [ground, sky, painter] = [0, 3, 7].map((part) => program(part, shaders[0]));
  const near = shaders.map((text) => program(1, text)), shadow = shaders.map((text) => program(5, text));
  const texture = (unit, target, wrap, small) => {
    const made = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target, made);
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, small);
    for (const way of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(target, way, wrap);
    return made;
  };
  // Level ground in full sun under open sky.
  const level = new Float32Array(side * side * 4).map((_, i) => i % 4 == 3 ? 1 : 0);
  texture(0, D, gl.CLAMP_TO_EDGE, gl.NEAREST);
  gl.texParameteri(D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texImage2D(D, 0, gl.RGBA32F, side, side, 0, gl.RGBA, gl.FLOAT, level);
  texture(1, D, gl.CLAMP_TO_EDGE, gl.LINEAR);
  gl.texImage2D(D, 0, gl.RGBA16F, side, side, 0, gl.RGBA, gl.FLOAT, level);
  texture(2, D, gl.CLAMP_TO_EDGE, gl.LINEAR);
  gl.texImage2D(D, 0, gl.RG8, 1, 1, 0, gl.RG, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 0, 0]));
  // The game's textures of leaves, bark and ground.
  const af = gl.getExtension('EXT_texture_filter_anisotropic');
  const both = [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1], frame = gl.createFramebuffer(), empty = gl.createVertexArray();
  const painted = [gl.SRGB8_ALPHA8, gl.RGBA8].map((format, i) => {
    const t = texture(3 + i, AR, gl.REPEAT, gl.LINEAR_MIPMAP_LINEAR);
    gl.texStorage3D(AR, Math.log2(PAINT) + 1, format, PAINT, PAINT, LAYERS);
    if (af) gl.texParameterf(AR, af.TEXTURE_MAX_ANISOTROPY_EXT, 2);
    return t;
  });
  gl.bindVertexArray(empty);
  gl.bindFramebuffer(FB, frame);
  gl.viewport(0, 0, PAINT, PAINT);
  gl.useProgram(painter.p);
  for (let layer = 0; layer < LAYERS; layer++) {
    painted.forEach((t, i) => gl.framebufferTextureLayer(FB, both[i], t, 0, layer));
    gl.drawBuffers(both);
    gl.uniform1f(painter.at.X, layer);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  for (const unit of [3, 4]) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.generateMipmap(AR);
  }
  const shadows = texture(7, AR, gl.CLAMP_TO_EDGE, gl.LINEAR), shadowFrame = gl.createFramebuffer();
  gl.texStorage3D(AR, 1, gl.DEPTH_COMPONENT16, SHADE, SHADE, 1);
  gl.texParameteri(AR, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.bindFramebuffer(FB, shadowFrame);
  gl.framebufferTextureLayer(FB, gl.DEPTH_ATTACHMENT, shadows, 0, 0);

  const decode = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer;
  const mesh = (triangles, corners) => {
    const object = gl.createVertexArray();
    gl.bindVertexArray(object);
    if (corners) {
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
      for (let i = 0; i < 3; i++) {
        gl.enableVertexAttribArray(i + 1);
        gl.vertexAttribPointer(i + 1, 4, gl.FLOAT, false, 48, i * 16);
      }
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, triangles, gl.STATIC_DRAW);
    return {object, count: triangles.length};
  };
  const cellsOf = [];
  for (let y = 0; y < 18; y++) for (let x = 0; x < 18; x++) cellsOf.push(...[0, 1, 20, 0, 20, 19].map((k) => y * 19 + x + k));
  const land = mesh(new Uint16Array(cellsOf)), plants = models.map((m) => ({...mesh(new Uint16Array(decode(m.triangles)), decode(m.corners)), row: m.row}));
  const show = ({object, count}) => { gl.bindVertexArray(object); gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0); };

  cells.forEach((cell, i) => {
    const left = i % across * (width + gap), top = Math.floor(i / across) * (height + gap);
    pen.font = '14px monospace';
    pen.lineWidth = 3;
    pen.strokeStyle = '#000';
    pen.fillStyle = '#fff';
    const write = (text, x, y) => { pen.strokeText(text, x, y); pen.fillText(text, x, y); };
    if (cell.model === undefined) return write(cell.name, left + 8, top + 18);
    const plant = plants[cell.model], middle = [0, cell.size / 2, 0, 0], view = [0, 1, 2, 3].flatMap((k) => cell.rows.map((row) => row[k]));
    const use = ({p, at}) => {
      gl.useProgram(p);
      gl.uniformMatrix4fv(at.V, false, view);
      gl.uniform4f(at.E, ...cell.eye, 1);
      gl.uniform1f(at.X, 0);
      gl.uniform4fv(at.S, plant.row);
      gl.uniform4fv(at.Y, middle);
    };
    gl.vertexAttrib4f(0, 0, foot, 0, cell.size);
    gl.bindFramebuffer(FB, shadowFrame);
    gl.viewport(0, 0, SHADE, SHADE);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    use(shadow[cell.shader]);
    show(plant);
    gl.bindFramebuffer(FB, null);
    gl.viewport(0, 0, wide, high);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    use(near[cell.shader]);
    show(plant);
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    // One patch of ground over the whole grid.
    gl.vertexAttrib4f(0, 0, 0, side / 16, 0);
    use(ground);
    show(land);
    use(sky);
    gl.bindVertexArray(empty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (gl.getError()) throw Error('WebGL failed on ' + cell.name);
    pen.imageSmoothingQuality = 'high';
    pen.drawImage(canvas, left, top, width, height);
    write(cell.name, left + 8, top + 18);
    for (const {text, at} of cell.marks) {
      const y = top + (1 - at) * height;
      if (y < top + 30 || y > top + height - 4) continue;
      pen.fillRect(left, y - 1, 10, 2);
      write(text, left + 14, y + 5);
    }
  });
  return sheet.toDataURL('image/png');
}
