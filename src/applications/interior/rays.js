// The workers that trace the room's light and paint its textures (light.rs, paint.rs), each with
// an instance of the Wasm module of its own. One of them also adds up what they find, so that the
// page only hands lists on and stays free to draw.

// The passes after which the light is as good as it gets, and how many parts each has. The first
// FILL only fill the room with light and do not count.
const PASSES = 56, PARTS = 24, FILL = 6;
// When only the star turned, the table's top is all that is traced anew, in so many parts.
const TOPS = 4;
// Rays of the sun along each side of a texel around the star: while it turns, and once it rests.
const FEW = 2, MANY = 5;
// While a curtain moves, and for CALM passes after that, what older passes found counts for LOOSE at
// most: the light follows fast, and little of the old one is left when the passes add up again.
const LOOSE = 2.5, CALM = 8;
// The jobs, by their place in the list of exports below.
const PAINT = 0, SUN = 1, TRACE = 2, SETTLE = 3, CAST = 4;

// Worker body: stringified into a Blob, so it may use nothing from this module. The first
// message is the module, and each other one a job:
//   [what is new for ptr, [PAINT, SUN, TRACE, SETTLE or CAST, its arguments], what to send back]
// The first and the last are lists of [ptr, the bytes, from which byte] and [ptr, from, to].
function trace(self) {
  let e;
  self.onmessage = ({data}) => {
    if (data instanceof WebAssembly.Module) {
      e = new WebAssembly.Instance(data).exports;
      e.init();
      return;
    }
    const [given, [job, ...args], wanted] = data, M = e.memory.buffer;
    for (const [at, bytes, from] of given) new Uint8Array(M).set(new Uint8Array(bytes), e.ptr(at) + from);
    [e.paint, e.sun, e.trace, e.settle, e.cast][job](...args);
    const found = wanted.map(([at, from, to]) => M.slice(e.ptr(at) + from, e.ptr(at) + to));
    self.postMessage(found, found);
  };
}

function createWorker(module, url) {
  const worker = new Worker(url);
  worker.postMessage(module);
  worker.stale = [];
  return worker;
}
function post(worker, job, given, took, fail) {
  worker.onmessage = ({data}) => took(data);
  worker.onerror = (ev) => fail(ev.message || 'A worker stopped');
  worker.postMessage([[...worker.stale, ...given], ...job], given.map(([, bytes]) => bytes));
  worker.stale = [];
}
const script = () => URL.createObjectURL(new Blob(['(' + trace + ')(self)']));

// Starts a worker for each processor but one, and six at most. run(jobs, took) resolves when all are done;
// took(results, job) hears of each.
function createWorkers(module) {
  const url = script(), workers = Array.from({length: Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 1))}, () => createWorker(module, url));
  return {
    // Lets each worker know what `bytes` of the page's memory hold, with its next job.
    tell(at, bytes) {
      for (const worker of workers) worker.stale = [...worker.stale.filter(([old]) => old != at), [at, bytes, 0]];
    },
    run: (jobs, took) => new Promise((done, fail) => {
      let left = jobs.length;
      const queue = jobs.values();
      for (const worker of workers) {
        const next = () => {
          const {value: job} = queue.next();
          if (!job) return;
          post(worker, job, [], (data) => {
            took(data, job);
            if (!--left) done();
            else next();
          }, fail);
        };
        next();
      }
    }),
    // The first worker's own job, which takes `given` from the page. Resolves with the results.
    first: (job, given) => new Promise((done, fail) => post(workers[0], job, given, done, fail)),
    stop() {
      for (const worker of workers) worker.terminate();
      URL.revokeObjectURL(url);
    },
  };
}

// How wide and high a texture is, the boards' or else the tile's, for boards `long` texels long.
export const textureSize = (tile, long) => tile ? [long / 2, long / 2] : [long, 2 * long];

// The jobs that paint both textures, and what tells the page of the rows that one has painted.
const strips = (long) => [1, 0].flatMap((tile) => {
  const [w, h] = textureSize(tile, long);
  return Array.from({length: h / PAINT_ROWS}, (_, i) => [[PAINT, tile, w, i * PAINT_ROWS, (i + 1) * PAINT_ROWS], [[PTR_TEXTURE, 0, 4 * w * PAINT_ROWS]]]);
});
const hanger = (painted) => ([found], [[, tile, , first]]) => painted(tile, new Uint8Array(found), first);

// Paints the textures alone, for boards `long` texels long, as light() does.
export async function paint(module, long, painted) {
  const workers = createWorkers(module);
  await workers.run(strips(long), hanger(painted));
  workers.stop();
}

