// The weapon previews (#300): which row made which vertices, the highlight, sheets
// and the screen's placeholder.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {read} from './png.mjs';
import {VIEWS} from '../tools/picture.mjs';
import {compileWeapon, generateWeapon, listParts, previewWeapon} from '../tools/preview/weapons.mjs';
import {markVertices, weaponPicture} from '../tools/weapon-picture.mjs';
import {findRows} from '../tools/weapon-parts.mjs';

const document = name => JSON.parse(readFileSync(`assets/weapons/${name}.json`));
const WEAPONS = document('catalog').modes, {assemblies, order} = document('assemblies');
const DISPLAY = '/assemblies/assemblies/display', remove = path => ({op: 'remove', path});
const SCOUT = {op: 'add', path: '/scout', value: {version: 1, id: 'scout', extends: 'launcher', name: 'SCOUT', parts: document('launcher').parts.slice(0, 2)}};
// In the order of the mesh, where the mirrored halves of a group follow all its rows.
const range = rows => rows.flatMap(({pieces}) => pieces.map(({range}) => range)).sort(([a], [b]) => a - b);
const rowPaths = (rows, path) => rows.flatMap((row, i) => row.op === 'mirror' ? rowPaths(row.rows, `${path}/${i}/rows`) : `${path}/${i}`);
const PATHS = order.flatMap(name => rowPaths(assemblies[name], '/assemblies/assemblies/' + name));
// How many blocks, tubes and so on a row makes, with the groups in it.
const shapes = ({op, mirror, count = 1, rows}) => (rows ? rows.reduce((sum, row) => sum + shapes(row), 0) : 1) * count * (mirror || op === 'mirror' ? 2 : 1);
const rowAt = path => path.split('/').slice(3).reduce((value, key) => value[key], assemblies);

test('small changes give the bytes and the mesh of whole documents', async () => {
  const finishes = document('finishes'), whole = {...document('assemblies'), assemblies: structuredClone(assemblies)};
  whole.assemblies.display.splice(6, 1);
  whole.assemblies.grip[0].depth = .4;
  finishes.finishes[2].roughness = .9;
  const changes = [remove(DISPLAY + '/6'), {op: 'replace', path: '/assemblies/assemblies/grip/0/depth', value: .4}, {op: 'replace', path: '/finishes/finishes/2/roughness', value: .9}];
  const [small, full, plain] = [await previewWeapon({weapon: 'longrail', changes}), await previewWeapon({weapon: 'longrail', source: {assemblies: whole, finishes}}), await previewWeapon({weapon: 'longrail'})];
  const [a, b, c] = [small, full, plain].map(({weapons}) => weapons[0]);
  assert.deepEqual([a.bytes, a.mesh], [b.bytes, b.mesh]);
  assert.ok(small.picture.equals(full.picture) && !small.picture.equals(plain.picture));
  assert.ok(a.mesh.count < c.mesh.count && a.bytes < c.bytes);
  const compiled = await Promise.all([compileWeapon('longrail', {assemblies: whole}), compileWeapon('longrail')]);
  assert.ok(Buffer.compare(compiled[0].bytes, compiled[1].bytes));
  assert.deepEqual(document('assemblies').assemblies, assemblies);
});

test('the ranges of the rows cover every mesh once', async () => {
  for (const [weapon, changes] of [...WEAPONS.map(id => [id]), ['scout', [SCOUT]]]) {
    const {mesh, slot, parts} = await generateWeapon({weapon, changes}), {rows, drawnBy} = parts;
    let at = 0;
    for (const [from, to] of range(rows)) {
      assert.equal(from, at, weapon);
      assert.ok(to > from);
      at = to;
    }
    assert.equal(at, mesh.count);
    // A weapon draws the rows that it has, and every other one is a point.
    const own = new Set(range(drawnBy(slot)).map(String));
    for (const [from, to] of range(rows)) {
      const v = mesh.vertices, solid = Array.from({length: to - from}, (_, i) => i).some(i => [0, 1, 2].some(k => v[7 * (from + i) + k] !== v[7 * from + k]));
      assert.equal(solid, own.has(`${from},${to}`), `${weapon} ${from}`);
    }
  }
  const {rows} = (await generateWeapon({weapon: 'splitrail'})).parts;
  assert.deepEqual(rows.filter(({slot}) => slot === undefined).map(({path}) => path), PATHS);
  // Scout has rows of its own and the mount of the recipe that it extends.
  const scout = await generateWeapon({weapon: 'scout', changes: [SCOUT]});
  assert.deepEqual(scout.parts.drawnBy(scout.slot).slice(-3).map(({path}) => path), ['/scout/parts/0', '/scout/parts/1', '/launcher/additions/0']);
});

