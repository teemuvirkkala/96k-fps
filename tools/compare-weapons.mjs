// What a change does to the weapons, against any git revision (#300). See docs/wasm-preview.md.
//
//   npm run compare-weapons                      against where the branch left main
//   npm run compare-weapons -- <revision>        against a commit, branch or tag
//   npm run compare-weapons -- <revision> --all  every line of long lists
//
// tools/two-builds.mjs builds both sides, each with its own compiler.
import {existsSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {pathOf} from './changes.mjs';
import {counted, listed, matchTriangles, number, step} from './compare-level.mjs';
import {buildBoth} from './two-builds.mjs';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const shown = (value, most = 60) => {
  const text = value === undefined ? 'none' : JSON.stringify(value);
  return text.length > most ? text.slice(0, most) + '…' : text;
};

// The triangles that a weapon draws. Those it leaves out are collapsed to points.
function drawn(mesh) {
  const triangles = [];
  for (let i = 0; i < mesh.length; i += 21) {
    const corners = [0, 7, 14].map(k => mesh.subarray(i + k, i + k + 7));
    if ([0, 1, 2].every(k => corners[0][k] === corners[1][k] && corners[0][k] === corners[2][k])) continue;
    triangles.push({layer: corners[0][6], at: corners.map(c => [100 * c[0], 100 * c[1], 100 * c[2]]), normals: corners.map(c => c.subarray(3, 6)), uvs: [[], [], []]});
  }
  return triangles;
}

// The rows of a list with their paths. Those in a mirror group come one by one, as if
// each said "mirror": true.
const rowsIn = (rows, path) => rows.flatMap((row, i) => row.op !== 'mirror' ? [{path: path + pathOf(i), row}] :
  rowsIn(row.rows, path + pathOf(i, 'rows')).map(({path, row}) => ({path, row: {...row, mirror: true}})));

// Every list of rows in the recipes by its path, with the weapons that draw it.
function rowLists({catalog, assemblies, finishes, ...modes}) {
  const owner = (id, field) => Object.hasOwn(modes[id], field) || modes[id].extends === undefined ? id : owner(modes[id].extends, field);
  const lists = new Map(), weapons = [catalog.base, ...catalog.equipped];
  for (const [name, rows] of Object.entries(assemblies.assemblies))
    lists.set(pathOf('assemblies', 'assemblies', name), {rows: rowsIn(rows, pathOf('assemblies', 'assemblies', name)), by: weapons.filter(id => modes[owner(id, 'base')].base?.includes(name) ?? true)});
  for (const [id, mode] of Object.entries(modes)) for (const field of ['parts', 'additions'])
    if (mode[field]) lists.set(pathOf(id, field), {rows: rowsIn(mode[field], pathOf(id, field)), by: weapons.filter(weapon => owner(weapon, field) === id)});
  return lists;
}

// The values that differ between two rows or documents, by their path from there.
function fields(from, to, path = '') {
  if (same(from, to)) return [];
  const open = [from, to].every(value => value !== null && typeof value === 'object') && Array.isArray(from) === Array.isArray(to);
  if (!open) return [{path, from, to}];
  return [...new Set([...Object.keys(from), ...Object.keys(to)])].flatMap(key => fields(from[key], to[key], path + pathOf(key)));
}

// What differs between two lists of rows: the longest run of rows that both have in
// one order stays, and of the others between two of those, one with the same
// operator in both has changed.
export function compareRows(old, now) {
  const [a, b] = [old, now].map(rows => rows.map(row => JSON.stringify(row)));
  const length = Array.from({length: a.length + 1}, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
    length[i][j] = a[i] === b[j] ? length[i + 1][j + 1] + 1 : Math.max(length[i + 1][j], length[i][j + 1]);
  const result = {removed: [], added: [], changed: []}, kind = row => row?.op ?? row?.assembly ?? row?.[0];
  let gone = [], fresh = [];
  const close = () => {
    for (const i of gone) {
      const j = fresh.find(j => kind(old[i]) === kind(now[j]));
      if (j === undefined) result.removed.push(i);
      else {
        result.changed.push([i, j]);
        fresh = fresh.filter(other => other !== j);
      }
    }
    result.added.push(...fresh);
    [gone, fresh] = [[], []];
  };
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && a[i] === b[j]) close(), i++, j++;
    else if (j === b.length || i < a.length && length[i + 1][j] >= length[i][j + 1]) gone.push(i++);
    else fresh.push(j++);
  }
  close();
  return result;
}

const FIELDS = 4; // of one row, before the line says how many more
const differing = list => list.slice(0, FIELDS).map(({path, from, to}) => `${path} ${shown(from)} → ${shown(to)}`).join(', ') +
  (list.length > FIELDS ? ` and ${number(list.length - FIELDS)} more` : '');

// Rows were arrays before #292. Against such a revision only the meshes say what differs.
const arrays = ({documents}) => Object.values(documents.assemblies.assemblies).flat().some(Array.isArray);

function rowLines(old, now) {
  const [before, after] = [old, now].map(({documents}) => rowLists(documents)), found = {removed: [], added: [], changed: []};
  const everyone = [old, now].map(({meshes}) => Object.keys(meshes).length);
  for (const list of new Set([...before.keys(), ...after.keys()])) {
    const [from, to] = [before.get(list), after.get(list)], {removed, added, changed} = compareRows(...[from, to].map(list => list?.rows.map(({row}) => row) ?? []));
    const users = ({by}, side) => by.length === everyone[side] ? '' : by.length ? `  (${by.join(', ')})` : '  (in no equipped weapon)';
    for (const i of removed) found.removed.push(`removed ${from.rows[i].path}  ${shown(from.rows[i].row, 120)}${users(from, 0)}`);
    for (const j of added) found.added.push(`added ${to.rows[j].path}  ${shown(to.rows[j].row, 120)}${users(to, 1)}`);
    for (const [i, j] of changed) found.changed.push(`changed ${to.rows[j].path}  ${differing(fields(from.rows[i].row, to.rows[j].row))}${users(to, 1)}`);
  }
  return found;
}

