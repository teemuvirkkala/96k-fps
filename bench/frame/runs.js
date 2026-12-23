// What the phone test page switches off, and its arithmetic. No browser here:
// test/frame-bench.test.mjs runs this file in Node.

// Shader edits name the readable shaders the build makes (target/shaders.json).
// frame-bench.test.mjs fails when a shader changes and an edit no longer fits.
const LIT = ['room.frag', 'gun.frag'];
const LAMPS = /for\(int i=0;i<\d+;i\+\+\)(?=\{vec3 l=L\[i\])/;
// The finish and the filter without their code. Everywhere gives the program for
// the other surfaces the finish's code too, behind a test that no pixel passes,
// which the compiler cannot know: what the second program saves (#293).
const finish = (test) => [['room.frag'], 'if(METAL){vec2 px', `if(${test}){vec2 px`];
const NO_FINISH = finish('false'), FINISH_EVERYWHERE = finish('METAL||layer<0.'), NO_FILTER = [['room.frag'], 'if(bc>0.){', 'if(false){'];

// Code for other surfaces, back in the program for the metal finish.
const OTHERS_IN_METAL = ['bool side=!METAL&&', 'if(!METAL&&dot(', 'if(!METAL&&M==4.', 'if(!METAL&&M>=9.', 'if(!METAL&&fracture']
  .map((test) => [['room.frag'], test, test.replace('!METAL&&', '')]);

// Cheaper shadows. The game does none of this yet: a minus is what it would save.
const SHADOW = 'for(int j=0;j<4;j++)sh+=texture(S,vec4(-l.xz/q/8.+.5+(vec2(j&1,j/2)-.5)*.003,i,1.-.1/q));';
const TWO_READS = SHADOW.replace('j<4', 'j<2').replace('sh+=', 'sh+=2.*').replace('vec2(j&1,j/2)', 'vec2(j)');
const ONE_READ = SHADOW.replace('j<4', 'j<1').replace('sh+=', 'sh+=4.*').replace('+(vec2(j&1,j/2)-.5)*.003', '');

// Metal streaks and scratches that cannot show, left before their hashes: a streak
// faded to nothing, and a cell without a scratch. The picture stays the same. The
// game does not do this yet either: a minus is what it would save.
const NO_HIDDEN_MARKS = [
  [['room.frag'], 'vec2 px){p*=f;', 'vec2 px){if(px.y*f.y>=1.)return 0.;p*=f;'],
  [['room.frag'], 'float r=hash(i),a=', 'float r=hash(i);if(r<.35)return vec3(0);float a='],
];

// skip: draw nothing with programs that hold this shader. hash: a switch of the
// game's own address. samples: multisampling. pixels: share of the pixels drawn.
export const RUNS = [
  {name: 'Gun', skip: 'gun.vert'},
  {name: 'Depth-first drawing (#nodepth)', hash: '#nodepth'},
  {name: 'Bloom, HDR and gun contact shade (#ldr)', hash: '#ldr'},
  {name: 'Gun contact shade', edits: [[['post.frag'], 'j<24', 'j<0']]},
  {name: '4x multisampling', samples: 0},
  {name: 'Shadow lookups', edits: [[LIT, 'f*=sh*.25;', '']]},
  {name: 'Highlight of lamps in full shadow', edits: [[LIT, 'f*=sh*.25;', 'if(sh<=0.)continue;f*=sh*.25;']]},
  {name: '2 of the 4 shadow reads', edits: [[LIT, SHADOW, TWO_READS]]},
  {name: '3 of the 4 shadow reads', edits: [[LIT, SHADOW, ONE_READ]]},
  {name: 'Lamps 5 and 6, behind the door', edits: [[LIT, LAMPS, 'for(int i=0;i<4;i++)']]},
  {name: 'All lamps', edits: [[LIT, LAMPS, 'for(int i=0;i<0;i++)']]},
  {name: 'Fine metal finish, cubic filter', edits: [NO_FINISH, NO_FILTER]},
  {name: 'Fine metal finish', edits: [NO_FINISH]},
  {name: 'Hidden metal streaks, scratches', edits: NO_HIDDEN_MARKS},
  {name: 'Separate program for the metal finish', edits: [FINISH_EVERYWHERE]},
  {name: 'Other surfaces\' code out of metal', edits: OTHERS_IN_METAL},
  {name: 'Cubic filter', edits: [NO_FILTER]},
  {name: 'Flashlight skipped while off', edits: [[['room.frag'], '&&Y!=vec3(0)', '']]},
  // Off, every value is worked out in 32 bits, as positions always are.
  {name: '16-bit lighting', edits: [[LIT, /mediump /g, 'highp ']]},
  {name: 'All room shading', edits: [[['room.frag'], 'void main(){', 'void main(){o=vec4(.02,.03,.03,1.-X);return;']]},
  {name: 'Lamp flicker uploads', uploads: false},
  {name: 'Buttons and crosshair', bare: true},
  {name: 'Half of the pixels', pixels: .5},
];

// The test order: the untouched game first, last and after every fourth run, so
// that a phone that warms up does not look like a slow or a fast run.
export function schedule(runs) {
  const out = [{name: 'Normal'}];
  runs.forEach((run, i) => {
    out.push(run);
    if (i % 4 == 3 || i == runs.length - 1) out.push({name: 'Normal'});
  });
  return out;
}

// The game's text of a shader as the build made it, and `set`, which makes the
// same choices in another version of it: the page turns these two at run time.
const SWITCHES = [['CUBIC 1', 'CUBIC 0'], ['METAL true', 'METAL false']];
export function switches(text) {
  const off = SWITCHES.filter(([, to]) => text.includes('#define ' + to));
  return {
    built: off.reduce((t, [from, to]) => t.replace(to, from), text),
    set: (other) => off.reduce((t, [from, to]) => t.replace(from, to), other),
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
  const size = /slice\(-(\d+)\)/.exec(text)?.[1], script = text.indexOf('<script>');
  if (!size || script < 0) throw Error('Unknown page format');
  const stream = new Blob([buffer.slice(-size)]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const b = new Uint8Array(await new Response(stream).arrayBuffer()), n = b[0] | b[1] << 8 | b[2] << 16;
  return {head: text.slice(0, script), js: new TextDecoder().decode(b.subarray(3, 3 + n)), wasm: b.slice(3 + n), size: buffer.byteLength};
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

// results: summaries or {error}, in the order of schedule(). Each run is
// compared with the normal ones before and after it. A change within the spread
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
  const {normal, noise, rows} = compare(results), f = (x) => x.toFixed(1);
  const head = [about];
  if (normal.length) {
    const ms = normal.map((r) => r.ms), sum = (k) => normal.reduce((n, r) => n + r[k], 0), most = (k) => f(Math.max(...normal.map((r) => r[k])));
    head.push(`Normal ${f(mean(ms))} ms (${ms.map(f).join(', ')}), JS and Wasm ${f(mean(normal.map((r) => r.js)))} ms, longest ${most('longestJs')} ms`);
    head.push(`Long frames: ${sum('long')} of ${sum('frames')} in ${f(sum('time') / 1000)} s, worst ${most('worst')} ms, ` +
      `about ${f(median(normal.map((r) => r.every)) / 1000)} s apart; ${sum('blamed')} right after one of ${sum('uploads')} lamp flickers`);
  }
  const table = rows.map((r) => r.error ? [r.name, 'failed', r.error] :
    [r.name, f(r.ms), `${r.change > 0 ? '+' : ''}${f(r.change)}${r.clear ? '' : ' (noise)'}`, `${r.long} of ${r.frames}`, f(r.worst), f(r.longestJs)]);
  return {head, table, clear: rows.map((r) => !!r.clear), noise, text: [...head, COLUMNS.join(' | '), ...table.map((r) => r.join(' | '))].join('\n')};
}
