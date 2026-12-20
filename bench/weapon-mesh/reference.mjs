// Pre-#127 JS mesh path retained only for geometry regression tests.
import {splitrail} from '../../src/splitrail.js';
import {warp} from '../../src/weapons.js';

export function weaponMeshes(profile, modes, upload) {
  // Local axes are muzzle, up and left. Each triangle carries a flat normal
  // and a material index (frame, ceramic, steel, rubber, copper, trim,
  // plasma, amber or glass). Generate the mesh only once.
  const verts = [],
    sub = (a, b) => a.map((x, i) => x - b[i]),
    unit = (a) => a.map((x) => x / (Math.hypot(...a) || 1));
  function tri(m, a, b, c) {
    const [x, y, z] = sub(b, a),
      [u, v, w] = sub(c, a),
      n = unit([y * w - z * v, z * u - x * w, x * v - y * u]);
    for (const p of [a, b, c]) verts.push(...p, ...n, m);
  }
  const quad = (m, a, b, c, d) => {
    tri(m, a, b, c);
    tri(m, a, c, d);
  };
  function bridge(m, a, b) {
    a.forEach((v, i) => {
      const j = (i + 1) % a.length;
      quad(m, v, a[j], b[j], b[i]);
    });
  }
  // Extrude a counterclockwise profile with an inset bevel. Classify
  // each part by its anchor so all of its vertices articulate together.
  function plate(m, z, d, e, ...xy) {
    if (xy[0] > 0.89 && xy[1] > 0.28 && Math.abs(z) > 0.2) m += 30;
    else if (xy[0] > 0.82 && Math.abs(z) > 0.27 && xy[1] > -0.18) m += 10;
    else if (xy[0] > -0.71 && xy[0] < 0.19 && Math.abs(z) > 0.25 && xy[1] > 0.48) m += 20;
    const p = [];
    for (let i = 0; i < xy.length; i += 2) p.push([xy[i], xy[i + 1]]);
    const ring = (h, k) =>
      p.map(([x, y], i) => {
        const [u, v] = unit(sub(p[(i + 1) % p.length], [x, y])),
          [s, t] = unit(sub([x, y], p[(i + p.length - 1) % p.length]));
        const f = k / Math.max(0.35, 1 + s * u + t * v);
        return [x - (v + t) * f, y + (u + s) * f, h];
      });
    const a = ring(z - d / 2 + e, 0),
      b = ring(z + d / 2 - e, 0);
    bridge(m, a, b);
    for (const sign of [-1, 1]) {
      const cap = ring(z + (sign * d) / 2, e);
      if (e) bridge(m, sign < 0 ? a : b, cap);
      for (let i = 2; i < p.length; i++) tri(m, cap[0], cap[i - 1], cap[i]);
    }
  }
  function block(m, x, y, z, w, h, d, e = 0.008) {
    const a = x - w / 2,
      b = x + w / 2,
      i = y - h / 2,
      j = y + h / 2;
    plate(m, z, d, e, a, i, b, i, b, j, a, j);
  }
  function tube(m, x, y, z, r, len, axis = 0, n = 24) {
    if (x > 1.91 && y > -0.12 && Math.abs(z) > 0.26) m += 10;
    const points = profile(n, r);
    const ring = h => points.map(([u, v]) =>
      axis == 2 ? [x + u, y + v, z + h] : axis == 1 ? [x + u, y + h, z + v] : [x + h, y + u, z + v]);
    const a = ring(-len / 2), b = ring(len / 2);
    bridge(m, a, b);
    for (const p of [a, b]) for (let i = 2; i < n; i++) tri(m, p[0], p[i - 1], p[i]);
  }
  const bevel = (m, x, y, z, w, h, d, e) =>
    plate(
      m,
      z,
      d,
      e * 0.38,
      x,
      y + e,
      x + e,
      y,
      x + w - e,
      y,
      x + w,
      y + e,
      x + w,
      y + h - e,
      x + w - e,
      y + h,
      x + e,
      y + h,
      x,
      y + h - e,
    );
  function cable(m, r, ...keys) {
    const points = profile(10, r);
    let last;
    for (let j = 0; j <= 32; j++) {
      const t = j / 32,
        u = 1 - t;
      const [x, y, z] = keys[0].map(
        (v, i) => v * u * u * u + 3 * t * u * u * keys[1][i] + 3 * t * t * u * keys[2][i] + t * t * t * keys[3][i],
      );
      const ring = points.map(([u, v]) => [x, y + v, z + u]);
      if (last) bridge(j % 3 == 0 && m == 3 ? 0 : m, last, ring);
      last = ring;
    }
  }

  const helpers = {plate, block, tube, bevel, cable};
  // The bundle drops range tracking when every mode retains the whole base.
  const starts = [];
  for (const assembly of splitrail(profile)) {
    starts.push(verts.length / 7);
    for (const [name, ...args] of assembly) helpers[name](...args);
  }

  // Each weapon's own parts follow the shared base mesh. Upload one copy of
  // the mesh per weapon: the base reshaped by its warps, its own parts as
  // written and every other weapon's parts shrunk to their centres.
  const base = verts.length / 7, own = [];
  starts.push(base);
  modes.forEach(({parts}, k) => {
    for (const [name, ...args] of parts) {
      const start = verts.length / 7;
      helpers[name](...args);
      const end = verts.length / 7, centre = [0, 0, 0];
      for (let i = start; i < end; i++) for (let j = 0; j < 3; j++) centre[j] += verts[i * 7 + j] / (end - start);
      own.push([k, start, end, centre]);
    }
  });
  return modes.map((mode, k) => {
    const v = new Float32Array(verts);
    for (let i = 0; i < base; i++) v.set(warp(k, verts.slice(i * 7, i * 7 + 3), modes), i * 7);
    for (const [j, start, end, centre] of own) if (j != k) for (let i = start; i < end; i++) v.set(centre, i * 7);
    // Warps bend faces, so take each warped triangle's normal again.
    for (let i = 0; i < base * 7; i += 21) {
      const [x, y, z] = sub(v.subarray(i + 7, i + 10), v.subarray(i, i + 3)),
        [u, s, w] = sub(v.subarray(i + 14, i + 17), v.subarray(i, i + 3)),
        n = unit([y * w - z * s, z * u - x * w, x * s - y * u]);
      for (let j = 0; j < 21; j += 7) v.set(n, i + j + 3);
    }
    // Keep indices and normals even when a mode hides a base assembly.
    for (const id of mode.omit || []) {
      const start = starts[id], end = starts[id + 1], centre = [0, 0, 0];
      for (let i = start; i < end; i++) for (let j = 0; j < 3; j++) centre[j] += v[i * 7 + j] / (end - start);
      for (let i = start; i < end; i++) v.set(centre, i * 7);
    }
    return upload(v);
  });
}
