// node cmp.mjs old.wasm new.wasm : weapons byte for byte (or within limits), crawler as sets of triangles.
import {readFileSync} from 'node:fs';
const root = process.cwd();
const {readLayout} = await import(root + '/tools/layout.mjs');
const {starter} = await import(root + '/test/frame.mjs');
const {VERTEX_STRIDE: S, PTR_ENEMY_MESH} = readLayout(readFileSync('src/layout.rs', 'utf8'));
const [a, b] = process.argv.slice(2).map(f => new WebAssembly.Module(readFileSync(f)));
const inst = m => new WebAssembly.Instance(m).exports;
const [ea, eb] = [inst(a), inst(b)];
for (let k = 0; k < 3; k++) {
  const get = e => { const n = e.weapon_generate(k); return new Float32Array(e.memory.buffer, e.weapon_ptr(), n * 7).slice(); };
  const [x, y] = [get(ea), get(eb)];
  let worst = [0, 0], bad = 0;
  if (x.length !== y.length) { console.log('slot', k, 'VERTICES', x.length / 7, y.length / 7); continue; }
  x.forEach((v, i) => { const d = Math.abs(v - y[i]), c = i % 7; if (c === 6) bad += v !== y[i]; else worst[+(c > 2)] = Math.max(worst[+(c > 2)], d); });
  console.log('slot', k, x.length / 7, 'max position, normal error', worst, 'materials off', bad);
}
const mesh = m => { const w = starter(m)(256); w.draw(w.now + 20); return new Float32Array(w.memory.buffer, w.ptr(PTR_ENEMY_MESH), 1656 * S).slice(); };
const [x, y] = [mesh(a), mesh(b)];
let first = 0;
for (const n of [1188, 180, 72, 216]) {
  // Any triangulation of a face covers the same corners: compare corner by corner, and the winding.
  const corners = m => Array.from({length: n}, (_, i) => [...m.subarray((first + i) * S, (first + i + 1) * S)]);
  const [p, q] = [corners(x), corners(y)];
  const far = (u, v) => Math.max(...u.map((c, i) => Math.abs(c - v[i])));
  let worst = 0, uv = 0, none = 0, odd = 0;
  for (const [s, t] of [[q, p], [p, q]]) for (const u of s) {
    const near = t.filter(v => v[8] === u[8] && far(u.slice(0, 6), v.slice(0, 6)) < 2e-3);
    if (!near.length) { none++; if (none < 7) console.log('  no match', s === p ? 'old' : 'new', u.map(c => +c.toFixed(4)).join(' ')); continue; }
    const best = near.reduce((m, v) => far(u.slice(0,8), v.slice(0,8)) < far(u.slice(0,8), m.slice(0,8)) ? v : m);
    worst = Math.max(worst, far(u.slice(0, 6), best.slice(0, 6))); const e = far(u.slice(6), best.slice(6)); if (e > 1e-3 && ++odd < 5) console.log('  uv', s === p ? 'old' : 'new', u.map(c => +c.toFixed(4)).join(' '), '|', best.map(c => +c.toFixed(4)).join(' ')); uv = Math.max(uv, e);
  }
  let wound = 0;
  for (let t = 0; t < n; t += 3) { const [i, j, k] = q.slice(t, t + 3), u = [0,1,2].map(c => j[c]-i[c]), v = [0,1,2].map(c => k[c]-i[c]);
    wound += (u[1]*v[2]-u[2]*v[1])*i[3] + (u[2]*v[0]-u[0]*v[2])*i[4] + (u[0]*v[1]-u[1]*v[0])*i[5] <= 0; }
  console.log('part of', n, 'unmatched', none, 'max position/normal error', worst, 'uv', uv, 'inward', wound);
  first += n;
}
