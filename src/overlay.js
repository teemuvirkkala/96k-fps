import {spreadAt} from './bolt.js';
import {sweep, warp, weapons} from './weapons.js';
/* global GV, GF, PV, GP, RING_STRIDE */
const MUZZLE = [2.78, 0.56, 0];
import {compileProgram} from './render.js';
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
  function profile(n, r) {
    const p = new Float32Array(e.memory.buffer, e.ring(n, r), n * RING_STRIDE);
    return Array.from({length: n}, (_, i) => [p[i * RING_STRIDE], p[i * RING_STRIDE + 1]]);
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
  // shared frame
  bevel(0, -1.23, -0.33, 0, 2.24, 0.75, 0.73, 0.11);
  plate(3, 0, 0.39, 0.044, -1.27, -1.26, -0.88, -1.29, -0.51, -0.26, -0.98, -0.21);
  plate(2, 0, 0.41, 0.026, -1.29, -1.31, -0.85, -1.35, -0.84, -1.23, -1.25, -1.18);
  for (let i = 0; i < 7; i++) block(0, -1.02 + i * 0.036, -1.12 + i * 0.102, 0, 0.29, 0.039, 0.41);
  plate(2, 0, 0.16, 0.017, -0.84, -0.83, -0.12, -0.83, -0.09, -0.75, -0.79, -0.75);
  plate(0, 0, 0.19, 0.018, -0.19, -0.77, -0.08, -0.78, 0.09, -0.3, -0.08, -0.3);
  plate(2, 0, 0.09, 0.013, -0.5, -0.59, -0.41, -0.66, -0.47, -0.28, -0.59, -0.3);
  bevel(2, -2.36, -0.16, 0, 1.26, 0.45, 0.46, 0.085);
  plate(3, 0, 0.57, 0.047, -2.55, -0.56, -2.33, -0.55, -2.11, 0.22, -2.34, 0.33, -2.52, 0.23);
  plate(1, 0, 0.61, 0.038, -2.34, 0.05, -1.23, 0.015, -0.99, 0.26, -1.22, 0.39, -2.17, 0.39);
  bevel(1, -1.12, -0.22, 0, 1.67, 0.73, 0.92, 0.123);
  bevel(0, -1.02, -0.16, 0, 1, 0.46, 1, 0.07);
  bevel(3, -1.14, 0.42, 0, 0.61, 0.46, 0.87, 0.09);
  bevel(2, -1.21, 0.405, 0, 0.23, 0.47, 0.91, 0.06);
  bevel(1, -1.13, 0.77, 0, 0.61, 0.135, 0.86, 0.046);
  plate(0, 0, 0.55, 0.043, 0.19, -0.34, 2.22, -0.29, 2.54, -0.04, 2.31, 0.11, 0.24, 0.14);
  tube(6, 1.52, 0.21, 0, 0.058, 2.04);
  for (let s of [-1, 1]) {
    const z = s * 0.326;
    plate(2, z, 0.33, 0.035, 0.23, -0.18, 2.47, -0.09, 2.72, 0.15, 2.58, 0.33, 0.38, 0.42);
    tube(6, 1.41, 0.335, s * 0.175, 0.025, 1.96);
    plate(3, z, 0.356, 0.023, 2.25, -0.11, 2.55, -0.085, 2.77, 0.16, 2.62, 0.35, 2.35, 0.35);
    plate(1, z, 0.458, 0.05, 0.22, -0.12, 0.52, -0.32, 0.93, -0.175, 0.76, 0.405, 0.586, 0.62, 0.235, 0.476);
    plate(0, z, 0.472, 0.034, 1.81, -0.245, 2.44, -0.21, 2.8, 0.071, 2.633, 0.421, 2.025, 0.471);
    plate(1, z, 0.524, 0.043, 2.08, -0.13, 2.29, -0.192, 2.732, 0.191, 2.599, 0.548, 2.302, 0.526);
    plate(5, z, 0.389, 0.021, 0.725, 0.311, 2.33, 0.317, 2.2, 0.419, 0.826, 0.49);
    plate(2, z, 0.463, 0.024, 0.52, -0.34, 2.359, -0.306, 2.534, -0.158, 0.848, -0.096);
    tube(3, 1.396, 0.12, 0.476 * s, 0.163, 1.08);
    for (let i = 0; i < 15; i++) {
      const x = 0.948 + i * 0.064;
      tube(4, x, 0.12, 0.476 * s, 0.193, 0.054);
      tube(7, x, 0.12, 0.476 * s, 0.197, 0.014);
    }
    for (const x of [0.901, 1.884]) {
      tube(0, x, 0.12, 0.476 * s, 0.243, 0.192, 0, 12);
      for (let j = -1; j < 2; j++) tube(5, x + 0.059 * j, 0.12, 0.476 * s, 0.252, 0.023, 0, 16);
    }
    tube(2, 1.399, 0.309, 0.59 * s, 0.039, 1.26);
    tube(0, 1.399, -0.061, 0.6 * s, 0.047, 1.26);
    tube(6, 1.399, -0.065, 0.641 * s, 0.014, 1.11);
    for (let j = 0; j < 3; j++) {
      const x = 2.246 + j * 0.071;
      plate(
        3,
        z,
        0.538,
        0.006,
        x,
        0.0 + j * 0.066,
        x + 0.044,
        0.035 + j * 0.066,
        x + 0.156,
        0.31 + j * 0.064,
        x + 0.106,
        0.299 + j * 0.064,
      );
    }
    for (let i = 0; i < 5; i++) {
      const x = 1.09 + i * 0.23;
      plate(0, 0.481 * s, 0.292, 0.015, x - 0.066, 0.316, x + 0.11, 0.286, x + 0.214, 0.486, x + 0.057, 0.536);
      plate(1, 0.49 * s, 0.311, 0.018, x - 0.044, 0.35, x + 0.083, 0.323, x + 0.238, 0.584, x + 0.218, 0.65, x + 0.061, 0.653);
      block(7, x + 0.092, 0.552, 0.644 * s, 0.066, 0.044, 0.024, 0.005);
    }
    tube(5, 2.51, 0.111, 0.612 * s, 0.046, 0.048, 2, 8);
    tube(3, 2.51, 0.111, 0.641 * s, 0.026, 0.016, 2, 6);
    block(3, 2.68, 0.189, s * 0.331, 0.24, 0.15, 0.317, 0.016);
    tube(6, 2.806, 0.206, 0.33 * s, 0.061, 0.022, 0, 8);
    for (let j = 0; j < 7; j++) {
      const x = 1.116 + j * 0.123;
      tube(2, x, -0.239, s * 0.57, 0.031, 0.039, 2, 6);
    }
  }
  //light
  tube(0, 2.05, -0.36, 0, 0.155, 0.78);
  tube(2, 2.36, -0.36, 0, 0.2, 0.24);
  tube(3, 2.48, -0.36, 0, 0.174, 0.042);
  tube(8, 2.508, -0.36, 0, 0.131, 0.035);
  for (let j = 0; j < 4; j++) tube(3, 2.1 - 0.08 * j, -0.36, 0, 0.174, 0.046);
  // lens rings, socket head screws, power cells
  for (let s of [-1, 1]) {
    const bolt = (x, y, z, r) => {
      tube(3, x, y, s * z, r, 0.025, 2, 16);
      tube(5, x, y, s * (z + 0.014), r * 0.78, 0.018, 2, 12);
      tube(3, x, y, s * (z + 0.024), r * 0.41, 0.012, 2, 6);
    };
    for (const x of [-0.97, 0.34]) for (const y of [-0.104, 0.391]) bolt(x, y, 0.467, 0.037);
    bolt(-2.31, 0.09, 0.311, 0.054);
    bevel(3, -2.16, 0.11, 0.31 * s, 0.76, 0.14, 0.03, 0.031);
    block(5, -1.785, 0.16, 0.333 * s, 0.61, 0.022, 0.018, 0.002);
    for (let i = 0; i < 5; i++) block(2, -2.395, -0.424 + i * 0.074, s * 0.285, 0.125, 0.043, 0.028, 0.007);
    for (let i = 0; i < 4; i++) block(3, -0.48 + i * 0.16, 0.51, s * 0.297, 0.09, 0.076, 0.152, 0.014);
    block(0, -0.196, 0.51, s * 0.18, 0.59, 0.056, 0.14);
    block(6, -0.196, 0.544, s * 0.18, 0.54, 0.016, 0.047, 0.003);
    bevel(2, -1.068, 0.428, s * 0.444, 0.36, 0.285, 0.054, 0.042);
    for (let j = 0; j < 3; j++) block(3, -0.993 + j * 0.096, 0.577, s * 0.477, 0.047, 0.151, 0.02, 0.004);
    block(0, -0.84, 0.85, s * 0.355, 0.53, 0.069, 0.094, 0.015);
    for (let j = 0; j < 2; j++) {
      let z = s * 0.326;
      block(3, 2.47, 0.23 + j * 0.061, z, 0.152, 0.02, 0.39, 0.002);
      block(6, 2.707, 0.162, z, 0.044, 0.095, 0.257, 0.008);
    }
    bevel(3, -0.81, -0.32, s * 0.378, 1.32, 0.09, 0.04, 0.019);
    for (let i = 0; i < 9; i++) block(2, -0.69 + i * 0.127, -0.28, s * 0.401, 0.071, 0.061, 0.018, 0.005);
    for (let i = 0; i < 2; i++) bolt(0.46 + i * 1.72, 0.23, 0.52, 0.036);
  }
  block(3, -0.854, 0.893, 0, 0.406, 0.02, 0.482, 0.006);
  for (let i = 0; i < 5; i++) block(2, -1.005 + i * 0.076, 0.907, 0, 0.036, 0.012, 0.39, 0.004);
  for (let i = 0; i < 8; i++) {
    const x = 0.68 + 0.184 * i;
    for (let s of [-1, 1]) {
      block(0, x, 0.408, 0.321 * s, 0.154, 0.055, 0.241, 0.011);
      block(6, x, 0.44, 0.25 * s, 0.133, 0.022, 0.048, 0.004);
    }
  }
  for (let s of [-1, 1]) {
    block(0, -1.75, 0.376, 0.23 * s, 0.74, 0.042, 0.09, 0.01);
    block(2, -1.249, 0.6, 0.418 * s, 0.201, 0.392, 0.054, 0.016);
    tube(3, -1.368, 0.6, 0.416 * s, 0.036, 0.057, 0, 8);
  }
  for (let i = 0; i < 10; i++) block(2, -2.07 + i * 0.082, 0.394, 0, 0.051, 0.035, 0.29, 0.008);
  tube(2, 2.527, -0.36, 0, 0.14, 0.024);
  tube(8, 2.547, -0.36, 0, 0.112, 0.018);

  for (let s of [-1, 1]) {
    const z = s * 0.493;
    plate(2, z, 0.085, 0.014, -1.34, -0.24, -1.08, -0.28, -0.968, 0.34, -1.188, 0.42);
    for (let i = 0; i < 4; i++) {
      block(3, -1.145 + i * 0.023, -0.15 + i * 0.125, s * 0.547, 0.162, 0.065, 0.028, 0.004);
      block(7, -1.145 + i * 0.023, -0.15 + i * 0.125, s * 0.566, 0.12, 0.023, 0.009, 0.002);
    }
    plate(0, z, 0.11, 0.015, 0.008, -0.25, 0.25, -0.23, 0.405, 0.41, 0.142, 0.37);
    for (let i = 0; i < 4; i++) tube(i == 3 ? 6 : 5, 0.152 + i * 0.022, -0.097 + i * 0.114, s * 0.56, 0.038, 0.025, 2, 8);
    for (let j = 0; j < 6; j++) {
      let x = -0.553 + j * 0.144;
      plate(2, 0.32 * s, 0.206, 0.014, x, 0.493, x + 0.103, 0.493, x + 0.053, 0.62, x - 0.04, 0.62);
      block(6, x + 0.005, 0.528, 0.432 * s, 0.067, 0.039, 0.028, 0.003);
    }
    plate(1, s * 0.383, 0.162, 0.016, -1.275, 0.415, -1.078, 0.365, -0.46, 0.51, -0.585, 0.699, -1.19, 0.727);
    for (let j = 0; j < 4; j++) block(3, -1.08 + j * 0.128, 0.574, s * 0.471, 0.056, 0.138, 0.022, 0.006);
    tube(2, -1.208, 0.846, s * 0.353, 0.061, 0.215);
    tube(6, -1.322, 0.846, s * 0.353, 0.039, 0.017);
    tube(5, -1.76, -0.132, s * 0.227, 0.079, 0.929);
    tube(0, -1.932, -0.132, s * 0.227, 0.101, 0.563);
    for (let j = 0; j < 5; j++) tube(2, -2.136 + j * 0.095, -0.132, s * 0.227, 0.112, 0.041);
    plate(0, s * 0.26, 0.076, 0.02, -2.366, -0.46, -2.205, -0.465, -1.331, -0.049, -1.515, -0.036);
    plate(1, s * 0.26, 0.115, 0.023, -2.48, -0.435, -2.25, -0.437, -2.105, 0.223, -2.32, 0.293);
    block(3, -2.333, -0.223, 0.329 * s, 0.078, 0.255, 0.035);
    plate(2, s * 0.149, 0.09, 0.019, -1.17, -1.214, -0.942, -1.254, -0.738, -0.635, -0.91, -0.514);
    for (let i = 0; i < 4; i++) tube(3, -0.972 + i * 0.047, -1.125 + i * 0.15, 0.207 * s, 0.036, 0.023, 2, 8);
    for (let j = 0; j < 7; j++) {
      const x = 1.105 + j * 0.104;
      block(0, x, 0.46, s * 0.35, 0.063, 0.056, 0.25, 0.012);
      block(5, x, 0.49, s * 0.34, 0.043, 0.018, 0.16, 0.004);
    }
    tube(2, 2.287, -0.34, 0.19 * s, 0.041, 0.403);
  }
  for (const [u, v] of profile(8, 0.192))
    tube(3, 2.346, -0.36 + u, v, 0.019, 0.201);
  for (let x of [-1.22, -0.625]) {
    block(2, x, 0.955, 0, 0.108, 0.13, 0.739, 0.018);
    for (let j = -1; j < 2; j++) block(6, x - 0.056, 0.969, j * 0.166, 0.013, 0.024, 0.113, 0.002);
  }
  bevel(0, -1.217, 0.891, 0, 0.617, 0.089, 0.696, 0.027);
  for (let i = 0; i < 7; i++) block(5, -1.111 + i * 0.063, 0.99, 0, 0.031, 0.064, 0.521, 0.009);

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
  for (const s of [-1, 1]) {
    const z = s * 0.591;
    cable(3, 0.061, [0.244, -0.09, z], [0.707, -0.654, z * 1.25], [1.405, -0.644, z * 1.25], [1.978, -0.162, z]);
    cable(4, 0.03, [0.29, -0.155, z], [0.753, -0.715, z * 1.29], [1.5, -0.689, z * 1.27], [1.987, -0.212, z]);
    cable(
      0,
      0.049,
      [-2.061, 0.132, s * 0.372],
      [-1.88, 0.345, s * 0.584],
      [-1.52, -0.528, s * 0.67],
      [-1.262, -0.141, s * 0.557],
    );
    for (let x of [0.299, 1.966]) {
      tube(0, x, -0.17, z, 0.105, 0.15, 2, 10);
      tube(4, x, -0.17, s * 0.682, 0.087, 0.074, 2, 10);
      tube(3, x, -0.17, s * 0.723, 0.058, 0.02, 2, 8);
      tube(7, x, -0.17, s * 0.742, 0.032, 0.02, 2, 8);
    }
    plate(1, 0.462 * s, 0.227, 0.031, -1.604, -0.166, -1.352, -0.229, -1.229, 0.401, -1.488, 0.53, -1.664, 0.324);
    for (let i = 0; i < 3; i++) {
      let x = -1.52 + i * 0.034;
      plate(
        3,
        0.582 * s,
        0.019,
        0.004,
        x,
        -0.065 + i * 0.131,
        x + 0.127,
        -0.069 + i * 0.131,
        x + 0.163,
        0.013 + i * 0.131,
        x + 0.04,
        0.031 + i * 0.131,
      );
    }
    for (let j = 0; j < 4; j++) {
      let x = -0.74 + j * 0.224;
      plate(0, 0.495 * s, 0.166, 0.017, x + 0.101, -0.402, x + 0.202, -0.389, x + 0.139, -0.255, x, -0.247);
      block(2, x + 0.09, -0.291, 0.586 * s, 0.062, 0.047, 0.046);
    }
    plate(2, 0.398 * s, 0.201, 0.026, -2.628, -0.439, -2.519, -0.532, -2.271, 0.279, -2.443, 0.378);
    for (let i = 0; i < 4; i++) tube(0, -2.471 + i * 0.041, -0.298 + i * 0.137, 0.49 * s, 0.031, 0.026, 2, 8);
    for (let j = 0; j < 4; j++) {
      let x = -0.63 + j * 0.206;
      plate(3, 0.392 * s, 0.201, 0.019, x, 0.507, x + 0.135, 0.458, x + 0.115, 0.766, x + 0.013, 0.804);
      plate(5, 0.395 * s, 0.216, 0.013, x + 0.005, 0.586, x + 0.121, 0.562, x + 0.115, 0.788, x + 0.018, 0.811);
      block(7, x + 0.064, 0.71, s * 0.509, 0.039, 0.116, 0.018, 0.006);
    }
    block(0, -0.978, 0.882, 0.404 * s, 0.52, 0.153, 0.134, 0.027);
    tube(2, -1.041, 0.924, 0.414 * s, 0.076, 0.57, 0, 8);
    tube(3, -1.332, 0.924, 0.414 * s, 0.052, 0.04, 0, 8);
    tube(6, -1.361, 0.924, 0.414 * s, 0.033, 0.02, 0, 8);
    plate(1, 0.381 * s, 0.186, 0.018, 2.413, 0.48, 2.659, 0.449, 2.804, 0.666, 2.759, 0.713, 2.542, 0.67);
    block(6, 2.661, 0.69, 0.406 * s, 0.139, 0.043, 0.039);
    tube(2, 0.627, 0.283, 0.577 * s, 0.099, 0.131, 2, 12);
    tube(3, 0.627, 0.283, 0.656 * s, 0.076, 0.032, 2, 12);
    tube(6, 0.627, 0.283, 0.678 * s, 0.047, 0.018, 2, 10);
  }
  for (let i = 0; i < 5; i++) {
    const x = 1.066 + i * 0.218;
    block(2, x, -0.406, 0, 0.128, 0.203, 0.494, 0.025);
    block(3, x, -0.496, 0, 0.086, 0.102, 0.528, 0.018);
  }
  tube(0, 2.377, -0.36, 0, 0.228, 0.201, 0, 12);
  for (let i = 0; i < 4; i++) tube(i == 1 ? 4 : 2, 2.402 + i * 0.041, -0.36, 0, 0.221 - i * 0.01, 0.03);

  // Each weapon's own parts follow the shared base mesh. Upload one copy of
  // the mesh per weapon: the base reshaped by its warps, its own parts as
  // written and every other weapon's parts shrunk to their centres.
  const base = verts.length / 7, own = [];
  const helpers = {plate, block, tube, bevel};
  weapons.forEach(({parts}, k) => {
    for (const [name, ...args] of parts) {
      const start = verts.length / 7;
      helpers[name](...args);
      const end = verts.length / 7, centre = [0, 0, 0];
      for (let i = start; i < end; i++) for (let j = 0; j < 3; j++) centre[j] += verts[i * 7 + j] / (end - start);
      own.push([k, start, end, centre]);
    }
  });
  const count = verts.length / 7;
  const buffers = weapons.map((_, k) => {
    const v = new Float32Array(verts);
    for (let i = 0; i < base; i++) v.set(warp(k, verts.slice(i * 7, i * 7 + 3)), i * 7);
    for (const [j, start, end, centre] of own) if (j != k) for (let i = start; i < end; i++) v.set(centre, i * 7);
    // Warps bend faces, so take each warped triangle's normal again.
    for (let i = 0; i < base * 7; i += 21) {
      const [x, y, z] = sub(v.subarray(i + 7, i + 10), v.subarray(i, i + 3)),
        [u, s, w] = sub(v.subarray(i + 14, i + 17), v.subarray(i, i + 3)),
        n = unit([y * w - z * s, z * u - x * w, x * s - y * u]);
      for (let j = 0; j < 21; j += 7) v.set(n, i + j + 3);
    }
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
  // A model point where it is drawn now, part way through a switch at T.
  // own is the point in a weapon's own coordinates, where a recipe gives one.
  const place = (T, p, own) => {
    const a = own?.(from) || warp(from, p), b = own?.(to) || warp(to, p), s = sweep(T, a[0]);
    return a.map((v, i) => v + (b[i] - v) * s);
  };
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
    function project(x, y, z, own) {
      [x, y, z] = place(T, [x, y, z], own);
      const d = a * x + b * z,
        k = F / (D - d);
      return [(X - b * x + a * z) * k, dy - (Y + y - 0.29 * d) * k];
    }
    const screen = (u, v) => (inspect ? project(-0.08 - u, 0.25 - v, 0.51) : project(-1.332, 0.801 - v, 0.4 - u));
    const black = '#030c13',
      steel = '#234259',
      colour = charge ? hot : cyan;
    const [x, y] = screen(0, 0),
      [r, t] = screen(0.76, 0),
      [l, d] = screen(0, 0.35);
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
      let [x, y] = project(-1.652, 0.358, 0.319),
        [u, v] = project(-2.146, 0.358, 0.319);
      g.save();
      g.transform((u - x) / 87, (v - y) / 87, 0, 0.56, x, y);
      g.fillStyle = '#13202a';
      g.font = 'bold 13px monospace';
      g.fillText(weapons[to].name, 0, 12);
      g.restore();
    }

    if (inspect) {
      const [x, y] = project(0.724, -0.222, 0.57);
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
    const muzzle = project(...MUZZLE, (k) => weapons[k].muzzle);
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
