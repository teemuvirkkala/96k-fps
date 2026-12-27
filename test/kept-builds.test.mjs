// The tools that build the page in a copy they keep (#343), in a clone of its own: what a
// change costs is what the real build says, a walk is what the page does, and the clone
// stays as it is.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {ask, clone, state} from './clone.mjs';
import {applyChanges} from '../tools/changes.mjs';
import {costText} from '../tools/measure-cost.mjs';
import {checkPlace} from '../tools/view-level.mjs';

// The second small palm of #343, made from the huasai.
const ACAI = {id: 'acai', layer: 'understory', height: 15, range: [.45, 1], crown: .4, trunk: .085, roots: [.6, .32, 14], shaft: 1.5,
  limbs: 12, from: .985, length: 4.1, thick: .021, low: -.35, high: 1.35, load: .62, leaf: .68, hang: 1.35};
const PALM = [{op: 'add', path: '/plants/plants/plants/3', value: ACAI}];
const BOTH = [{op: 'replace', path: '/weapons/longrail/zoom', value: 5}, {op: 'replace', path: '/sounds/cues/cues/0/gain', value: .31}];

test('the reply gives both sizes, the difference and what is left', () => {
  const line = cost => costText(cost).split('\n')[0];
  assert.equal(line({before: 95065, after: 95113, left: 3191}), 'page: 95,065 → 95,113 bytes (+48), 3,191 left of 98,304');
  assert.equal(line({before: 95065, after: 94065, left: 4239}), 'page: 95,065 → 94,065 bytes (-1,000), 4,239 left of 98,304');
  assert.equal(line({before: 98300, after: 98305, left: -1}), 'page: 98,300 → 98,305 bytes (+5), 1 over the budget of 98,304: it does not build');
});

test('a place names its mistake', () => {
  for (const [place, message] of [
    ['terminal/cargo', 'must be an object with room or at'],
    [{}, 'needs room or at'],
    [{turn: 1}, 'needs room or at'],
    [{room: 'terminal/cargo', view: 1}, /^view: unknown/],
    [{at: [0, 0]}, '.at: must be [x, y, z] in map centimetres'],
    [{room: 'terminal/cargo', turn: 4}, '.turn: must be 0 to 3'],
    [{at: [0, 0, 0], turn: 1, heading: 90}, '.turn: not together with heading'],
    [{room: 'terminal/cargo', heading: 90}, '.heading: needs at: across a room, use turn'],
    [{at: [0, 0, 0], pitch: 90}, '.pitch: must be -85 to 85 degrees'],
  ]) assert.throws(() => checkPlace(place, 'from'), ({message: found}) => typeof message === 'string' ? found === `from${message[0] === '.' ? '' : ': '}${message}` : message.test(found.replace(/^from\./, '')), JSON.stringify(place));
  for (const place of [{room: 'terminal/cargo'}, {room: 'terminal/cargo', turn: 3, pitch: -10}, {at: [0, 1330, 0], heading: 400}]) checkPlace(place, 'from');
});