// Finds the light of the room in e, whose init() and hang() have run, and paints the textures for
// boards `long` texels long. The page hears of
//   painted(tile, rows, first)   some rows of a texture: of the boards, or of the tile
//   sunny()                      the sun's light, at ptr(PTR_SUNLIT) and around the star at ptr(PTR_CAST). Both textures are done by then
//   cast(light)                  the sun around the star, now that it is turned
//   lit(lights, pass, calm, last)  a pass, as six lists of half floats: the light by day, where it comes from, both by night, and both without sun.
//                                calm: how many passes the curtains have been still for
//   failed(error)
// Returns moved(), for the page to call when the curtains did or the niche opened. The light then goes on from
// what it was. And turned(), for when the star did. The workers stop once the light is found, and start again for that.
export function light(module, e, long, {painted, sunny, cast, lit, failed}) {
  const M = e.memory.buffer, n = e.points(), rows = e.rows();
  const parts = Array.from({length: PARTS}, (_, i) => [e.row(i * n / PARTS | 0), e.row((i + 1) * n / PARTS | 0)]);
  const tops = Array.from({length: TOPS}, (_, i) => [e.top(i / TOPS), e.top((i + 1) / TOPS)]);
  const SUNNY = LIGHT_FINE * LIGHT_FINE, STRIDE = 4 * LIGHT_FOUND, LIT = 8 * LIGHT_SIDE * LIGHT_SIDE, CASTS = 16 * CAST_SIDE * CAST_SIDE;
  const bytes = (at, size) => M.slice(e.ptr(at), e.ptr(at) + size), dial = () => bytes(PTR_DIAL, 4 * DIAL_FLOATS);
  const suns = parts.map(([from, to]) => [[SUN, from, to], [[PTR_SUN, from * SUNNY, to * SUNNY]]]);
  // What workers that start later must know: the sun, the light and all that was found.
  let pass = 0, calm = 0, stirred = false, running = true, sun, light, known;
  // The same for the table's top alone, and the worker that finds the sun around the star while it turns: that must not wait for the light.
  let calmTop = 0, spun = false, caster, casting = false, again = false;
  function shade(rays) {
    const given = [[PTR_DIAL, dial(), 0]];
    if (!caster) {
      const url = script();
      caster = createWorker(module, url);
      URL.revokeObjectURL(url);
      given.push([PTR_CAST, bytes(PTR_CAST, CASTS), 0]);
    }
    casting = true;
    post(caster, [[CAST, rays, 0], [[PTR_CAST, 0, CASTS]]], given, ([found]) => {
      casting = false;
      cast(new Float32Array(found));
      if (again || rays < MANY) shade(again ? FEW : MANY);
      again = false;
    }, failed);
  }

  async function dawn(workers) {
    const keep = ([found], [, [[at, from]]]) => new Uint8Array(M).set(new Uint8Array(found), e.ptr(at) + from), hang = hanger(painted);
    // The star takes longest of these, so it starts first.
    const star = [[CAST, MANY, 1], [[PTR_CAST, 0, CASTS]]];
    await workers.run([star, ...suns, ...strips(long)], (found, job) => (job[0][0] == PAINT ? hang : keep)(found, job));
    e.dawn();
    sun = M.slice(e.ptr(PTR_SUN), e.ptr(PTR_SUN) + n * SUNNY);
    sunny();
  }
  async function run() {
    const workers = createWorkers(module);
    let given = [];
    if (sun) {
      workers.tell(PTR_LIGHT, light);
      given = [[PTR_KNOWN, known, 0]];
    } else await dawn(workers);
    workers.tell(PTR_SUN, sun);
    let fresh = true;
    do {
      if (fresh || stirred) workers.tell(PTR_DRAPE, bytes(PTR_DRAPE, 4 * DRAPE_FLOATS));
      if (fresh || stirred || spun) workers.tell(PTR_DIAL, dial());
      if (stirred) calm = 0;
      if (stirred || spun) calmTop = 0;
      fresh = stirred = spun = false;
      pass++;
      const alone = calm >= PASSES;
      await workers.run((alone ? tops : parts).map(([from, to]) => [[TRACE, pass, from, to], [[PTR_FOUND, from * STRIDE, to * STRIDE]]]),
          ([found], [, [[, from]]]) => given.push([PTR_FOUND, found, from]));
      if (!alone) calm++;
      calmTop++;
      const last = Math.min(calm, calmTop) >= PASSES && !stirred && !spun, most = (calm) => pass <= FILL ? 0 : calm <= CALM ? LOOSE : PASSES;
      const size = 8 * LIGHT_SIDE * rows;
      const [next, ...found] = await workers.first([[SETTLE, most(calm), most(calmTop), +alone], [[PTR_LIGHT, 0, 12 * LIGHTS * n], ...Array.from({length: 2 * LIGHTS}, (_, i) => i).map((i) => [PTR_LIT, i * LIT, i * LIT + size]),
        ...last ? [[PTR_KNOWN, 0, n * STRIDE]] : []]], given);
      given = [];
      light = next;
      known = found[2 * LIGHTS];
      workers.tell(PTR_LIGHT, light);
      lit(found.slice(0, 2 * LIGHTS).map((list) => new Uint16Array(list)), pass, calm, last);
      running = !last;
    } while (running);
    workers.stop();
    if (!casting) caster = caster?.terminate();
    // Something may have moved after the last pass was given out.
    if (stirred || spun) begin();
  }
  function begin() {
    running = true;
    run().catch(failed);
  }
  begin();
  return {
    moved() {
      stirred = true;
      if (!running) begin();
    },
    turned() {
      spun = true;
      if (casting) again = true;
      else shade(FEW);
      if (!running) begin();
    },
  };
}
