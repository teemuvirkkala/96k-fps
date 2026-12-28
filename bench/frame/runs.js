// What the phone test page switches off, and its arithmetic. No browser here:
// test/frame-bench.test.mjs runs this file in Node.
import {sections, unpackWith} from '../../tools/cm/read.js';
import {drive, place, sealIn, solve} from '../../tools/drive.mjs';

// Shader edits name the readable shaders the build makes (target/shaders.json).
// frame-bench.test.mjs fails when a shader changes and an edit no longer fits.
const LIT = ['room.frag', 'gun.frag'];
const NO_LAMPS = [LIT, /int w=0;w<\d+/, 'int w=0;w<0'], NO_SHADOWS = [LIT, 'f*=sh*.25;', ''];
// The finish and the filter without their code. Everywhere gives the program for
// the other surfaces the finish's code too, behind a test that no pixel passes,
// which the compiler cannot know: what the second program saves (#293).
const finish = (test) => [['room.frag'], 'if(METAL){vec2 px', `if(${test}){vec2 px`];
const NO_FINISH = finish('false'), FINISH_EVERYWHERE = finish('METAL||layer<0.'), NO_FILTER = [['room.frag'], 'if(bc>0.){', 'if(false){'];

// Code for other surfaces, back in the program for the metal finish.
const OTHERS_IN_METAL = ['bool side=!METAL&&', 'if(!METAL&&dot(', 'if(!METAL&&M==4.', 'if(!METAL&&M>=9.', 'if(!METAL&&fracture']
  .map((test) => [['room.frag'], test, test.replace('!METAL&&', '')]);

// The second place to stand, where the most lamps shine in one room. feet are
// gameplay metres, look radians to the right and down.
export const FORK = {name: 'Fork', feet: [0, 33.5, 0], look: [0, 0]};

// In front of the level's first lift, close enough to work it.
export const LIFT = {name: 'Lift', feet: [0, 10.8, 0], look: [0, 0]};

const NO_FXAA = [[['post.frag'], /c=fxaa\(.*?,size\);/, 'c=a.rgb;']];

// The places of ISLAND_RUNS: under the canopy, and on the beach with the mountain ahead.
export const ISLAND = {name: 'Island', feet: [120, 190, 0], look: [.5, 0], outside: true};
export const MOUNTAIN = {name: 'Mountain', feet: [-610, 244.5, -26.4], look: [2.68, -.3], outside: true};
const hidden = (parts, file = 'island.vert') => [[[file], /\}$/, `if(${parts})gl_Position=vec4(2,2,2,1);}`]];

// The places of CRAWLER_RUNS. In the doorway of its hall the crawler never notices the player
// and works on. enter: milliseconds to walk ahead before measuring. That brings the player inside, where it
// warns at once and charges 1.5 s later. Nobody can wait there: after five charges the level restarts.
// It looks further down, to keep the crawler in the picture when it hits.
export const DOORWAY = {name: 'Doorway', feet: [0, 39.3, 0], look: [.25, .1]};
export const FIGHT = {...DOORWAY, name: 'Fight', look: [.25, .4], enter: 400};

// Metal streaks and scratches that cannot show, left before their hashes: a streak
// faded to nothing, and a cell without a scratch. The picture stays the same. The
// game does not do this yet either: a minus is what it would save.
const NO_HIDDEN_MARKS = [
  [['room.frag'], 'vec2 px){p*=f;', 'vec2 px){if(px.y*f.y>=1.)return 0.;p*=f;'],
  [['room.frag'], 'float r=hash(i),a=', 'float r=hash(i);if(r<.35)return vec3(0);float a='],
];

// The streaks' noise read from the detail map, which the room has bound already, in place
// of four hashes with a sine each. Its heights are stretched to about 0 to 1. The scratches
// keep their hashes. The game does not do this: a minus is what it would save, and the metal
// would look a little different.
const TEXTURE_STREAKS = [[['room.frag'], /vec2 i=floor\(p\),s=smoothstep\(0\.,1\.,p-i\),e=vec2\(1,0\);float n=mix\(.*?,s\.y\);/,
  'float n=clamp(texture(D,p/256.).z*10.-4.5,0.,1.);']];

