// The real picture of the level next to another revision (#343), in a clone of its own.
// Needs Playwright, which CI has in one job.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {ask, clone, gitIn, state} from './clone.mjs';

test('a lamp of another colour changes the picture of its room alone', async t => {
  const cwd = clone(t, 'view'), view = ask(cwd, 'view_level'), git = gitIn(cwd);
  assert.equal((await view({places: [{room: 'terminal/node', turn: 5}]})).text, 'places[0].turn: must be 0 to 3');
  assert.equal((await view({places: []})).text, 'places: must have 1 to 4 values');
  try {
    createRequire(import.meta.url)('playwright');
  } catch {
    assert.equal((await view({places: [{room: 'terminal/node'}]})).text, 'view_level draws in a browser and Playwright is not installed, see docs/development.md');
    return t.skip('Playwright is not installed');
  }
  // The lamps of the maintenance rooms, which reach nothing of the start.
  const file = join(cwd, 'assets/maps/themes/echo-service.json'), theme = JSON.parse(readFileSync(file));
  writeFileSync(file, JSON.stringify({...theme, accent: [150, 84, 8]}));
  let before = state(cwd);
  // The second is where `npm run test:view` stands. Two at once wait for each other's builds.
  const args = {places: [{room: 'terminal/node'}, {at: [0, 1330, 0], pitch: -18.9}], revision: 'main'};
  const [first, second] = await Promise.all([view(args), view(args)]), main = git('rev-parse', '--short', 'main');
  assert.equal(first.error, false, first.text);
  assert.deepEqual(state(cwd), before);
  assert.equal(first.text, second.text);
  assert.ok(first.pictures.every((picture, i) => picture.equals(second.pictures[i])), 'the same pictures');
  const [node, bay] = first.text.split(/^(?=place 2: )/m);
  assert.match(node, new RegExp(`^place 1: terminal/node, feet at \\(-1800, 4300, 400\\), heading 0°, pitch 0°\nlamps: [^]*\n[\\d,]+ of 921,600 pixels differ from ${main}, by \\d+ of 255 at most, in x `));
  assert.match(bay, new RegExp(`^place 2: start/service-bay, .*\nlamps: 0, 1, 4, 5, 6, 25\n[^]*\n0 pixels differ from ${main}$`));
  // The node now and before with their difference, and the bay once.
  assert.equal(first.pictures.length, 4);
  const [now, old, apart] = first.pictures;
  assert.ok(!now.equals(old));
  for (const picture of first.pictures) assert.deepEqual([picture.readUInt32BE(16), picture.readUInt32BE(20)], [1280, 720]);
  // Mostly black: the difference packs much smaller than the pictures.
  assert.ok(apart.length < now.length);

  // A revision against itself. Both sides are drawn all the same.
  git('commit', '-qam', 'lamps');
  before = state(cwd);
  const itself = await view({...args, places: args.places.slice(0, 1), revision: 'HEAD', count: true});
  assert.match(itself.text, /\n0 pixels differ from \w+\nplace 1, how often the room is shaded\nplace 1, how often the gun is shaded$/);
  assert.match(itself.text, /^1\.0\d shadings per pixel of the screen for the room, \d\.\d\d for the pixels of the gun$/m);
  assert.deepEqual(itself.pictures.length, 3);
  assert.deepEqual(state(cwd), before);

  // Every pose of the guns, with a change to one of them. Longrail alone has a scope.
  const recipe = join(cwd, 'assets/weapons/longrail.json'), longrail = JSON.parse(readFileSync(recipe));
  writeFileSync(recipe, JSON.stringify({...longrail, equip: 2 * longrail.equip, additions: longrail.additions.slice(1)}));
  before = state(cwd);
  const pose = (weapon, pose, more) => view({places: args.places.slice(0, 1), weapon, pose, ...more});
  // Two at a time. Each opens a browser that draws without a GPU, and all six at once kept
  // CI's machine so busy that a page now and then took over a minute to start.
  const [rest, inspect] = await Promise.all([pose('longrail', undefined, {revision: 'main'}), pose('longrail', 'inspect')]);
  const [half, again] = await Promise.all([pose('longrail', 'switch', {revision: 'main'}), pose('longrail', 'switch', {revision: 'main'})]);
  const [charge, scope] = await Promise.all([pose(undefined, 'charge', {revision: 'main'}), pose('longrail', 'aim', {count: true})]);
  for (const {error, text} of [rest, inspect, half, charge, scope]) assert.equal(error, false, text);
  assert.match(rest.text, /^place 1: terminal\/node, .* pitch 0°, longrail, pose rest\n[^]*\n[\d,]+ of 921,600 pixels differ from /);
  // Only the gun and the glow around it, so the room is at the same moment on both sides.
  for (const {text} of [rest, half]) {
    const [, left, , top] = text.match(/in x (\d+)\.\.(\d+), y (\d+)\.\./);
    assert.ok(left > 400 && top > 100, text);
  }
  assert.match(charge.text, /, splitrail, pose charge\n[^]*\n0 pixels differ from /);
  assert.deepEqual(half, again);
  assert.equal(new Set([rest, inspect, half, charge, scope].map(({pictures: [picture]}) => picture.toString('base64'))).size, 5);
  // Behind the lens nothing of the gun is drawn.
  assert.match(scope.text, / 0\.00 for the pixels of the gun$/m);
  const [none, plain, unknown] = await Promise.all([pose('splitrail', 'aim'), pose('longrail', 'charge'), pose('railgun')]);
  assert.equal(none.text, 'the working tree cannot be drawn: splitrail has no scope to aim through');
  assert.equal(plain.text, 'the working tree cannot be drawn: longrail has no High Power to charge');
  assert.equal(unknown.text, 'weapon: unknown "railgun", must be one of splitrail, longrail, launcher');
  assert.deepEqual(state(cwd), before);
});
