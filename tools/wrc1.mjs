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

export const MAGIC = [0x57, 0x52, 0x43, 0x31]; // WRC1
export const VERSION = 1;
export const MAX_DEPTH = 8;
export const MAX_REPEAT = 32;
export const MAX_WARPS = 32;
export const MAX_VERTICES = 100000;
export const OPS = Object.freeze({END: 0, MATERIAL: 16, PLATE: 2, BLOCK: 3, TUBE: 4,
  CABLE: 5, TRANSFORM: 6, MIRROR: 7, REPEAT: 8, PART: 9, BEVEL: 10});

const SCALE = 100000;
const q = (x) => {
  if (!Number.isFinite(x) || Math.abs(x) > REACH) throw new Error(`recipe number out of range: ${x}`);
  const n = Math.round(x * SCALE);
  return n;
};
const zz = (n) => (n << 1 ^ n >> 31) >>> 0;
// Multiples of 0.001 model units, most authored values, drop two digits
// behind the low bit.
const varint = (n) => {
  const out = [];
  let x = n % 100 ? zz(n) * 2 : zz(n / 100) * 2 + 1;
  do { out.push(x & 127 | (x > 127 ? 128 : 0)); x >>>= 7; } while (x);
  return out;
};
const u16 = (n) => [n & 255, n >> 8 & 255];

// Tokens keep each quantized value with the axis it moves along (-1 for
// sizes), so the compiler can find rows that are translated copies.
class Writer {
  constructor() { this.bytes = []; this.tokens = []; }
  op(n) { this.raw(n); }
  raw(...n) { this.bytes.push(...n); this.tokens.push(...n); }
  v(n) { this.bytes.push(...varint(n)); this.tokens.push(...varint(n)); }
  q(n, axis = -1) { const x = q(n); this.bytes.push(...varint(x)); this.tokens.push({x, axis}); }
  append(w) { this.bytes.push(...w.bytes); this.tokens.push(...w.tokens); }
}

function plateGroup(z, xy) {
  if (xy[0] > 0.89 && xy[1] > 0.28 && Math.abs(z) > 0.2) return 3;
  if (xy[0] > 0.82 && Math.abs(z) > 0.27 && xy[1] > -0.18) return 1;
  if (xy[0] > -0.71 && xy[0] < 0.19 && Math.abs(z) > 0.25 && xy[1] > 0.48) return 2;
  return 0;
}

function primitive(writer, name, args) {
  const [material, ...p] = args;
  const arity = {tube: [5,6,7,8,9], block: [6,7], bevel: [7], cable: [5]};
  if (name === 'plate' ? p.length < 9 || p.length > 131 || !(p.length % 2) : !arity[name]?.includes(p.length))
    throw new Error('invalid operation or arity ' + name);
  if (name === 'cable' && !p.slice(1).every(key => Array.isArray(key) && key.length === 3))
    throw new Error('invalid cable keys');
  if (name === 'tube') {
    const {3: r, 4: len, 5: axis = 0, 6: segments = 24, 7: rim = 0, 8: bore = 0} = p;
    if (![0, 1, 2].includes(axis) || !Number.isInteger(segments) || segments < 3 || segments > 64)
      throw new Error('invalid tube axis or segments');
    if (!(rim >= 0 && rim * 2 < len && rim < r / 2)) throw new Error('invalid tube rim chamfer');
    // Quantize first: Rust compares the decoded values.
    if (p.length > 8 && !(q(bore) > 0 && q(bore) < q(r) - q(rim))) throw new Error('invalid tube bore');
  }
  if (name === 'bevel' && (p.slice(3).some(x => x <= 0) || p[6]*2 >= Math.min(p[3], p[4])))
    throw new Error('invalid bevel dimensions');
  let group = 0;
  if (name === 'plate') group = plateGroup(p[0], p.slice(3));
  if (name === 'block') group = plateGroup(p[2], [p[0] - p[3] / 2, p[1] - p[4] / 2]);
  if (name === 'bevel') group = plateGroup(p[2], [p[0], p[1] + p[6]]);
  if (name === 'tube' && p[0] > 1.91 && p[1] > -0.12 && Math.abs(p[2]) > 0.26) group = 1;
  if (!isMaterial(material)) throw new Error(`bad material ${material}`);
  writer.op(OPS.MATERIAL + material * 4 + group);
  switch (name) {
    case 'plate': {
      const [z, d, e, ...xy] = p;
      if (xy.length < 6 || xy.length % 2) throw new Error('plate requires at least three points');
      writer.op(OPS.PLATE); writer.raw(xy.length / 2); writer.q(z, 2); writer.q(d); writer.q(e);
      xy.forEach((x, i) => writer.q(x, i & 1));
      break;
    }
    case 'block': {
      const [x, y, z, w, h, d, e = 0.008] = p;
      writer.op(OPS.BLOCK); [x, y, z, w, h, d, e].forEach((x, i) => writer.q(x, i < 3 ? i : -1));
      break;
    }
    case 'tube': {
      // A rim chamfer sets the high bit of the segment count and follows it.
      // A bore radius sets bit 2 of the axis and follows the chamfer.
      const [x, y, z, r, len, axis = 0, n = 24, rim = 0, bore = 0] = p;
      writer.op(OPS.TUBE); [x, y, z, r, len].forEach((x, i) => writer.q(x, i < 3 ? i : -1));
      writer.raw(bore ? axis | 4 : axis, rim ? n | 128 : n);
      if (rim) writer.q(rim);
      if (bore) writer.q(bore);
      break;
    }
    case 'bevel': {
      writer.op(OPS.BEVEL); p.forEach((x, i) => writer.q(x, i < 3 ? i : -1));
      break;
    }
    case 'cable': {
      const [r, ...keyPoints] = p;
      const keys = keyPoints.flat();
      if (keys.length !== 12) throw new Error('cable requires four cubic keys');
      writer.op(OPS.CABLE); writer.q(r); keys.forEach((x, i) => writer.q(x, i % 3));
      break;
    }
    default: throw new Error(`unknown primitive ${name}`);
  }
}