test('a change costs what two real builds say, and a walk repeats', async t => {
  const page = readFileSync('dist/index.html').length, cwd = clone(t, 'cost');
  // The palm takes the page over this limit, and the other change does not.
  const file = join(cwd, 'tools/budget.mjs'), source = readFileSync(file, 'utf8'), limit = page + 20;
  assert.ok(source.includes('BUDGET = 96 * 1024;'));
  writeFileSync(file, source.replace('BUDGET = 96 * 1024;', `BUDGET = ${limit};`));
  mkdirSync(join(cwd, 'dist'));
  writeFileSync(join(cwd, 'dist/index.html'), 'as it was');
  const before = state(cwd), measure = ask(cwd, 'measure_cost');

  // The real build of another clone with the same changes in its files.
  const real = async (name, changes) => {
    const dir = clone(t, name), read = id => JSON.parse(readFileSync(join(dir, 'assets', id + '.json')));
    const known = changes.map(({path}) => path.split('/').slice(1, 3).join('/'));
    for (const [id, document] of Object.entries(applyChanges(changes, {known, read}))) writeFileSync(join(dir, 'assets', id + '.json'), JSON.stringify(document));
    await promisify(execFile)('node', ['tools/build.mjs'], {cwd: dir, env: {...process.env, CORE: '', MINIMAL: '', WALKABLE: '', INTERIOR: ''}});
    return readFileSync(join(dir, 'dist/index.html')).length;
  };
  // All at once: each waits for the copy that they share.
  const HALL = {room: 'terminal/cargo', at: [250, -250, 0]};
  const [palm, both, same, unknown, refused, gone, size] = await Promise.all([
    measure({changes: PALM}), measure({changes: BOTH}), measure({changes: [{op: 'replace', path: '/plants/plants/plants/0/id', value: 'emergent'}]}),
    measure({changes: [{op: 'remove', path: '/plants/palms/0'}]}), measure({changes: [{op: 'replace', path: '/weapons/launcher/damage', value: 0}]}),
    measure({changes: [{op: 'remove', path: '/weapons/launcher'}]}),
    real('palm', PALM)]);
  assert.deepEqual(state(cwd), before);
  const line = (after, rest) => `page: ${page.toLocaleString('en-US')} → ${after.toLocaleString('en-US')} bytes (${after > page ? '+' : ''}${after - page}), ${rest}`;
  const first = ({text}) => text.split('\n')[0], budget = limit.toLocaleString('en-US');
  assert.ok(size > limit, `${page}, ${size}`);
  assert.equal(first(palm), line(size, `${size - limit} over the budget of ${budget}: it does not build`));
  assert.match(first(both), new RegExp(`^page: ${page.toLocaleString('en-US')} → [\\d,]+ bytes \\((0|[+-]\\d+)\\), \\d+ left of ${budget}$`));
  assert.deepEqual(same.text.split('\n').slice(0, 2), [line(page, `20 left of ${budget}`), 'It is byte for byte the same page.']);

  // The page of the build before is not the answer for a refused recipe.
  assert.ok(refused.error && unknown.error);
  assert.match(refused.text, /^the change does not build:\n.*Invalid weapon field launcher\.damage/);
  assert.doesNotMatch(refused.text, /bytes/);
  assert.match(gone.text, /^the change does not build:\n.*launcher\.json/, 'a whole recipe can go');
  assert.match(unknown.text, /^changes\[0\]\.path: "\/plants\/palms\/0" does not exist: the document must be one of enemies\/crawler, /);

  // The working tree is built by now, so walks take a second.
  const walk = ask(cwd, 'walk_level'), report = async args => {
    const {text, error} = await walk(args);
    assert.equal(error, false, text);
    assert.ok(Buffer.byteLength(text) <= 10_000, `${Buffer.byteLength(text)} bytes`);
    return text.split('\n');
  };
  const still = {from: HALL, actions: [{wait: 5000}], watch: ['suit', 'enemies']};
  const [crawler, again, wall, shot, door, long, frame, lost, solid, way] = await Promise.all([report(still), report(still),
    report({from: {room: 'terminal/cargo', at: [0, 200, 0], turn: 1}, actions: [{walk: 5000}], watch: ['rooms']}),
    report({actions: [{aim: [-300, 400, 438]}, {shoot: 0}, {wait: 500}, {shoot: 3000, power: true}, {wait: 300}], watch: ['shots', 'lamps']}),
    report({actions: [{walk: 5000}, {open: true}, {wait: 2000}, {walk: 1500}], watch: ['rooms', 'doors']}),
    report({from: HALL, actions: Array.from({length: 200}, () => ({shoot: 2000}))}),
    report({from: {room: 'terminal/cargo', turn: 1}, actions: []}), walk({from: {room: 'cargo'}, actions: []}), walk({from: {at: [-320, 4490, 0]}, actions: []}), walk({actions: [{walk: 1000}, {walk: 1000, way: 'up'}]})]);
  assert.deepEqual(state(cwd), before);

  // The first table of #273, counted from when it notices the player. Times are whole ticks, rounded down.
  assert.deepEqual(crawler, again);
  assert.deepEqual(crawler.slice(0, 6), ['0 ms  starts at (250, 4300, 0) in terminal/cargo', '8 ms  crawler warns', '508 ms  crawler warns', '1008 ms  crawler warns',
    `${8 + 1500} ms  crawler charges`, `${8 + 2208} ms  shield broken, health 100`]);
  // The hall reaches from -500 to 500, and the player stops short of its wall.
  assert.match(wall.at(-1), /^5000 ms {2}ends at \(-4[5-9]\d, 4750, 0\) in terminal\/cargo, heading 270°, pitch 0°, health \d+, /);
  const lines = lines => lines.map(line => line.replace(/^\d+ ms {2}/, '')).join('\n');
  assert.match(lines(shot), /fires, 29 shots left\n(.*\n)*lamp 0 breaks\n(.*\n)*charges\n(.*\n)*fires High Power, \d+ shots left\n/);
  assert.match(lines(door), /a door in reach can be opened\n(.*\n)*the lift rises\n(.*\n)*enters start\/service-bay at \(0, 12\d\d, 0\)\n/);
  assert.match(long.find(line => line.includes('left out')), /^\(\d+ lines left out: /);
  assert.match(long.at(-1), /^400000 ms {2}ends at /);
  // The frame of a sealed door fills the middle of that side.
  assert.match(frame[0], /^0 ms {2}starts at \((4\d\d|3\d\d), 4550, 0\) in terminal\/cargo$/);
  assert.equal(solid.text, 'from.at: something solid is at (-320, 4490, 0)');
  assert.match(lost.text, /^from\.room: unknown "cargo", must be one of start\/corridor, /);
  assert.equal(way.text, 'actions[1]: way is "up", must be one of right, left, forward, back');
});
