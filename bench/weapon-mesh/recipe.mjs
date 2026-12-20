import {splitrail} from '../../src/splitrail.js';
import {weapons} from '../../src/weapons.js';
import {ring} from './a.mjs';

export const MAGIC = [0x57, 0x52, 0x43, 0x31]; // WRC1
export const VERSION = 1;
export const MAX_DEPTH = 8;
export const MAX_REPEAT = 32;
export const MAX_VERTICES = 100000;
export const OPS = Object.freeze({END: 0, MATERIAL: 1, PLATE: 2, BLOCK: 3, TUBE: 4,
  CABLE: 5, TRANSFORM: 6, MIRROR: 7, REPEAT: 8, PART: 9});

const SCALE = 100000;
const q = (x) => {
  if (!Number.isFinite(x) || Math.abs(x) > 8) throw new Error(`recipe number out of range: ${x}`);
  const n = Math.round(x * SCALE);
  if (n < -800000 || n > 800000) throw new Error(`recipe number out of range: ${x}`);
  return n;
};
const zz = (n) => (n << 1 ^ n >> 31) >>> 0;
const varint = (n) => {
  const out = [];
  let x = zz(n);
  do { out.push(x & 127 | (x > 127 ? 128 : 0)); x >>>= 7; } while (x);
  return out;
};
const u16 = (n) => [n & 255, n >> 8 & 255];

class Writer {
  constructor() { this.bytes = []; }
  op(n) { this.bytes.push(n); }
  raw(...n) { this.bytes.push(...n); }
  v(n) { this.bytes.push(...varint(n)); }
  q(n) { this.v(q(n)); }
  body(op, body) {
    if (body.length > 65535) throw new Error('recipe block is too large');
    this.op(op);
    this.raw(...u16(body.length), ...body);
  }
}

function plateGroup(z, xy) {
  if (xy[0] > 0.89 && xy[1] > 0.28 && Math.abs(z) > 0.2) return 3;
  if (xy[0] > 0.82 && Math.abs(z) > 0.27 && xy[1] > -0.18) return 1;
  if (xy[0] > -0.71 && xy[0] < 0.19 && Math.abs(z) > 0.25 && xy[1] > 0.48) return 2;
  return 0;
}

function primitive(writer, name, args) {
  const [material, ...p] = args;
  let group = 0;
  if (name === 'plate') group = plateGroup(p[0], p.slice(3));
  if (name === 'block') group = plateGroup(p[2], [p[0] - p[3] / 2, p[1] - p[4] / 2]);
  if (name === 'bevel') group = plateGroup(p[2], [p[0], p[1] + p[6]]);
  if (name === 'tube' && p[0] > 1.91 && p[1] > -0.12 && Math.abs(p[2]) > 0.26) group = 1;
  if (!Number.isInteger(material) || material < 0 || material > 8) throw new Error(`bad material ${material}`);
  writer.op(OPS.MATERIAL); writer.raw(material, group);
  switch (name) {
    case 'plate': {
      const [z, d, e, ...xy] = p;
      if (xy.length < 6 || xy.length % 2) throw new Error('plate requires at least three points');
      writer.op(OPS.PLATE); writer.raw(xy.length / 2); writer.q(z); writer.q(d); writer.q(e);
      xy.forEach(x => writer.q(x));
      break;
    }
    case 'block': {
      const [x, y, z, w, h, d, e = 0.008] = p;
      writer.op(OPS.BLOCK); [x, y, z, w, h, d, e].forEach(x => writer.q(x));
      break;
    }
    case 'tube': {
      const [x, y, z, r, len, axis = 0, n = 24] = p;
      writer.op(OPS.TUBE); [x, y, z, r, len].forEach(x => writer.q(x)); writer.raw(axis, n);
      break;
    }
    case 'bevel': {
      const [x, y, z, w, h, d, e] = p;
      const xy = [x, y + e, x + e, y, x + w - e, y, x + w, y + e,
        x + w, y + h - e, x + w - e, y + h, x + e, y + h, x, y + h - e];
      writer.op(OPS.PLATE); writer.raw(8); writer.q(z); writer.q(d); writer.q(e * 0.38);
      xy.forEach(x => writer.q(x));
      break;
    }
    case 'cable': {
      const [r, ...keyPoints] = p;
      const keys = keyPoints.flat();
      if (keys.length !== 12) throw new Error('cable requires four cubic keys');
      writer.op(OPS.CABLE); writer.q(r); keys.forEach(x => writer.q(x));
      break;
    }
    default: throw new Error(`unknown primitive ${name}`);
  }
}

function part(writer, owner, name, args) {
  const body = new Writer();
  primitive(body, name, args);
  writer.op(OPS.PART); writer.raw(owner, ...u16(body.bytes.length), ...body.bytes);
}

export function compilePayload(includeLongrail = true, attachment = weapons[1]) {
  const modes = [weapons[0], attachment];
  const writer = new Writer();
  // TRANSFORM is the ordered, configuration-specific base warp table. It is
  // intentionally separate from geometry so the same stream serves both guns.
  (includeLongrail ? modes : modes.slice(0, 1)).forEach((weapon, config) => weapon.warps.forEach(([kind, axis, along, from, to, amount]) => {
    writer.op(OPS.TRANSFORM); writer.raw(config, kind, axis, along);
    writer.q(from); writer.q(to); writer.q(amount);
  }));
  const baseAssemblies = splitrail(ring);
  for (const assembly of baseAssemblies) for (const [name, ...args] of assembly) primitive(writer, name, args);
  if (includeLongrail) modes.forEach(({parts}, owner) => parts.forEach(([name, ...args]) => part(writer, owner, name, args)));
  writer.op(OPS.END);
  return Uint8Array.from(writer.bytes);
}

