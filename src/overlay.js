import {splitrail} from './splitrail.js';
import {spreadAt} from './bolt.js';
import {sweep, warp, weapons} from './weapons.js';
/* global GV, GF, PV, GP, RING_STRIDE */
const MUZZLE = [2.78, 0.56, 0];
import {compileProgram} from './render.js';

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
    if (typeof SELECT_BASE === 'undefined' || SELECT_BASE) starts.push(verts.length / 7);
    for (const [name, ...args] of assembly) helpers[name](...args);
  }

  // Each weapon's own parts follow the shared base mesh. Upload one copy of
  // the mesh per weapon: the base reshaped by its warps, its own parts as
  // written and every other weapon's parts shrunk to their centres.
  const base = verts.length / 7, own = [];
  if (typeof SELECT_BASE === 'undefined' || SELECT_BASE) starts.push(base);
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
    if (typeof SELECT_BASE === 'undefined' || SELECT_BASE) for (const id of mode.omit || []) {
      const start = starts[id], end = starts[id + 1], centre = [0, 0, 0];
      for (let i = start; i < end; i++) for (let j = 0; j < 3; j++) centre[j] += v[i * 7 + j] / (end - start);
      for (let i = start; i < end; i++) v.set(centre, i * 7);
    }
    return upload(v);
  });
}