// skip: draw nothing with programs that hold this shader. offscreen: leave out
// only what they draw for a later pass, not onto the screen. hash: a switch of the
// game's own address. samples: multisampling. pixels: share of the pixels drawn.
// walk: hold the key that walks ahead. door: keep the door ahead on the move. light: the flashlight. mirror: the Reflections setting.
// at: where to stand, if not at the start of the level.
export const RUNS = [
  {name: 'Gun', skip: 'gun.vert'},
  {name: 'Depth-first drawing (#nodepth)', hash: '#nodepth'},
  {name: 'Only the level in sight (#whole)', hash: '#whole'},
  {name: 'Bloom, HDR, FXAA, contact shade (#ldr)', hash: '#ldr'},
  // The bright picture stays, with its format and its last pass. #ldr drops those too.
  {name: 'Bloom alone', skip: 'post.frag', offscreen: true, edits: [[['post.frag'], 'c+=.08*texture(B,U).rgb+', 'c+=']]},
  // Leaves the narrow glow of ADR-0012. The mips are still made.
  {name: 'Wide glow', edits: [[['post.frag'], 'i<24', 'i<4']]},
  {name: 'Gun contact shade', edits: [[['post.frag'], 'j<24', 'j<0']]},
  // Leaves FXAA alone to smooth the edges.
  {name: '4x multisampling', samples: 0},
  {name: 'FXAA', edits: NO_FXAA},
  {name: 'FXAA and 4x multisampling', samples: 0, edits: NO_FXAA},
  {name: '2 of the 4 samples', samples: 2},
  {name: 'Shadow lookups', edits: [NO_SHADOWS]},
  {name: 'All lamps', edits: [NO_LAMPS]},
  {name: 'Fine metal finish, cubic filter', edits: [NO_FINISH, NO_FILTER]},
  {name: 'Fine metal finish', edits: [NO_FINISH]},
  {name: 'Hidden metal streaks, scratches', edits: NO_HIDDEN_MARKS},
  {name: 'Sines in the metal streaks', edits: TEXTURE_STREAKS},
  {name: 'Separate program for the metal finish', edits: [FINISH_EVERYWHERE]},
  {name: 'Other surfaces\' code out of metal', edits: OTHERS_IN_METAL},
  {name: 'Separate programs for daylight', edits: [[LIT, /SKY(?=&&|\?)/g, 'true']]},
  {name: 'Cubic filter', edits: [NO_FILTER]},
  // Off, every value is worked out in 32 bits, as positions always are.
  {name: '16-bit lighting', edits: [[LIT, /mediump /g, 'highp ']]},
  {name: 'All room shading', edits: [[['room.frag'], 'void main(){', 'void main(){o=vec4(.02,.03,.03,1.-X);return;']]},
  {name: 'Lamp flicker uploads', uploads: false},
  {name: 'Buttons and crosshair', bare: true},
  // Off by default in the game, so a plus is what the setting costs.
  {name: 'Reflections added', mirror: true},
  {name: 'Flashlight added', light: true},
  {name: 'Half of the pixels', pixels: .5},
  {name: 'Shadow lookups', at: FORK, edits: [NO_SHADOWS]},
  {name: 'All lamps', at: FORK, edits: [NO_LAMPS]},
  {name: 'Only the level in sight (#whole)', at: FORK, hash: '#whole'},
];

// Not left out but added, so a plus is what they cost. Frames last whole refreshes,
// so the normal ones do not show how much time they have left. Twice the pixels does.
const COSTS = [{name: 'Walking added', walk: true}, {name: 'Twice the pixels', pixels: 2}];

// The crawler's hall, on a page of its own: bench/?crawler. Only moving parts have a K that moves them.
export const CRAWLER_RUNS = [DOORWAY, FIGHT].flatMap((at) => [
  {name: 'Crawler', at, edits: hidden('K[3]!=vec3(0)', 'room.vert')},
  {name: 'Half of the pixels', at, pixels: .5},
  {name: 'Twice the pixels', at, pixels: 2},
]);

// The first lift, on a page of its own: bench/?door. A plus is what its motion costs.
export const DOOR_RUNS = [{name: 'Door moving', at: LIFT, door: true}, {name: 'Door moving, half of the pixels', at: LIFT, door: true, pixels: .5}];

