// What differs, by name, between two sides of tools/read-content.mjs, for
// tools/compare-builds.mjs. See docs/development.md#compare-with-a-revision.
//
// Each function takes the part of both sides, what the text calls them, and:
//   limit  lines of a list, before `more` says how to see the others
// and returns:
//   changed  whether anything differs
//   names    what the first line of the reply calls it, such as 'material deck'
//   text     its paragraph
//   left     what one side does not give, so it was not compared
import {BUDGET} from './budget.mjs';
import {area, compareTriangles, counted, cut, listed, meshRow, number, step} from './compare-level.mjs';
import {differing, fields} from './compare-weapons.mjs';

const same = (a, b) => a.length === b.length && Buffer.compare(bytesOf(a), bytesOf(b)) === 0;
const bytesOf = view => Buffer.from(view.buffer, view.byteOffset, view.byteLength);
const kept = (from, to, noun) => from === to ? counted(to, noun) : step(from, to) + ` ${noun}s`;
const small = v => String(+v.toPrecision(3));

// Two lists of {id, ...} by id, so that another place in the list is no change.
// describe(a, b): what differs in one, or nothing.
function byName(kind, plural, old, now, names, {limit = Infinity, more = ''} = {}, describe) {
  const [before, after] = [old, now].map(list => new Map(list.filter(Boolean).map(item => [item.id, item]))), lines = [], changed = [];
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const [a, b] = [before.get(id), after.get(id)], what = a && b ? describe(a, b) : `only in ${names[a ? 0 : 1]}`;
    if (what) changed.push(id), lines.push(`${id}: ${what}`);
  }
  // The order of those that both have. An empty layer of the materials counts.
  const [from, to] = [[old, after], [now, before]].map(([list, other]) => list.filter(item => !item || other.has(item.id)).map(item => item?.id ?? 'none'));
  const order = from.join() !== to.join();
  const head = changed.length ? `${number(changed.length)} of ${number(new Set([...before.keys(), ...after.keys()]).size)} changed` : `the same ${number(after.size)}`;
  return {changed: changed.length > 0 || order, names: [...changed.map(id => `${kind} ${id}`), ...order ? [`order of the ${plural}`] : []], left: [],
    text: [`${plural}: ${head}${changed.length ? ' since' : ' as'} ${names[0]}`, ...cut(lines, limit, more), ...order ? [`  another order: ${to.join(', ')}`] : []].join('\n')};
}

// ------------------------------------------------------------------- materials

// As CHANNELS in tools/picture.mjs: the map, and the first and last of its bytes.
const CHANNELS = {albedo: ['albedo', 0, 2], roughness: ['albedo', 3, 3], normal: ['normals', 0, 1], metalness: ['normals', 2, 2], emission: ['normals', 3, 3]};

export function compareMaterials(old, now, names, options) {
  return byName('material', 'materials', old.layers, now.layers, names, options, (a, b) => Object.entries(CHANNELS).flatMap(([channel, [map, from, to]]) => {
    let count = 0, most = 0, sum = 0;
    for (let i = 0; i < a[map].length; i += 4) {
      let off = 0;
      for (let k = from; k <= to; k++) off = Math.max(off, Math.abs(a[map][i + k] - b[map][i + k]));
      if (off) count++, sum += off, most = Math.max(most, off);
    }
    return count ? [`${channel} ${small(400 * count / a[map].length)}% of the texels by ${most} at most, ${small(sum / count)} on average`] : [];
  }).join('; '));
}

// ---------------------------------------------------------------------- plants

// Numbers of a corner and of a plant's row, as Models in src/applications/game/plant.rs has them.
const CORNER = {'normals': [3, 3], 'texture or light': [4, 7], 'sway': [8, 11]}, TABLE = ['height', 'ball', 'pulse', 'reach', 'crown', 'indices without vines'];

export function comparePlants(old, now, names, options) {
  return byName('plant', 'plants', old, now, names, options, (a, b) => {
    if (['corners', 'triangles'].every(name => same(a[name], b[name])) && a.table.join() === b.table.join()) return '';
    const notes = [`${kept(a.corners.length / 12, b.corners.length / 12, 'corner')}, ${kept(a.triangles.length / 3, b.triangles.length / 3, 'triangle')}`];
    // Without the same corners there is no telling which one went where.
    if (a.corners.length === b.corners.length) {
      const [from, to] = [a, b].map(({corners}) => new Uint32Array(corners.buffer, corners.byteOffset, corners.length));
      const off = ([low, high]) => Array.from({length: from.length / 12}, (_, i) => 12 * i).filter(i => from.subarray(i + low, i + high + 1).some((v, k) => v !== to[i + low + k]));
      const moved = off([0, 2]), by = i => Math.hypot(...[0, 1, 2].map(k => a.corners[i + k] - b.corners[i + k]));
      if (moved.length) notes.push(`${number(moved.length)} moved, ${small(1000 * moved.reduce((most, i) => Math.max(most, by(i)), 0))} mm at most`);
      for (const [name, range] of Object.entries(CORNER)) {
        const {length} = off(range);
        if (length) notes.push(`${number(length)} with other ${name}`);
      }
      if (a.triangles.length === b.triangles.length && !same(a.triangles, b.triangles)) notes.push('triangles between other corners');
    }
    TABLE.forEach((name, i) => { if (a.table[i] !== b.table[i]) notes.push(`${name} ${small(a.table[i])} → ${small(b.table[i])}`); });
    return notes.join(', ');
  });
}

