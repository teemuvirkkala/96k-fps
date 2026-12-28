// The interior's phone test page: runs the published interior page from its own bytes, once per entry of
// interior-runs.js, as page.js does with the game. The interior holds no code for this.
/* global SHADERS, EXPORTS, PTR_SHOWN, PTR_COUNTS, STONE_SHAPES, STONE_DETAILS */
import {GROUND, INTERIOR_RUNS, SEA, rememberLight, standInside, unpackInterior} from './interior-runs.js';
import {summarise} from './runs.js';
import {FRAMES, MEASURE, check, hookPrograms, inFrame, quick, ratio, saved, test, until, wait} from './shell.js';

// The light on show glides for 1.5 s after its last pass. By the eighth the cube that metal mirrors is there too.
const WARM = quick ? 100 : 2000, workers = rememberLight(Worker, 8);

function hook(win, run, log) {
  const {wrap, uses} = hookPrograms(win, run, log, SHADERS);
  if (!run.late) return;
  // The sea's draws wait until the ground's are done.
  const held = [];
  let sea, vao, draw;
  wrap('bindVertexArray', function(real, [to]) {
    vao = to;
    real.call(this, to);
  });
  wrap('drawElements', function(real, args) {
    draw = real;
    if (uses(SEA)) held.push([vao, args]);
    else real.apply(this, args);
  });
  wrap('useProgram', function(real, [program]) {
    if (uses(GROUND) && held.length) {
      real.call(this, sea);
      for (const [vao, args] of held.splice(0)) this.bindVertexArray(vao), draw.apply(this, args), log.late++;
      this.bindVertexArray(null);
    }
    real.call(this, program);
    if (uses(SEA)) sea = program;
  });
}

// The browser's WebAssembly, but the player starts at the run's place. EXPORTS has the short name of each export.
const startAt = (run) => ({
  compile: (bytes) => WebAssembly.compile(bytes),
  async instantiate(module) {
    const {exports: raw} = await WebAssembly.instantiate(module);
    const e = Object.fromEntries(Object.entries(EXPORTS).map(([name, short]) => [name, raw[short]])), changed = {
      hang() {
        e.hang();
        standInside(e, run.at);
      },
    };
    if (run.whole) {
      // shore() lists everything outside, and only sight() leaves some of it out. The grass is thinned here instead.
      changed.shore = () => {
        e.shore();
        const LISTS = STONE_SHAPES * STONE_DETAILS, counts = new Float32Array(e.memory.buffer, e.ptr(PTR_COUNTS), LISTS + 2);
        const stones = counts.subarray(0, LISTS).reduce((a, b) => a + b), [near, far] = counts.subarray(LISTS);
        const [some, more] = [near, far].map((n) => Math.round(n * (navigator.maxTouchPoints ? .5 : 1)));
        new Float32Array(e.memory.buffer, e.ptr(PTR_SHOWN), 8 * (stones + near + far)).copyWithin(8 * (stones + some), 8 * (stones + near), 8 * (stones + near + more));
        counts.set([some, more], LISTS);
      };
      changed.sight = () => 1;
    }
    return {exports: {...raw, ...Object.fromEntries(Object.entries(changed).map(([name, f]) => [EXPORTS[name], f]))}};
  },
});

async function play(page, run) {
  const log = {frames: [], skipped: 0, late: 0}, {Worker, stop} = workers();
  const result = await inFrame(page, run, async (win, doc, alive) => {
    hook(win, run, log);
    // The player's texture size counts, and nothing is saved.
    let long = null;
    try { [long] = JSON.parse(saved('interior')); } catch {}
    const names = {
      W: page.wasm.slice(), Worker,
      location: {hash: ''},
      localStorage: {interior: JSON.stringify([long, false, !run.plain])},
      WebAssembly: startAt(run),
      devicePixelRatio: ratio(run),
      requestAnimationFrame: (f) => win.requestAnimationFrame((now) => {
        if (!alive()) return;
        const start = performance.now();
        f(now);
        log.frames.push({at: now, js: performance.now() - start, upload: false});
      }),
    };
    win.Function(...Object.keys(names), page.js)(...Object.values(names));
    const said = () => doc.getElementById('h').textContent, slow = (what) => () => `${what}: ${said()}`;
    // It shows frame times from its first second of pictures on. Finding the light for the first run takes the longest.
    await until(() => /fps/.test(said()), 120000, slow('Start'));
    await wait(WARM);
    log.frames.length = 0;
    const start = performance.now();
    await until(() => performance.now() - start > MEASURE && log.frames.length > FRAMES, 30000, slow('Frames'));
    if (run.late && !log.late) throw Error('The sea was not drawn late');
    return {...summarise(log.frames), about: check(doc, run, log).join(', ')};
  });
  stop();
  return result;
}

test({unpack: unpackInterior, runs: INTERIOR_RUNS, play});
