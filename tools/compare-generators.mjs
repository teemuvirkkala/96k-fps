// node tools/compare-generators.mjs old.wasm new.wasm: the generated meshes of two
// builds, for #292. Every triangle of a weapon must have a twin in the other build,
// corner for corner, with the same material and motion group. The order may differ.
import {readFileSync} from 'node:fs';
import {readLayout} from './layout.mjs';
import {starter} from '../test/frame.mjs';
const {VERTEX_STRIDE: S, PTR_ENEMY_MESH} = readLayout(readFileSync(new URL('../src/layout.rs', import.meta.url), 'utf8'));
const mods = process.argv.slice(2, 4).map(f => new WebAssembly.Module(readFileSync(f)));
const [a, b] = mods.map(m => new WebAssembly.Instance(m).exports);
const LIMIT = 6e-5, CELL = .01;
for (const k of [0, 1, 2]) {
  const get = e => { const n = e.weapon_generate(k); return new Float32Array(e.memory.buffer, e.weapon_ptr(), n * 7).slice(); };
  const [x, y] = [get(a), get(b)];
  const middle = (m, t) => [0, 1, 2].map(c => (m[t + c] + m[t + 7 + c] + m[t + 14 + c]) / 3);
  const cells = new Map(), key = (p, m) => p.join() + '/' + m;
  for (let t = 0; t < x.length; t += 21) {
    const at = key(middle(x, t).map(v => Math.floor(v / CELL)), x[t + 6]);
    cells.has(at) ? cells.get(at).push(t) : cells.set(at, [t]);
  }
  let lost = 0, worst = [0, 0], loose = 0, shown = 0;
  for (let t = 0; t < y.length; t += 21) {
    const c = middle(y, t), around = c.map(v => [...new Set([v - 2e-4, v + 2e-4].map(u => Math.floor(u / CELL)))]);
    let best = null;
    for (const i of around[0]) for (const j of around[1]) for (const l of around[2]) {
      const list = cells.get(key([i, j, l], y[t + 6])) ?? [];
      for (const [at, s] of list.entries()) {
        let p = 0, n = 0;
        for (let q = 0; q < 21; q++) { const d = Math.abs(x[s + q] - y[t + q]); if (q % 7 < 3) p = Math.max(p, d); else if (q % 7 < 6) n = Math.max(n, d); }
        if (p < 1e-3 && (!best || p + n < best.p + best.n)) best = {p, n, list, at};
      }
    }
    if (!best) { lost++; if (shown++ < 3) console.log('  lost', [...y.subarray(t, t + 7)].map(v => +v.toFixed(4)).join(' ')); continue; }
    best.list.splice(best.at, 1);
    if (best.p > LIMIT || best.n > LIMIT) { loose++; if (loose < 4) console.log('  loose', best.p, best.n, [...y.subarray(t, t + 7)].map(v => +v.toFixed(4)).join(' ')); }
    worst = [Math.max(worst[0], best.p), Math.max(worst[1], best.n)];
  }
  console.log('slot', k, 'vertices', x.length / 7, y.length / 7, 'triangles without a twin', lost, 'over the limit', loose, 'worst position, normal', worst);
}
// The crawler: any triangulation of a face covers the same corners.
const mesh = m => { const w = starter(m)(256); w.draw(w.now + 20); return new Float32Array(w.memory.buffer, w.ptr(PTR_ENEMY_MESH), 1656 * S).slice(); };
const [x, y] = mods.map(mesh);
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