test('a range holds what its row says, and a removed row takes only its range along', async () => {
  const {mesh, slot, parts} = await generateWeapon({weapon: 'splitrail'}), rows = parts.drawnBy(slot);
  const at = i => [0, 1, 2].map(k => mesh.vertices[7 * i + k]);
  let blocks = 0, mirrors = 0;
  for (const {path, op, pieces} of rows) if (['block', 'repeat'].includes(op)) {
    const {step = [0, 0, 0]} = rowAt(path), seen = {};
    assert.equal(pieces.length, shapes(rowAt(path)) * (path.includes('/rows/') ? 2 : 1), path);
    pieces.forEach(({path: own, range: [from, to], material, mirrored}) => {
      const row = rowAt(own), key = own + mirrored, copy = seen[key] = (seen[key] ?? -1) + 1;
      assert.equal(material, row.material);
      if (row.op !== 'block') return;
      blocks++;
      mirrors += mirrored;
      for (let k = 0; k < 3; k++) {
        const values = Array.from({length: to - from}, (_, j) => at(from + j)[k]), centre = (row.at[k] + step[k] * copy) * (mirrored && k === 2 ? -1 : 1), half = row.size[k] / 2;
        assert.ok(Math.abs(Math.min(...values) - centre + half) < 1e-4 && Math.abs(Math.max(...values) - centre - half) < 1e-4, path);
      }
    });
  }
  assert.ok(blocks > 100 && mirrors > 20, `${blocks} blocks, ${mirrors} mirrored`);

  // One row of each operator, and one that the launcher adds.
  const launcher = await generateWeapon({weapon: 'launcher'}), firsts = [...new Map(rows.filter(({path}) => path !== DISPLAY + '/0').reverse().map(row => [row.op, row])).values()];
  assert.deepEqual(firsts.map(({op}) => op).sort(), ['bevel', 'block', 'cable', 'plate', 'repeat', 'ring', 'screw', 'tube']);
  for (const [weapon, before, {path, op}] of [...firsts.map(row => ['splitrail', {mesh, parts}, row]),
    ['launcher', launcher, launcher.parts.drawnBy(launcher.slot).find(({group}) => group === 'parts')]]) {
    // The shapes in the order of the recipes: the mesh may have those that are left in another one.
    const after = await generateWeapon({weapon, changes: [remove(path)]}), shapes = ({mesh, parts}, rows = parts.rows) => rows.flatMap(({pieces}) => pieces.map(({range: [from, to]}) => mesh.vertices.subarray(7 * from, 7 * to)));
    const [left, now] = [shapes(before, before.parts.rows.filter(row => row.path !== path)), shapes(after)];
    assert.deepEqual(now.map(({length}) => length), left.map(({length}) => length), op);
    // Rounding: the bytes may pack the rows that are left in another way.
    assert.ok(left.every((shape, k) => shape.every((v, i) => i % 7 > 2 && i % 7 < 6 || Math.abs(v - now[k][i]) < 1e-5)), op);
  }
});

test('parts are listed by assembly, material and box', async () => {
  const list = async args => (await listParts({weapon: 'splitrail', ...args})).assemblies.flatMap(({records}) => records);
  assert.deepEqual(await list({material: 9}), [DISPLAY + '/0  block  9  at -1.302, 0.61, 0  size 0.1, 0.38, 0.78']);
  // Another weapon stretches the back, and has rows of its own.
  assert.match((await list({weapon: 'longrail', material: 9}))[0], /^\/assemblies\/assemblies\/display\/0  block  9  at -1\.3\d+, 0\.61, 0  size 0\.12\d+, 0\.38, 0\.78$/);
  assert.deepEqual((await list({weapon: 'longrail', assembly: 'additions'})).map(line => line.split('  ').slice(0, 3)), [['/longrail/additions/0', 'optic', '0,2,3,5,8'], ['/longrail/additions/1', 'brake', '2,3']]);
  assert.equal((await list({assembly: 'display'})).length, assemblies.display.length);
  assert.equal((await listParts({weapon: 'splitrail'})).count, PATHS.length);
  // A row on both sides has the place of the side it is written for.
  assert.match((await list({assembly: 'wiring'}))[0], /^\/assemblies\/assemblies\/wiring\/0\/rows\/0  cable  3  at [-\d.]+, [-\d.]+, -[\d.]+  size [\d., ]+  mirrored$/);
  // Only the last of the seven ribs reaches this far, and the box is empty above them.
  assert.deepEqual((await list({box: [-.75, 1, -.2, -.7, 1.1, .2]})).map(line => line.split('  ')[0]), [DISPLAY + '/6']);
  assert.deepEqual(await list({box: [-.75, 1.3, -.2, -.7, 1.4, .2]}), []);
  assert.deepEqual((await list({assembly: 'display', changes: [remove(DISPLAY + '/6')]})).length, 6);
  await assert.rejects(list({assembly: 'displays'}), {message: `assembly: unknown "displays", must be one of ${order.join(', ')}`});
  await assert.rejects(list({box: [1, 0, 0, 0, 1, 1]}), {message: 'box: must be the low corner, then the high one'});
});

