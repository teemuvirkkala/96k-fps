// What a change costs in the page (#343), in a clone of its own: the same as the real
// build says, and the clone stays as it is.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {ask, clone, state} from './clone.mjs';
import {applyChanges} from '../tools/changes.mjs';
import {costText} from '../tools/measure-cost.mjs';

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

test('a change costs what two real builds say, and the clone stays as it is', async t => {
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
    await promisify(execFile)('node', ['tools/build.mjs'], {cwd: dir, env: {...process.env, CORE: ''}});
    return readFileSync(join(dir, 'dist/index.html')).length;
  };
  // All at once: each waits for the copy that they share.
  const [palm, both, same, unknown, refused, size] = await Promise.all([
    measure({changes: PALM}), measure({changes: BOTH}), measure({changes: [{op: 'replace', path: '/plants/plants/plants/0/id', value: 'emergent'}]}),
    measure({changes: [{op: 'remove', path: '/plants/palms/0'}]}), measure({changes: [{op: 'replace', path: '/weapons/launcher/damage', value: 0}]}),
    real('palm', PALM)]);
  assert.deepEqual(state(cwd), before);
  const line = (after, rest) => `page: ${page.toLocaleString('en-US')} → ${after.toLocaleString('en-US')} bytes (${after > page ? '+' : ''}${after - page}), ${rest}`;
  const first = ({text}) => text.split('\n')[0], budget = limit.toLocaleString('en-US');
  assert.ok(size > limit, `${page}, ${size}`);
  assert.equal(first(palm), line(size, `${size - limit} over the budget of ${budget}: it does not build`));
  assert.match(first(both), new RegExp(`^page: ${page.toLocaleString('en-US')} → [\\d,]+ bytes \\([+-]\\d+\\), \\d+ left of ${budget}$`));
  assert.deepEqual(same.text.split('\n').slice(0, 2), [line(page, `20 left of ${budget}`), 'It is byte for byte the same page.']);

  // The page of the build before is not the answer for a refused recipe.
  assert.ok(refused.error && unknown.error);
  assert.match(refused.text, /^the change does not build:\n.*Invalid weapon field launcher\.damage/);
  assert.doesNotMatch(refused.text, /bytes/);
  assert.match(unknown.text, /^changes\[0\]\.path: "\/plants\/palms\/0" does not exist: the document must be one of enemies\/crawler, /);
});
