// Runs the game's Wasm without its page: the tests and the phone test page
// (bench/frame/) both do. The caller defines the values of src/layout.rs as
// globals: test/frame.mjs, or the build.
/* global PTR_FRAME, FRAME_EYE_START */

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
  const [x, y, z] = new Float32Array(e.memory.buffer, e.ptr(PTR_FRAME), FRAME_EYE_START + 3).slice(FRAME_EYE_START), memory = new Float32Array(e.memory.buffer);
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
    init(side, seed = 0) {
      const count = raw.init(side, seed);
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
