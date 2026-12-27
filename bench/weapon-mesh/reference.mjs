// Pre-#127 JS mesh path retained only for geometry regression tests.
import {splitrail} from '../../src/applications/game/splitrail.js';
import {warp} from '../../src/applications/game/weapons.js';

// Vertex roles as src/applications/game/weapon_rows.rs tags them: hard faces keep their normal,
// smooth walls blend within 42 degrees and chamfers take the normals of
// the faces beside them. CUT alternates chamfer and hard walls.
const HARD = 0, SMOOTH = 1, CHAMFER = 2, CUT = 3;
const cross = (v, i) => {
  const a = i * 7, b = a + 7, c = a + 14,
    x = v[b] - v[a], y = v[b + 1] - v[a + 1], z = v[b + 2] - v[a + 2],
    u = v[c] - v[a], s = v[c + 1] - v[a + 1], w = v[c + 2] - v[a + 2];
  return [y * w - z * s, z * u - x * w, x * s - y * u];
};
const unit3 = (a) => a.map((x) => x / (Math.hypot(...a) || 1));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// The polynomial arc cosine src/applications/game/weapon_rows.rs uses.
const acos = x => {
  const a = Math.min(Math.abs(x), 1),
    y = Math.sqrt(1 - a) * (1.5707288 + a * (-0.2121144 + a * (0.074261 - a * 0.0187293)));
  return x < 0 ? 3.14159265 - y : y;
};

// Angle-weighted normals of each primitive in [start, end) after deformation.
// Rust decides in single precision, so a vertex within 2e-4 of a threshold
// may differ: list those in near.
export function smoothNormals(v, tags, start, end, near = new Set()) {
  for (let s = start; s < end;) {
    let e = s;
    while (e < end && tags[e * 3] === tags[s * 3]) e++;
    const face = [], incident = new Map(), role = t => tags[(s + t * 3) * 3 + 2];
    const at = i => [...v.subarray(i * 7, i * 7 + 3)];
    const corner = (t, p) => {
      let k = 0;
      while (tags[(s + t * 3 + k) * 3 + 1] !== p) k++;
      const o = at(s + t * 3 + k), a = at(s + t * 3 + (k + 1) % 3), b = at(s + t * 3 + (k + 2) % 3);
      return acos(dot(unit3(a.map((x, j) => x - o[j])), unit3(b.map((x, j) => x - o[j]))));
    };
    for (let t = 0; t < (e - s) / 3; t++) {
      face.push(cross(v, s + t * 3));
      for (let k = 0; k < 3; k++) {
        const p = tags[(s + t * 3 + k) * 3 + 1];
        if (!incident.has(p)) incident.set(p, []);
        incident.get(p).push(t);
      }
    }
    const normals = [];
    for (let i = s; i < e; i++) {
      const t = (i - s) / 3 | 0, mine = role(t), own = unit3(face[t]);
      let n = [0, 0, 0];
      for (let pass = 0; pass < 2 && !dot(n, n); pass++)
        for (const u of incident.get(tags[i * 3 + 1])) {
          const other = role(u), f = unit3(face[u]), d = dot(f, own);
          const limit = mine === CHAMFER ? .45 : mine === SMOOTH ? .743 : .999;
          if (Math.abs(Math.abs(d) - limit) < 2e-4) near.add(i);
          const fits = Math.abs(d) > limit && (mine === CHAMFER ? pass || other !== CHAMFER : other === mine);
          if (fits) n = n.map((x, k) => x + f[k] * corner(u, tags[i * 3 + 1]) * Math.sign(d));
        }
      n = unit3(n);
      normals.push(dot(n, n) ? n : [0, 1, 0]);
    }
    normals.forEach((n, j) => v.set(n, (s + j) * 7 + 3));
    s = e;
  }
}