// The island outside, on a page of its own: bench/?island.
export const ISLAND_RUNS = [
  // Island parts moved out of the picture: their corners are still worked out.
  {name: 'All of the island', at: ISLAND, skip: 'island.vert'},
  {name: 'Plants close by', at: ISLAND, edits: hidden('PART==1')},
  {name: 'Trees far off', at: ISLAND, edits: hidden('PART==4')},
  {name: 'Ground', at: ISLAND, edits: hidden('PART==0')},
  {name: '4x multisampling', at: ISLAND, samples: 0},
  {name: 'Half of the pixels', at: ISLAND, pixels: .5},
  ...COSTS.map((run) => ({...run, at: ISLAND})),
  {name: 'All of the island', at: MOUNTAIN, skip: 'island.vert'},
  {name: 'Trees far off', at: MOUNTAIN, edits: hidden('PART==4')},
  {name: 'Half of the pixels', at: MOUNTAIN, pixels: .5},
  ...COSTS.map((run) => ({...run, at: MOUNTAIN})),
];

// One list per place, in the order the places come in.
const byPlace = (runs) => [...Map.groupBy(runs, (run) => run.at?.name).values()];

// The test order, one place after another: the untouched game first, last and
// after every fourth run, so that a phone that warms up does not look like a
// slow or a fast run.
export const schedule = (runs) => byPlace(runs).flatMap((here) => {
  const normal = {name: 'Normal', ...here[0].at && {at: here[0].at}};
  return [normal, ...here.flatMap((run, i) => i % 4 == 3 || i == here.length - 1 ? [run, normal] : [run])];
});

// Puts the player at a place, before the first frame. raw holds a new game's exports by their readable names. All of it
// happens before the page's own clock starts at 0, so that no frame waits for it.
// An outside place lies past the airlock, whose door opens once the page has the island.
export function stand(raw, {feet, look, outside}) {
  const e = drive(raw, -200000);
  if (outside) {
    sealIn(e);
    solve(e);
  }
  place(e, feet);
  e.step(.05, 0, 0, 0, ...look);
  for (let i = 0; i < 60; i++) e.step(.05, 0, 0, 0);
}

