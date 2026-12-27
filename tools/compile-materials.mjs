// Compiles assets/materials into the programs that src/modules/materials/materials.rs runs:
//
//   node tools/compile-materials.mjs <folder>    writes materials.bin and materials.txt there
//
// materials.txt has the bytes of each program, a line per layer. With it build.rs leaves
// out those that a page cannot draw. Files that no layer names are checked too.
//
// Rows keep their order. Each value gets the lowest free register, which is free
// again after the last row that uses the value. See docs/adr/0088-material-rows.md.
// A row with `use` stands for the rows of a fragment, which are put in its place first,
// so what follows sees one flat list. See assets/materials/README.md.
import {existsSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {ID, LAYERS, MAX_BLUR, MAX_ROWS, MAX_WARPED, OPERATORS, REGISTERS, WARP, isPattern, range} from './operators.mjs';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const FOLDER = 'assets/materials', FRAGMENTS = 'fragments/';

const show = JSON.stringify;
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const validId = v => typeof v === 'string' && ID.test(v);

function checkFields(value, allowed, optional, where) {
  const unknown = Object.keys(value).find(key => !allowed.includes(key));
  if (unknown !== undefined) throw new Error(`${where}: unknown field ${show(unknown)}, must be one of ${allowed.join(', ')}`);
  const missing = allowed.find(key => !optional.includes(key) && !Object.hasOwn(value, key));
  if (missing) throw new Error(`${where}: ${missing} is missing`);
}

// The bytes of one parameter.
function parameter(param, value, where) {
  const {name, min, max, size, byte} = param, fits = v => (param.whole ? Number.isInteger(v) : Number.isFinite(v)) && v >= min && v <= max;
  const values = size === 1 ? [value] : value;
  if (!Array.isArray(values) || values.length !== size || !values.every(fits))
    throw new Error(`${where}: ${name} is ${show(value)}, must be ${size === 1 ? '' : `${size} `}${param.whole ? size === 1 ? 'a whole number ' : 'whole numbers ' : ''}${range(param)}`);
  return values.map(byte);
}

// The bytes of a list of rows, END included. Errors name the row, counted from 0, or
// where expandRows() took it from.
export function compileRows(rows, places = []) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('rows: must be a list of rows, such as {"op":"normal","in":"height","strength":12}');
  if (rows.length > MAX_ROWS) throw new Error(`rows: has ${rows.length} rows, the limit is ${MAX_ROWS}`);
  const placeOf = i => places[i] ?? {from: '', row: i, nameOf: id => id};
  // Row k as a message about row i writes it.
  const other = (k, i) => `rows[${placeOf(k).row}]${placeOf(k).from === placeOf(i).from ? '' : ` of ${placeOf(k).owner ?? 'the material'}`}`;
  // First what each row reads and makes, so that a value's last use is known.
  const values = new Map();
  let warped = 0, reach = 0;
  const steps = rows.map((row, i) => {
    const {from, row: at, nameOf} = placeOf(i), place = `${from}rows[${at}]`;
    if (!isObject(row)) throw new Error(`${place}: is ${show(row)}, must be an object`);
    if (typeof row.op !== 'string' || !Object.hasOwn(OPERATORS, row.op))
      throw new Error(`${place}: unknown op ${show(row.op)}, must be one of ${Object.keys(OPERATORS).join(', ')}`);
    const where = `${place} ${row.op}`, {code, result, inputs, params} = OPERATORS[row.op];
    const mayWarp = isPattern(OPERATORS[row.op]) ? ['warp'] : [];
    checkFields(row, [...result ? ['id'] : [], 'op', ...inputs, ...params.map(p => p.name), ...mayWarp],
      [...params.filter(p => p.fallback !== undefined).map(p => p.name), ...mayWarp], where);
    const {warp} = row;
    if (warp !== undefined && !(Array.isArray(warp) && warp.length === 3)) throw new Error(`${where}: warp is ${show(warp)}, must be [dx, dy, amount]`);
    const named = [...inputs.map(input => [input, row[input]]), ...warp ? [['warp[0]', warp[0]], ['warp[1]', warp[1]]] : []];
    const reads = named.map(([input, id]) => {
      const value = values.get(id);
      if (!value) {
        const later = rows.findIndex((row, k) => k >= i && isObject(row) && row.id !== undefined && row.id === id);
        throw new Error(`${where}: ${input} is ${show(nameOf(id))}, which ${later < 0 ? 'no row makes' : `does not exist before ${other(later, i)}`}`);
      }
      if (value.changed !== undefined) throw new Error(`${where}: ${input} is ${show(nameOf(id))}, which ${other(value.changed, i)} changed into ${show(placeOf(value.changed).nameOf(rows[value.changed].id))}`);
      value.last = i;
      return value;
    });
    const bytes = params.flatMap(p => parameter(p, Object.hasOwn(row, p.name) ? row[p.name] : p.fallback, where));
    const amount = warp && parameter({...WARP.params[0], name: 'warp[2]'}, warp[2], where);
    if (warp && row.op === 'noise' && (warped += row.octaves) > MAX_WARPED)
      throw new Error(`${where}: the material has ${warped} warped octaves of noise, the limit is ${MAX_WARPED}`);
    if (row.op === 'blur' && (reach += row.radius) > MAX_BLUR)
      throw new Error(`${where}: the blurs of the material reach ${reach} together, the limit is ${MAX_BLUR}`);
    let made;
    if (result) {
      if (!validId(row.id)) throw new Error(`${where}: id is ${show(nameOf(row.id))}, must be 1 to 32 lowercase letters, digits, _ or - and start with a letter`);
      if (values.has(row.id)) throw new Error(`${where}: id is ${show(nameOf(row.id))}, which ${other(values.get(row.id).row, i)} has`);
      if (result === 'changed') reads[0].changed = i;
      values.set(row.id, made = {id: row.id, row: i, last: i});
    }
    return {where, code, result, reads, made, bytes, amount};
  });
  const registers = Array(REGISTERS).fill(null), program = [];
  steps.forEach(({where, code, result, reads, made, bytes, amount}, i) => {
    const sources = reads.map(value => registers.indexOf(value));
    // A row reads its inputs before it writes, so its value can replace one of them.
    reads.forEach((value, k) => { if (value.last === i) registers[sources[k]] = null; });
    let target = result === 'changed' ? sources[0] : -1;
    if (result === 'new') {
      target = registers.indexOf(null);
      // Values of two fragments can have the same name.
      const listed = ({id, row}) => placeOf(row).nameOf(id) + (placeOf(row).from === placeOf(i).from ? '' : ` of ${placeOf(row).owner ?? 'the material'}`);
      if (target < 0) throw new Error(`${where}: ${show(placeOf(i).nameOf(made.id))} is live value ${REGISTERS + 1}, the limit is ${REGISTERS}. ` +
        `Still needed: ${registers.map(listed).join(', ')}`);
    }
    if (made && made.last > i) registers[target] = made;
    // Only a pattern has a warp, and it reads nothing else.
    if (amount) program.push(WARP.code, ...sources.splice(0), ...amount);
    program.push(code, ...result === 'new' ? [target] : [], ...sources, ...bytes);
  });
  return Uint8Array.from([...program, 0]);
}