// --------------------------------------------------------------------- enemies

export function compareEnemies(old, now, names, {limit = Infinity, more = ''} = {}) {
  const lines = [], changed = [], left = [], [before, after] = [old, now].map(({placed}) => new Map(placed.map(enemy => [enemy.id, enemy])));
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const [a, b] = [before.get(id), after.get(id)], found = [];
    if (!a || !b) found.push(`${id}: only in ${names[a ? 0 : 1]}`);
    else {
      const row = a.triangles && b.triangles && meshRow(compareTriangles(a, b), names), values = fields(a.fields, b.fields);
      // A walker's legs are made from its numbers. No level of the page has had one.
      if (!a.triangles || !b.triangles) left.push(`the mesh of ${id}`);
      if (row) found.push(`${id}: ${row.head}`, ...cut(row.lines, limit, more));
      if (values.length) found.push(`${id}: ${differing(values)}`);
    }
    if (found.length) changed.push(id), lines.push(...found);
  }
  // The map compiler checks those too, but the page has none of them.
  const absent = now.others.filter(id => !before.has(id));
  if (absent.length) left.push(`the enem${absent.length > 1 ? 'ies' : 'y'} ${listed(absent)}, which the page's level does not place`);
  const head = changed.length ? `${number(changed.length)} of ${number(new Set([...before.keys(), ...after.keys()]).size)} changed since` : `the same ${number(after.size)} as`;
  return {changed: changed.length > 0, names: changed.map(id => `enemy ${id}`), left,
    text: [`enemies: ${head} ${names[0]}${changed.length ? ', places in cm from the joint of each part' : ''}`, ...lines.map(line => '  ' + line)].join('\n')};
}

// ------------------------------------------------------------- sounds and music

export function compareSounds(old, now, names, options) {
  const ms = ({samples}, {rate}) => 1000 * samples.length / rate;
  return byName('sound', 'sounds', old.cues, now.cues, names, options, (a, b) => {
    if (same(a.samples, b.samples) && old.rate === now.rate) return '';
    const length = ms(a, old) === ms(b, now) ? `${number(ms(b, now))} ms` : `${step(ms(a, old), ms(b, now))} ms`;
    if (old.rate !== now.rate) return `${length}, at another rate`;
    let most = 0, loudest = 0;
    for (let i = 0; i < Math.min(a.samples.length, b.samples.length); i++) most = Math.max(most, Math.abs(a.samples[i] - b.samples[i]));
    for (const v of a.samples) loudest = Math.max(loudest, Math.abs(v));
    return `${length}, ${small(most)} apart at most, ${small(100 * most / loudest)}% of its loudest sample`;
  });
}

export function compareMusic(old, now, names, options) {
  return byName('music', 'music', old, now, names, options, (a, b) => {
    const first = a.bars.map((bars, level) => bars.findIndex((hash, bar) => hash !== b.bars[level][bar]));
    if (first[0] >= 0 && first.every(bar => bar === first[0])) return `from bar ${first[0] + 1} at every intensity`;
    return first.flatMap((bar, level) => bar < 0 ? [] : [`from bar ${bar + 1} at intensity ${level}`]).join(', ');
  });
}

// ---------------------------------------------------------------------- island

const WHERE = 'places in m from the exit';

