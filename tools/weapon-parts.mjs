// Which row of the weapon recipes made which vertices, for list_parts and the
// highlight of preview_weapon. See docs/wasm-preview.md.
import {resolveModes} from '../src/applications/game/weapon-catalog.js';
import {mounted} from '../src/applications/game/attachments.js';
import {splitrail} from '../src/applications/game/splitrail.js';
import {positional} from '../src/applications/game/weapon-rows.js';
import {pathOf} from './changes.mjs';
import {compile, ring} from './pack-weapons.mjs';

// The recipe that gives a mode a field, itself or one that it extends.
function owner(modes, id, field) {
  const mode = modes.find(mode => mode.id === id);
  return Object.hasOwn(mode, field) || mode.extends === undefined ? mode : owner(modes, mode.extends, field);
}

// Every shape that src/applications/game/weapon-rows.js makes of named rows, in its order, each with
// the path of its own row, that of the row to list it under and whether it is on the
// mirrored side. A repeat is listed whole and a mirror group by the rows in it.
function trace(rows, path, whole) {
  return rows.flatMap((row, i) => {
    const at = path + pathOf(i), {op} = row, listed = whole ?? {path: at, op};
    if (op === 'repeat') return Array(row.count).fill(trace(row.rows, at + '/rows', listed)).flat();
    if (op === 'ring') return Array(row.count).fill({path: at + '/row', listed, mirrored: false});
    const half = op === 'mirror' ? trace(row.rows, at + '/rows', whole) :
      positional([{...row, mirror: false}], at).map(() => ({path: at, listed, mirrored: false}));
    return op === 'mirror' || row.mirror ? [...half, ...half.map(shape => ({...shape, mirrored: !shape.mirrored}))] : half;
  });
}

// Every authored row of a gun, as src/applications/game/weapon-catalog.js returns it, in the order of
// the mesh: {path, group, op, pieces}. group is a base assembly, or "parts" or
// "additions" of the weapon in `slot`. pieces: a shape each, with its material, its
// vertices [first, past the last], the path of its own row and whether it is on the
// mirrored side. recipe: the document assemblies.json. read: gives the others.
export function rowsOf(gun, recipe, read) {
  const modes = resolveModes(gun), {rows: ranges} = compile({modes}), rows = new Map();
  const add = (shapes, expanded, list, more) => {
    if (shapes.length !== expanded.length) throw new Error(`tools/weapon-parts.mjs expects ${shapes.length} shapes in ${more.group}, not ${expanded.length}`);
    shapes.forEach(({path, listed, mirrored}, i) => {
      if (!rows.has(listed.path)) rows.set(listed.path, {...listed, ...more, pieces: []});
      rows.get(listed.path).pieces.push({path, mirrored, material: expanded[i][1], range: list[i]});
    });
  };
  splitrail(ring, recipe).forEach((expanded, index) => {
    const group = recipe.order[index];
    add(trace(recipe.assemblies[group], pathOf('assemblies', 'assemblies', group)), expanded, ranges[index], {group, index});
  });
  modes.forEach(({id, parts}, slot) => {
    const list = ranges[recipe.order.length + slot], own = owner(gun.modes, id, 'parts').id, mounts = owner(gun.modes, id, 'additions');
    const shapes = trace(read(own).parts ?? [], pathOf(own, 'parts')), count = shapes.length;
    add(shapes, parts.slice(0, count), list.slice(0, count), {group: 'parts', slot});
    const made = (mounts.additions ?? []).flatMap((mount, i) => {
      const path = pathOf(mounts.id, 'additions', i), listed = {path, op: read(mounts.id).additions[i].assembly};
      return mounted([mount]).parts.map(() => ({path, listed, mirrored: false}));
    });
    add(made, parts.slice(count), list.slice(count), {group: 'additions', slot});
  });
  // The rows of one weapon: the base assemblies that it keeps, and its own.
  const drawnBy = slot => [...rows.values()].filter(row => row.slot === undefined ? !modes[slot].omit?.includes(row.index) : row.slot === slot);
  return {rows: [...rows.values()], drawnBy};
}

const near = v => Math.round(v * 1e4) / 1e4 + 0;

// The low and the high corner of some vertices of a mesh from previewWeapon().
function bounds({vertices, stride}, ranges) {
  const low = [Infinity, Infinity, Infinity], high = low.map(v => -v);
  for (const [from, to] of ranges) for (let i = from; i < to; i++) for (let k = 0; k < 3; k++) {
    const v = vertices[i * stride + k];
    if (v < low[k]) low[k] = v;
    if (v > high[k]) high[k] = v;
  }
  return [low, high];
}

// A row as one line, with its place in the weapon as it is drawn: that of the side
// it is written for, if it is on both.
export function describe(mesh, {path, op, pieces}) {
  const written = pieces.filter(({mirrored}) => !mirrored);
  const [low, high] = bounds(mesh, (written.length ? written : pieces).map(({range}) => range)), each = value => low.map((v, k) => near(value(v, high[k]))).join(', ');
  const materials = [...new Set(pieces.map(({material}) => material))].sort();
  return `${path}  ${op}  ${materials}  at ${each((a, b) => (a + b) / 2)}  size ${each((a, b) => b - a)}${written.length < pieces.length ? '  mirrored' : ''}`;
}

// The rows of an assembly, with a material, or that reach into a box: the low
// corner and the high one. Each copy and each side counts by itself.
export function selectRows(mesh, rows, {assembly, material, box}) {
  if (assembly !== undefined) {
    const groups = [...new Set(rows.map(({group}) => group))];
    if (!groups.includes(assembly)) throw new Error(`assembly: unknown ${JSON.stringify(assembly)}, must be one of ${groups.join(', ')}`);
  }
  if (box && [0, 1, 2].some(k => box[k] > box[k + 3])) throw new Error('box: must be the low corner, then the high one');
  const inside = range => {
    const [low, high] = bounds(mesh, [range]);
    return low.every((v, k) => v <= box[k + 3] && high[k] >= box[k]);
  };
  return rows.filter(({group, pieces}) => (assembly === undefined || group === assembly) &&
    pieces.some(piece => (material === undefined || piece.material === material) && (!box || inside(piece.range))));
}

// The rows and the vertices that a path names: a row, one within a repeat, or
// everything in a list or a document.
export function findRows(rows, path) {
  const within = own => own === path || own.startsWith(path + '/');
  const found = rows.map(row => ({...row, pieces: row.pieces.filter(piece => within(row.path) || within(piece.path))})).filter(({pieces}) => pieces.length);
  return {rows: found, ranges: found.flatMap(({pieces}) => pieces.map(({range}) => range))};
}
