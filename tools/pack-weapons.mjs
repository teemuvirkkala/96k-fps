// Packs the rows of the weapons for src/applications/game/weapon_rows.rs, whose first lines describe the bytes.
import {splitrail} from '../src/applications/game/splitrail.js';
import {REACH, material as isMaterial} from '../src/applications/game/weapon-fields.js';

// Match the single-precision ring used by the Splitrail lamp fasteners.
const PI = Math.PI;
const f = Math.fround;
function sin32(x) {
  let t = f(f(x) * f(1 / (2 * 3.14159265)));
  t = f(t - f(Math.floor(f(t + 0.5))));
  const y = f(f(8 * t) - f(f(16 * t) * Math.abs(t)));
  return f(y + f(0.225 * f(f(y * Math.abs(y)) - y)));
}
function cos32(x) { return sin32(f(x + f(3.14159265 / 2))); }

export function ring(n, radius) {
  return Array.from({length: n}, (_, i) => {
    const a = f(f(2 * PI) * f(i / n));
    return [f(radius * cos32(a)), f(radius * sin32(a))];
  });
}

export const MAX_WARPS = 32;
export const MAX_VERTICES = 100000;
const OPS = ['block', 'bevel', 'plate', 'tube', 'cable'];
const TWIN = 8, COPY = 16, MAX_COPIES = 15;
const OWNER = 40; // The layers before the next owner's.
const [BLOCK, BEVEL, PLATE, TUBE, CABLE] = OPS.keys();

const SCALE = 100000;
const q = x => {
  if (!Number.isFinite(x) || Math.abs(x) > REACH) throw new Error(`recipe number out of range: ${x}`);
  // -0 is 0, so that equal rows have equal keys.
  return Math.round(x * SCALE) + 0;
};
const zz = n => (n << 1 ^ n >> 31) >>> 0;
// Multiples of 0.001 units, most authored values, drop two digits behind the low bit.
const varint = n => {
  const out = [];
  let x = n % 100 ? zz(n) * 2 : zz(n / 100) * 2 + 1;
  do { out.push(x & 127 | (x > 127 ? 128 : 0)); x >>>= 7; } while (x);
  return out;
};

function plateGroup(z, x, y) {
  if (x > .89 && y > .28 && Math.abs(z) > .2) return 3;
  if (x > .82 && Math.abs(z) > .27 && y > -.18) return 1;
  if (x > -.71 && x < .19 && Math.abs(z) > .25 && y > .48) return 2;
  return 0;
}

// The motion group that gun.vert moves the row with.
function groupOf(name, p) {
  if (name === 'plate') return plateGroup(p[0], p[3], p[4]);
  if (name === 'block') return plateGroup(p[2], p[0] - p[3] / 2, p[1] - p[4] / 2);
  if (name === 'bevel') return plateGroup(p[2], p[0], p[1] + p[6]);
  return name === 'tube' && p[0] > 1.91 && p[1] > -.12 && Math.abs(p[2]) > .26 ? 1 : 0;
}

function check(name, p) {
  const arity = {tube: [5, 6, 7, 8, 9], block: [6, 7], bevel: [7], cable: [5]};
  if (name === 'plate' ? p.length < 9 || p.length > 131 || !(p.length % 2) : !arity[name]?.includes(p.length))
    throw new Error('invalid operation or arity ' + name);
  if (name === 'cable' && !p.slice(1).every(key => Array.isArray(key) && key.length === 3)) throw new Error('invalid cable keys');
  if (name === 'tube') {
    const {3: r, 4: length, 5: axis = 0, 6: sides = 24, 7: rim = 0, 8: bore = 0} = p;
    if (![0, 1, 2].includes(axis) || !Number.isInteger(sides) || sides < 3 || sides > 64) throw new Error('invalid tube axis or segments');
    if (!(rim >= 0 && rim * 2 < length && rim < r / 2)) throw new Error('invalid tube rim chamfer');
    // Quantize first: Rust compares the decoded values.
    if (p.length > 8 && !(q(bore) > 0 && q(bore) < q(r) - q(rim))) throw new Error('invalid tube bore');
  }
  if (name === 'bevel' && (p.slice(3).some(x => x <= 0) || p[6] * 2 >= Math.min(p[3], p[4]))) throw new Error('invalid bevel dimensions');
}

// A shape as whole numbers. axes: which axis each moves along, or -1 for a size.
function encode([name, material, ...p], owner) {
  check(name, p);
  if (!isMaterial(material)) throw new Error(`bad material ${material}`);
  const op = OPS.indexOf(name), layer = material + 10 * groupOf(name, p) + OWNER * owner, place = [0, 1, 2, -1, -1, -1, -1];
  const row = (v, axes, sizes, bevel) => {
    if (sizes.some(size => size <= 0) || bevel < 0) throw new Error(`invalid ${name} dimensions`);
    return {op, layer, v, axes};
  };
  if (op === PLATE) {
    const v = p.map(q);
    return row(v, v.map((_, i) => i < 3 ? i ? -1 : 2 : i - 3 & 1), [v[1]], v[2]);
  }
  if (op === CABLE) {
    const v = p.flat().map(q);
    return row(v, v.map((_, i) => i ? (i - 1) % 3 : -1), [v[0]], 0);
  }
  if (op !== TUBE) {
    const v = (p.length < 7 ? [...p, .008] : p).map(q);
    return row(v, place, v.slice(3, 6), v[6]);
  }
  // The axis and the sides are plain numbers.
  const [x, y, z, r, length, axis = 0, sides = 24, rim = 0, bore = 0] = p, v = [...[x, y, z, r, length].map(q), axis, sides, q(rim), q(bore)];
  while (!v.at(-1)) v.pop();
  return row(v, v.map((_, i) => i < 3 ? i : -1), [v[3], v[4]], q(rim));
}

