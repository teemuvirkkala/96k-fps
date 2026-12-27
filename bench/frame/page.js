// The phone test page: runs the published game from its own bytes, once per
// entry of runs.js, each in a fresh frame with that one thing switched off, and
// shows a table. The game holds no code for this: the hooks sit in WebGL and in
// the few browser names the game reads.
/* global SHADERS, EXPORTS, PTR_FRAME, FRAME_EYE_START, ENEMY_EVENTS, CRAWLER_CHARGES, DOOR_HEIGHT */
import {COLUMNS, CRAWLER_RUNS, DOOR_RUNS, ISLAND_RUNS, RUNS, editShaders, report, schedule, stand, summarise, switches, unpackPage} from './runs.js';

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// ?quick measures too briefly to trust. It is for the automated check.
// ?island stands outside instead, ?crawler at the hall of the crawler and ?door at the first lift.
const asked = new URLSearchParams(location.search), quick = asked.has('quick');
const WARM = quick ? 100 : 1000, MEASURE = quick ? 300 : 2500, FRAMES = quick ? 4 : 30;
const {plain, small} = SHADERS, files = new Map(Object.entries(small).map(([file, text]) => [text, file]));

function hook(win, run, log) {
  const G = win.WebGL2RenderingContext.prototype, edited = run.edits && editShaders(plain, run.edits);
  const wrap = (name, f) => {
    const real = G[name];
    G[name] = function(...args) { return f.call(this, real, args); };
  };
  const held = new WeakMap(); // the file of a shader, and the files of a program
  let current = [], target = null; // the files of the program in use, and where it draws
  wrap('shaderSource', function(real, [shader, text]) {
    const {built, set} = switches(text), file = files.get(built);
    if (!file) throw Error('The test page and the game are from different builds');
    held.set(shader, file);
    real.call(this, shader, edited ? set(edited[file]) : text);
  });
  wrap('attachShader', function(real, [program, shader]) {
    held.set(program, [...held.get(program) ?? [], held.get(shader)]);
    real.call(this, program, shader);
  });
  wrap('useProgram', function(real, [program]) {
    current = held.get(program) ?? [];
    real.call(this, program);
  });
  if (run.skip) for (const name of ['drawArrays', 'drawArraysInstanced', 'drawElementsInstanced']) wrap(name, function(real, args) {
    if (!current.includes(run.skip) || run.offscreen && !target) real.apply(this, args);
    else log.skipped++;
  });
  wrap('bindFramebuffer', function(real, [where, to]) {
    if (where != this.READ_FRAMEBUFFER) target = to;
    real.call(this, where, to);
  });
  // The game draws 2 x 2 pixels per point at most, so more need a larger canvas.
  if (run.pixels > 1) for (const name of ['clientWidth', 'clientHeight']) {
    const {get} = Object.getOwnPropertyDescriptor(win.Element.prototype, name);
    Object.defineProperty(win.HTMLCanvasElement.prototype, name, {get() { return get.call(this) * Math.sqrt(run.pixels); }});
  }
  if (run.samples != null) wrap('renderbufferStorageMultisample', function(real, [buffer, , ...rest]) {
    real.call(this, buffer, run.samples, ...rest);
    log.samples = this.getRenderbufferParameter(buffer, this.RENDERBUFFER_SAMPLES);
  });
  // The flashlight's direction in room.frag, zero while it is off.
  if (run.light) wrap('uniform3f', function(real, [where, ...to]) {
    if (current.includes('room.frag')) log.lit = to.some((v) => v);
    real.call(this, where, ...to);
  });
  // After the first frame only the bounce light that follows a lamp comes this way.
  wrap('texSubImage3D', function(real, args) {
    if (args.at(-2) == this.FLOAT) {
      log.upload = true;
      if (run.uploads === false) return;
    }
    real.apply(this, args);
  });
}