function part(writer, owner, name, args) {
  const body = new Writer();
  primitive(body, name, args);
  writer.op(OPS.PART); writer.raw(owner, ...u16(body.bytes.length)); writer.append(body);
}

// The row with its authored z negated, as the second copy of a MIRROR body
// decodes it. The quantized value keeps the negation exact.
function mirrored([name, ...args]) {
  const flip = z => -q(z) / SCALE;
  if (name === 'plate') args[1] = flip(args[1]);
  else if (name === 'cable') for (let k = 2; k < 6; k++) args[k] = [args[k][0], args[k][1], flip(args[k][2])];
  else args[3] = flip(args[3]);
  return [name, ...args];
}

function encodeRow([name, ...args], owner) {
  const body = new Writer();
  if (owner === undefined) primitive(body, name, args);
  else part(body, owner, name, args);
  body.vertices = parseSequence(body.bytes, 0, body.bytes.length, 0, {slots: 4}).vertices;
  return body;
}

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
// Whether row b is row a moved by k steps.
const moved = (a, b, k, step) => a.length === b.length && a.every((x, i) => typeof x === 'number' ? x === b[i] :
  typeof b[i] === 'object' && b[i].axis === x.axis && b[i].x === x.x + (x.axis < 0 ? 0 : k * step[x.axis]));
const size = (rows) => rows.reduce((n, row) => n + row.bytes.length, 0);

function stepOf(first, second) {
  const step = [0, 0, 0];
  for (let r = 0; r < first.length; r++) {
    if (first[r].tokens.length !== second[r].tokens.length) return null;
    for (const [i, t] of first[r].tokens.entries())
      if (typeof t === 'object' && t.axis >= 0 && !step.seen?.[t.axis]) {
        (step.seen ??= [])[t.axis] = true;
        step[t.axis] = second[r].tokens[i].x - t.x;
      }
  }
  return step.every(x => Math.abs(x) <= 8 * SCALE) ? step.slice(0, 3) : null;
}

// At each row, take the MIRROR or REPEAT that saves the most bytes. MIRROR
// covers a run whose second half is the first with z negated, such as the
// two sides of the receiver. REPEAT covers copies of a run moved by a
// constant step. Bodies are compacted the same way. Repeat whole PART
// records so each missing ring collapses independently. The mesh keeps the order
// of the rows. Returns the vertices of each.
function emitRows(writer, rows, path, owner, compact) {
  const encoded = rows.map((row, i) => {
    try { return encodeRow(row, owner); } catch (e) { throw new Error(path + '[' + i + '] ' + e.message); }
  });
  const flipped = compact ? rows.map(row => encodeRow(mirrored(row), owner)) : [];
  emitRuns(writer, encoded, flipped, compact);
  return encoded.map(row => row.vertices);
}