export function createOverlay(c, e) {
  const overlay = document.createElement('canvas'),
    g = overlay.getContext('2d');
  overlay.style.cssText = 'inset:0;pointer-events:none';
  c.after(overlay);
  const cyan = '#53efff',
    hot = '#ffab35',
    surface = document.createElement('canvas'),
    gl = surface.getContext('webgl2', {alpha: true, antialias: true});
  const program = compileProgram(gl, GV, GF);
  gl.useProgram(program);
  function profile(n, r) {
    const p = new Float32Array(e.memory.buffer, e.ring(n, r), n * RING_STRIDE);
    return Array.from({length: n}, (_, i) => [p[i * RING_STRIDE], p[i * RING_STRIDE + 1]]);
  }
  let count;
  const buffers = weaponMeshes(profile, weapons, v => {
    count = v.length / 7;
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW);
    return b;
  });
  // Attributes 0-2 come from the weapon being put away, 3-4 from the next.
  let from = 0, to = 0;
  function select(a, b) {
    from = a;
    to = b;
    for (let i = 0; i < 5; i++) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffers[i < 3 ? a : b]);
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, i == 2 ? 1 : 3, gl.FLOAT, false, 28, (i % 3) * 12);
    }
  }
  select(0, 0);
  // Resolve anchors once per mode. Mounted muzzles are already in warped space.
  const anchor = (...p) => weapons.map((mode, k) => p.length ? warp(k, p) : mode.muzzle || warp(k, MUZZLE));
  const barrel = anchor(), label = anchor(-1.652, .358, .319), edge = anchor(-2.146, .358, .319),
    plasma = anchor(.724, -.222, .57);
  const screens = [false, true].map(side => [[0, 0], [.76, 0], [0, .35]].map(([u, v]) =>
    side ? anchor(-.08 - u, .25 - v, .51) : anchor(-1.332, .801 - v, .4 - u)));
  gl.enable(gl.DEPTH_TEST);
  const [view, projection, energy, lamp, morph] = ['K', 'J', 'q', 'l', 'T'].map((k) => gl.getUniformLocation(program, k));
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const post = compileProgram(gl, PV, GP);

  const blur = gl.getUniformLocation(post, 'B');
  // T is the switch's progress from 0 to 1 and scope how far the scope is raised.
  function drawGun(w, h, {inspect, light, ammo, charge, morph: T = 1, scope = 0, range = 0}, recoil, reduced) {
    if (overlay.width != w || overlay.height != h) {
      surface.width = overlay.width = w;
      surface.height = overlay.height = h;
      gl.viewport(0, 0, w, h);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    g.resetTransform();
    g.clearRect(0, 0, w, h);
    const scale = Math.min(w, h) / 600;
    g.setTransform(scale, 0, 0, scale, w / 2, h / 2);
    const narrow = navigator.maxTouchPoints && (w < h * 1.53 || innerWidth < 710);
    const magazine = e.weapon_rule(to, 0), charges = e.weapon_rule(to, 3) > 0;
    if (scope >= 1) {
      // Through the scope: a lens edge, a duplex reticle and the count.
      const R = 270, W = w / scale, H = h / scale;
      g.fillStyle = '#000';
      g.beginPath();
      g.rect(-W, -H, 2 * W, 2 * H);
      g.arc(0, 0, R, 0, 7);
      g.fill('evenodd');
      const lens = g.createRadialGradient(0, 0, R * 0.75, 0, 0, R);
      lens.addColorStop(0, '#0000');
      lens.addColorStop(1, '#000d');
      g.fillStyle = lens;
      g.fillRect(-R, -R, 2 * R, 2 * R);
      g.fillStyle = '#000c';
      for (let i = 0; i < 4; i++) {
        g.rotate(Math.PI / 2);
        g.fillRect(70, -3, R - 70, 6);
        g.fillRect(0, -0.7, 70, 1.4);
        for (let j = 1; j < 4; j++) g.fillRect(j * 17 - 2, -2, 4, 4);
      }
      g.fillStyle = hot;
      g.fillRect(-1.5, -1.5, 3, 3);
      g.font = 'bold 15px monospace';
      g.fillStyle = ammo ? cyan : hot;
      g.fillText((ammo ? String(ammo).padStart(2, '0') + ' / ' + magazine : 'COOL'), 36, 150);
      g.fillText(range.toFixed(1) + ' M', 36, -140);
      return [0, 0];
    }
    const a = inspect ? 0.32 : -0.983,
      b = Math.sqrt(1 - a * a),
      D = inspect ? 10 : 4.7 - recoil * 0.12,
      F = inspect ? 1030 : 435;
    const X = inspect ? 0.08 : narrow ? 0.84 : 1.72,
      Y = inspect ? 0.18 : -2.18 + recoil * 0.12 - scope * 3;
    gl.uniform1f(morph, T);
    gl.uniform4f(view, a, b, 0, D);
    gl.uniform4f(projection, X, Y, (2 * scale * F) / w, (2 * scale * F) / h);
    const q = ammo ? charge : 0;
    gl.uniform1f(energy, spreadAt(q));
    gl.uniform1f(lamp, +light);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, count);
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, w, h);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(post);
    const radius = (inspect ? 23 : 18) * scale;
    gl.uniform2f(blur, radius / w, radius / h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.useProgram(program);
    gl.enable(gl.DEPTH_TEST);

    const dy = inspect ? 0 : (h / scale - 600) / 2 - (narrow ? Math.min(72, (41 * h) / w) : 0);
    g.drawImage(surface, -w / scale / 2, -h / scale / 2 + dy, w / scale, h / scale);
    // Match gun.vert when positioning the two displays and plasma.
    function project(points) {
      const start = points[from], s = sweep(T, start[0]);
      const [x, y, z] = start.map((v, i) => v + (points[to][i] - v) * s);
      const d = a * x + b * z,
        k = F / (D - d);
      return [(X - b * x + a * z) * k, dy - (Y + y - 0.29 * d) * k];
    }
    const black = '#030c13',
      steel = '#234259',
      colour = charge ? hot : cyan;
    const [[x, y], [r, t], [l, d]] = screens[inspect ? 1 : 0].map(project);
    g.save();
    g.transform((r - x) / 100, (t - y) / 100, (l - x) / 46, (d - y) / 46, x, y);
    g.fillStyle = black;
    g.fillRect(0, 0, 100, 46);
    g.fillStyle = ammo ? cyan : hot;
    g.font = 'bold 32px monospace';
    g.fillText(String(ammo).padStart(2, '0'), 3, 30);
    g.font = 'bold 13px monospace';
    g.fillStyle = colour;
    g.fillText(!ammo ? 'COOL' : !charges ? weapons[to].zoom + 'X' : charge == 1 ? 'READY' : Math.floor(charge * 100) + '%', 48, 25);
    g.fillStyle = steel;
    g.fillRect(4, 35, 92, 6);
    // Without a charge the bar shows the rounds left.
    g.fillStyle = ammo && !charges ? cyan : hot;
    g.fillRect(4, 35, 92 * (ammo && !charges ? ammo / magazine : charge), 6);
    g.restore();
    if (inspect) {
      let [x, y] = project(label),
        [u, v] = project(edge);
      g.save();
      g.transform((u - x) / 87, (v - y) / 87, 0, 0.56, x, y);
      g.fillStyle = '#13202a';
      g.font = 'bold 13px monospace';
      g.fillText(weapons[to].name, 0, 12);
      g.restore();
    }

    if (inspect) {
      const [x, y] = project(plasma);
      g.save();
      g.translate(x, y);
      g.rotate(-0.05);
      g.fillStyle = '#ffe2a2';
      for (let j = 0; j < 6; j++) {
        g.fillRect(-j * 2.7, -2, 1.6, 4);
      }
      g.restore();
    }

    if (inspect) return;
    const muzzle = project(barrel);
    if (q && !reduced) {
      const [x, y] = muzzle;
      const radius = 6 + 43 * q;
      const t = performance.now() * 0.003;
      g.save();
      g.translate(x, y);
      g.scale(radius, radius);
      const glow = g.createRadialGradient(0, 0, 0.01, 0, 0, 2.44);
      for (const [k, v] of [
        [0, 'white'],
        [0.22, '#fff8cd'],
        [0.38, colour],
        [0.405, 'white'],
        [0.43, colour],
        [0.77, colour + '5c'],
        [1, colour + '2b'],
        [2.44, colour + '00'],
      ])
        glow.addColorStop(k / 2.44, v);
      g.fillStyle = glow;
      g.fillRect(-2.5, -2.5, 5, 5);
      g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 8; i++) {
        g.beginPath();
        g.rotate(1.67);
        for (let j = 0; j < 52; j++) {
          const a = j * 0.071 + t * (i % 2 ? 1 : -1),
            r = 0.43 + i * 0.039 + 0.11 * Math.sin(5 * a + i + t) + 0.055 * Math.cos(j * 2.7 + t * 6);
          g.lineTo(r * Math.cos(a), r * Math.sin(a));
        }
        g.lineWidth = 0.016;
        g.strokeStyle = i % 3 ? colour + 'a0' : '#fffecc';
        g.stroke();
      }
      for (let j = 0; j < 36; j++) {
        const a = j * 7.7 + t * 0.2,
          r = 1.77 - ((t * 0.85 + j * 0.84) % 1.4);
        g.fillStyle = colour;
        g.fillRect(Math.cos(a) * r, Math.sin(a) * r, 0.042, 0.042);
      }
      for (let side of [-1, 1]) {
        for (let i = 0; i < 3; i++) {
          g.beginPath();
          g.moveTo(0, 0);
          for (let j = 1; j <= 16; j++) {
            const f = j / 16;
            g.lineTo(
              f * (side * 0.89 + 0.15) + 0.103 * Math.sin(t * 7 + j * 3 + i * 8),
              f * 0.71 + 0.151 * Math.cos(i * 5 + j * 4 + t * 3),
            );
          }
          g.strokeStyle = i ? '#ffa23e95' : '#fffff6';
          g.lineWidth = i ? 0.022 : 0.041;
          g.stroke();
        }
      }

      g.restore();
    }
    g.beginPath();
    g.arc(0, 0, 9, 0, 7);
    g.strokeStyle = '#081820';
    g.lineWidth = 6;
    g.stroke();
    g.lineWidth = 2;
    g.strokeStyle = '#fff';
    g.stroke();
    g.fillStyle = '#fff';
    g.fillRect(-1, -1, 2, 2);
    if (q) {
      g.beginPath();
      g.arc(0, 0, 9, -Math.PI/2, Math.PI*(2*q-.5));
      g.strokeStyle = hot;
      g.lineWidth = 4;
      g.stroke();
      if (q == 1) {
        g.fillStyle = hot;
        g.fillRect(-3,-3,6,6);
      }
    }
    return muzzle;
  }
  return {overlay, drawGun, select, cyan, hot};
}
