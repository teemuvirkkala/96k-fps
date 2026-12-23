// Materials for tools/fit.mjs: how two tiles differ, and how a list of rows changes.
import {deflateRawSync} from 'node:zlib';
import {compileRows, readCatalog, shippedMaterial} from '../compile-materials.mjs';
import {OPERATORS, readsOf} from '../operators.mjs';

// What a target picture can show, and its bytes in the generator's two maps.
export const MAPS = {
  colour: (texels, at, rgb) => texels.albedo.set(rgb, at),
  roughness: (texels, at, [v]) => { texels.albedo[at + 3] = Math.min(255, (255 - v) / .92); },
  metalness: (texels, at, [v]) => { texels.normalMetalEmission[at + 2] = v; },
  emission: (texels, at, [v]) => { texels.normalMetalEmission[at + 3] = v; },
};
// The signals compared, each from 0 to 1, by the map each comes from: brightness,
// two hues, gloss, metalness, emission and the two slopes.
const SIGNALS = ['colour', 'colour', 'colour', 'roughness', 'metalness', 'emission', 'relief', 'relief'];

function signals(a, n, texels) {
  const planes = SIGNALS.map(() => new Float32Array(texels));
  const [bright, warm, green, gloss, metal, glow, slopeX, slopeY] = planes;
  for (let i = 0, k = 0; i < texels; i++, k += 4) {
    const r = a[k], g = a[k + 1], b = a[k + 2];
    bright[i] = (r + g + b) / 765;
    warm[i] = (r - b) / 510 + .5;
    green[i] = (2 * g - r - b) / 1020 + .5;
    gloss[i] = a[k + 3] / 255;
    metal[i] = n[k + 2] / 255;
    glow[i] = n[k + 3] / 255;
    slopeX[i] = n[k] / 255;
    slopeY[i] = n[k + 1] / 255;
  }
  return planes;
}

// Signals in pairs: rust is warm, dull and no metal in the same places, which no
// signal alone tells.
const PAIRS = [[0, 1], [0, 3], [0, 4], [1, 4], [3, 4]];
const BINS = 512, COARSEST = 16;
// What the target does not show keeps the look of the start, but counts for less.
const UNSEEN = .25;

// The share of samples under each level, and their mean distance from `centre`,
// which is their mean if not given.
function distribution(values, centre) {
  const under = new Float64Array(BINS), count = values.length;
  let spread = 0;
  if (centre === undefined) {
    centre = 0;
    for (let i = 0; i < count; i++) centre += values[i];
    centre /= count;
  }
  for (let i = 0; i < count; i++) {
    const v = values[i], bin = v * BINS | 0;
    under[bin < 0 ? 0 : bin >= BINS ? BINS - 1 : bin]++;
    spread += Math.abs(v - centre);
  }
  let sum = 0;
  for (let k = 0; k < BINS; k++) under[k] = (sum += under[k]) / count;
  return {under, spread: spread / count};
}

// The steps between neighbours across, up and diagonally, each from 0 to 1 with .5
// for none, and the plane at half the size.
function halve(plane, side) {
  const half = side / 2, [smaller, across, up, diagonal] = [0, 1, 2, 3].map(() => new Float32Array(half * half));
  for (let y = 0, i = 0; y < half; y++) for (let x = 0; x < half; x++, i++) {
    const at = 2 * (y * side + x), p = plane[at], q = plane[at + 1], r = plane[at + side], s = plane[at + side + 1];
    smaller[i] = (p + q + r + s) / 4;
    across[i] = .5 + (p - q + r - s) / 4;
    up[i] = .5 + (p + q - r - s) / 4;
    diagonal[i] = .5 + (p - q - r + s) / 4;
  }
  return {smaller, steps: [across, up, diagonal]};
}

const mean = values => values.reduce((sum, v) => sum + v, 0) / values.length;

// Everything the comparison needs from one square tile: how the values of each
// signal are spread, and how the steps between neighbours are, at each scale and in
// each direction (a Haar pyramid). Where on the tile they lie does not count.
export function describe({width, albedo, normalMetalEmission}) {
  const planes = signals(albedo, normalMetalEmission, width * width), mixed = new Float32Array(width * width);
  const levels = planes.map(plane => distribution(plane));
  const pairs = PAIRS.flatMap(([p, q]) => [1, -1].map(sign => {
    const a = planes[p], b = planes[q], shift = sign < 0 ? 1 : 0;
    for (let i = 0; i < mixed.length; i++) mixed[i] = (a[i] + sign * b[i] + shift) / 2;
    return distribution(mixed);
  }));
  const detail = planes.map(plane => {
    const bands = [];
    for (let side = width; side > COARSEST; side /= 2) {
      const {smaller, steps} = halve(plane, side);
      for (const values of steps) bands.push(distribution(values, .5));
      plane = smaller;
    }
    return bands;
  });
  return {levels, pairs, detail};
}