// What the argument of a parameter may be, in words and as a check.
export const TYPES = {
  integer: ['a whole number', Number.isInteger],
  number: ['a number', Number.isFinite],
  color: ['3 whole numbers 0 to 255', v => Array.isArray(v) && v.length === 3 && v.every(x => Number.isInteger(x) && x >= 0 && x <= 255)],
  value: ['the id of an earlier row', (v, made) => made.has(v)],
};
const isParameter = v => typeof v === 'string' && v.startsWith('$');

// base: the folder that has assets/, or a function that gives the text of a material's file by its id,
// or that of a fragment by fragments/<id>.
function readDocument(base, id) {
  const file = `${FOLDER}/${id}.json`;
  let document;
  try {
    document = JSON.parse(typeof base === 'function' ? base(id) : readFileSync(join(base, file), 'utf8'));
  } catch (error) {
    throw new Error(`${file}: ${error.code === 'ENOENT' ? 'does not exist' : error.message}`);
  }
  if (!isObject(document)) throw new Error(`${file}: must be an object`);
  if (document.version !== 1) throw new Error(`${file}: version is ${show(document.version)}, must be 1`);
  return {file, document};
}

// The ids of the materials by layer.
export function readCatalog(base = root) {
  const {file, document} = readDocument(base, 'catalog');
  checkFields(document, ['version', 'layers'], [], file);
  const {layers} = document;
  if (!Array.isArray(layers) || layers.length !== LAYERS.length || !layers.every(id => validId(id)))
    throw new Error(`${file}: layers must be ${LAYERS.length} ids`);
  return layers;
}

function readMaterial(base, id) {
  const {file, document} = readDocument(base, id);
  checkFields(document, ['version', 'id', 'rows'], [], file);
  if (document.id !== id) throw new Error(`${file}: id is ${show(document.id)}, must be ${show(id)}`);
  return {file, rows: document.rows};
}