function emitRuns(writer, encoded, flipped, compact) {
  for (let i = 0; i < encoded.length;) {
    let best = {saved: 0};
    for (let n = compact ? encoded.length - i >> 1 : 0; n > 0; n--) {
      let ok = true;
      for (let j = 0; ok && j < n; j++) ok = same(flipped[i + j].bytes, encoded[i + n + j].bytes);
      if (!ok) continue;
      const saved = size(encoded.slice(i + n, i + 2 * n)) - 3;
      if (saved > best.saved) best = {saved, body: n, copies: 2};
      break;
    }
    for (let m = 1; compact && m <= 8 && i + 2 * m <= encoded.length; m++) {
      const body = encoded.slice(i, i + m), step = stepOf(body, encoded.slice(i + m, i + 2 * m));
      if (!step) continue;
      let n = 1;
      while (n < MAX_REPEAT && i + (n + 1) * m <= encoded.length &&
        body.every((row, r) => moved(row.tokens, encoded[i + n * m + r].tokens, n, step))) n++;
      const header = 4 + step.reduce((k, x) => k + varint(x).length, 0);
      const saved = size(encoded.slice(i + m, i + n * m)) - header;
      if (n > 1 && saved > best.saved) best = {saved, body: m, copies: n, step};
    }
    if (!best.body) {
      writer.raw(...encoded[i++].bytes);
      continue;
    }
    const body = new Writer();
    emitRuns(body, encoded.slice(i, i + best.body), flipped.slice(i, i + best.body), compact);
    if (best.step) { writer.op(OPS.REPEAT); writer.raw(best.copies); best.step.forEach(x => writer.v(x)); }
    else writer.op(OPS.MIRROR);
    writer.raw(...u16(body.bytes.length), ...body.bytes);
    i += best.body * best.copies;
  }
}

function compilePayload(modes, compact, rows, ranges) {
  if (modes.flatMap(m => m.warps).length > MAX_WARPS) throw new Error('too many warps');
  const writer = new Writer();
  // TRANSFORM is the ordered, configuration-specific base warp table. It is
  // intentionally separate from geometry so the same stream serves both guns.
  modes.forEach((weapon, config) => weapon.warps.forEach(([kind, axis, along, from, to, amount]) => {
    writer.op(OPS.TRANSFORM); writer.raw(config, kind, axis, along);
    writer.q(from); writer.q(to); writer.q(amount);
  }));
  let start = 0;
  const place = counts => rows.push(counts.map(vertices => [start, start += vertices]));
  splitrail(ring).forEach((assembly, i) => {
    const from = start;
    place(emitRows(writer, assembly, 'base[' + i + ']', undefined, compact));
    ranges.push([from, start]);
  });
  modes.forEach((mode, owner) => place(emitRows(writer, mode.parts, mode.id + '.parts', owner, compact)));
  if (writer.bytes.length >= 65535) throw new Error('recipe exceeds u16');
  writer.op(OPS.END);
  return Uint8Array.from(writer.bytes);
}

// ranges: the first vertex of each base assembly and the one past its last. rows:
// the same for each expanded row, in a list for each base assembly and then for the
// parts of each mode.
export function compile({modes, compact = true}) {
  const rows = [], ranges = [];
  const payload = compilePayload(modes, compact, rows, ranges);
  const out = new Uint8Array(8 + payload.length);
  out.set(MAGIC, 0); out[4] = VERSION; out[5] = MAX_DEPTH;
  new DataView(out.buffer).setUint16(6, payload.length, true);
  out.set(payload, 8);
  const report = validate(out, modes.length);
  return {bytes: out, report, rows, ranges};
}

function reader(bytes, start, end) {
  let i = start;
  const take = () => { if (i >= end) throw new Error('truncated recipe'); return bytes[i++]; };
  const raw = () => take();
  const u16v = () => { const a = take(), b = take(); return a | b << 8; };
  const v = () => {
    let x = 0, shift = 0;
    for (let n = 0; n < 5; n++) {
      const b = take();
      if (shift === 28 && b > 15) throw new Error('recipe integer overflow');
      x |= (b & 127) << shift;
      if (!(b & 128)) {
        const z = x >>> 1 & 0x7fffffff, signed = (z >>> 1 ^ -(z & 1)) * (x & 1 ? 100 : 1);
        if (Math.abs(signed) > 8 * SCALE) throw new Error('coordinate out of range');
        return signed;
      }
      shift += 7;
    }
    throw new Error('recipe integer overflow');
  };
  return {get i() { return i; }, raw, u16: u16v, v, q: () => v() / SCALE,
    bytes: (n) => { if (!n || n > end - i) throw new Error('truncated recipe block'); const s = i; i += n; return [s, i]; },
    end: () => end};
}

