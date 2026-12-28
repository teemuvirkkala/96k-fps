// What the interior's phone test page switches off (interior.js). No browser here: test/interior-bench.test.mjs runs
// this file in Node. runs.js has the arithmetic, which both test pages share.

const FILE = 'outside.frag', part = (n) => `${FILE} PART ${n}`;
export const [SKY, SEA, GROUND, PIER, ROCKS, RIPPLES, GRASS] = Array.from({length: 7}, (_, n) => part(n)), DRIFTWOOD = part(9), FOAM = part(5) + ' prepared';
// A colour in place of what the shader works out. The triangles stay, and hide what they hid.
const flat = (call) => [[[FILE], call, 'vec3(.1)']];

// Where to stand: right behind the window, and where the page starts. steps: the stick to the right and ahead and for how many
// seconds. look and then turn: radians to the right and down, before and after those steps.
export const WINDOW = {name: 'Window', look: [-.34, 0], steps: [[0, 1, 3], [1, 0, .55]], turn: [.08, .1]};
export const ROOM = {name: 'Room', look: [0, 0], steps: [], turn: [0, 0]};

// As in runs.js. skip: one name or more of a shader, here with the part of the outside that it draws. corners: skip only draws
// of so many vertices. whole: draw the outside also where it is not in view. late: draw the sea after the ground.
// plain: the Reflections setting off.
export const INTERIOR_RUNS = [
  {name: 'All of the outside', skip: [SKY, SEA, GROUND, PIER, ROCKS, GRASS, DRIFTWOOD]},
  {name: 'Rocks', skip: ROCKS},
  {name: 'Rocks\' shading', edits: flat('stone(v,far)')},
  {name: 'Sea\'s shading', edits: flat('sea(v,far)')},
  {name: 'Ground\'s shading', edits: flat('land(v,far)')},
  {name: 'Sky\'s shading', edits: [[['outside.frag'], 'heavens(d,0.)', 'vec4(.1)']]},
  {name: 'Grass', skip: GRASS},
  {name: 'Ripples\' update', skip: RIPPLES},
  {name: 'Foam\'s update', skip: FOAM},
  {name: 'Shadow lookups outside', edits: [[[FILE], 'float past(sampler2DShadow shade,vec3 z,float soft){', 'float past(sampler2DShadow shade,vec3 z,float soft){return 1.;']]},
  {name: 'Open sky lookups', edits: [[[FILE], 'float airy(vec3 p,vec3 n){', 'float airy(vec3 p,vec3 n){return .8;']]},
  {name: 'Panes of glass', skip: 'interior.frag', corners: 12},
  {name: 'Reflections', plain: true},
  {name: 'Glow and depth of field', skip: 'lens.frag', offscreen: true},
  {name: 'Depth of field', edits: [[['lens.frag'], 'if(glow.a>.04)', 'if(glow.a>2.)']]},
  {name: '4x multisampling', samples: 0},
  {name: '2 of the 4 samples', samples: 2},
  {name: 'Half of the pixels', pixels: .5},
  // What the page saves already, so a plus is how much.
  {name: 'Leaving out what is not in view', whole: true},
  {name: 'Drawing the sea before the ground', late: true},
].map((run) => ({...run, at: WINDOW})).concat([
  {name: 'All of the outside', skip: [SKY, SEA, GROUND, PIER, ROCKS, GRASS, DRIFTWOOD]},
  {name: 'Leaving out what is not in view', whole: true},
  {name: 'Reflections', plain: true},
  {name: 'Glass star', edits: [[['interior.frag'], 'c=star(v);', 'c=vec3(.1);']]},
  {name: '4x multisampling', samples: 0},
  {name: 'Half of the pixels', pixels: .5},
].map((run) => ({...run, at: ROOM})));

// Splits the published page into its HTML before the boot script, its script and its Wasm (tools/deflate-page.mjs).
export async function unpackInterior(buffer) {
  const text = new TextDecoder('latin1').decode(buffer.slice(0, 4096)), mark = '<plaintext style=display:none>';
  const script = text.indexOf('<script>'), from = text.indexOf(mark);
  if (script < 0 || from < 0) throw Error('Unknown page format');
  const stream = new Blob([buffer.slice(from + mark.length)]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer()), length = raw[0] | raw[1] << 8 | raw[2] << 16;
  return {head: text.slice(0, script), js: new TextDecoder().decode(raw.subarray(3, 3 + length)), wasm: raw.slice(3 + length)};
}

// Puts the player at a place, before the page's own clock starts at 0. e: the module's exports by their readable names.
export function standInside(e, {look, steps, turn}) {
  let now = -100000;
  const pass = (seconds) => { for (let i = 0; i < seconds * 60; i++) e.frame(now += 1000 / 60, 2); };
  e.look(...look, now);
  for (const [right, ahead, seconds] of steps) {
    e.walk(0, right, ahead, now);
    pass(seconds);
  }
  e.walk(0, 0, 0, now);
  e.look(...turn, now);
  // Until a curtain that the player brushed past hangs still.
  pass(3);
}

// Stands in for the page's workers (src/applications/interior/rays.js). The first run finds the light with real workers, and the others
// get the same answers at once: the light does not change how long a frame takes, but finding it does. After `passes`
// passes nobody answers, so that nothing but the page runs. Real: the browser's Worker.
export function rememberLight(Real, passes) {
  const known = new Map();
  return () => {
    // The light that is added up has no pass in its job, so the last one that was traced tells.
    let pass = 0;
    const made = [];
    class Remembering {
      constructor(url) { this.url = url; made.push(this); }
      postMessage(data, transfer) {
        if (!Array.isArray(data)) return void (this.module = data);
        // [what is new, the job, what to send back]. Job 2 traces some of a pass, and 3 adds it up.
        const [, job] = data, [kind, first] = job;
        if (kind == 2) pass = first;
        if (pass > passes) return;
        const key = kind == 3 ? 'pass ' + pass : job + '', copy = (found) => found.map((bytes) => bytes.slice(0));
        if (known.has(key)) return void setTimeout(() => this.onmessage?.({data: copy(known.get(key))}));
        if (!this.real) {
          this.real = new Real(this.url);
          this.real.postMessage(this.module);
          this.real.onerror = (ev) => this.onerror?.(ev);
        }
        this.real.onmessage = ({data: found}) => {
          known.set(key, copy(found));
          this.onmessage?.({data: found});
        };
        this.real.postMessage(data, transfer);
      }
      terminate() { this.real?.terminate(); }
    }
    return {Worker: Remembering, stop() {
      for (const worker of made) worker.terminate();
      // The next run could not go on from half of it.
      if (!known.has('pass ' + passes)) known.clear();
    }};
  };
}