// The browser's WebAssembly, but the game's player starts at another place.
// EXPORTS has the short name of each export (ADR-0071).
const startAt = (at, log) => ({
  async instantiate(bytes) {
    const {module, instance} = await WebAssembly.instantiate(bytes), e = instance.exports;
    const raise = (side, seed) => {
      const count = e[EXPORTS.raise](side, seed);
      const read = (i, n) => new Float32Array(e[EXPORTS.memory].buffer, e[EXPORTS.ptr](PTR_FRAME) + i * 4, n);
      log.eye = () => [...read(FRAME_EYE_START, 3)];
      log.enemy = () => read(ENEMY_EVENTS, 1)[0];
      log.door = () => read(DOOR_HEIGHT, 1)[0];
      if (count) stand(Object.fromEntries(Object.entries(EXPORTS).map(([name, short]) => [name, e[short]])), at);
      return count;
    };
    return {module, instance: {exports: {...e, [EXPORTS.raise]: raise}}};
  },
});

async function play(page, run) {
  const frame = document.createElement('iframe'), log = {frames: [], upload: false, skipped: 0, events: 0};
  let alive = true, working;
  try {
    await new Promise((loaded) => {
      frame.onload = loaded;
      frame.srcdoc = page.head;
      $('stage').append(frame);
    });
    const win = frame.contentWindow, doc = win.document;
    hook(win, run, log);
    const names = {
      W: page.wasm.slice(), Z: page.size,
      location: {hash: run.hash ?? '', search: '', reload() {}},
      // The player's texture size counts; the menu stays shut and nothing is saved.
      localStorage: {maps: saved('maps'), trigger: '[false]', view: JSON.stringify([false, true, false, !!run.mirror])},
      WebAssembly: run.at ? startAt(run.at, log) : WebAssembly,
      devicePixelRatio: Math.min(devicePixelRatio, 2) * Math.sqrt(Math.min(run.pixels ?? 1, 1)),
      requestAnimationFrame: (f) => win.requestAnimationFrame((now) => {
        if (!alive) return;
        log.upload = false;
        const start = performance.now();
        f(now);
        log.frames.push({at: now, js: performance.now() - start, upload: log.upload});
        if (log.enemy) log.events |= log.enemy();
      }),
    };
    win.Function(...Object.keys(names), page.js)(...Object.values(names));
    // The start-up times in the pause menu.
    const note = () => [...doc.querySelectorAll('dialog p')].at(-1)?.textContent ?? '';
    const until = async (done, limit, what) => {
      for (const end = performance.now() + limit; !done();) {
        if (performance.now() > end) throw Error(what + ': ' + (doc.getElementById('h')?.textContent || 'too slow'));
        await wait(50);
      }
    };
    // Larger textures load in the background once the loading screen is gone.
    await until(() => (run.at?.outside ? /Island loaded/ : /Playable/).test(note()) && !/loading/.test(note()), 60000, 'Start');
    if (run.bare) {
      const style = doc.createElement('style');
      style.textContent = 'body *{visibility:hidden!important}body>canvas:first-of-type{visibility:visible!important}';
      doc.body.append(style);
    }
    const from = run.walk && log.eye();
    const press = (code, kind = 'keydown') => doc.body.dispatchEvent(new win.KeyboardEvent(kind, {code, bubbles: true}));
    if (run.walk) press('KeyW');
    if (run.light) press('KeyF');
    if (run.door) {
      // It takes 0.67 s each way. Once a frame shows it at rest, it goes back: two presses
      // within a slow frame would undo each other.
      const heights = log.heights = new Set();
      let height, since, shown;
      working = setInterval(() => {
        const now = performance.now();
        heights.add(log.door());
        if (height != log.door()) height = log.door(), since = now, shown = log.frames.at(-1);
        else if (now - since > 120 && shown != log.frames.at(-1)) press('KeyE'), since = now, shown = log.frames.at(-1);
      }, 10);
    }
    if (run.at?.enter) {
      press('KeyW');
      await wait(run.at.enter);
      press('KeyW', 'keyup');
    }
    // The setting's own shaders compile first, which stops the game for a moment.
    await wait(run.mirror ? 4 * WARM : WARM);
    log.frames.length = 0;
    const start = performance.now();
    // On a slow device the crawler's charge comes later than the time to measure, and so may the door's third height.
    const charged = () => log.events & CRAWLER_CHARGES, moved = () => log.heights.size > 2;
    await until(() => performance.now() - start > MEASURE && log.frames.length > FRAMES && (!run.at?.enter || charged()) && (!run.door || moved()), 30000, 'Frames');
    if (!run.at?.enter && log.events) throw Error('The crawler noticed the player');
    if (run.walk && Math.hypot(...log.eye().map((v, i) => v - from[i])) < .5) throw Error('Not a step was taken');
    if (run.light && !log.lit) throw Error('The flashlight stayed off');
    if (run.skip && !log.skipped) throw Error('Nothing was left out');
    // WebGL takes the next larger number where the device lacks one.
    if (run.samples != null && log.samples != run.samples) throw Error(`${log.samples} samples`);
    const canvas = doc.querySelector('canvas'), gl = canvas.getContext('webgl2'), error = gl.getError();
    if (error) throw Error('WebGL error ' + error);
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return {name: run.name, at: run.at, ...summarise(log.frames), about: [
      gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER), canvas.width + ' x ' + canvas.height,
      'textures ' + (/Textures (?:stay )?(\d+)²/.exec(note())?.[1] ?? 256) + '²',
    ].join(', ')};
  } catch (error) {
    return {name: run.name, at: run.at, error: String(error?.message ?? error)};
  } finally {
    alive = false;
    clearInterval(working);
    try { frame.contentDocument.querySelector('canvas').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext(); } catch {}
    frame.remove();
  }
}

