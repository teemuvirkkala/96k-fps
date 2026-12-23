// Which row of the weapon recipes made which vertices, for list_parts and the
// highlight of preview_weapon. See docs/wasm-preview.md.
import {resolveModes} from '../src/weapon-catalog.js';
import {mounted} from '../src/attachments.js';
import {splitrail} from '../src/splitrail.js';
import {pathOf} from './changes.mjs';
import {compile, ring} from './wrc1.mjs';

// The recipe that gives a mode a field, itself or one that it extends.
function owner(modes, id, field) {
  const mode = modes.find(mode => mode.id === id);
  return Object.hasOwn(mode, field) || mode.extends === undefined ? mode : owner(modes, mode.extends, field);
}

// Every authored row of a gun, as src/weapon-catalog.js returns it, in the order of
// the mesh: {path, group, op, pieces}. group is a base assembly, or "parts" or
// "additions" of the weapon in `slot`. pieces: a primitive each, with its material,
// its vertices [first, past the last] and the path of its own row in a repeat.
// recipe: the document assemblies.json. read: gives the other documents.
export function rowsOf(gun, recipe, read) {
  const modes = resolveModes(gun), {rows: ranges} = compile({modes}), rows = [];
  const add = (row, list, expanded, inner = () => row.path) => rows.push({...row,
    pieces: expanded.map(([, material], i) => ({path: inner(i), material, range: list[i]}))});
  recipe.order.forEach((group, index) => {
    let at = 0;
    recipe.assemblies[group].forEach((row, i) => {
      const [expanded] = splitrail(ring, {version: 1, order: [group], assemblies: {[group]: [row]}});
      const path = pathOf('assemblies', 'assemblies', group, i), [op, , , body] = row;
      add({path, group, op, index}, ranges[index].slice(at, at += expanded.length), expanded,
        op === 'repeat' ? k => path + pathOf(3, k % body.length) : undefined);
    });
  });
  modes.forEach(({id, parts}, slot) => {
    const list = ranges[recipe.order.length + slot], own = owner(gun.modes, id, 'parts'), mounts = owner(gun.modes, id, 'additions');
    let at = 0;
    const next = (row, count) => add({...row, slot}, list.slice(at, at + count), parts.slice(at, at += count));
    own.parts?.forEach(([op], i) => next({path: pathOf(own.id, 'parts', i), group: 'parts', op}, 1));
    mounts.additions?.forEach((mount, i) => next({path: pathOf(mounts.id, 'additions', i), group: 'additions',
      op: read(mounts.id).additions[i].assembly}, mounted([mount]).parts.length));
  });
  // The rows of one weapon: the base assemblies that it keeps, and its own.
  const drawnBy = slot => rows.filter(row => row.slot === undefined ? !modes[slot].omit?.includes(row.index) : row.slot === slot);
  return {rows, drawnBy};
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

// A row as one line, with its place in the weapon as it is drawn.
export function describe(mesh, {path, op, pieces}) {
  const [low, high] = bounds(mesh, pieces.map(({range}) => range)), each = value => low.map((v, k) => near(value(v, high[k]))).join(', ');
  const materials = [...new Set(pieces.map(({material}) => material))].sort();
  return `${path}  ${op}  ${materials}  at ${each((a, b) => (a + b) / 2)}  size ${each((a, b) => b - a)}`;
}

// The rows of an assembly, with a material, or that reach into a box: the low
// corner and the high one. A copy in a repeat counts by itself.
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