export function weaponMeshes(profile, modes, upload) {
  // Local axes are muzzle, up and left. Each vertex carries a smoothed normal
  // and a material index (frame, ceramic, steel, rubber, copper, trim,
  // plasma, amber or glass). Generate the mesh only once.
  const verts = [], tags = [],
    sub = (a, b) => a.map((x, i) => x - b[i]),
    unit = (a) => a.map((x) => x / (Math.hypot(...a) || 1));
  let prim = 0;
  function tri(m, role, ...v) {
    for (const [p, k] of v) {
      verts.push(...p, 0, 0, 0, m);
      tags.push(prim, k, role);
    }
  }
  // Rings a and b start at points pa and pb.
  function bridge(m, a, pa, b, pb, role) {
    a.forEach((v, i) => {
      const j = (i + 1) % a.length, r = role === CUT ? (i & 1 ? HARD : CHAMFER) : role;
      tri(m, r, [v, pa + i], [a[j], pa + j], [b[j], pb + j]);
      tri(m, r, [v, pa + i], [b[j], pb + j], [b[i], pb + i]);
    });
  }
  // Extrude a counterclockwise profile with an inset bevel along an axis.
  // A bore ring q replaces the cap fans with annuli and lines the bore.
  function extrude(m, z, d, e, p, axis, walls, q) {
    prim++;
    const n = p.length;
    const at = (x, y, h) => axis == 2 ? [x, y, h] : axis == 1 ? [x, h, y] : [h, x, y];
    const ring = (h, k) =>
      p.map(([x, y], i) => {
        const [u, v] = unit(sub(p[(i + 1) % n], [x, y])),
          [s, t] = unit(sub([x, y], p[(i + n - 1) % n]));
        const f = k / Math.max(0.35, 1 + s * u + t * v);
        return at(x - (v + t) * f, y + (u + s) * f, h);
      });
    const a = ring(z - d / 2 + e, 0),
      b = ring(z + d / 2 - e, 0);
    bridge(m, a, 0, b, n, walls);
    const bores = [];
    for (const sign of [-1, 1]) {
      const side = sign < 0 ? 0 : n, from = e ? side + 2 * n : side, h = z + (sign * d) / 2;
      const cap = e ? ring(h, e) : sign < 0 ? a : b;
      if (e) bridge(m, sign < 0 ? a : b, side, cap, from, CHAMFER);
      if (q) {
        bores.push(q.map(([x, y]) => at(x, y, h)));
        bridge(m, cap, from, bores.at(-1), 4 * n + side, HARD);
      } else for (let i = 2; i < n; i++) tri(m, HARD, [cap[0], from], [cap[i - 1], from + i - 1], [cap[i], from + i]);
    }
    if (q) bridge(m, bores[0], 4 * n, bores[1], 5 * n, SMOOTH);
  }
  // Classify each part by its anchor so all of its vertices articulate together.
  function walled(walls, m, z, d, e, ...xy) {
    if (xy[0] > 0.89 && xy[1] > 0.28 && Math.abs(z) > 0.2) m += 30;
    else if (xy[0] > 0.82 && Math.abs(z) > 0.27 && xy[1] > -0.18) m += 10;
    else if (xy[0] > -0.71 && xy[0] < 0.19 && Math.abs(z) > 0.25 && xy[1] > 0.48) m += 20;
    const p = [];
    for (let i = 0; i < xy.length; i += 2) p.push([xy[i], xy[i + 1]]);
    extrude(m, z, d, e, p, 2, walls);
  }
  const plate = (...args) => walled(HARD, ...args);
  function block(m, x, y, z, w, h, d, e = 0.008) {
    const a = x - w / 2,
      b = x + w / 2,
      i = y - h / 2,
      j = y + h / 2;
    plate(m, z, d, e, a, i, b, i, b, j, a, j);
  }
  function tube(m, x, y, z, r, len, axis = 0, n = 24, rim = 0, bore = 0) {
    if (x > 1.91 && y > -0.12 && Math.abs(z) > 0.26) m += 10;
    const c = [x, y, z], [u, v] = [[1, 2], [0, 2], [0, 1]][axis], ring = profile(n, r);
    extrude(m, c[axis], len, rim, ring.map(([s, t]) => [c[u] + s, c[v] + t]), axis, SMOOTH,
      bore && ring.map(([s, t]) => [c[u] + s * bore / r, c[v] + t * bore / r]));
  }
  const bevel = (m, x, y, z, w, h, d, e) =>
    walled(
      CUT,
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
    prim++;
    const points = profile(10, r);
    let last;
    for (let j = 0; j <= 32; j++) {
      const t = j / 32,
        u = 1 - t;
      const [x, y, z] = keys[0].map(
        (v, i) => v * u * u * u + 3 * t * u * u * keys[1][i] + 3 * t * t * u * keys[2][i] + t * t * t * keys[3][i],
      );
      const ring = points.map(([u, v]) => [x, y + v, z + u]);
      if (last) bridge(j % 3 == 0 && m == 3 ? 0 : m, last, j * 10 - 10, ring, j * 10, SMOOTH);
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
      const part = Float32Array.from(verts.slice(start * 7, end * 7));
      smoothNormals(part, tags.slice(start * 3, end * 3), 0, end - start);
      part.forEach((x, i) => verts[start * 7 + i] = x);
      for (let i = start; i < end; i++) for (let j = 0; j < 3; j++) centre[j] += verts[i * 7 + j] / (end - start);
      own.push([k, start, end, centre]);
    }
  });
  return modes.map((mode, k) => {
    const v = new Float32Array(verts);
    for (let i = 0; i < base; i++) v.set(warp(k, verts.slice(i * 7, i * 7 + 3), modes), i * 7);
    for (const [j, start, end, centre] of own) if (j != k) for (let i = start; i < end; i++) v.set(centre, i * 7);
    // Warps bend faces, so take the normals after warping.
    v.near = new Set();
    smoothNormals(v, tags, 0, base, v.near);
    // Keep indices and normals even when a mode hides a base assembly.
    for (const id of mode.omit || []) {
      const start = starts[id], end = starts[id + 1], centre = [0, 0, 0];
      for (let i = start; i < end; i++) for (let j = 0; j < 3; j++) centre[j] += v[i * 7 + j] / (end - start);
      for (let i = start; i < end; i++) v.set(centre, i * 7);
    }
    return upload(v);
  });
}