function verticesOf({op, v}) {
  if (op === CABLE) return 32 * 10 * 6;
  const n = op === TUBE ? v[6] : op === PLATE ? (v.length - 3) / 2 : op === BEVEL ? 8 : 4;
  const edge = v[op === TUBE ? 7 : op === PLATE ? 2 : 6], bored = op === TUBE && v[8];
  return n * 6 + (edge ? n * 12 : 0) + (bored ? n * 18 : (n - 2) * 6);
}

const key = ({op, layer, v}) => [op, layer, ...v].join();
const flip = row => ({...row, v: row.v.map((x, i) => row.axes[i] === 2 ? 0 - x : x)});
const moved = (row, step, k) => ({...row, v: row.v.map((x, i) => row.axes[i] < 0 ? x : x + step[row.axes[i]] * k)});

// The step from a to b, if b is a moved.
function stepOf(a, b) {
  if (a.op !== b.op || a.layer !== b.layer || a.v.length !== b.v.length) return null;
  const step = [0, 0, 0], seen = [];
  for (const [i, axis] of a.axes.entries()) {
    const d = b.v[i] - a.v[i];
    if (axis < 0 ? d : seen[axis] && step[axis] !== d) return null;
    if (axis >= 0) [step[axis], seen[axis]] = [d, true];
  }
  return step.some(Boolean) && step.every(x => Math.abs(x) <= REACH * SCALE) ? step : null;
}

// Folds the copies of a row by one step, and then the mirror image of each, into it. The mesh of
// a list so has its rows in another order. from: which of the list each copy is, as [itself] or
// [itself, its mirror image].
function fold(list, compact) {
  const out = [], left = new Map(), at = row => left.get(key(row))?.[0];
  list.forEach((row, i) => left.has(key(row)) ? left.get(key(row)).push(i) : left.set(key(row), [i]));
  const take = row => {
    const own = key(row), places = left.get(own), i = places.shift();
    if (!places.length) left.delete(own);
    return i;
  };
  const done = new Set();
  for (const [first, row] of list.entries()) {
    if (done.has(first)) continue;
    take(row);
    let copies = 1, step = [0, 0, 0];
    if (compact) for (const other of list.slice(first + 1)) {
      const by = at(other) !== undefined && stepOf(row, other);
      if (!by) continue;
      let n = 2;
      while (n < MAX_COPIES && at(moved(row, by, n)) !== undefined) n++;
      if (n > copies) [copies, step] = [n, by];
    }
    // The step takes about 7 bytes and a row two more than numbers.
    if (copies * (row.v.length + 2) < row.v.length + 9) copies = 1;
    const run = Array.from({length: copies}, (_, k) => moved(row, step, k)), from = run.map((copy, k) => [k ? take(copy) : first]);
    const twin = compact && run.every(copy => key(flip(copy)) !== key(copy) && at(flip(copy)) !== undefined);
    if (twin) run.forEach((copy, k) => from[k].push(take(flip(copy))));
    from.flat().forEach(i => done.add(i));
    out.push({...row, copies, step, twin, from});
  }
  return out;
}

// ranges: the first vertex of each base assembly and the one past its last. rows:
// the same for each expanded row, in a list for each base assembly and then for the
// parts of each mode. compact: false writes every row by itself.
export function compile({modes, compact = true}) {
  if (modes.flatMap(({warps}) => warps).length > MAX_WARPS) throw new Error('too many warps');
  const bytes = [], rows = [], ranges = [];
  let vertices = 0;
  const put = (list, owner, path) => {
    const start = vertices, own = [];
    const encoded = list.map((row, i) => {
      try { return encode(row, owner); } catch (e) { throw new Error(path + '[' + i + '] ' + e.message); }
    });
    for (const {copies, step, twin, from, ...row} of fold(encoded, compact)) {
      bytes.push(row.op | (twin ? TWIN : 0) | copies * COPY, row.layer, row.v.length, ...[...row.v, ...copies > 1 ? step : []].flatMap(varint));
      for (const i of from.flat()) own[i] = [vertices, vertices += verticesOf(row)];
    }
    rows.push(own);
    return [start, vertices];
  };
  splitrail(ring).forEach((assembly, i) => ranges.push(put(assembly, 0, 'base[' + i + ']')));
  // Rows without copies: they bend the base for one weapon, so they come after it.
  modes.forEach(({warps}, i) => warps.forEach(([kind, axis, along, ...numbers]) =>
    bytes.push(0, OWNER * (i + 1), 6, ...[kind, axis, along, ...numbers.map(q)].flatMap(varint))));
  modes.forEach(({id, parts}, i) => put(parts, i + 1, id + '.parts'));
  if (vertices > MAX_VERTICES) throw new Error(`expanded recipe is ${vertices} vertices`);
  return {bytes: Uint8Array.from(bytes), report: {vertices, parts: modes.flatMap(({parts}) => parts).length}, rows, ranges};
}
