import {spreadAt} from './bolt.js';
import {sweep, weapons} from './weapons.js';
import {corridorForward} from './weapon-reflection.js';
/* global GV, GF, PV, GP, WEAPON_ANCHORS, FRAME_EYE_START, FRAME_FILL, FRAME_LIGHTS_START, FRAME_LIGHTS_LEN, PTR_PROBES */
import {compileProgram} from './render.js';

export function createOverlay(c, e) {
  const overlay = document.createElement('canvas'),
    g = overlay.getContext('2d');
  overlay.style.cssText = 'inset:0;pointer-events:none';
  c.after(overlay);
  const accent = '#FFC66B',
    hot = '#FF5433',
    surface = document.createElement('canvas'),
    gl = surface.getContext('webgl2', {alpha: true, antialias: true});
  const program = compileProgram(gl, GV, GF);
  gl.useProgram(program);
  // The room's bounce-light probes on unit 2 (the screen image is on 1), as game.js uploads them for
  // room.frag: now, before the weapon meshes reuse Wasm scratch, and again
  // whenever Rust sums them for the panels' live power.
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_3D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.uniform1i(gl.getUniformLocation(program, 'I'), 2);
  const probes = () => {
    gl.activeTexture(gl.TEXTURE2);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, 27, 6, 13, 0, gl.RGBA, gl.FLOAT, new Float32Array(e.memory.buffer, e.ptr(PTR_PROBES), 27 * 6 * 13 * 4));
    gl.activeTexture(gl.TEXTURE0);
  };
  probes();
  // Upload synchronously before the next mode reuses the Wasm scratch.
  let count;
  const buffers = weapons.map((_, slot) => {
    count = e.weapon_generate(slot);
    if (!count) throw Error('weapon mesh');
    const v = new Float32Array(e.memory.buffer, e.weapon_ptr(), count * 7);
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
  const [barrel, label, edge, plasma] = WEAPON_ANCHORS;
  gl.enable(gl.DEPTH_TEST);
  const [view, projection, corridor, energy, lamp, morph, roomLights, eye, fill] = ['K', 'J', 'C', 'q', 'l', 'T', 'L', 'E', 'A'].map((k) => gl.getUniformLocation(program, k));
  // gun.frag lights the weapon from the room's panels at the eye. lit holds
  // the eye and the live powers it was last drawn with, so relit(frame)
  // reports a flicker, a broken light or 10 cm of movement.
  const power = FRAME_LIGHTS_START + FRAME_LIGHTS_LEN / 2 + 3, lit = new Float32Array(3 + FRAME_LIGHTS_LEN / 8);
  const relit = (frame) => {
    let changed = Math.hypot(frame[FRAME_EYE_START] - lit[0], frame[FRAME_EYE_START + 1] - lit[1], frame[FRAME_EYE_START + 2] - lit[2]) > .1;
    for (let i = 3; i < lit.length; i++) changed ||= frame[power + (i - 3) * 4] != lit[i];
    return changed;
  };
  const camera = new Float32Array(2);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  // The gun's two screens (material 9) share this texture. It has mipmaps, and
  // is redrawn only when its content changes.
  const panel = document.createElement('canvas'), p = panel.getContext('2d');
  panel.width = 448;
  panel.height = 192;
  let drawn;
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.uniform1i(gl.getUniformLocation(program, 'S'), 1);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.activeTexture(gl.TEXTURE0);
  // value is the big number, note the small one and level fills the bar.
  function drawPanel(value, note, level, ink, noteInk, barInk) {
    const key = [value, note, level, ink, noteInk, barInk].join();
    if (key == drawn) return;
    drawn = key;
    // 112 x 48 units.
    p.setTransform(4, 0, 0, 4, 0, 0);
    p.fillStyle = '#0B1618';
    p.fillRect(0, 0, 112, 48);
    p.fillStyle = '#132528';
    for (let y = 1; y < 48; y += 2) p.fillRect(0, y, 112, 1);
    p.font = 'bold 36px monospace';
    p.fillStyle = '#20393C';
    p.fillText('88', 5, 32);
    p.fillStyle = ink;
    p.fillText(value, 5, 32);
    p.fillStyle = noteInk;
    p.font = 'bold 16px monospace';
    p.fillText(note, 57, 20);
    p.fillStyle = '#477476';
    p.fillRect(57, 26, 50, 1.5);
    for (let i = 0; i < 6; i++) p.fillRect(57 + i * 9.7, 27, 1.5, i % 5 ? 3 : 5);
    for (let i = 0; i < 16; i++) {
      p.fillStyle = i < level ? barInk : '#264447';
      p.fillRect(5 + i * 6.4, 37, 5, 7);
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, panel);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.activeTexture(gl.TEXTURE0);
  }
  const post = compileProgram(gl, PV, GP);

  const blur = gl.getUniformLocation(post, 'B');
  // Phones and narrow windows move the gun in. src/gameplay.rs places the
  // launch muzzle with the same layout.
  const narrow = (w, h) => !!navigator.maxTouchPoints && (w < h * 1.53 || innerWidth < 710);
  // T is the switch's progress from 0 to 1 and scope how far the scope is raised.
  // count and capacity are the active mode's displayed shots.
  function drawGun(w, h, {inspect, light, count: shots = 30, capacity = 30, cooling = 0, charge, morph: T = 1, scope = 0, range = 0, hud = true}, recoil, reduced, frame) {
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
    const near = narrow(w, h), charges = e.weapon_rule(to, 3) > 0, shown = String(shots).padStart(2, '0');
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
      g.fillStyle = cooling ? hot : accent;
      g.fillText(cooling ? 'COOL' : shown + ' / ' + capacity, 36, 150);
      g.fillText(range.toFixed(1) + ' M', 36, -140);
      return [0, 0];
    }
    const a = inspect ? 0.32 : -0.983,
      b = Math.sqrt(1 - a * a),
      D = inspect ? 10 : 4.7 - recoil * 0.12,
      F = inspect ? 1030 : 435;
    const X = inspect ? 0.08 : near ? 0.84 : 1.72,
      Y = inspect ? 0.18 : -2.18 + recoil * 0.12 - scope * 3;
    gl.uniform1f(morph, T);
    gl.uniform4f(view, a, b, 0, D);
    gl.uniform2fv(corridor, corridorForward(frame, camera));
    gl.uniform4f(projection, X, Y, (2 * scale * F) / w, (2 * scale * F) / h);
    const q = cooling ? 0 : charge;
    gl.uniform1f(energy, spreadAt(q));
    gl.uniform1f(lamp, +light);
    gl.uniform4fv(roomLights, frame, FRAME_LIGHTS_START, FRAME_LIGHTS_LEN);
    gl.uniform3fv(eye, frame, FRAME_EYE_START, 3);
    gl.uniform4fv(fill, frame, FRAME_FILL, 4);
    lit.set(frame.subarray(FRAME_EYE_START, FRAME_EYE_START + 3));
    for (let i = 3; i < lit.length; i++) lit[i] = frame[power + (i - 3) * 4];
    // Without a charge the bar shows the shots left.
    const colour = charge ? hot : accent, left = !charges && !cooling;
    drawPanel(shown, cooling ? 'COOL' : !charges ? weapons[to].zoom + 'X' : charge == 1 ? 'READY' : Math.floor(charge * 100) + '%',
      Math.ceil((left ? shots / capacity : charge) * 16), cooling || shots * 5 <= capacity ? hot : accent, colour, left ? accent : hot);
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

    const dy = inspect ? 0 : (h / scale - 600) / 2 - (near ? Math.min(72, (41 * h) / w) : 0);
    g.drawImage(surface, -w / scale / 2, -h / scale / 2 + dy, w / scale, h / scale);
    // Match gun.vert when positioning the label and plasma.
    function project(points) {
      const start = points[from], s = sweep(T, start[0]);
      const [x, y, z] = start.map((v, i) => v + (points[to][i] - v) * s);
      const d = a * x + b * z,
        k = F / (D - d);
      return [(X - b * x + a * z) * k, dy - (Y + y - 0.29 * d) * k];
    }
    const black = '#101C1E';
    if (inspect) {
      let [x, y] = project(label),
        [u, v] = project(edge);
      g.save();
      g.transform((u - x) / 87, (v - y) / 87, 0, 0.56, x, y);
      g.fillStyle = black;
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
          g.strokeStyle = i ? hot + '95' : '#fffff6';
          g.lineWidth = i ? 0.022 : 0.041;
          g.stroke();
        }
      }

      g.restore();
    }
    // The crosshair and charge ring belong to the HUD.
    if (!hud) return muzzle;
    g.beginPath();
    g.arc(0, 0, 9, 0, 7);
    g.strokeStyle = black;
    g.lineWidth = 6;
    g.stroke();
    g.lineWidth = 2;
    g.strokeStyle = accent;
    g.stroke();
    g.fillStyle = accent;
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
  return {overlay, drawGun, relit, probes, select, narrow, accent, hot};
}