// The highlight's colour in any light, which no finish comes near.
const bright = ([r, g, b]) => r > 100 && r > 2 * g && b > 1.3 * g;
const other = (p, q) => p[0] !== q[0] || p[1] !== q[1] || p[2] !== q[2];
const count = ({width, height, pixel}, test) => {
  let n = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) n += test(pixel(x, y), x, y);
  return n;
};

test('the highlight colours only the triangles of the rows it names', async () => {
  const {mesh, slot, parts} = await generateWeapon({weapon: 'splitrail'}), rows = parts.drawnBy(slot);
  for (const [path, own] of [[DISPLAY + '/6', 7], [DISPLAY + '/6/rows/0', 7], [DISPLAY, 1 + 1 + 3 + 1 + 3 + 1 + 7], ['/assemblies/assemblies/panels/0/rows/1/rows/1', undefined]]) {
    const {ranges} = findRows(rows, path), marked = markVertices(mesh, ranges);
    if (own) assert.equal(ranges.length, own, path);
    else assert.ok(ranges.length && ranges.length < findRows(rows, '/assemblies/assemblies/panels/0/rows/1').ranges.length);
    for (let i = 0; i < mesh.count; i++) {
      const lit = ranges.some(([from, to]) => i >= from && i < to);
      assert.equal(marked[7 * i + 6], mesh.vertices[7 * i + 6] % 10 + (lit ? 100 : 200));
    }
  }
  // DISPLAY/1 must not match DISPLAY/10, nor a number inside a row anything.
  assert.deepEqual(['/1', '/60', '/0/at'].map(end => findRows(rows, DISPLAY + end).rows.length), [1, 0, 0]);

  const show = async highlight => read((await previewWeapon({weapon: 'splitrail', view: 'back', highlight})).picture);
  const plain = read((await previewWeapon({weapon: 'splitrail', view: 'back'})).picture), screen = await show([DISPLAY + '/0']);
  assert.equal(count(plain, bright), 0);
  // From behind, the screen's block is 0.78 by 0.38 and little covers it.
  const lit = [];
  count(screen, (p, x, y) => bright(p) && lit.push([x, y]));
  const [x, y] = [0, 1].map(k => lit.map(p => p[k])).map(list => list.reduce(([lo, hi], v) => [Math.min(lo, v), Math.max(hi, v)], [Infinity, 0]));
  const shape = (x[1] - x[0] + 1) / (y[1] - y[0] + 1);
  assert.ok(Math.abs(shape - .78 / .38) < .06, `${shape}`);
  assert.ok(lit.length > .85 * (x[1] - x[0]) * (y[1] - y[0]));
  // Every row at once leaves nothing but the background and the highlight.
  const background = plain.pixel(0, 0), all = await show(['/assemblies']);
  // An edge mixes the two. Any part in its own colour, dimmed, is darker or has less red or blue.
  assert.equal(count(all, ([r, g, b]) => r < background[0] - 2 || r < g - 2 || b < g - 2), 0);
  assert.ok(count(screen, ([r, g, b]) => r < background[0] - 2 || r < g - 2 || b < g - 2) > 1000);
  await assert.rejects(show([DISPLAY + '/0', DISPLAY + '/7']), {message: `highlight[1]: "${DISPLAY}/7" names no row of splitrail`});

  // With before, each side finds the path in its own files.
  const {weapons: [{lit: after, before}]} = await previewWeapon({weapon: 'splitrail', before: true, highlight: [DISPLAY + '/6'], changes: [remove(DISPLAY + '/6')]});
  assert.deepEqual([before.lit.length, after.length], [1, 0]);
});