export function compile({includeLongrail = true, attachment = weapons[1]} = {}) {
  const payload = compilePayload(includeLongrail, attachment);
  const out = new Uint8Array(8 + payload.length);
  out.set(MAGIC, 0); out[4] = VERSION; out[5] = MAX_DEPTH;
  new DataView(out.buffer).setUint16(6, payload.length, true);
  out.set(payload, 8);
  const report = validate(out);
  return {bytes: out, report};
}

function reader(bytes, start, end) {
  let i = start;
  const take = () => { if (i >= end) throw new Error('truncated recipe'); return bytes[i++]; };
  const raw = () => take();
  const u16v = () => { const a = take(), b = take(); return a | b << 8; };
  const v = () => {
    let x = 0, shift = 0;
    for (let n = 0; n < 5; n++) {
      const b = take(); x |= (b & 127) << shift;
      if (!(b & 128)) {
        const signed = x >>> 1 ^ -(x & 1);
        return signed;
      }
      shift += 7;
    }
    throw new Error('recipe integer overflow');
  };
  return {get i() { return i; }, raw, u16: u16v, v, q: () => v() / SCALE,
    bytes: (n) => { if (n > end - i) throw new Error('truncated recipe block'); const s = i; i += n; return [s, i]; },
    end: () => end};
}

function countPlate(points, bevel) { return points * 6 + (bevel ? points * 12 : 0) + (points - 2) * 6; }
function parseSequence(bytes, start, end, depth, state, repeatFactor = 1) {
  if (depth > MAX_DEPTH) throw new Error('recipe recursion limit');
  const r = reader(bytes, start, end);
  let vertices = 0, operations = 0, parts = 0;
  while (r.i < end) {
    const op = r.raw(); operations++;
    if (op === OPS.END) throw new Error('END inside recipe block');
    switch (op) {
      case OPS.MATERIAL: {
        const material = r.raw(), group = r.raw();
        if (material > 8 || group > 3) throw new Error('invalid material or motion group');
        state.material = material; state.group = group;
        break;
      }
      case OPS.TRANSFORM: {
        const config = r.raw(), kind = r.raw(), axis = r.raw(), along = r.raw();
        const from = r.q(), to = r.q(), amount = r.q();
        if (config >= weapons.length || kind > 1 || axis > 2 || along > 2 || from === to || !Number.isFinite(amount))
          throw new Error('invalid transform reference');
        state.transforms++;
        break;
      }
      case OPS.PLATE: {
        const n = r.raw(), z = r.q(), d = r.q(), e = r.q();
        if (n < 3 || n > 64 || d <= 0 || e < 0 || Math.abs(z) > 8) throw new Error('invalid plate dimensions');
        for (let i = 0; i < n * 2; i++) { const x = r.q(); if (!Number.isFinite(x) || Math.abs(x) > 8) throw new Error('invalid plate point'); }
        vertices += countPlate(n, e > 0) * repeatFactor;
        break;
      }
      case OPS.BLOCK: {
        const values = Array.from({length: 7}, () => r.q());
        if (values[3] <= 0 || values[4] <= 0 || values[5] <= 0 || values[6] < 0) throw new Error('invalid block dimensions');
        vertices += countPlate(4, values[6] > 0) * repeatFactor;
        break;
      }
      case OPS.TUBE: {
        const values = Array.from({length: 5}, () => r.q()), axis = r.raw(), n = r.raw();
        if (values[3] <= 0 || values[4] <= 0 || axis > 2 || n < 3 || n > 64)
          throw new Error('invalid tube dimensions');
        vertices += (12 * n - 12) * repeatFactor;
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
        const axis = r.raw(), len = r.u16();
        if (axis > 2) throw new Error('invalid mirror axis');
        const [s, e] = r.bytes(len);
        const nested = parseSequence(bytes, s, e, depth + 1, {...state}, repeatFactor);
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
        if (owner >= weapons.length) throw new Error('invalid part owner reference');
        const [s, e] = r.bytes(len);
        const nested = parseSequence(bytes, s, e, depth + 1, {...state, owner}, repeatFactor);
        vertices += nested.vertices; operations += nested.operations; parts += 1 + nested.parts;
        break;
      }
      default: throw new Error(`unknown recipe opcode ${op}`);
    }
  }
  if (r.i !== end) throw new Error('recipe block boundary mismatch');
  return {vertices, operations, parts};
}

export function validate(bytes) {
  if (!(bytes instanceof Uint8Array)) bytes = Uint8Array.from(bytes);
  if (bytes.length < 9 || !MAGIC.every((x, i) => bytes[i] === x) || bytes[4] !== VERSION)
    throw new Error('invalid recipe header');
  if (bytes[5] > MAX_DEPTH) throw new Error('invalid recursion bound');
  const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(6, true);
  if (length !== bytes.length - 8) throw new Error('recipe length mismatch');
  const end = bytes.length;
  if (bytes[end - 1] !== OPS.END) throw new Error('recipe is not terminated');
  const result = parseSequence(bytes, 8, end - 1, 0, {material: 0, group: 0, owner: 255, transforms: 0});
  if (result.vertices > MAX_VERTICES) throw new Error(`expanded recipe is ${result.vertices} vertices`);
  return {...result, byteLength: bytes.length};
}