function countPlate(points, bevel, bore) { return points * 6 + (bevel ? points * 12 : 0) + (bore ? points * 18 : (points - 2) * 6); }
function parseSequence(bytes, start, end, depth, state, repeatFactor = 1) {
  if (depth > (state.depth ?? MAX_DEPTH)) throw new Error('recipe recursion limit');
  const r = reader(bytes, start, end);
  let vertices = 0, operations = 0, parts = 0;
  while (r.i < end) {
    const op = r.raw(); operations += repeatFactor;
    if (op === OPS.END) throw new Error('END inside recipe block');
    if (op >= OPS.MATERIAL) {
      if (op > OPS.MATERIAL + 39) throw new Error('invalid material or motion group');
      state.material = op - OPS.MATERIAL >> 2; state.group = op & 3;
      continue;
    }
    switch (op) {
      case OPS.TRANSFORM: {
        const config = r.raw(), kind = r.raw(), axis = r.raw(), along = r.raw();
        const from = r.q(), to = r.q(), amount = r.q();
        if (config >= state.slots || kind > 1 || axis > 2 || along > 2 || from === to || !Number.isFinite(amount))
          throw new Error('invalid transform reference');
        if (depth || ++state.transforms > MAX_WARPS) throw new Error('invalid transform count');
        break;
      }
      case OPS.PLATE: {
        const n = r.raw(), z = r.q(), d = r.q(), e = r.q();
        if (n < 3 || n > 64 || d <= 0 || e < 0 || Math.abs(z) > 8) throw new Error('invalid plate dimensions');
        for (let i = 0; i < n * 2; i++) { const x = r.q(); if (!Number.isFinite(x) || Math.abs(x) > 8) throw new Error('invalid plate point'); }
        vertices += countPlate(n, e > 0) * repeatFactor;
        break;
      }
      case OPS.BLOCK: case OPS.BEVEL: {
        const values = Array.from({length: 7}, () => r.q());
        if (values[3] <= 0 || values[4] <= 0 || values[5] <= 0 || values[6] < 0) throw new Error('invalid block dimensions');
        vertices += countPlate(op === OPS.BEVEL ? 8 : 4, values[6] > 0) * repeatFactor;
        break;
      }
      case OPS.TUBE: {
        const values = Array.from({length: 5}, () => r.q()), flags = r.raw(), bits = r.raw();
        const axis = flags & ~4, n = bits & 127, rim = bits & 128 ? r.q() : 0, bore = flags & 4 ? r.q() : 0;
        if (values[3] <= 0 || values[4] <= 0 || axis > 2 || n < 3 || n > 64 || rim < 0 ||
            flags & 4 && !(bore > 0 && bore < values[3] - rim))
          throw new Error('invalid tube dimensions');
        vertices += countPlate(n, rim > 0, bore > 0) * repeatFactor;
        break;
      }
      case OPS.CABLE: {
        const radius = r.q();
        for (let i = 0; i < 12; i++) r.q();
        if (radius <= 0) throw new Error('invalid cable radius');
        vertices += 32 * 10 * 6 * repeatFactor;
        break;
      }
      case OPS.MIRROR: {
        const [s, e] = r.bytes(r.u16());
        const nested = parseSequence(bytes, s, e, depth + 1, {...state}, repeatFactor * 2);
        vertices += nested.vertices; operations += nested.operations; parts += nested.parts;
        break;
      }
      case OPS.REPEAT: {
        const count = r.raw(), dx = r.q(), dy = r.q(), dz = r.q(), len = r.u16();
        if (count < 1 || count > MAX_REPEAT || ![dx, dy, dz].every(Number.isFinite)) throw new Error('invalid repeat');
        const [s, e] = r.bytes(len);
        const nested = parseSequence(bytes, s, e, depth + 1, {...state}, repeatFactor * count);
        vertices += nested.vertices; operations += nested.operations; parts += nested.parts;
        break;
      }
      case OPS.PART: {
        const owner = r.raw(), len = r.u16();
        if (owner >= state.slots) throw new Error('invalid part owner reference');
        const [s, e] = r.bytes(len);
        const nested = parseSequence(bytes, s, e, depth + 1, {...state, owner}, repeatFactor);
        vertices += nested.vertices; operations += nested.operations; parts += repeatFactor + nested.parts;
        break;
      }
      default: throw new Error(`unknown recipe opcode ${op}`);
    }
  }
  if (r.i !== end) throw new Error('recipe block boundary mismatch');
  return {vertices, operations, parts};
}

export function validate(bytes, slots = 2) {
  if (!(bytes instanceof Uint8Array)) bytes = Uint8Array.from(bytes);
  if (bytes.length < 9 || !MAGIC.every((x, i) => bytes[i] === x) || bytes[4] !== VERSION)
    throw new Error('invalid recipe header');
  if (bytes[5] > MAX_DEPTH) throw new Error('invalid recursion bound');
  const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(6, true);
  if (length !== bytes.length - 8) throw new Error('recipe length mismatch');
  const end = bytes.length;
  if (bytes[end - 1] !== OPS.END) throw new Error('recipe is not terminated');
  const result = parseSequence(bytes, 8, end - 1, 0, {slots, depth: bytes[5], material: 0, group: 0, owner: 255, transforms: 0});
  if (result.operations > 65535) throw new Error('expanded instruction limit');
  if (result.vertices > MAX_VERTICES) throw new Error(`expanded recipe is ${result.vertices} vertices`);
  return {...result, byteLength: bytes.length};
}
