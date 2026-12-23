// Step 3 of #292: packs the weapons' expanded rows for src/shapes.rs, the
// enemies' row builder with more operators. SHAPES=1..8 builds the page with
// the first so many of STAGES, and only the rows that they can draw. SHAPES=9 also
// puts the enemies through the same loop. Without it the page is as before.
export const STAGES = ['block', 'bevel', 'plate', 'tube', 'rims and bores', 'cable', 'parts', 'warps'];
const OPS = ['block', 'bevel', 'plate', 'tube', 'cable'];
const TWIN = 8, COPY = 16;
const stageOf = ([op, , ...p], owner) => owner ? 7 : op === 'cable' ? 6 : op === 'tube' && (p[7] || p[8]) ? 5 : 1 + OPS.indexOf(op);
const q = x => Math.round(x * 1e5);

function plateGroup(z, x, y) {
  if (x > .89 && y > .28 && Math.abs(z) > .2) return 3;
  if (x > .82 && Math.abs(z) > .27 && y > -.18) return 1;
  if (x > -.71 && x < .19 && Math.abs(z) > .25 && y > .48) return 2;
  return 0;
}
function groupOf(op, p) {
  if (op === 'plate') return plateGroup(p[0], p[3], p[4]);
  if (op === 'block') return plateGroup(p[2], p[0] - p[3] / 2, p[1] - p[4] / 2);
  if (op === 'bevel') return plateGroup(p[2], p[0], p[1] + p[6]);
  return op === 'tube' && p[0] > 1.91 && p[1] > -.12 && Math.abs(p[2]) > .26 ? 1 : 0;
}

// The numbers of a row, and the axis that each moves along, or -1.
function numbers([op, material, ...p], owner) {
  const head = {op: OPS.indexOf(op), layer: material + 10 * groupOf(op, p) + 40 * owner};
  if (op === 'plate') return {...head, v: p.map(q), axes: p.map((_, i) => i === 0 ? 2 : i < 3 ? -1 : i - 3 & 1)};
  if (op === 'cable') return {...head, v: p.flat().map(q), axes: p.flat().map((_, i) => i ? (i - 1) % 3 : -1)};
  if (op === 'block') return {...head, v: [...p, ...p.length < 7 ? [.008] : []].map(q), axes: [0, 1, 2, -1, -1, -1, -1]};
  if (op === 'bevel') return {...head, v: p.map(q), axes: [0, 1, 2, -1, -1, -1, -1]};
  const [x, y, z, r, length, axis = 0, sides = 24, rim = 0, bore = 0] = p;
  // The axis and the sides are plain numbers. What is missing at the end is 0.
  const v = [...[x, y, z, r, length].map(q), axis, sides, q(rim), q(bore)];
  while (!v.at(-1)) v.pop();
  return {...head, v, axes: v.map((_, i) => i < 3 ? i : -1)};
}
const alike = (a, b) => a.op === b.op && a.layer === b.layer && a.v.length === b.v.length;
const flip = row => ({...row, v: row.v.map((x, i) => row.axes[i] === 2 ? 0 - x : x)});
const key = row => [row.op, row.layer, ...row.v].join();
// The step from a to b, if b is a moved.
function stepOf(a, b) {
  if (!alike(a, b)) return null;
  const step = [null, null, null];
  for (const [i, axis] of a.axes.entries()) {
    const d = b.v[i] - a.v[i];
    if (axis < 0 ? d : step[axis] !== null && step[axis] !== d) return null;
    if (axis >= 0) step[axis] = d;
  }
  return step;
}
const moved = (row, step, k) => ({...row, v: row.v.map((x, i) => row.axes[i] < 0 ? x : x + step[row.axes[i]] * k)});

// Folds copies by a constant step and then mirror images into one row, among
// the rows of one assembly. Their order in the mesh does not matter there.
function fold(rows) {
  const out = [], left = [...rows];
  const take = row => { const i = left.findIndex(x => key(x) === key(row)); if (i < 0) return false; left.splice(i, 1); return true; };
  while (left.length) {
    const row = left.shift(), has = new Set(left.map(key));
    let best = {copies: 1, step: [0, 0, 0]};
    for (const other of left) {
      const step = stepOf(row, other);
      if (!step || !step.some(Boolean)) continue;
      let copies = 2;
      while (copies < 15 && has.has(key(moved(row, step, copies)))) copies++;
      if (copies > best.copies) best = {copies, step};
    }
    if (best.copies * (row.v.length + 2) < row.v.length + 9) best = {copies: 1, step: [0, 0, 0]};
    const run = Array.from({length: best.copies}, (_, k) => moved(row, best.step, k));
    run.slice(1).forEach(take);
    const twin = run.every(r => key(flip(r)) !== key(r) && left.some(x => key(x) === key(flip(r))));
    if (twin) run.forEach(r => take(flip(r)));
    out.push({...row, ...best, twin});
  }
  return out;
}

const varint = n => {
  const out = [], zz = n => (n << 1 ^ n >> 31) >>> 0;
  let x = n % 100 ? zz(n) * 2 : zz(n / 100) * 2 + 1;
  do { out.push(x & 127 | (x > 127 ? 128 : 0)); x >>>= 7; } while (x);
  return out;
};
const sidesOf = row => row.op === 3 ? row.v[6] : row.op === 2 ? (row.v.length - 3) / 2 : row.op === 1 ? 8 : 4;
function verticesOf(row) {
  if (row.op === 4) return 32 * 10 * 6;
  const n = sidesOf(row), edge = row.op === 3 ? row.v[7] : row.v[row.op === 2 ? 2 : 6];
  return n * 6 + (edge ? n * 12 : 0) + (row.op === 3 && row.v[8] ? n * 18 : (n - 2) * 6);
}

export function pack(assemblies, modes, stage) {
  const bytes = [], ranges = [], warps = [];
  let vertices = 0, rows = 0;
  const put = (list, owner) => {
    for (const row of fold(list.filter(r => stageOf(r, owner) <= stage).map(r => numbers(r, owner)))) {
      const v = [...row.v, ...row.copies > 1 ? row.step : []];
      bytes.push(row.op | (row.twin ? TWIN : 0) | row.copies * COPY, row.layer, v.length, ...v.flatMap(varint));
      vertices += verticesOf(row) * row.copies * (row.twin ? 2 : 1);
      rows++;
    }
  };
  for (const assembly of assemblies) {
    const start = vertices;
    put(assembly, 0);
    ranges.push([start, vertices]);
  }
  modes.forEach((mode, i) => put(mode.parts, i + 1));
  if (stage >= 8) modes.forEach((mode, i) => mode.warps.forEach(([kind, axis, along, ...f]) => warps.push([i, kind, axis, along, ...f])));
  return {bytes: Uint8Array.from(bytes), ranges, vertices, rows, warps};
}