// The recipes without the rows, which rowLines() compares.
const withoutRows = documents => Object.fromEntries(Object.entries(documents).map(([id, {parts, additions, ...rest}]) =>
  [id, id === 'assemblies' ? {...rest, assemblies: undefined} : rest]));

// names: what the text calls the two sides. test(file): the text of a test now.
// limit, more: as for reportLevels().
export function reportWeapons(old, now, names, {test = () => {}, limit = Infinity, more = ''} = {}) {
  const lines = [], kept = [], left = [], unknown = [];
  const list = (head, rows) => {
    const extra = rows.length - limit;
    lines.push(head, ...rows.slice(0, limit).map(row => '  ' + row), ...extra > 0 ? [`  and ${counted(extra, 'line')} more${more}`] : []);
  };
  const [before, after] = [old, now].map(({meshes}) => meshes), changedMeshes = [];
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!before[id] || !after[id]) {
      changedMeshes.push(`${id}: only in ${names[before[id] ? 0 : 1]}, ${number(3 * drawn(before[id] ?? after[id]).length)} vertices`);
      continue;
    }
    const [from, to] = [before[id], after[id]].map(drawn), {moved, changed, removed, added} = matchTriangles(from, to);
    const sum = pieces => pieces.reduce((n, piece) => n + piece.length, 0);
    const heads = [[sum(moved.map(({triangles}) => triangles)), 'moved'], ...Object.entries(Object.groupBy(changed, ({what}) => what)).map(([what, those]) => [those.length, 'in place with other ' + what]),
      [sum(removed), 'only in ' + names[0]], [sum(added), 'only in ' + names[1]]].filter(([n]) => n).map(([n, what]) => `${number(n)} ${what}`);
    if (heads.length) changedMeshes.push(`${id}: ${from.length === to.length ? number(3 * to.length) : step(3 * from.length, 3 * to.length)} vertices, triangles ${heads.join(', ')}`);
  }
  changedMeshes.length ? lines.push(...changedMeshes) : kept.push('meshes');

  const comparable = arrays(old) === arrays(now), counts = Object.entries(comparable ? rowLines(old, now) : {}).filter(([, those]) => those.length);
  if (!comparable) left.push('the rows, which are written in another form');
  else counts.length ? list(`rows: ${counts.map(([what, those]) => `${number(those.length)} ${what}`).join(', ')}`, counts.flatMap(([, those]) => those)) : kept.push('rows');

  const [bytes, vertices] = [[old, now].map(({recipe}) => recipe.length), [before, after].map(meshes => Object.values(meshes)[0].length / 7)];
  if (Buffer.compare(old.recipe, now.recipe)) {
    lines.push(`recipe of all together: ${bytes[0] === bytes[1] ? `${number(bytes[1])} bytes as before, but others` : step(...bytes) + ' bytes'}, ` +
      `${vertices[0] === vertices[1] ? number(vertices[1]) : step(...vertices)} vertices`);
  } else kept.push('recipe');

  const others = fields(...[old, now].map(({documents}) => withoutRows(documents)));
  if (others.length) list(`other fields: ${number(others.length)} changed`, others.map(({path, from, to}) => from === undefined && !path.slice(1).includes('/') ? `only in ${names[1]}: ${path}` :
    to === undefined && !path.slice(1).includes('/') ? `only in ${names[0]}: ${path}` : `${path} ${shown(from)} → ${shown(to)}`));
  else kept.push('other fields');

  const recorded = [];
  for (const [file, values] of Object.entries(now.recorded)) {
    if (!old.recorded[file]) unknown.push(file);
    else for (const [name, value] of Object.entries(values)) if (value !== old.recorded[file][name])
      recorded.push(`${file}, ${name}: ${old.recorded[file][name] ?? 'none'} → ${value}${test(file)?.includes(value) === false ? ', not there yet' : ''}`);
  }
  if (recorded.length) lines.push('recorded in tests:', ...recorded.map(line => '  ' + line));
  else if (!unknown.length) kept.push('recorded values');

  const note = [...left.map(what => `not compared: ${what}`),
    ...unknown.length ? [`left out, since ${names[0]} does not give them: the values in ${listed(unknown)}`] : []];
  if (!lines.length) return [`weapons: same ${listed(kept)} as ${names[0]}`, ...note].join('\n');
  return [`weapons: changed since ${names[0]}`, ...lines, ...kept.length ? [`same: ${listed(kept)}`] : [], ...note].join('\n');
}

// Compares the working tree with a revision and returns the report. all: without
// a limit on its length.
export async function compareWeapons({revision, all = false} = {}) {
  const [old, now] = await buildBoth(revision, 'weapons');
  const test = file => {
    const path = fileURLToPath(new URL('../' + file, import.meta.url));
    return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
  };
  return reportWeapons(old.weapons, now.weapons, [old.name, now.name],
    {test, ...all ? {} : {limit: 8, more: `: npm run compare-weapons -- ${old.name} --all`}});
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), all = args.includes('--all'), names = args.filter(arg => arg !== '--all');
  try {
    if (names.length > 1 || names[0]?.startsWith('-')) throw new Error('Usage: npm run compare-weapons -- [revision] [--all]');
    console.log(await compareWeapons({revision: names[0], all}));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