// A fragment: rows that materials share, its parameters by type and the values that it gives.
export function readFragment(id, base = root) {
  const {file, document} = readDocument(base, FRAGMENTS + id), fail = message => { throw new Error(`${file}: ${message}`); };
  checkFields(document, ['version', 'id', 'parameters', 'exports', 'rows'], [], file);
  const {parameters, exports: given, rows} = document;
  if (document.id !== id) fail(`id is ${show(document.id)}, must be ${show(id)}`);
  if (!isObject(parameters)) fail(`parameters is ${show(parameters)}, must be an object such as {"columns":"integer"}`);
  for (const [name, type] of Object.entries(parameters)) {
    if (!validId(name)) fail(`parameters.${name} is no id, must be 1 to 32 lowercase letters, digits, _ or - and start with a letter`);
    if (typeof type !== 'string' || !Object.hasOwn(TYPES, type)) fail(`parameters.${name} is ${show(type)}, must be one of ${Object.keys(TYPES).join(', ')}`);
  }
  if (!Array.isArray(given) || !given.every(validId) || new Set(given).size < given.length) fail(`exports is ${show(given)}, must be a list of different ids`);
  if (!Array.isArray(rows) || !rows.length) fail('rows: must be a list of rows');
  return {file, parameters, exports: given, rows};
}

// Puts the rows of fragments in the place of those with `use`. Returns
//   rows       one flat list for compileRows(), where each value has a name of its own
//   places     where each row is from: the way there, its number and the fragment, and
//              nameOf(), what that file calls a value
//   fragments  the ids of all that take part
// Names of the material stay as they are. A value within a fragment keeps its own if it
// is free, and else gets a number: only the exports have a name outside.
export function expandRows(rows, base = root) {
  if (!Array.isArray(rows)) return {rows, places: [], fragments: []};
  const flat = [], places = [], values = [], made = new Set(), fragments = new Set();
  class Value { constructor(name, own) { this.name = name; this.own = own; values.push(this); } }

  // from: the way to these rows, for messages. chain: the fragments on it. args: by parameter.
  function expand(rows, {from = '', chain = [], names = new Map(), args}) {
    const owner = chain.at(-1);
    const valueOf = name => names.get(name) ?? names.set(name, new Value(name, !owner)).get(name);
    const nameOf = id => [...names].find(([, value]) => value.id === id)?.[0] ?? id;
    rows.forEach((row, i) => {
      const place = `${from}rows[${i}]`, uses = isObject(row) && Object.hasOwn(row, 'use'), where = `${place} ${uses ? 'use' : row?.op}`;
      // A field with the arguments in place of $names.
      const filled = (field, v) => {
        if (Array.isArray(v)) return v.map((x, k) => filled(`${field}[${k}]`, x));
        if (!args || !isParameter(v)) return v;
        if (!Object.hasOwn(args, v.slice(1))) throw new Error(`${where}: ${field} is ${show(v)}, which is not one of the parameters: ${Object.keys(args).join(', ') || 'there are none'}`);
        return args[v.slice(1)];
      };
      if (uses) return include(row, {from: `${place} → `, where, chain, valueOf, filled});
      let next = row;
      if (isObject(row)) {
        const reads = Object.hasOwn(OPERATORS, row.op) ? OPERATORS[row.op].inputs : [], named = v => typeof v === 'string' ? valueOf(v) : v;
        next = Object.fromEntries(Object.entries(row).map(([field, v]) => {
          if (field === 'id') return [field, named(v)];
          if (field === 'op') return [field, v];
          const value = filled(field, v);
          return [field, reads.includes(field) ? named(value) : field === 'warp' && Array.isArray(value) ? value.map(named) : value];
        }));
        if (next.id instanceof Value) made.add(next.id);
      }
      flat.push(next);
      places.push({from, row: i, owner, nameOf});
      // Fragments that use others twice double at each step, so this stops them early.
      if (owner && flat.length > MAX_ROWS) throw new Error(`rows: has more than ${MAX_ROWS} rows with those of its fragments, the limit is ${MAX_ROWS}`);
    });
  }

  function include(row, {from, where, chain, valueOf, filled}) {
    checkFields(row, ['use', 'args', 'as'], ['args', 'as'], where);
    const {use, args = {}, as = {}} = row, fail = message => { throw new Error(`${where}: ${message}`); };
    if (!validId(use)) fail(`use is ${show(use)}, must be the id of a fragment`);
    if (chain.includes(use)) fail(`use is ${show(use)}, which must not use itself: ${[...chain.slice(chain.indexOf(use)), use].join(' uses ')}`);
    if (!isObject(args)) fail(`args is ${show(args)}, must be an object`);
    if (!isObject(as)) fail(`as is ${show(as)}, must be an object`);
    let fragment;
    try { fragment = readFragment(use, base); } catch (error) { throw new Error(from + error.message); }
    const {file, parameters, exports: given, rows} = fragment;
    const extra = (field, names, known) => {
      const name = Object.keys(names).find(name => !known.includes(name));
      if (name !== undefined) fail(`unknown field ${show(`${field}.${name}`)}, ${known.length ? `must be one of ${known.join(', ')}` : `${use} has none`}`);
    };
    extra('args', args, Object.keys(parameters));
    extra('as', as, given);
    const bound = Object.fromEntries(Object.entries(parameters).map(([name, type]) => {
      if (!Object.hasOwn(args, name)) fail(`args.${name} is missing`);
      const [words, fits] = TYPES[type], v = filled(`args.${name}`, args[name]), value = type === 'value' && typeof v === 'string' ? valueOf(v) : v;
      if (!fits(value, made)) fail(`args.${name} is ${show(args[name])}, must be ${words}`);
      return [name, value];
    }));
    for (const [name, to] of Object.entries(as)) if (!validId(to)) fail(`as.${name} is ${show(to)}, must be an id`);
    const names = new Map(given.map(name => [name, valueOf(Object.hasOwn(as, name) ? as[name] : name)])), before = flat.length;
    fragments.add(use);
    expand(rows, {from: `${from}${file}: `, chain: [...chain, use], names, args: bound});
    const own = new Set(flat.slice(before).map(row => row?.id));
    given.forEach((name, i) => { if (!own.has(names.get(name))) throw new Error(`${from}${file}: exports[${i}] is ${show(name)}, which no row makes`); });
  }

  expand(rows, {});
  const taken = new Set(values.filter(({own}) => own).map(({name}) => name));
  for (const value of values) {
    value.id = value.name;
    if (value.own) continue;
    for (let n = 2; taken.has(value.id); n++) value.id = `${value.name.slice(0, 31 - String(n).length)}-${n}`;
    taken.add(value.id);
  }
  const plain = v => v instanceof Value ? v.id : Array.isArray(v) ? v.map(plain) : v;
  return {rows: flat.map(row => isObject(row) ? Object.fromEntries(Object.entries(row).map(([field, v]) => [field, plain(v)])) : row), places, fragments: [...fragments]};
}

