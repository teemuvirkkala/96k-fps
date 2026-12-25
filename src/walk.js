// Movement, look, touch and pause of the core page. input.js has the same rules
// between the weapon's controls, until #339 splits them.
export function createWalk(c, e) {
  const bindings = {KeyD: 0, ArrowRight: 0, KeyA: 1, ArrowLeft: 1, KeyW: 2, ArrowUp: 2, KeyS: 3, ArrowDown: 3};
  // The keys that are down, and per touch where it was, where it began and whether it walks.
  const keys = new Set(), touches = new Map();
  let away = false, stopped = false, steered = '0,0,0';
  const walk = {get paused() { return away || document.hidden; }};
  // Rust's clock stops while the page is away, and hears each change once.
  function sync() {
    if (stopped == walk.paused) return;
    stopped = !stopped;
    if (stopped) e.pause(performance.now());
    else e.resume(performance.now());
  }
  // Rust hears the held directions and the stick when they change.
  function steer() {
    const t = [...touches.values()].find((t) => t[4]);
    let bits = 0;
    for (const key of keys) bits |= 1 << bindings[key];
    const held = [bits, t ? (t[0] - t[2]) / 50 : 0, t ? (t[3] - t[1]) / 50 : 0];
    if (steered == held) return;
    steered = '' + held;
    e.walk(...held, performance.now());
  }
  const look = (x, y) => e.look(x, y, performance.now());
  function leave() {
    keys.clear();
    touches.clear();
    steer();
    away = true;
    sync();
  }
  function back() {
    away = false;
    sync();
  }
  window.onblur = window.onpagehide = leave;
  window.onfocus = window.onpageshow = back;
  document.onvisibilitychange = () => document.hidden ? leave() : back();
  window.onkeydown = (ev) => {
    back(); // input proves the focus, even without its event
    if (ev.code in bindings) keys.add(ev.code);
    steer();
  };
  window.onkeyup = (ev) => {
    keys.delete(ev.code);
    steer();
  };
  window.onmousemove = (ev) => {
    if (document.pointerLockElement) look(ev.movementX * .0025, ev.movementY * .0025);
  };
  c.oncontextmenu = (ev) => ev.preventDefault();
  c.onpointerdown = (ev) => {
    back();
    if (ev.pointerType == 'mouse') {
      if (!document.pointerLockElement) c.requestPointerLock();
      return;
    }
    const {pointerId: id, clientX: x, clientY: y} = ev, left = x < innerWidth / 2;
    if ([...touches.values()].some((t) => t[4] == left)) return;
    // A check dispatches synthetic events with no active pointer.
    if (ev.isTrusted) c.setPointerCapture(id);
    touches.set(id, [x, y, x, y, left]);
  };
  c.onpointermove = (ev) => {
    const t = touches.get(ev.pointerId), {clientX: x, clientY: y} = ev;
    if (!t) return;
    if (!t[4]) look((x - t[0]) * .006, (y - t[1]) * .006);
    t[0] = x;
    t[1] = y;
    steer();
  };
  c.onpointerup = c.onpointercancel = (ev) => {
    touches.delete(ev.pointerId);
    steer();
  };
  return walk;
}
