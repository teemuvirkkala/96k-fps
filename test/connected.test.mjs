import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {inflateRawSync} from 'node:zlib';
import {readable} from './page.mjs';
import {measureMesh} from '../tools/level-map.mjs';
import {drive} from './frame.mjs';
import {readLayout} from '../tools/layout.mjs';
// Shot profiles from the recipes: [damage, piercing].
const NORMAL = [3, 0], CHARGED = [100, 2], SNIPER = [10, 1], HEAVY = [200, 3];

test('reinforced exit resists fire, breach the bay door and walk back', () => {
  // Read the generated layout, then exercise the actual packed default page.
  const target = 'target/connected';
  const messages = execFileSync('cargo', ['build', '--locked', '--release', '--target-dir', target,
    '--message-format=json-render-diagnostics'], {encoding: 'utf8'});
  const {out_dir} = messages.trim().split('\n').map(line => JSON.parse(line))
      .find(m => m.reason == 'build-script-executed');
  const layout = readLayout(readFileSync(out_dir + '/layout.rs', 'utf8'));
  const html = readFileSync(new URL('../dist/index.html', import.meta.url));
  const packedLength = Number(/slice\(-(\d+)\)/.exec(html.toString('latin1'))[1]);
  const raw = inflateRawSync(html.subarray(html.length - packedLength));
  const jsLength = raw[0] | raw[1] << 8 | raw[2] << 16;
  const wasm = readable(raw.subarray(3 + jsLength));
  const e = drive(new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports);
  let count = e.init();
  const f = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_FRAME), layout.FRAME_LEN);
  const step = (forward, strafe = 0) => e.step(.05, 0, strafe, forward, 0, 0, 1);
  const near = (x, y) => assert.ok(Math.abs(x - y) < .001, x + ' vs ' + y);
  const damage = layout.DOOR_DAMAGE + 1;
  near(f[damage], 1);
  const mesh = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_VERTICES), count * layout.VERTEX_STRIDE);
  const map = measureMesh(mesh, layout.VERTEX_STRIDE);
  step(0);
  near(map.spawn, f[layout.FRAME_EYE_START + 2]);
  near(map.length, 15.5 - Math.min(...map.floors.map(floor => floor.far)));
  for (const [kind, z] of [['reinforced', 11.875], ['lift', -12.2], ['damaged', -26]]) {
    near(map.doors.find(d => d.kind === kind).z, z);
  }
  // The orthographic projection leaves a three-metre margin at either end.
  const pixel = z => (1 + map.matrix[8] * z + map.matrix[12]) * map.width / 2;
  near(pixel(15.5), 150);
  near(pixel(Math.min(...map.floors.map(floor => floor.far))), map.width - 150);
  const vertices = Array.from({length: count}, (_, i) => mesh.subarray(i * layout.VERTEX_STRIDE, (i + 1) * layout.VERTEX_STRIDE));
  assert.ok(vertices.some(v => v[2] === 15.5 && v[1] === 0));
  assert.ok(vertices.some(v => v[2] > 11 && v[8] === 11));
  assert.ok(!vertices.some(v => v[2] > 11 && v[8] === 8));
  for (let i = 0; i < 20; i++) step(-1);
  near(f[18], 11.4);
  e.step(0, 0, 0, 0, Math.PI, 0, 1);
  e.interact();
  near(f[layout.DOOR_ACTION], 0);
  // Static steel: neither charged nor heavy hits damage the reinforced exit.
  for (let i = 0; i < 5; i++) {
    assert.equal(e.shoot(...(i % 2 ? HEAVY : CHARGED)), 0);
    near(f[layout.HIT_Z], 11.75);
    near(f[damage], 1);
  }
  e.step(0, 0, 0, 0, -Math.PI, 0, 1);
  for (let i = 0; i < 120; i++) step(1);
  near(f[18], -11.75);
  e.interact();
  for (let i = 0; i < 16; i++) step(0);
  assert.ok(f[layout.DOOR_HEIGHT] > 3.7);
  // Slots show the light they hold at the end of their clip rows (ADR-0064).
  const SLOTS = layout.FRAME_LIGHTS_LEN / 8, clips = layout.FRAME_CLIP_LEN / SLOTS;
  const slot = light => Array.from({length: SLOTS}, (_, i) => i).find(i => f[layout.FRAME_CLIP_START + i * clips + 11] === light);
  const power = i => f[layout.FRAME_LIGHTS_START + layout.FRAME_LIGHTS_LEN / 2 + 4 * i + 3];
  // The service bay's lamp and the first passage's, whose recipe holds 8-bit colour.
  for (const [light, bayTint] of [[4, [.045, .3975, .435]], [5, [11, 101, 111].map(c => c / 255)]]) {
    const colour = layout.FRAME_LIGHTS_START + layout.FRAME_LIGHTS_LEN / 2 + 4 * slot(light);
    for (let channel = 0; channel < 3; channel++) near(f[colour + channel], bayTint[channel]);
  }
  const bays = 1;
  const stores = Array.from({length: bays}, (_, i) => -26 - 4.5 * i);
  const joins = [-12.2, -21, -23.5, ...stores];
  function cross(z, direction) {
    assert.ok(direction * (f[18] - z) > .35);
    for (let i = 0; i < 40 && direction * (f[18] - z) > -.35; i++) step(direction);
    assert.ok(direction * (f[18] - z) <= -.35, 'blocked at ' + z);
  }
  for (const z of joins) {
    if (z === -26) {
      for (let i = 0; i < 20; i++) step(1);
      near(f[18], -25.55);
      e.interact();
      step(1);
      near(f[layout.DOOR_ACTION], 0);
      assert.equal(e.shoot(...SNIPER), 0);
      near(f[damage], 1);
      assert.equal(e.shoot(...CHARGED), 0);
      near(f[damage], 2);
      step(1);
      near(f[18], -25.55);
      count -= 30;
      assert.equal(e.shoot(...CHARGED), count);
      near(f[damage], 3);
    }
    cross(z, 1);
  }
  for (let i = 0; i < 16; i++) step(1);
  assert.ok(f[18] < -29.8 && f[18] > -30.5);
  for (const [j, z] of [-22.25, -24.75, ...stores.map(z => z - 2.25)].entries()) {
    near(e.light_at(j + 5, 2), z);
    // The lamps that reach the last bay. The first passage's, two doorways
    // back, has given its slot to the dressed fork ahead (ADR-0081).
    if (j) {
      const i = slot(j + 5);
      near(f[layout.FRAME_LIGHTS_START + 4 * i + 2], z);
      near(power(i), 12);
    }
  }
  // Shoot the lower crate in the last bay. Both boxes disappear together.
  for (let i = 0; i < 7; i++) step(-1);
  for (let i = 0; i < 10; i++) step(0, -1);
  near(f[16], -1.65);
  e.step(0, 0, 0, 0, -Math.PI / 2, 1.05, 1);
  assert.equal(e.shoot(...CHARGED), count - 132);
  assert.equal(f[layout.WORLD_CHANGES], layout.WORLD_REBUILT);
  e.step(0, 0, 0, 0, Math.PI / 2, -1.05, 1);
  for (let i = 0; i < 10; i++) step(0, -1);
  near(f[16], -3.65);
  for (let i = 0; i < 16; i++) step(0, 1);
  // Aim up from just behind the last fixture. Its light must stay off on rebuild.
  for (let i = 0; i < 5; i++) step(-1);
  const last = 6 + bays;
  const pitch = Math.atan2(4.4 - f[17], f[18] - e.light_at(last, 2));
  e.step(0, 0, 0, 0, 0, -pitch, 1);
  assert.equal(e.shoot(...CHARGED), count - 132 - 36);
  assert.equal(e.broken_lights(), 1 << last);
  e.step(0, 0, 0, 0, 0, pitch, 1);
  near(power(slot(last)), 0);
  for (const z of joins.reverse()) cross(z, -1);
});