test('a sheet has a cell for each weapon and view, and before shows the files on disk', async () => {
  const views = ['angle', 'left', 'back'];
  const {cells, picture, weapons} = await previewWeapon({weapons: WEAPONS, views});
  assert.deepEqual(cells, WEAPONS.flatMap(weapon => views.map(view => `${weapon} ${view}`)));
  assert.deepEqual(weapons.map(({weapon}) => weapon), WEAPONS);
  // Three by three, each with something in it that differs from the others.
  const grid = (sheet, columns, rows) => {
    const [w, h] = [sheet.width / columns, sheet.height / rows];
    assert.ok(Number.isInteger(w) && Number.isInteger(h));
    return Array.from({length: columns * rows}, (_, i) => {
      const [x0, y0] = [i % columns * w, Math.floor(i / columns) * h];
      return {width: w, height: h, pixel: (x, y) => sheet.pixel(x0 + x, y0 + y)};
    });
  };
  const same = (a, b, from = 30) => count(a, (p, x, y) => y >= from && other(p, b.pixel(x, y)));
  const nine = grid(read(picture), 3, 3);
  nine.forEach((a, i) => {
    assert.ok(count(a, p => other(p, a.pixel(1, 60))) > 5000);
    nine.slice(i + 1).forEach(b => assert.ok(same(a, b) > 1000));
  });

  // The ribs are gone in the second cell and nothing else is, so both have one scale.
  // The bevel under them is as wide, so the box of the gun is the same.
  const changes = [remove(DISPLAY + '/6')], pair = await previewWeapon({weapon: 'splitrail', view: 'top', before: true, changes});
  assert.deepEqual(pair.cells, ['splitrail top before', 'splitrail top after']);
  const {before, mesh} = pair.weapons[0], [left, right] = grid(read(pair.picture), 2, 1), changed = same(left, right);
  assert.ok(changed > 300 && changed < 10000, `${changed} pixels`);
  assert.equal(before.mesh.count - mesh.count, 588);
  // Without the stock the gun is shorter, and what is left stays in its place.
  const half = await previewWeapon({weapon: 'splitrail', view: 'left', before: true, changes: [remove('/assemblies/assemblies/stock/0'), remove('/assemblies/assemblies/stock/0')]});
  const [whole, less] = grid(read(half.picture), 2, 1);
  assert.equal(count(whole, (p, x, y) => y >= 30 && x < whole.width / 2 && other(p, less.pixel(x, y))), 0);
  const disk = await previewWeapon({weapon: 'splitrail', view: 'top'});
  assert.deepEqual(before.mesh, disk.weapons[0].mesh);
  // One that the files do not have has nothing before it, and says so.
  const fresh = await previewWeapon({weapon: 'scout', before: true, changes: [SCOUT]}), [none, scout] = grid(read(fresh.picture), 2, 1);
  assert.deepEqual([fresh.cells, fresh.weapons[0].isNew, fresh.weapons[0].before], [['scout angle before - none', 'scout angle after'], true, undefined]);
  assert.equal(count(none, (p, x, y) => y >= 30 && x < none.width - 10 && y < none.height - 10 && other(p, none.pixel(1, 60))), 0);
  assert.ok(count(scout, p => other(p, scout.pixel(1, 60))) > 5000);
});

test('the placeholder is on the rear screen and nowhere else', async () => {
  const gun = await generateWeapon({weapon: 'splitrail'}), {at: [, y, z], size: [, height, width]} = assemblies.display[0];
  assert.equal(gun.screen, y);
  // The image has the size that gun.frag gives it.
  assert.match(readFileSync('src/applications/game/shaders/gun.frag', 'utf8'), /vec2\(1\.\/\.7,1\.\/\.3\)/);
  for (const weapon of WEAPONS) {
    const own = await generateWeapon({weapon});
    // The base gun from every side, and the others where the screen shows and where not.
    for (const view of weapon === 'splitrail' ? Object.keys(VIEWS) : ['back', 'left']) {
      const [on, off] = [own, {...own, screen: undefined}].map(weapon => read(weaponPicture(weapon, view)));
      const spots = [];
      count(on, (p, x, y) => other(p, off.pixel(x, y)) && spots.push([x, y]));
      if (!['angle', 'angle-right', 'back'].includes(view)) assert.equal(spots.length, 0, `${weapon} ${view}`);
      else assert.ok(spots.length > 500, `${weapon} ${view}`);
      if (view !== 'back') continue;
      // It fills the image and leaves the bezel around it.
      const [w, h] = [0, 1].map(k => Math.max(...spots.map(p => p[k])) - Math.min(...spots.map(p => p[k])) + 1);
      assert.ok(Math.abs(w / h - .7 / .3) < .1 && z === 0 && width > .7 && height > .3, `${w}×${h}`);
      // A 30: from the left, the 3 is open and the 0 is closed.
      const [x0, y0] = [0, 1].map(k => Math.min(...spots.map(p => p[k]))), unit = w / .7 * .03;
      const lit = (column, row) => on.pixel(...[x0 + w / 2 + (column - 5) * unit, y0 + h / 2 + (row - 3) * unit].map(Math.floor))[0] > 150;
      assert.deepEqual([lit(0, 4), lit(4, 4), lit(6, 4), lit(10, 4)], [false, true, true, true], weapon);
    }
  }
});