// A page's text of a shader as the build made it, and `set`, which makes the
// same choices in another version of it: the page turns these at run time. `names` tells
// apart the programs made of one text: 'PART 4' draws the picture, and 'PART 4 prepared' something that it needs.
// The longest numbers come first, as 'PART 12' has 'PART 1' in it.
const SWITCHES = [['CUBIC 1', 'CUBIC 0'], ['METAL true', 'METAL false'], ['SKY false', 'SKY true'], ['REFLECT false', 'REFLECT true'], ...[12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((part) => ['PART 0', 'PART ' + part]),
  ...[1, 2, 3, 4, 5].map((pass) => ['PASS 0', 'PASS ' + pass])];
export function switches(text) {
  const off = SWITCHES.filter(([, to]) => text.includes('#define ' + to));
  return {
    built: off.reduce((t, [from, to]) => t.replace(to, from), text),
    set: (other) => off.reduce((t, [from, to]) => t.replace(from, to), other),
    names: (/#define PART \d+/.exec(text) ?? []).map((part) => part.slice(8) + (/#define PASS [1-9]/.test(text) ? ' prepared' : '')),
  };
}

export function editShaders(shaders, edits) {
  const out = {...shaders};
  for (const [files, from, to] of edits) for (const file of files) {
    const next = out[file].replace(from, to);
    if (next == out[file]) throw Error(`${file} has no ${from}`);
    out[file] = next;
  }
  return out;
}

// Splits the published page into its HTML before the boot script and its payload.
export async function unpackPage(buffer) {
  const text = new TextDecoder('latin1').decode(buffer.slice(0, 4096));
  const {stub, data} = sections(text), script = text.indexOf('<script>');
  if (script < 0) throw Error('Unknown page format');
  const stream = new Blob([buffer.slice(-stub, -data)]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const page = unpackWith(await new Response(stream).text(), new Uint8Array(buffer.slice(-data)));
  return {head: text.slice(0, script), ...page, size: buffer.byteLength};
}

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];

// frames: {at, js, upload} in milliseconds, one per animation frame. A long
// frame takes over 1.6 times the median. Frames last whole refreshes of the
// display, so at 1.5 a median of two or four would put the limit on a refresh,
// where rounding decides. blamed counts those that a texture upload started, in
// the frame before the gap or the one before that.
export function summarise(frames) {
  const gaps = frames.slice(1).map((f, i) => f.at - frames[i].at), typical = median(gaps), long = [];
  gaps.forEach((ms, i) => ms > 1.6 * typical && long.push({at: frames[i + 1].at, blamed: frames[i].upload || !!frames[i - 1]?.upload}));
  const between = long.slice(1).map((l, i) => l.at - long[i].at);
  return {
    ms: mean(gaps), median: typical, worst: Math.max(...gaps), frames: gaps.length,
    js: mean(frames.map((f) => f.js)), longestJs: Math.max(...frames.map((f) => f.js)), time: frames.at(-1).at - frames[0].at,
    long: long.length, blamed: long.filter((l) => l.blamed).length, every: between.length ? median(between) : 0,
    uploads: frames.filter((f) => f.upload).length,
  };
}

// results: summaries or {error} from one place, in the order of schedule(). Each
// run is compared with the normal ones before and after it. A change within the spread
// of the normal runs, or under half a millisecond, says nothing.
export function compare(results) {
  const normal = results.filter((r) => r.name == 'Normal' && !r.error), ms = normal.map((r) => r.ms);
  if (!normal.length) return {normal, noise: 0, rows: results.filter((r) => r.name != 'Normal').map((r) => ({...r, error: r.error ?? 'Nothing to compare with'}))};
  const noise = Math.max(.5, Math.max(...ms) - Math.min(...ms));
  const rows = results.flatMap((r, i) => {
    if (r.name == 'Normal') return [];
    if (r.error) return [r];
    const near = [results.slice(0, i).findLast((x) => normal.includes(x)), results.slice(i).find((x) => normal.includes(x))].filter(Boolean);
    const change = r.ms - mean(near.map((x) => x.ms));
    return [{...r, change, clear: Math.abs(change) > noise}];
  });
  return {normal, noise, rows};
}

// The report, as text to copy: two heading lines, the rows and the long frames.
export const COLUMNS = ['Switched off', 'ms per frame', 'change', 'long frames', 'worst ms', 'longest JS ms'];

export function report(results, about) {
  const f = (x) => x.toFixed(1), head = [about], table = [], clear = [];
  for (const here of byPlace(results)) {
    const {normal, rows} = compare(here), at = here[0].at?.name, name = (text) => at ? `${at}: ${text[0].toLowerCase()}${text.slice(1)}` : text;
    if (normal.length) {
      const ms = normal.map((r) => r.ms), sum = (k) => normal.reduce((n, r) => n + r[k], 0), most = (k) => f(Math.max(...normal.map((r) => r[k])));
      const average = name(`Normal ${f(mean(ms))} ms (${ms.map(f).join(', ')})`), long = `ong frames: ${sum('long')} of ${sum('frames')} in ${f(sum('time') / 1000)} s, worst ${most('worst')} ms`;
      if (at) head.push(`${average}; l${long}`);
      else head.push(`${average}, JS and Wasm ${f(mean(normal.map((r) => r.js)))} ms, longest ${most('longestJs')} ms`,
          `L${long}, about ${f(median(normal.map((r) => r.every)) / 1000)} s apart; ${sum('blamed')} right after one of ${sum('uploads')} lamp flickers`);
    }
    for (const r of rows) {
      clear.push(!!r.clear);
      table.push(r.error ? [name(r.name), 'failed', r.error] :
        [name(r.name), f(r.ms), `${r.change > 0 ? '+' : ''}${f(r.change)}${r.clear ? '' : ' (noise)'}`, `${r.long} of ${r.frames}`, f(r.worst), f(r.longestJs)]);
    }
  }
  return {head, table, clear, text: [...head, COLUMNS.join(' | '), ...table.map((r) => r.join(' | '))].join('\n')};
}
