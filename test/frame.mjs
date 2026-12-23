// The values of src/layout.rs for tests. The build writes them into the page's
// JS; importing this file defines them as globals for tests that run modules
// from src/ directly.
import {readFileSync} from 'node:fs';
import {readLayout} from '../tools/layout.mjs';

export const layout = readLayout(readFileSync(new URL('../src/layout.rs', import.meta.url), 'utf8'));
Object.assign(globalThis, layout);

// A live view of the frame. A level with more clip boxes per light only makes
// Rust's frame longer.
export const frameOf = (e) => new Float32Array(e.memory.buffer, e.ptr(layout.PTR_FRAME), layout.FRAME_LEN);
// The camera rows and eye at its start, which rays take: 19 floats.
export const rayOf = (e) => frameOf(e).subarray(0, layout.FRAME_EYE_START + 3);

// Put the player's feet at gameplay [x, y, z] in metres, as if they had stood
// there all along. No export does this, so it finds the feet in memory: first
// it walks to where nothing else lies. The present feet and those of the tick
// before move. Below them lies the stack (its size is in .cargo/config.toml),
// which may still hold old copies.
const STACK = 65536 / 4;
export function place(e, feet) {
  for (let i = 0; i < 3; i++) e.step(.05, 0, .37, .21);
  // The eye catches up, and the clock stops on a tick, 200 ms on.
  e.walk(0, 0, 0);
  e.draw(e.now + 50);
  const [x, y, z] = frameOf(e).slice(layout.FRAME_EYE_START), memory = new Float32Array(e.memory.buffer);
  const found = [];
  for (let i = memory.indexOf(x, STACK); i >= 0; i = memory.indexOf(x, i + 1)) if (memory[i + 1] == -z && Math.abs(memory[i + 2] + 1.65 - y) < 1e-4) found.push(i);
  if (found.length != 2) throw new Error(`the feet are at ${found.length} places in memory`);
  for (const i of found) memory.set(feet, i);
}

// Drives an instance on a page clock of the test's own, `now` in milliseconds.
// After a hitch Rust drops what passed beyond 250 ms, so `to` crosses longer
// waits in small pieces: resuming a clock that runs changes nothing else.
export function drive(raw, now = 0) {
  let paused = false;
  const to = (at) => {
    while (!paused && at - now > 200) raw.resume(now += 200);
    return now = Math.max(now, at);
  };
  raw.resume(now);
  return {
    ...raw, raw, to,
    get now() { return now; },
    // A new game starts its clock at the present.
    init(side) {
      const count = raw.init(side);
      raw.resume(now);
      paused = false;
      return count;
    },
    // One frame at `at`: the weapon's state, packed as STATE_*.
    draw: (at = now, aspect = 1) => raw.frame(to(at), aspect),
    // Turn, then hold the keys and the stick for `seconds` and draw one frame.
    // The eye is drawn up to a tick (3.75 cm at walking speed) behind the feet.
    step(seconds, keys, x, y, yaw = 0, pitch = 0, aspect = 1) {
      raw.walk(keys, x, y, now);
      raw.look(yaw, pitch, now);
      return raw.frame(to(now + seconds * 1000), aspect);
    },
    // Draw a frame after standing still for a tick: the eye catches up.
    settle: () => raw.frame((raw.walk(0, 0, 0, now), to(now + 10)), 1),
    walk: (keys, x, y, at = now) => raw.walk(keys, x, y, to(at)),
    look: (x, y, at = now) => raw.look(x, y, to(at)),
    interact: (at = now) => raw.interact(to(at)),
    pause: (at = now) => { raw.pause(to(at)); paused = true; },
    resume: (at = now) => { raw.resume(to(at)); paused = false; },
    weapon_event: (kind, at = now) => raw.weapon_event(kind, to(at)),
    hurt: (damage, x, y, at = now) => raw.hurt(damage, x, y, to(at)),
    weapon_select: (slot, at = now) => raw.weapon_select(slot, to(at)),
  };
}

// Returns newGame(side, now): a driven instance just after init(side). Baking
// the level takes most of a second, so each texture side is generated once per
// starter and later games copy that instance's memory. The module has no
// imports and keeps all its state there. Tests of generation call init instead.
export function starter(module) {
  const started = new Map();
  return (side = 0, now = 0) => {
    const e = new WebAssembly.Instance(module).exports, saved = started.get(side);
    if (saved) {
      e.memory.grow((saved.length - e.memory.buffer.byteLength) / 65536);
      new Uint8Array(e.memory.buffer).set(saved);
    } else {
      if (!e.init(side)) throw new Error('init failed at side ' + side);
      started.set(side, new Uint8Array(e.memory.buffer).slice());
    }
    return drive(e, now);
  };
}
