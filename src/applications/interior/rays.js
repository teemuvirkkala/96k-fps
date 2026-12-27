// The workers that trace the room's light and paint its textures (light.rs, paint.rs), each with
// an instance of the Wasm module of its own. The page's instance adds up what they find.

// The passes after which the light is as good as it gets, and how many parts each has.
const PASSES = 56, PARTS = 24;
// The jobs, by their place in the list of exports below.
const PAINT = 0, SUN = 1, TRACE = 2, CAST = 3;

// Worker body: stringified into a Blob, so it may use nothing from this module. The first
// message is the module, and each other one a job:
//   [what is new for ptr, [PAINT, SUN, TRACE or CAST, its arguments], where ptr finds the result, from and to in bytes]
function trace(self) {
  let e;
  self.onmessage = ({data}) => {
    if (data instanceof WebAssembly.Module) {
      e = new WebAssembly.Instance(data).exports;
      e.init();
      return;
    }
    const [given, [job, ...args], at, from, to] = data, M = e.memory.buffer;
    for (const [at, bytes] of given) new Uint8Array(M).set(new Uint8Array(bytes), e.ptr(at));
    [e.paint, e.sun, e.trace, e.cast][job](...args);
    const found = M.slice(e.ptr(at) + from, e.ptr(at) + to);
    self.postMessage(found, [found]);
  };
}

// Starts a worker for each processor but one, and six at most. run(jobs, took) resolves when all are done;
// took(result, job) hears of each.
function createWorkers(module) {
  const url = URL.createObjectURL(new Blob(['(' + trace + ')(self)']));
  const workers = Array.from({length: Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 1))}, () => {
    const worker = new Worker(url);
    worker.postMessage(module);
    worker.stale = [];
    return worker;
  });
  return {
    // Lets each worker know what `bytes` of the page's memory hold, with its next job.
    tell(at, bytes) {
      for (const worker of workers) worker.stale = [...worker.stale.filter(([old]) => old != at), [at, bytes]];
    },
    run: (jobs, took) => new Promise((done, fail) => {
      let left = jobs.length;
      const queue = jobs.values();
      for (const worker of workers) {
        const next = () => {
          const {value: job} = queue.next();
          if (!job) return;
          worker.onmessage = ({data}) => {
            took(data, job);
            if (!--left) done();
            else next();
          };
          worker.postMessage([worker.stale, ...job]);
          worker.stale = [];
        };
        worker.onerror = (ev) => fail(ev.message || 'A worker stopped');
        next();
      }
    }),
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
  return Array.from({length: h / PAINT_ROWS}, (_, i) => [[PAINT, tile, w, i * PAINT_ROWS, (i + 1) * PAINT_ROWS], PTR_TEXTURE, 0, 4 * w * PAINT_ROWS]);
});
const hanger = (painted) => (found, [[, tile, , first]]) => painted(tile, new Uint8Array(found), first);

// Paints the textures alone, for boards `long` texels long, as light() does.
export async function paint(module, long, painted) {
  const workers = createWorkers(module);
  await workers.run(strips(long), hanger(painted));
  workers.stop();
}

// Finds the light of the room in e, whose init() has run, and paints the textures for boards `long`
// texels long. The page hears of
//   painted(tile, rows, first)   some rows of a texture: of the boards, or of the tile
//   lit(pass, last)              a pass. ptr(PTR_LIT) has its light, and with the first the sun's
//                                is at ptr(PTR_SUNLIT), and at ptr(PTR_CAST) around the star
export async function light(module, e, long, {painted, lit}) {
  const M = e.memory.buffer, n = e.points(), workers = createWorkers(module);
  const keep = (at) => (found, [, , from]) => new Uint8Array(M).set(new Uint8Array(found), e.ptr(at) + from);
  const parts = Array.from({length: PARTS}, (_, i) => [e.row(i * n / PARTS | 0), e.row((i + 1) * n / PARTS | 0)]);
  const SUNNY = 2 * LIGHT_FINE * LIGHT_FINE, STRIDE = 4 * LIGHT_FOUND;
  const suns = parts.map(([from, to]) => [[SUN, from, to], PTR_SUN, from * SUNNY, to * SUNNY]);
  const hang = hanger(painted);
  // The star takes longest of these, so it starts first.
  const star = [[CAST], PTR_CAST, 0, 16 * CAST_SIDE * CAST_SIDE];
  await workers.run([star, ...suns, ...strips(long)], (found, job) => (job[0][0] == PAINT ? hang : keep(job[1]))(found, job));
  e.dawn();
  workers.tell(PTR_SUN, M.slice(e.ptr(PTR_SUN), e.ptr(PTR_SUN) + n * SUNNY));
  for (let pass = 1; pass <= PASSES; pass++) {
    await workers.run(parts.map(([from, to]) => [[TRACE, pass, from, to], PTR_FOUND, from * STRIDE, to * STRIDE]), keep(PTR_FOUND));
    e.settle(pass);
    workers.tell(PTR_LIGHT, M.slice(e.ptr(PTR_LIGHT), e.ptr(PTR_LIGHT) + n * 12));
    lit(pass, pass == PASSES);
  }
  workers.stop();
}
