// Runs the game's Wasm without its page: the tests and the phone test page
// (bench/frame/) both do. The caller defines the values of src/layout.rs as
// globals: test/frame.mjs, or the build.
/* global PTR_FRAME, PTR_HACK, PLACE, PLACE_GROWN, PLACE_OPEN, DOOR_ACTION, LOAD_SHOW, FRAME_EYE_START, HACK_COLS, HACK_ROWS, HACK_RIGHT, HACK_DOWN */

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

// The level's airlock and the sill of its outer door, in gameplay y (assets/maps/level.json).
export const AIRLOCK = 71, EXIT = 74.5;

// Shut the player in the airlock, and wait there until the island has grown.
export function sealIn(e) {
  const F = new Float32Array(e.memory.buffer, e.ptr(PTR_FRAME));
  place(e, [0, AIRLOCK, 0]);
  for (let i = 0; F[PLACE] < PLACE_GROWN; i++) {
    if (i == 400) throw new Error('the island does not grow');
    e.step(.05, 0, 0, 0);
  }
}

// The node to take next on the easiest way to the core of the lock's net, from
// the rows Rust draws (src/applications/game/hack.rs), or -1 while there is nothing to do.
export function nextNode(rows) {
  const n = HACK_COLS * HACK_ROWS, at = (i, k) => rows[i * 4 + k], cost = Array(n).fill(Infinity);
  if (!at(n, 0)) return -1;
  const beside = (i) => [[i, 1, HACK_RIGHT], [i, HACK_COLS, HACK_DOWN], [i - 1, 1, HACK_RIGHT, -1], [i - HACK_COLS, HACK_COLS, HACK_DOWN, -1]]
      .flatMap(([a, step, bit, back]) => a >= 0 && at(a, 3) & bit ? [back ? a : a + step] : []);
  cost[HACK_COLS * (HACK_ROWS + 1 >> 1) - 1] = 0;
  for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) for (const j of beside(i)) if (at(j, 1) < 1) cost[i] = Math.min(cost[i], cost[j] + at(j, 0));
  let best = -1;
  for (let i = 0; i < n; i++) {
    if (at(i, 1) > 0 && at(i, 1) < 1) return -1;
    if (at(i, 1) == 0 && beside(i).some((j) => at(j, 1) >= 1) && !(cost[best] <= cost[i])) best = i;
  }
  return best;
}

// Solve the lock of the outer door, however many tries it takes, as a player at it would.
export function solve(e) {
  const F = new Float32Array(e.memory.buffer, e.ptr(PTR_FRAME)), rows = new Float32Array(e.memory.buffer, e.ptr(PTR_HACK), HACK_COLS * HACK_ROWS * 4 + 4);
  place(e, [0, EXIT - 1.2, 0]);
  for (let i = 0; i < 4000; i++) {
    e.step(.05, 0, 0, 0);
    if (F[DOOR_ACTION] == 2) e.interact();
    else if (F[DOOR_ACTION] == 3 || F[PLACE] == PLACE_OPEN) return;
    const node = nextNode(rows);
    if (node >= 0) e.hack_node(node);
  }
  throw new Error('the lock stays shut');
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
    hack_node: (i, at = now) => raw.hack_node(i, to(at)),
    // The page has loaded all of the island.
    island_shown: (at = now) => raw.island_loaded(LOAD_SHOW, to(at)),
    island_loaded: (piece, at = now) => raw.island_loaded(piece, to(at)),
    pause: (at = now) => { raw.pause(to(at)); paused = true; },
    resume: (at = now) => { raw.resume(to(at)); paused = false; },
    weapon_event: (kind, at = now) => raw.weapon_event(kind, to(at)),
    hurt: (damage, x, y, at = now) => raw.hurt(damage, x, y, to(at)),
    weapon_select: (slot, at = now) => raw.weapon_select(slot, to(at)),
  };
}
