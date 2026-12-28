// What the phone test pages of the game (page.js) and of the interior (interior.js) share: the hooks in WebGL,
// a run in a frame of its own, the start button and the table.
import {COLUMNS, editShaders, report, schedule, switches} from './runs.js';

export const $ = (id) => document.getElementById(id);
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// ?quick measures too briefly to trust. It is for the automated check.
export const asked = new URLSearchParams(location.search), quick = asked.has('quick');
export const MEASURE = quick ? 300 : 2500, FRAMES = quick ? 4 : 30;

export function saved(key) {
  try { return localStorage[key]; } catch {}
}

// Hooks into WebGL what a run changes in any page, and tells which shaders are in use. `shaders` has the texts in the page
// ({small}) and the readable ones ({plain}).
export function hookPrograms(win, run, log, {plain, small}) {
  const G = win.WebGL2RenderingContext.prototype, edited = run.edits && editShaders(plain, run.edits);
  const files = new Map(Object.entries(small).map(([file, text]) => [text, file]));
  const wrap = (name, f) => {
    const real = G[name];
    G[name] = function(...args) { return f.call(this, real, args); };
  };
  const held = new WeakMap(); // the names of a shader, and those of a program's
  let current = [], target = null; // those of the program in use, and where it draws
  wrap('shaderSource', function(real, [shader, text]) {
    const {built, set, names} = switches(text), file = files.get(built);
    if (!file) throw Error('The test page and the page it runs are from different builds');
    held.set(shader, [file, ...names.map((name) => `${file} ${name}`)]);
    real.call(this, shader, edited ? set(edited[file]) : text);
  });
  wrap('attachShader', function(real, [program, shader]) {
    held.set(program, [...held.get(program) ?? [], ...held.get(shader)]);
    real.call(this, program, shader);
  });
  wrap('useProgram', function(real, [program]) {
    current = held.get(program) ?? [];
    real.call(this, program);
  });
  const skips = [run.skip ?? []].flat();
  if (run.skip) for (const name of ['drawArrays', 'drawArraysInstanced', 'drawElements', 'drawElementsInstanced']) wrap(name, function(real, args) {
    if (!skips.some((skip) => current.includes(skip)) || run.offscreen && !target || run.corners && args[2] != run.corners) real.apply(this, args);
    else log.skipped++;
  });
  wrap('bindFramebuffer', function(real, [where, to]) {
    if (where != this.READ_FRAMEBUFFER) target = to;
    real.call(this, where, to);
  });
  // The page draws 2 x 2 pixels per point at most, so more need a larger canvas.
  if (run.pixels > 1) for (const name of ['clientWidth', 'clientHeight']) {
    const {get} = Object.getOwnPropertyDescriptor(win.Element.prototype, name);
    Object.defineProperty(win.HTMLCanvasElement.prototype, name, {get() { return get.call(this) * Math.sqrt(run.pixels); }});
  }
  if (run.samples != null) wrap('renderbufferStorageMultisample', function(real, [buffer, , ...rest]) {
    real.call(this, buffer, run.samples, ...rest);
    log.samples = this.getRenderbufferParameter(buffer, this.RENDERBUFFER_SAMPLES);
  });
  return {wrap, uses: (name) => current.includes(name)};
}

// The pixels per point that a run draws.
export const ratio = (run) => Math.min(devicePixelRatio, 2) * Math.sqrt(Math.min(run.pixels ?? 1, 1));

// Waits until done(), but no longer than `limit` milliseconds.
export async function until(done, limit, failed) {
  for (const end = performance.now() + limit; !done();) {
    if (performance.now() > end) throw Error(failed());
    await wait(50);
  }
}

// Fails unless the run did what its name says. Returns what drew it, and how large.
export function check(doc, run, log) {
  if (run.skip && !log.skipped) throw Error('Nothing was left out');
  // WebGL takes the next larger number where the device lacks one.
  if (run.samples != null && log.samples != run.samples) throw Error(`${log.samples} samples`);
  const canvas = doc.querySelector('canvas'), gl = canvas.getContext('webgl2'), error = gl.getError();
  if (error) throw Error('WebGL error ' + error);
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return [gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER), canvas.width + ' x ' + canvas.height];
}

// One run in a frame of its own, which holds the HTML of `page`. body(win, doc, alive) returns its numbers.
export async function inFrame(page, run, body) {
  const frame = document.createElement('iframe');
  let running = true;
  try {
    await new Promise((loaded) => {
      frame.onload = loaded;
      frame.srcdoc = page.head;
      $('stage').append(frame);
    });
    return {name: run.name, at: run.at, ...await body(frame.contentWindow, frame.contentWindow.document, () => running)};
  } catch (error) {
    return {name: run.name, at: run.at, error: String(error?.message ?? error)};
  } finally {
    running = false;
    try { frame.contentDocument.querySelector('canvas').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext(); } catch {}
    frame.remove();
  }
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

// The start button. unpack(bytes) reads the page to test, and play(page, run) times one of `runs`.
export const test = ({unpack, runs, play}) => {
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
      const page = await unpack(await (await fetch('../index.html', {cache: 'no-store'})).arrayBuffer());
      // Keep every normal run of the selected place. The phone still times both together.
      const place = quick && asked.get('place');
      const list = schedule(place ? runs.filter(run => run.at?.name === place) : runs).slice(0, quick && asked.has('normal') ? 1 : undefined), results = [];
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
      const about = `${page.head.match(/<title>([^<]+)/)[1]}, ${results.find((r) => r.about)?.about ?? 'no run worked'}`;
      show(globalThis.report = report(results, about));
      document.body.className = 'done';
    } catch (error) {
      document.body.className = '';
      say(String(error?.message ?? error));
    }
    lock?.release();
    $('start').disabled = false;
  };
};