export function compareIsland(old, now, names, {limit = Infinity, more = ''} = {}) {
  const lines = [], {side, row, step: metres, seam} = now.grid;
  if (JSON.stringify(old.grid) !== JSON.stringify(now.grid)) lines.push('the grid has another size, so its points were not compared');
  else {
    // place() of src/applications/game/island.rs.
    const place = i => { const j = Math.floor(i / side); return [(i % side - side / 2) * metres, (j - row) * metres + (j < row ? metres - seam : 0)]; };
    const points = (name, width, columns, unit) => {
      const [a, b] = [old[name], now[name]], bounds = [0, 1].map(() => [Infinity, -Infinity]);
      let count = 0, most = 0;
      for (let i = 0; i < side * side; i++) {
        const off = Math.max(...columns.map(k => Math.abs(a[width * i + k] - b[width * i + k])));
        if (!off) continue;
        count++;
        most = Math.max(most, off);
        place(i).forEach((v, k) => { bounds[k] = [Math.min(bounds[k][0], v), Math.max(bounds[k][1], v)]; });
      }
      return count && `at ${number(count)} of ${number(side * side)} points, by ${small(most)}${unit} at most: ${area(bounds)}`;
    };
    for (const [what, ...range] of [['height', 'ground', 4, [0], ' m'], ['slope or sun', 'ground', 4, [1, 2, 3], ''], ['shade of the trees', 'cover', 2, [0, 1], ' of 255']]) {
      const found = points(...range);
      if (found) lines.push(`another ${what} ${found}`);
    }
  }
  // A plant is the same one if its kind, place and height are.
  const [from, to] = [old, now].map(({plants, kinds, span, exit}) => {
    const all = new Map();
    for (let i = 0; i < plants.length; i += 4) {
      const [x, z, y, kind] = plants.subarray(i, i + 4), id = kinds[Math.floor(kind / span)], key = `${id} ${x} ${y} ${z} ${kind % span}`;
      const found = all.get(key);
      found ? found.count++ : all.set(key, {id, at: [x, -y - exit], count: 1});
    }
    return all;
  });
  for (const [list, other, name] of [[from, to, names[0]], [to, from, names[1]]]) {
    const only = [...list].flatMap(([key, {id, at, count}]) => Array(Math.max(0, count - (other.get(key)?.count ?? 0))).fill({id, at}));
    for (const [id, those] of Object.entries(Object.groupBy(only, ({id}) => id)))
      lines.push(`${number(those.length)} ${id} only in ${name}: ${area([0, 1].map(k => those.reduce(([low, high], {at}) => [Math.min(low, at[k]), Math.max(high, at[k])], [Infinity, -Infinity])))}`);
  }
  if (old.own !== now.own) lines.push(`the map's own seed ${old.own} → ${now.own}`);
  return {changed: lines.length > 0, names: lines.length ? ['island'] : [], left: [],
    text: [`island: ${lines.length ? `changed since ${names[0]}, for seed ${now.seed}, ${WHERE}` : `the same ground and ${number(now.plants.length / 4)} plants for seed ${now.seed} as ${names[0]}`}`, ...cut(lines, limit, more)].join('\n')};
}

// ---------------------------------------------------------- compiled files, page

export function compareCompiled(old, now, names, {limit = Infinity, more = ''} = {}) {
  const files = [...new Set([...Object.keys(old), ...Object.keys(now)])].sort(), lines = files.flatMap(file => {
    const [a, b] = [old[file], now[file]];
    if (!a || !b) return [`${file}: only in ${names[a ? 0 : 1]}`];
    return a.hash === b.hash ? [] : [`${file}: ${a.bytes === b.bytes ? `${number(b.bytes)} bytes as before, but others` : step(a.bytes, b.bytes) + ' bytes'}`];
  });
  return {changed: lines.length > 0, names: [], left: [],
    text: [`compiled: ${lines.length ? `${number(lines.length)} of ${number(files.length)} files changed since` : `the same ${number(files.length)} files as`} ${names[0]}`, ...cut(lines, limit, more)].join('\n')};
}

const PARTS = ['Part', 'Raw bytes', 'Compressed', 'Raw change', 'Compressed change'];

// With the size table for the pull request.
export function comparePage(old, now, names) {
  const change = (from, to) => from === undefined ? 'new' : from === to ? '0' : (to > from ? '+' : '−') + number(Math.abs(to - from));
  const row = cells => `| ${cells.join(' | ')} |`;
  if (old.hash === now.hash) return {changed: false, names: [], left: [], text: `page: byte for byte the same as ${names[0]}`};
  return {changed: true, names: [], left: old.sizes ? [] : ['the parts of the page'], text: [
    `page: ${old.bytes === now.bytes ? `${number(now.bytes)} bytes as in ${names[0]}, but others` : `${step(old.bytes, now.bytes)} bytes`}, ${(100 * now.bytes / BUDGET).toFixed(1)}% of ${number(BUDGET)}`,
    ...old.sizes && now.sizes ? ['', row(PARTS), row(PARTS.map((_, i) => i ? '---:' : '---')),
      ...Object.entries(now.sizes).map(([name, {raw, packed}]) => row([name, number(raw), number(packed), change(old.sizes[name]?.raw, raw), change(old.sizes[name]?.packed, packed)]))] : []].join('\n')};
}
