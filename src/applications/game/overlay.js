import {spreadAt} from './bolt.js';
import {sweep, weapons} from './weapons.js';
/* global WEAPON_ANCHORS, FRAME_VIEW_START, FRAME_EYE_START, ROOM */
/* global GUN_TURN, GUN_TILT, GUN_DEPTH, GUN_FOCAL, GUN_RIGHT, GUN_RIGHT_NARROW, GUN_DOWN, GUN_SCOPE_DROP, GUN_LIFT, GUN_LIFT_MAX */
import {drawVisible} from '../../modules/level/scene.js';

// drawGun poses the weapon and draws the 2D overlay: scope, plasma and crosshair.
// render draws the posed weapon with gl, the room's own context (ADR-0063), and
// its two programs.
export function createOverlay(c, e, gl, {gun: gunProgram, gunDepth: depth}) {
  const overlay = document.createElement('canvas'),
    g = overlay.getContext('2d');
  overlay.style.cssText = 'inset:0;pointer-events:none';
  c.after(overlay);
  const accent = '#FFC66B',
    hot = '#FF5433';
  // A program to shade the gun with, and where its uniforms are.
  const fit = (program) => {
    gl.useProgram(program);
    const u = (k) => gl.getUniformLocation(program, k);
    // The shadow maps, probes and detail map game.js binds for room.frag, and the display.
    gl.uniform1i(u('S'), 2);
    gl.uniform1i(u('I'), 3);
    gl.uniform1i(u('H'), 4);
    gl.uniform1i(u('D'), 10);
    gl.uniform1i(u('probes'), 11);
    gl.uniform1i(u('cube'), 23); // empty, see passes.js
    // What places the vertices, for both programs, then the rest.
    return [program, [depth, program].map((p) => [p, ...[...'TKJq'].map((k) => gl.getUniformLocation(p, k))]), [...'BlREX'].map(u)];
  };
  const indoors = fit(gunProgram);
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
  const vertices = gl.createVertexArray();
  function select(a, b) {
    from = a;
    to = b;
    gl.bindVertexArray(vertices);
    for (let i = 0; i < 5; i++) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffers[i < 3 ? a : b]);
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, i == 2 ? 1 : 3, gl.FLOAT, false, 28, (i % 3) * 12);
    }
    gl.bindVertexArray(null);
  }
  select(0, 0);
  const [barrel, label, edge, plasma] = WEAPON_ANCHORS;
  // The pose drawGun left for render; visible is false behind the scope.
  let visible, pose, place, spread, light, change;
  // The image on the gun's screen (material 9). It has mipmaps, and is redrawn
  // only when its content changes.
  const panel = document.createElement('canvas'), p = panel.getContext('2d');
  panel.width = 448;
  panel.height = 192;
  let drawn;
  gl.activeTexture(gl.TEXTURE10);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  // Ten cells of 10 HP, red when three or fewer are left, and the shield's wider
  // block: solid when it is ready, else an outline with up to seven of eight
  // steps (ADR-0089). k is the size of a unit.
  function drawSuit(c, x, y, k, cells, shield) {
    const fill = (ink, a, b, w, h) => {
      c.fillStyle = ink;
      c.fillRect(x + a * k, y + b * k, w * k, h * k);
    };
    for (let i = 0; i < 10; i++) fill(i < cells ? cells < 4 ? hot : accent : '#264447', i * 3.5, 0, 2.4, 10);
    fill('#9FF', 36.5, 0, 14.5, 10);
    if (shield == 8) return;
    fill('#0B1618', 37.3, .8, 12.9, 8.4);
    for (let i = 0; i < shield; i++) fill('#9FF', 38 + i * 1.7, 1.6, 1, 6.8);
  }
  // value is the big number, note the small one and level fills the bar. cells
  // are 0 while the suit is down, and so is the display.
  function drawPanel(cells, shield, value, note, level, ink, noteInk, barInk) {
    const key = cells && [...arguments].join();
    if (key === drawn) return;
    drawn = key;
    // 112 x 48 units.
    p.setTransform(4, 0, 0, 4, 0, 0);
    p.fillStyle = '#0B1618';
    p.fillRect(0, 0, 112, 48);
    if (cells) drawReadout(cells, shield, value, note, level, ink, noteInk, barInk);
    gl.activeTexture(gl.TEXTURE10);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, panel);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  function drawReadout(cells, shield, value, note, level, ink, noteInk, barInk) {
    p.font = 'bold 36px monospace';
    p.fillStyle = '#20393C';
    p.fillText('88', 5, 32);
    p.fillStyle = ink;
    p.shadowColor = ink;
    p.shadowBlur = 20;
    p.fillText(value, 5, 32);
    p.shadowBlur = 0;
    p.fillStyle = noteInk;
    p.font = 'bold 16px monospace';
    p.fillText(note, 56, 17);
    drawSuit(p, 56, 23, 1, cells, shield);
    for (let i = 0; i < 16; i++) {
      p.fillStyle = i < level ? barInk : '#264447';
      p.fillRect(5 + i * 6.4, 37, 5, 7);
    }
    // Scan lines over everything, faint enough to leave the small text whole.
    p.fillStyle = '#1325284D';
    for (let y = 1; y < 48; y += 2) p.fillRect(0, y, 112, 1);
  }
  // Phones and narrow windows move the gun in. src/applications/game/gameplay.rs places the
  // launch muzzle with the same layout.
  const narrow = (w, h) => !!navigator.maxTouchPoints && (w < h * 1.53 || innerWidth < 710);
  const contact = [0, 0];
  // Draws the posed weapon into the bound scene buffer, lit by this frame's
  // camera and panels. hdr is 1 to write linear colour, as room.frag's X.
  function render(frame, hdr, fitted = indoors) {
    if (!visible) return;
    const [program, posed, [axes, lamp, room, eye, linear]] = fitted;
    gl.bindVertexArray(vertices);
    for (const [p, morph, view, projection, energy] of posed) {
      gl.useProgram(p);
      gl.uniform1f(morph, change);
      gl.uniform4fv(view, pose);
      gl.uniform4fv(projection, place);
      gl.uniform1f(energy, spread);
    }
    gl.uniform1f(lamp, light);
    gl.uniform1f(linear, hdr);
    // The weapon's axes in the world: the camera's, which are the rows of the
    // view matrix, turned by the pose.
    const [right, up, ahead] = [0, 1, 2].map((i) => {
      const row = [0, 4, 8].map((k) => frame[FRAME_VIEW_START + i + k]), size = Math.hypot(...row);
      return row.map((x) => x / size);
    }), [a, b] = pose;
    gl.uniformMatrix3fv(axes, false, [...right.map((x, i) => -b * x - a * ahead[i]), ...up, ...right.map((x, i) => a * x - b * ahead[i])]);
    gl.uniform1f(room, frame[ROOM]);
    gl.uniform3fv(eye, frame, FRAME_EYE_START, 3);
    // Mirrored parts and the switch's blend do not keep one winding.
    gl.disable(gl.CULL_FACE);
    const draw = () => gl.drawArrays(gl.TRIANGLES, 0, count);
    drawVisible(gl, depth, draw, () => {
      gl.useProgram(program);
      draw();
    });
    gl.enable(gl.CULL_FACE);
    gl.bindVertexArray(null);
  }
  // T is the switch's progress from 0 to 1 and scope how far the scope is raised.
  // count and capacity are the active mode's displayed shots.
  function drawGun(w, h, {inspect, light: lit, count: shots = 30, capacity = 30, cooling = 0, charge, morph: T = 1, scope = 0, range = 0, hud = true, cells = 10, shield = 8}, recoil, reduced) {
    if (overlay.width != w || overlay.height != h) {
      overlay.width = w;
      overlay.height = h;
    }
    g.resetTransform();
    g.clearRect(0, 0, w, h);
    const scale = Math.min(w, h) / 600;
    g.setTransform(scale, 0, 0, scale, w / 2, h / 2);
    const near = narrow(w, h), charges = e.weapon_rule(to, 3) > 0, shown = String(shots).padStart(2, '0');
    visible = scope < 1;
    if (!visible) {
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
      if (cells) {
        g.fillText(cooling ? 'COOL' : shown + ' / ' + capacity, 36, 150);
        g.fillText(range.toFixed(1) + ' M', 36, -140);
        drawSuit(g, 36, 160, 2.2, cells, shield);
      }
      return [0, 0];
    }
    const a = inspect ? 0.32 : GUN_TURN,
      b = Math.sqrt(1 - a * a),
      D = inspect ? 10 : GUN_DEPTH - recoil * 0.12,
      F = inspect ? 1030 : GUN_FOCAL;
    const X = inspect ? 0.08 : near ? GUN_RIGHT_NARROW : GUN_RIGHT,
      Y = inspect ? 0.18 : -GUN_DOWN + recoil * 0.12 - scope * GUN_SCOPE_DROP;
    const dy = inspect ? 0 : (h / scale - 600) / 2 - (near ? Math.min(GUN_LIFT_MAX, (GUN_LIFT * h) / w) : 0);
    const q = cooling ? 0 : charge;
    pose = [a, b, -dy / F, D];
    place = [X, Y, (2 * scale * F) / w, (2 * scale * F) / h];
    spread = spreadAt(q);
    light = +lit;
    change = T;
    // post.frag's contact radius, in fractions of the screen.
    contact[0] = (inspect ? 23 : 18) * scale / w;
    contact[1] = (inspect ? 23 : 18) * scale / h;
    // Without a charge the bar shows the shots left.
    const colour = charge ? hot : accent, left = !charges && !cooling;
    drawPanel(cells, shield, shown, cooling ? 'COOL' : !charges ? weapons[to].zoom + 'X' : charge == 1 ? 'READY' : Math.floor(charge * 100) + '%',
      Math.ceil((left ? shots / capacity : charge) * 16), cooling || shots * 5 <= capacity ? hot : accent, colour, left ? accent : hot);
    // Match gun.vert when positioning the label and plasma.
    function project(points) {
      const start = points[from], s = sweep(T, start[0]);
      const [x, y, z] = start.map((v, i) => v + (points[to][i] - v) * s);
      const d = a * x + b * z,
        k = F / (D - d);
      return [(X - b * x + a * z) * k, dy - (Y + y - GUN_TILT * d) * k];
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
  return {overlay, drawGun, render, fit, contact, select, narrow, accent, hot};
}