// 0 for equal distributions, towards 1 as they part. The distance between them is
// measured against the target's own spread, so faint detail counts as well.
function apart(target, other, floor) {
  let distance = 0;
  for (let k = 0; k < BINS; k++) distance += Math.abs(target.under[k] - other.under[k]);
  distance /= BINS;
  return distance / (distance + target.spread + floor);
}

// From 0 to 1. seen: the maps the target shows, all if not given.
export function difference(target, other, seen) {
  const weight = k => !seen || seen.includes(SIGNALS[k]) ? 1 : UNSEEN;
  let levels = 0, detail = 0, weights = 0;
  SIGNALS.forEach((_, k) => {
    levels += weight(k) * apart(target.levels[k], other.levels[k], .02);
    detail += weight(k) * mean(target.detail[k].map((band, i) => apart(band, other.detail[k][i], .01)));
    weights += weight(k);
  });
  detail /= weights;
  PAIRS.forEach(([p, q], k) => {
    const both = Math.min(weight(p), weight(q)) / 2;
    levels += both * (apart(target.pairs[2 * k], other.pairs[2 * k], .02) + apart(target.pairs[2 * k + 1], other.pairs[2 * k + 1], .02));
    weights += 2 * both;
  });
  return (levels / weights + detail) / 2;
}

// A picture from readPng() as the target's texels, on top of the start's for what
// it does not show. Takes every n-th texel, as the generator does at a smaller size:
// an average would lose the contrast that the generator's own texels keep.
export function pictureTexels(pictures, start) {
  const texels = {...start, albedo: start.albedo.slice(), normalMetalEmission: start.normalMetalEmission.slice()}, side = start.width;
  for (const [map, {name, width, height, rgb}] of Object.entries(pictures)) {
    if (width !== height || width < side || width % side) throw new Error(`${name}: is ${width} by ${height}, must be square with a side of a multiple of ${side}`);
    const step = width / side;
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
      // The generator's first row is at the bottom.
      const from = ((side - 1 - y) * step + (step >> 1)) * width + x * step + (step >> 1);
      MAPS[map](texels, (y * side + x) * 4, rgb.subarray(from * 3, from * 3 + 3));
    }
  }
  return texels;
}

// The packed size of all material programs, with `bytes` for the layer's own.
// Repeated numbers pack well and new ones do not, as in the page.
export function packedSize(layer) {
  const programs = readCatalog().map((id, k) => id === null ? null : shippedMaterial(k).bytes);
  return bytes => deflateRawSync(Buffer.concat(programs.map((own, k) => k === layer ? bytes : own).filter(Boolean)), {level: 9}).length;
}

// Rows to bytes with every rule of the build, so the generator only gets valid programs.
export function compile(rows) {
  const bytes = compileRows(rows);
  if (!rows.some(({op}) => op === 'normal')) throw new Error('rows: has no normal');
  return bytes;
}

const GRID = {scale: 1 / 8, bias: 1 / 32, roughness: .01};

// Another number for a parameter, on the grid its byte can hold.
function number(param, value, random) {
  const {name, min, max} = param, step = GRID[name] ?? 1, most = Math.round((max - min) / step);
  const low = Math.round(min / step), high = low + most;
  // The build cuts scale and bias towards zero, so start from what it keeps.
  const now = param.whole || name === 'roughness' ? Math.round(value / step) : Math.trunc(value / step);
  const free = name === 'seed' || name === 'mode' || random.next() < .1;
  const next = Math.min(high, Math.max(low, free ? low + random.below(most + 1) : now + random.steps(most / 4)));
  return +(next * step).toFixed(5);
}

// The functions below get `free`, whether a row may change.
function changeNumber(rows, random, free) {
  const places = rows.flatMap((row, i) => free(row) ? OPERATORS[row.op].params.map(param => [i, param]) : []);
  if (!places.length) return rows;
  const [i, param] = random.pick(places), {name, size, fallback} = param, value = rows[i][name] ?? fallback;
  let next;
  if (size === 1) next = number(param, value, random);
  else if (random.next() < .5) {
    const by = random.steps(64); // The whole colour, lighter or darker.
    next = value.map(v => Math.min(param.max, Math.max(param.min, v + by)));
  } else {
    const k = random.below(size);
    next = value.map((v, j) => j === k ? number(param, v, random) : v);
  }
  const row = {...rows[i], [name]: next};
  if (next === fallback) delete row[name];
  return rows.with(i, row);
}

