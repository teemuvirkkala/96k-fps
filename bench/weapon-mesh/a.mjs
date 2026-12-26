import {splitrail} from '../../src/applications/game/splitrail.js';
import {warp, weapons} from '../../src/applications/game/weapons.js';

// This is the frozen A implementation from src/applications/game/overlay.js, without a DOM or
// WebGL dependency.  It deliberately keeps the JS-number intermediate values
// and converts to Float32Array at the same upload boundary as the game.
const PI = Math.PI;
const MUZZLE = [2.78, 0.56, 0];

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

function build() {
  const verts = [];
  const sub = (a, b) => a.map((x, i) => x - b[i]);
  const unit = (a) => a.map((x) => x / (Math.hypot(...a) || 1));
  const tri = (m, a, b, c) => {
    const [x, y, z] = sub(b, a), [u, v, w] = sub(c, a);
    const n = unit([y * w - z * v, z * u - x * w, x * v - y * u]);
    for (const p of [a, b, c]) verts.push(...p, ...n, m);
  };
  const quad = (m, a, b, c, d) => { tri(m, a, b, c); tri(m, a, c, d); };
  const bridge = (m, a, b) => a.forEach((v, i) => {
    const j = (i + 1) % a.length;
    quad(m, v, a[j], b[j], b[i]);
  });
  function plate(m, z, d, e, ...xy) {
    if (xy[0] > 0.89 && xy[1] > 0.28 && Math.abs(z) > 0.2) m += 30;
    else if (xy[0] > 0.82 && Math.abs(z) > 0.27 && xy[1] > -0.18) m += 10;
    else if (xy[0] > -0.71 && xy[0] < 0.19 && Math.abs(z) > 0.25 && xy[1] > 0.48) m += 20;
    const p = [];
    for (let i = 0; i < xy.length; i += 2) p.push([xy[i], xy[i + 1]]);
    const ringAt = (h, k) => p.map(([x, y], i) => {
      const [u, v] = unit(sub(p[(i + 1) % p.length], [x, y]));
      const [s, t] = unit(sub([x, y], p[(i + p.length - 1) % p.length]));
      const q = k / Math.max(0.35, 1 + s * u + t * v);
      return [x - (v + t) * q, y + (u + s) * q, h];
    });
    const a = ringAt(z - d / 2 + e, 0), b = ringAt(z + d / 2 - e, 0);
    bridge(m, a, b);
    for (const sign of [-1, 1]) {
      const cap = ringAt(z + sign * d / 2, e);
      if (e) bridge(m, sign < 0 ? a : b, cap);
      for (let i = 2; i < p.length; i++) tri(m, cap[0], cap[i - 1], cap[i]);
    }
  }
  function block(m, x, y, z, w, h, d, e = 0.008) {
    const a = x - w / 2, b = x + w / 2, i = y - h / 2, j = y + h / 2;
    plate(m, z, d, e, a, i, b, i, b, j, a, j);
  }
  function tube(m, x, y, z, r, len, axis = 0, n = 24) {
    if (x > 1.91 && y > -0.12 && Math.abs(z) > 0.26) m += 10;
    const points = ring(n, r);
    const ringAt = h => points.map(([u, v]) =>
      axis == 2 ? [x + u, y + v, z + h] : axis == 1 ? [x + u, y + h, z + v] : [x + h, y + u, z + v]);
    const a = ringAt(-len / 2), b = ringAt(len / 2);
    bridge(m, a, b);
    for (const p of [a, b]) for (let i = 2; i < n; i++) tri(m, p[0], p[i - 1], p[i]);
  }
  const bevel = (m, x, y, z, w, h, d, e) => plate(m, z, d, e * 0.38,
    x, y + e, x + e, y, x + w - e, y, x + w, y + e,
    x + w, y + h - e, x + w - e, y + h, x + e, y + h, x, y + h - e);
  function cable(m, r, ...keys) {
    const points = ring(10, r);
    let last;
    for (let j = 0; j <= 32; j++) {
      const t = j / 32, u = 1 - t;
      const p = keys[0].map((v, i) => v * u * u * u + 3 * t * u * u * keys[1][i] +
        3 * t * t * u * keys[2][i] + t * t * t * keys[3][i]);
      const next = points.map(([a, b]) => [p[0], p[1] + b, p[2] + a]);
      if (last) bridge(j % 3 == 0 && m == 3 ? 0 : m, last, next);
      last = next;
    }
  }
  const helpers = {plate, block, tube, bevel, cable};
  for (const assembly of splitrail((n, r) => ring(n, r))) {
    for (const [name, ...args] of assembly) helpers[name](...args);
  }
  const base = verts.length / 7, own = [];
  weapons.forEach(({parts}, k) => {
    for (const [name, ...args] of parts) {
      const start = verts.length / 7;
      helpers[name](...args);
      const end = verts.length / 7, centre = [0, 0, 0];
      for (let i = start; i < end; i++) for (let j = 0; j < 3; j++) centre[j] += verts[i * 7 + j] / (end - start);
      own.push([k, start, end, centre]);
    }
  });
  return {verts, base, own, count: verts.length / 7};
}

let cached;
export function source() { return cached ??= build(); }

export function generateA(k) {
  const {verts, base, own, count} = source();
  const v = new Float32Array(verts);
  for (let i = 0; i < base; i++) v.set(warp(k, verts.slice(i * 7, i * 7 + 3)), i * 7);
  for (const [j, start, end, centre] of own) if (j != k)
    for (let i = start; i < end; i++) v.set(centre, i * 7);
  const sub = (a, b) => a.map((x, i) => x - b[i]);
  const unit = (a) => a.map((x) => x / (Math.hypot(...a) || 1));
  for (let i = 0; i < base * 7; i += 21) {
    const [x, y, z] = sub(v.subarray(i + 7, i + 10), v.subarray(i, i + 3));
    const [u, s, w] = sub(v.subarray(i + 14, i + 17), v.subarray(i, i + 3));
    const n = unit([y * w - z * s, z * u - x * w, x * s - y * u]);
    for (let j = 0; j < 21; j += 7) v.set(n, i + j + 3);
  }
  return v.subarray(0, count * 7);
}

export function allA() { return weapons.map((_, k) => generateA(k)); }