function saved(key) {
  try { return localStorage[key]; } catch {}
}

function show({head, table, clear, text}) {
  $('head').replaceChildren(...head.map((line) => Object.assign(document.createElement('p'), {textContent: line})));
  $('columns').replaceChildren(...COLUMNS.map((name) => Object.assign(document.createElement('th'), {textContent: name})));
  $('rows').replaceChildren(...table.map((cells, i) => {
    const row = document.createElement('tr');
    row.className = clear[i] ? 'clear' : '';
    row.append(...cells.map((cell) => Object.assign(document.createElement('td'), {textContent: cell})));
    return row;
  }));
  $('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(text);
      $('copy').textContent = 'Done';
    } catch {
      // In the button, this would cover the table.
      $('copy').remove();
      $('head').append(Object.assign(document.createElement('p'), {textContent: 'Copying is not allowed here: take a screenshot'}));
    }
  };
}

$('start').onclick = async () => {
  const say = (text) => $('say').textContent = text;
  $('start').disabled = true;
  let lock;
  try {
    // As the game does: full screen and landscape, where the browser lets it.
    if (navigator.maxTouchPoints) {
      try { await document.documentElement.requestFullscreen(); } catch {}
      try { await screen.orientation.lock('landscape'); } catch {}
      while (matchMedia('(orientation:portrait)').matches) say('Turn the phone sideways'), await wait(200);
    }
    try { lock = await navigator.wakeLock.request('screen'); } catch {}
    await wait(300);
    const page = await unpackPage(await (await fetch('../index.html', {cache: 'no-store'})).arrayBuffer());
    const runs = asked.has('island') ? ISLAND_RUNS : asked.has('crawler') ? CRAWLER_RUNS : asked.has('door') ? DOOR_RUNS : RUNS;
    // Keep every normal run of the selected place. The phone still times both together.
    const place = quick && asked.get('place');
    const list = schedule(place ? runs.filter(run => run.at?.name === place) : runs), results = [];
    let hidden = false;
    const left = () => hidden ||= document.hidden;
    document.addEventListener('visibilitychange', left);
    document.body.className = 'running';
    for (const run of list) {
      $('progress').textContent = `${results.length + 1} / ${list.length}`;
      results.push(await play(page, run));
      console.log(run.at?.name ?? '', run.name, results.at(-1).error ?? results.at(-1).ms);
      if (hidden) throw Error('The page was left during the test. Start again and keep it open.');
    }
    document.removeEventListener('visibilitychange', left);
    const about = `96k-fps ${page.head.match(/96k-fps ([\w.-]+)/)[1]}, ${results.find((r) => r.about)?.about ?? 'no run worked'}`;
    show(globalThis.report = report(results, about));
    document.body.className = 'done';
  } catch (error) {
    document.body.className = '';
    say(String(error?.message ?? error));
  }
  lock?.release();
  $('start').disabled = false;
};
