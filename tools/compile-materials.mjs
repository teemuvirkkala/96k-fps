// Compiles assets/materials into the programs that src/materials.rs runs:
//
//   node tools/compile-materials.mjs <folder>    writes materials.bin there
//
// Rows keep their order. Each value gets the lowest free register, which is free
// again after the last row that uses the value. See docs/adr/0088-material-rows.md.
import {readFileSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {LAYERS, MAX_BLUR, MAX_ROWS, MAX_WARPED, OPERATORS, REGISTERS, WARP, isPattern, range} from './operators.mjs';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const FOLDER = 'assets/materials';
const EMPTY = LAYERS.indexOf('empty');
const WALLS = 1; // Its program also makes the wall layers after the listed ones.

const show = JSON.stringify;
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const validId = v => typeof v === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(v);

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

// The bytes of a list of rows, END included. Errors name the row, counted from 0.
export function compileRows(rows) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('rows: must be a list of rows, such as {"op":"normal","in":"height","strength":12}');
  if (rows.length > MAX_ROWS) throw new Error(`rows: has ${rows.length} rows, the limit is ${MAX_ROWS}`);
  // First what each row reads and makes, so that a value's last use is known.
  const values = new Map();
  let warped = 0, reach = 0;
  const steps = rows.map((row, i) => {
    if (!isObject(row)) throw new Error(`rows[${i}]: is ${show(row)}, must be an object`);
    if (typeof row.op !== 'string' || !Object.hasOwn(OPERATORS, row.op))
      throw new Error(`rows[${i}]: unknown op ${show(row.op)}, must be one of ${Object.keys(OPERATORS).join(', ')}`);
    const where = `rows[${i}] ${row.op}`, {code, result, inputs, params} = OPERATORS[row.op];
    const mayWarp = isPattern(OPERATORS[row.op]) ? ['warp'] : [];
    checkFields(row, [...result ? ['id'] : [], 'op', ...inputs, ...params.map(p => p.name), ...mayWarp],
      [...params.filter(p => p.fallback !== undefined).map(p => p.name), ...mayWarp], where);
    const {warp} = row;
    if (warp !== undefined && !(Array.isArray(warp) && warp.length === 3)) throw new Error(`${where}: warp is ${show(warp)}, must be [dx, dy, amount]`);
    const named = [...inputs.map(input => [input, row[input]]), ...warp ? [['warp[0]', warp[0]], ['warp[1]', warp[1]]] : []];
    const reads = named.map(([input, id]) => {
      const value = values.get(id);
      if (!value) {
        const later = rows.findIndex((other, k) => k >= i && isObject(other) && other.id !== undefined && other.id === id);
        throw new Error(`${where}: ${input} is ${show(id)}, which ${later < 0 ? 'no row makes' : `does not exist before rows[${later}]`}`);
      }
      if (value.changed !== undefined) throw new Error(`${where}: ${input} is ${show(id)}, which rows[${value.changed}] changed into ${show(rows[value.changed].id)}`);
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
      if (!validId(row.id)) throw new Error(`${where}: id is ${show(row.id)}, must be 1 to 32 lowercase letters, digits, _ or - and start with a letter`);
      if (values.has(row.id)) throw new Error(`${where}: id is ${show(row.id)}, which rows[${values.get(row.id).row}] has`);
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
      if (target < 0) throw new Error(`${where}: ${show(made.id)} is live value ${REGISTERS + 1}, the limit is ${REGISTERS}. ` +
        `Still needed: ${registers.map(value => value.id).join(', ')}`);
    }
    if (made && made.last > i) registers[target] = made;
    // Only a pattern has a warp, and it reads nothing else.
    if (amount) program.push(WARP.code, ...sources.splice(0), ...amount);
    program.push(code, ...result === 'new' ? [target] : [], ...sources, ...bytes);
  });
  return Uint8Array.from([...program, 0]);
}

function readDocument(base, id) {
  const file = `${FOLDER}/${id}.json`;
  let document;
  try {
    document = JSON.parse(readFileSync(join(base, file), 'utf8'));
  } catch (error) {
    throw new Error(`${file}: ${error.code === 'ENOENT' ? 'does not exist' : error.message}`);
  }
  if (!isObject(document)) throw new Error(`${file}: must be an object`);
  if (document.version !== 1) throw new Error(`${file}: version is ${show(document.version)}, must be 1`);
  return {file, document};
}

// The ids of the materials by layer, null where a layer is empty.
export function readCatalog(base = root) {
  const {file, document} = readDocument(base, 'catalog');
  checkFields(document, ['version', 'layers'], [], file);
  const {layers} = document;
  if (!Array.isArray(layers) || layers.length !== EMPTY + 2 || !layers.every((id, i) => i === EMPTY ? id === null : validId(id)))
    throw new Error(`${file}: layers must be ${EMPTY + 2} ids, with null for layer ${EMPTY}`);
  return layers;
}

function readMaterial(base, id) {
  const {file, document} = readDocument(base, id);
  checkFields(document, ['version', 'id', 'rows'], [], file);
  if (document.id !== id) throw new Error(`${file}: id is ${show(document.id)}, must be ${show(id)}`);
  return {file, rows: document.rows};
}

function compileFile({file, rows}) {
  try {
    const bytes = compileRows(rows);
    // The normal map would keep what another layer left there.
    if (!rows.some(row => row.op === 'normal')) throw new Error('rows: has no normal');
    return bytes;
  } catch (error) {
    throw new Error(`${file}: ${error.message}`);
  }
}

// The rows and bytes of a layer's file, or nothing for the empty layer.
export function shippedMaterial(layer, base = root) {
  const layers = readCatalog(base), id = layers[layer < layers.length ? layer : WALLS];
  if (id === null) return;
  const material = readMaterial(base, id);
  return {id, rows: material.rows, bytes: compileFile(material)};
}

// Every program in layer order, which is how material_program() in src/lib.rs finds them.
export function compileMaterials(base = root) {
  return Buffer.concat(readCatalog(base).filter(id => id !== null).map(id => compileFile(readMaterial(base, id))));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    writeFileSync(join(process.argv[2], 'materials.bin'), compileMaterials());
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
