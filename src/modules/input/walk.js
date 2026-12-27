// Movement, look, touch and pause, for any page. The page calls press(), begin(),
// move() and end() from its key and pointer handlers, around controls of its own. e has
// look, walk, pause and resume, as the exports of its Wasm. bindings has the bit of e.walk's
// first argument for each key code. The page may also say:
//   stops      whether something else, such as a menu, pauses the game too
//   onrelease  lets go of the page's own controls, after these
//   onclock    hears that the clock stopped or went on
export function createWalk(c, e, bindings, stops = () => false, onrelease = () => {}, onclock = () => {}) {
  // The movement keys that are down. steered is what Rust last heard from steer(),
  // and stopped whether its clock is.
  const keys = new Set();
  let away = false, stopped = false, steered = '0,0,0';
  const walk = {
    // Per touch where it is, where it began and whether it walks.
    touches: {},
    // Directions held without a key, as bits like those of the bindings.
    latched: 0,
    get paused() { return away || !!document.hidden || stops(); },
    // Pointer and touch movement reaches Rust at once, in radians at 1x, with
    // its timestamp. Rust divides by the scope's zoom at that time.
    look(x, y) { e.look(x, y, performance.now()); },
    // Rust's clock stops while anything pauses the game, and hears each change once.
    sync() {
      if (stopped == walk.paused) return;
      stopped = !stopped;
      if (stopped) e.pause(performance.now());
      else e.resume(performance.now());
      onclock();
    },
    // Rust hears the held directions and the stick when they change.
    steer() {
      const t = Object.values(walk.touches).find((t) => t[4]);
      let bits = walk.latched;
      for (const key of keys) bits |= 1 << bindings[key];
      const held = [bits, t ? (t[0] - t[2]) / 50 : 0, t ? (t[3] - t[1]) / 50 : 0];
      if (steered == held) return;
      steered = '' + held;
      e.walk(...held, performance.now());
    },
    // Lets go of everything, as a release can go missing when the page loses the focus.
    release() {
      keys.clear();
      walk.touches = {};
      walk.latched = 0;
      walk.steer();
      onrelease();
    },
    back() {
      away = false;
      walk.sync();
    },
    press(ev) {
      walk.back(); // input proves the focus, even without its event
      if (ev.code in bindings) keys.add(ev.code);
      walk.steer();
    },
    // One touch walks, from the left half of the canvas, and one looks. Returns the
    // touch, or nothing when its side is taken. Roles go by origin: pointer IDs
    // (including zero) can arrive in any order.
    begin(ev, surface) {
      const {pointerId: id, clientX: x, clientY: y} = ev, left = surface == c && x < innerWidth / 2;
      if (walk.touches[id] || Object.values(walk.touches).some((t) => t[4] == left)) return;
      // A check dispatches synthetic events with no active pointer.
      if (ev.isTrusted !== false) surface.setPointerCapture(id);
      return walk.touches[id] = [x, y, x, y, left];
    },
    move(ev) {
      const t = walk.touches[ev.pointerId], {clientX: x, clientY: y} = ev;
      if (!t) return;
      if (!t[4]) walk.look((x - t[0]) * .006, (y - t[1]) * .006);
      t[0] = x;
      t[1] = y;
      walk.steer();
      return t;
    },
    end(ev) {
      const t = walk.touches[ev.pointerId];
      delete walk.touches[ev.pointerId];
      walk.steer();
      return t;
    },
  };
  window.onpagehide = walk.release;
  window.onblur = () => {
    walk.release();
    away = true;
    walk.sync();
  };
  window.onfocus = walk.back;
  document.onvisibilitychange = () => {
    if (document.hidden) walk.release();
    walk.sync();
  };
  window.onkeyup = (ev) => {
    keys.delete(ev.code);
    walk.steer();
  };
  window.onmousemove = (ev) => {
    if (document.pointerLockElement) walk.look(ev.movementX * .0025, ev.movementY * .0025);
  };
  c.oncontextmenu = (ev) => ev.preventDefault();
  walk.sync();
  return walk;
}

// The handlers of a page with no other controls than these.
export function walkOnly(c, walk) {
  window.onkeydown = walk.press;
  c.onpointerdown = (ev) => {
    walk.back();
    if (ev.pointerType != 'mouse') walk.begin(ev, c);
    else if (!document.pointerLockElement) c.requestPointerLock();
  };
  c.onpointermove = walk.move;
  c.onpointerup = c.onpointercancel = walk.end;
  return navigator.maxTouchPoints ? 'Drag on the left to walk, on the right to look' : 'WASD to walk, click to look, Esc to let go';
}