const inputsOf = row => OPERATORS[row.op].inputs;
const renamed = (row, from, to) => {
  const copy = {...row};
  for (const input of inputsOf(row)) if (copy[input] === from) copy[input] = to;
  if (copy.warp) copy.warp = copy.warp.map(value => value === from ? to : value);
  return copy;
};

// Without the rows whose value nothing reads.
function used(rows) {
  for (;;) {
    const left = rows.filter((row, i) => row.id === undefined || rows.some((other, k) => k > i && readsOf(other).includes(row.id)));
    if (left.length === rows.length) return rows;
    rows = left;
  }
}

function removeRow(rows, random, free) {
  const i = random.below(rows.length), row = rows[i], rest = rows.toSpliced(i, 1);
  if (!free(row)) return rows;
  if (row.id === undefined) return used(rest);
  // Its readers get what it read, or another value if it read none.
  const others = rows.slice(0, i).map(({id}) => id).filter(Boolean), reads = readsOf(row);
  const instead = random.pick(reads.length ? reads : others);
  return instead === undefined ? rows : used(rest.map((other, k) => k < i ? other : renamed(other, row.id, instead)));
}

const GENERATORS = ['noise', 'cells', 'brick', 'stripe', 'dots'], PAIRED = ['add', 'mul'];
// relief only fits the wall layers, right before a normal (assets/materials/README.md).
const ADDED = Object.keys(OPERATORS).filter(op => op !== 'relief');

// A row of an operator, with the numbers of `like` where it has the same ones.
function newRow(op, id, values, random, like = {}) {
  const {result, inputs, params} = OPERATORS[op], row = {...result && {id}, op};
  for (const input of inputs) row[input] = like[input] ?? random.pick(values);
  for (const param of params) {
    const {name, size, min, max} = param, most = name === 'cells' || name === 'columns' || name === 'rows' || name === 'count' ? 32 : max;
    const draw = () => number(param, min + random.next() * (most - min), random);
    const value = like[name] ?? (size === 1 ? draw() : Array.from({length: size}, draw));
    if (value !== param.fallback) row[name] = value;
  }
  if (like.warp) row.warp = like.warp;
  return row;
}

function freeId(rows, op) {
  let k = 1;
  while (rows.some(({id}) => id === `${op}-${k}`)) k++;
  return `${op}-${k}`;
}

function addRow(rows, random) {
  const at = 1 + random.below(rows.length), op = random.pick(ADDED);
  const values = rows.slice(0, at).map(({id}) => id).filter(Boolean);
  if (!values.length) return rows;
  const row = newRow(op, freeId(rows, op), values, random), next = rows.toSpliced(at, 0, row);
  if (row.id === undefined) return next;
  // One later input reads the new value.
  const readers = next.flatMap((other, k) => k > at ? inputsOf(other).map(input => [k, input]) : []);
  if (!readers.length) return rows;
  const [k, input] = random.pick(readers);
  return used(next.with(k, {...next[k], [input]: row.id}));
}

function swapOperator(rows, random, free) {
  const kinds = [GENERATORS, PAIRED], places = rows.flatMap((row, i) => free(row) ? kinds.filter(kind => kind.includes(row.op)).map(kind => [i, kind]) : []);
  if (!places.length) return rows;
  const [i, kind] = random.pick(places), op = random.pick(kind.filter(other => other !== rows[i].op));
  return rows.with(i, newRow(op, rows[i].id, [], random, rows[i]));
}

function changeInput(rows, random, free) {
  const places = rows.flatMap((row, i) => free(row) ? inputsOf(row).map(input => [i, input]) : []);
  if (!places.length) return rows;
  const [i, input] = random.pick(places), values = rows.slice(0, i).map(({id}) => id).filter(Boolean);
  return used(rows.with(i, {...rows[i], [input]: random.pick(values)}));
}

// One to three changed numbers. With `operators` every third change adds, removes,
// swaps or connects a row instead. The rows with an id in `keep` stay as they are.
// The result can break a rule: compile() decides.
export function change(rows, random, {operators = false, keep = []} = {}) {
  const free = ({id}) => !keep.includes(id);
  if (operators && random.next() < 1 / 3) {
    const next = random.pick([addRow, removeRow, swapOperator, changeInput])(rows, random, free);
    const kept = keep.every(id => JSON.stringify(next.find(row => row.id === id)) === JSON.stringify(rows.find(row => row.id === id)));
    return kept ? next : rows;
  }
  for (let left = 1 + random.below(3); left; left--) rows = changeNumber(rows, random, free);
  return rows;
}
