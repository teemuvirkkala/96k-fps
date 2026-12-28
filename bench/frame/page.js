// The phone test page: runs the published game from its own bytes, once per
// entry of runs.js, each in a fresh frame with that one thing switched off, and
// shows a table. The game holds no code for this: the hooks sit in WebGL and in
// the few browser names the game reads.
/* global SHADERS, EXPORTS, PTR_FRAME, FRAME_EYE_START, ENEMY_EVENTS, CRAWLER_CHARGES, DOOR_HEIGHT */
import {CRAWLER_RUNS, DOOR_RUNS, ISLAND_RUNS, RUNS, stand, summarise, unpackPage} from './runs.js';
import {FRAMES, MEASURE, asked, check, hookPrograms, inFrame, quick, ratio, saved, test, until, wait} from './shell.js';

const WARM = quick ? 100 : 1000;

function hook(win, run, log) {
  const {wrap, uses} = hookPrograms(win, run, log, SHADERS);
  // The flashlight's direction in room.frag, zero while it is off.
  if (run.light) wrap('uniform3f', function(real, [where, ...to]) {
    if (uses('room.frag')) log.lit = to.some((v) => v);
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
  const log = {frames: [], upload: false, skipped: 0, events: 0};
  let working;
  const result = await inFrame(page, run, async (win, doc, alive) => {
    hook(win, run, log);
    const names = {
      W: page.wasm.slice(), Z: page.size,
      location: {hash: run.hash ?? '', search: '', reload() {}},
      // The player's texture size counts; the menu stays shut and nothing is saved.
      localStorage: {maps: saved('maps'), trigger: '[false]', view: JSON.stringify([false, true, false, !!run.mirror])},
      WebAssembly: run.at ? startAt(run.at, log) : WebAssembly,
      devicePixelRatio: ratio(run),
      requestAnimationFrame: (f) => win.requestAnimationFrame((now) => {
        if (!alive()) return;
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
    const slow = (what) => () => what + ': ' + (doc.getElementById('h')?.textContent || 'too slow');
    // Larger textures load in the background once the loading screen is gone.
    await until(() => (run.at?.outside ? /Island loaded/ : /Playable/).test(note()) && !/loading/.test(note()), 60000, slow('Start'));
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
    await until(() => performance.now() - start > MEASURE && log.frames.length > FRAMES && (!run.at?.enter || charged()) && (!run.door || moved()), 30000, slow('Frames'));
    if (!run.at?.enter && log.events) throw Error('The crawler noticed the player');
    if (run.walk && Math.hypot(...log.eye().map((v, i) => v - from[i])) < .5) throw Error('Not a step was taken');
    if (run.light && !log.lit) throw Error('The flashlight stayed off');
    return {...summarise(log.frames), about: [...check(doc, run, log), 'textures ' + (/Textures (?:stay )?(\d+)²/.exec(note())?.[1] ?? 256) + '²'].join(', ')};
  });
  clearInterval(working);
  return result;
}

test({unpack: unpackPage, runs: asked.has('island') ? ISLAND_RUNS : asked.has('crawler') ? CRAWLER_RUNS : asked.has('door') ? DOOR_RUNS : RUNS, play});