// Rows as a file has them, `expanded` with those of its fragments, the ids of these and the bytes.
export function compileSource(rows, base = root) {
  const {rows: expanded, places, fragments} = expandRows(rows, base);
  return {rows, expanded, fragments, bytes: compileRows(expanded, places)};
}

function compileFile(base, {file, rows}) {
  try {
    const compiled = compileSource(rows, base);
    // The normal map would keep what another layer left there.
    if (!compiled.expanded.some(row => row.op === 'normal')) throw new Error('rows: has no normal');
    return compiled;
  } catch (error) {
    throw new Error(`${file}: ${error.message}`);
  }
}

// A material's file, compiled.
export const compileMaterial = (id, base = root) => ({id, ...compileFile(base, readMaterial(base, id))});

// Those of a layer's file.
export const shippedMaterial = (layer, base = root) => compileMaterial(readCatalog(base)[layer], base);

// Every program in layer order, which is how material_program() in src/applications/game/lib.rs finds them.
export function compileMaterials(base = root) {
  return Buffer.concat(readCatalog(base).map(id => compileMaterial(id, base).bytes));
}

// Refuses a mistake in a file that no layer has, which would show only once one does.
function checkOthers(base = root) {
  const ids = folder => {
    const path = join(base, FOLDER, folder);
    // There may be no fragments, and so no folder of them.
    return existsSync(path) ? readdirSync(path).filter(file => file.endsWith('.json')).map(file => file.slice(0, -5)).sort() : [];
  };
  const listed = ['catalog', ...readCatalog(base)];
  for (const id of ids('')) if (!listed.includes(id)) compileMaterial(id, base);
  // What a fragment makes depends on its arguments, so this checks its fields only.
  for (const id of ids(FRAGMENTS)) readFragment(id, base);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const programs = readCatalog().map(id => compileMaterial(id).bytes);
    checkOthers();
    writeFileSync(join(process.argv[2], 'materials.bin'), Buffer.concat(programs));
    writeFileSync(join(process.argv[2], 'materials.txt'), programs.map(({length}) => length + '\n').join(''));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
