import {createAudio} from './audio.js';
import {weapons} from './weapons.js';
// The EVENT_* kinds sent to Rust and its ANSWER_* are in src/layout.rs.
/* global EVENT_PRESS, EVENT_SECONDARY, EVENT_CANCEL, EVENT_RESET, EVENT_RELOAD, EVENT_SCOPE, EVENT_INSPECT, EVENT_AIM */
/* global ANSWER_CHARGING, ANSWER_CANCELLED, ANSWER_INSUFFICIENT */
export function createInput(c, e, bytes, accent, hot, resetStats = () => {}, side = 512, showStats = () => {}, large) {
  const audio = createAudio(e);
  const TAP_MS = 250;
  const keys = {};
  const bindings = {KeyD: 0, ArrowRight: 0, KeyA: 1, ArrowLeft: 1,
    KeyW: 2, ArrowUp: 2, KeyS: 3, ArrowDown: 3};
  const held = [0, 0, 0, 0], touches = {};
  const add = (tag, parent = document.body) => {
    const node = document.createElement(tag);
    parent.append(node);
    return node;
  };
  const button = (name, click, parent) => {
    const b = add('button', parent);
    b.textContent = name;
    b.onclick = click;
    return b;
  };
  add('style').textContent = `
    button,dialog,select,#d,.status{background:#101C1E;color:${accent};border:1px solid;font:bold 14px/1.4 monospace}
    button,select,#d{min-width:44px;min-height:44px;border-radius:8px;box-sizing:border-box}
    :focus-visible{outline:3px solid white;box-shadow:0 0 0 6px black}
    button[aria-pressed=true],.armed{background:${hot};color:#101C1E}
    dialog{max-width:min(42ch,78vw);max-height:75vh;color:white;overflow:auto}
    dialog::backdrop{background:#000a}
    label{display:flex;align-items:center;gap:8px;min-height:44px;padding:4px 0}
    input{width:24px;height:24px;accent-color:${accent}}
    .bar button:first-child{font:bold 20px sans-serif}
    .bar button{padding:2px 4px}
    .pad.tap button{padding:1px;font-size:12px}
    .pad.tap button:nth-child(-n+9){width:44px;height:44px;font-size:10px}
    .pad.tap button:nth-child(n+6):nth-child(-n+9){font-size:20px}
    .pad.tap button:nth-child(n+10){grid-column:span 2}
    .pad.tap button:last-child{grid-column:1/-1}
    .rotate{position:fixed;inset:0;background:#101C1E;color:${accent};display:grid;place-items:center;font:bold 16px monospace;z-index:10}
    .bar,.pad,.status,#fire,.stick{position:fixed}
    .bar,.pad{display:flex;gap:6px}
    .bar{left:max(8px,env(safe-area-inset-left));top:max(8px,env(safe-area-inset-top))}
    #d{top:max(8px,env(safe-area-inset-top));right:max(8px,env(safe-area-inset-right));padding:12px 4px;font-size:12px}
    .door{position:fixed;right:calc(9vw + env(safe-area-inset-right));bottom:calc(12vh + 152px + env(safe-area-inset-bottom));padding:4px}
    .arms{position:fixed;display:flex;gap:6px;right:calc(9vw + env(safe-area-inset-right));bottom:calc(12vh + clamp(74px,20vmin,88px) + 10px + env(safe-area-inset-bottom))}
    .arms button{font-size:12px;padding:2px 6px}
    .hack:not([hidden])~.arms,.hack:not([hidden])~.pad .swap{visibility:hidden}
    .power{white-space:pre-line;font-size:12px;line-height:1.15}
    .cancel{position:fixed;right:calc(9vw + 100px + env(safe-area-inset-right));bottom:calc(12vh + env(safe-area-inset-bottom))}
    button{touch-action:manipulation;user-select:none}
    #h{top:56px;pointer-events:none}
    .pad{bottom:max(8px,env(safe-area-inset-bottom));left:max(8px,env(safe-area-inset-left))}
    .status:empty{border:0;padding:0}
    .status{top:calc(54px + max(8px,env(safe-area-inset-top)));left:max(8px,env(safe-area-inset-left));padding:2px;pointer-events:none;color:${hot}}
    #fire{width:clamp(74px,20vmin,88px);aspect-ratio:1;border:2px solid ${accent};border-radius:50%;right:calc(9vw + env(safe-area-inset-right));bottom:calc(12vh + env(safe-area-inset-bottom));color:white;touch-action:none;user-select:none;white-space:pre-line}
    .stick{border:2px solid white;border-radius:50%;width:40px;height:40px;margin:-22px;background:#101C1E88;pointer-events:none}
    .stick div{margin:11px;background:${accent};width:18px;height:18px;border-radius:50%}
    .pad.tap{display:grid;grid-template-columns:repeat(9,44px);max-width:92vw;max-height:45vh;overflow:auto;padding:6px}
    @media(max-width:359px){#d{font-size:11px}.bar{gap:4px}}
    [hidden]{display:none!important}
    .nohud :is(.pad,.arms,#fire,.status,#d,.door,.cancel,.stick,.boost){visibility:hidden}
    .nohud .bar{opacity:0}
  `;
  let tap = false, seen = false;
  try {
    const saved = JSON.parse(localStorage.trigger);
    if (saved.length == 2 && typeof saved[1] == "boolean") tap = saved[1];
    else if (saved.length == 1 && typeof saved[0] == "boolean") tap = saved[0];
    else throw Error();
    seen = true;
  } catch {}
  const bar = add('div'), pad = add('div'), status = add('div');
  bar.className = 'bar';
  status.className = 'status';
  status.setAttribute('role', 'status');
  const menu = add('dialog');
  menu.setAttribute('aria-label', 'Pause');
  menu.innerHTML = `<b>96K-FPS / PAUSED</b>
    Drag Fire to aim and release to shoot. The Power switch selects Normal (one unit) or High Power (ten units). Hold Fire for three seconds until Ready for High Power. Tap Cancel or slide onto it and lift to abort. Reload takes three seconds.
    <label><input type=checkbox> Tap controls</label>
    <label><input type=checkbox id=fps> Show FPS</label>
    <label><input type=checkbox id=hud> Show HUD</label>
    <label ${devicePixelRatio > 2 ? '' : 'hidden'}><input type=checkbox id=full> Full resolution (slower)</label>
    <label><input type=checkbox id=mirror> Reflections (slower)</label>
    Without the HUD, tap the top-left corner or press Esc to pause.
    Toggle movement or Stop. Aim in steps. For High Power, activate Fire once to charge and again at Ready to release.
    <p>Switch modes with 1 to 3, Q, the mouse wheel or the buttons above Fire (Weapon with Tap controls). All modes share 30 energy: a Longrail shot costs 3, a Launcher shot 15. To zoom the Longrail or Launcher, hold the right button or set Scope.</p>
    <label>Textures (reloads) <select><option>256</option><option>512</option><option>1024</option>${large ? '<option>2048</option>' : ''}</select></label>
    <h2>About</h2>We count every byte in the final HTML including the loader, code and shaders. ${bytes} of 98,304 bytes.`;
  const option = menu.querySelector('input');
  option.checked = tap;
  const mute = button('Mute sound', () => mute.setAttribute('aria-pressed', audio.toggle()), menu);
  mute.setAttribute('aria-pressed', false);
  // View options, saved as [fps, hud, full, mirror]. Hiding the HUD only makes the
  // pause button transparent: it still opens this menu on touch screens.
  // Full resolution is offered only where game.js would otherwise draw fewer pixels.
  const fps = menu.querySelector('#fps'), hud = menu.querySelector('#hud'), full = menu.querySelector('#full'), mirror = menu.querySelector('#mirror');
  hud.checked = true;
  try { [fps.checked, hud.checked = true, full.checked = false, mirror.checked = false] = JSON.parse(localStorage.view); } catch {}
  (fps.onchange = hud.onchange = full.onchange = mirror.onchange = () => {
    input.hud = hud.checked;
    input.full = full.checked;
    input.mirror = mirror.checked;
    document.body.className = hud.checked ? '' : 'nohud';
    showStats(fps.checked);
    try { localStorage.view = JSON.stringify([fps.checked, hud.checked, full.checked, mirror.checked]); } catch {}
  });
  const maps = menu.querySelector('select');
  maps.value = side;
  maps.onchange = () => {
    try { localStorage.maps = maps.value; } catch {
      maps.value = side;
      maps.disabled = true;
      return;
    }
    location.reload();
  };
  const pause = button('II', showMenu, bar);
  pause.setAttribute('aria-label', 'Pause');
  const interact = () => e.interact(performance.now());
  const action = button('', interact, navigator.maxTouchPoints ? document.body : bar);
  if (navigator.maxTouchPoints) action.className = 'door';
  action.hidden = true;
  const cancel = button('Cancel', () => abort(), bar);
  cancel.hidden = true;
  const stick = add('div'), knob = add('div', stick);
  stick.className = 'stick';
  stick.hidden = true;
  // owner is a mouse button number or the draggable trigger. Button 2 is also
  // EVENT_SECONDARY, and button 0 no bit at all.
  // highPower is the latched secondary mode: High Power, or Scope on a weapon without a charge.
  // scopeHeld pairs a forwarded secondary press with its release.
  // steered is what Rust last heard from steer(), and stopped whether its clock is.
  let steered = '0,0,0', away = false, stopped = false;
  let prompt = 0, movement = 0, latched = 0, owner, relock, highPower = false, powerAtStart = false, scopeHeld = false;
  // Accessory bits follow src/weapon-data.js: 0 flashlight, 1 scope.
  const rule = f => e.weapon_rule(input.slot, f), charges = () => rule(3) > 0, scopes = () => e.weapon_accessory(1);
  let start = 0, tapCharging = false;
  const look = (x, y) => e.look(x, y, performance.now());
  let notice = '', noticeUntil = 0;
  function announce(message) {
    notice = message;
    noticeUntil = performance.now() + 1800;
  }
  const portrait = navigator.maxTouchPoints && window.matchMedia?.('(orientation:portrait)');
  const rotate = add('div');
  rotate.className = 'rotate';
  rotate.textContent = 'Rotate to landscape to play';
  rotate.hidden = !portrait?.matches;
  if (portrait) portrait.onchange = () => {
    rotate.hidden = !portrait.matches;
    if (portrait.matches) reset();
    sync();
  };
  async function landscape() {
    if (!navigator.maxTouchPoints) return;
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen?.();
    } catch {}
    try { await screen.orientation.lock('landscape'); } catch {}
  }
  rotate.onclick = landscape;
  const input = {
    startup: add('p', menu),
    audio, touches, cells: 10, shield: 8, count: 30, capacity: 30, cooling: 0, slot: 0,
    light: false, inspect: false, hud: true, full: false, mirror: false, dirty: true, kickPower: 0, firedAt: -Infinity, charge: 0,
    get paused() { return menu.open || !rotate.hidden || away || !!document.hidden; },
    setDoorPrompt(value) {
      if (prompt == value) return;
      prompt = value;
      action.hidden = !prompt;
      action.textContent = (navigator.maxTouchPoints ? '' : '[E] ') + ['Close', '', 'Open', 'Hack', 'Opening'][prompt + 1];
    },
    // count and capacity are the active mode's displayed shots. Cooling is
    // Rust's reload state, not a count of zero: leftover energy may suit another mode.
    feedback(now, count, capacity, cooling, value) {
      const charging = tapCharging || owner === fire && powerAtStart;
      const charge = !cooling && charging && now - start < TAP_MS ? 0 : value;
      const message = cooling ? 'Cooling' : charge == 1 ? 'Ready' : charge ? 'Charging' :
        now < noticeUntil ? notice : '';
      // The tap panel can cover the rifle's readout in portrait.
      const text = tap ? count + ' / ' + capacity + (message ? ' · ' + message : '') : message;
      if (status.textContent != text) status.textContent = text;
      return charge;
    },
  };
  // Rust started the level again, with the first weapon and every switch off.
  input.restart = () => {
    abort();
    input.slot = 0;
    input.light = input.inspect = highPower = scopeHeld = false;
    input.dirty = true;
    labels();
  };
  // Rust's clock stops while anything pauses the game, and hears each change once.
  function sync() {
    if (stopped == input.paused) return;
    stopped = !stopped;
    if (stopped) e.pause(performance.now());
    else e.resume(performance.now());
    resetStats();
  }
  // Rust hears the held directions and the stick when they change.
  function steer() {
    const t = Object.values(touches).find(t => t[4]);
    const held = [movement | latched, t ? (t[0] - t[2]) / 50 : 0, t ? (t[3] - t[1]) / 50 : 0];
    if (steered == held) return;
    steered = '' + held;
    e.walk(...held, performance.now());
  }
  // Input only presents Rust's answer.
  const send = kind => {
    input.dirty = true;
    const result = e.weapon_event(kind, performance.now());
    if (result == ANSWER_INSUFFICIENT) announce('Need ' + rule(kind & EVENT_SECONDARY ? 1 : 6));
    if (result == ANSWER_CANCELLED && kind == EVENT_SECONDARY) announce('Charge cancelled');
    audio.trigger(kind, result == ANSWER_CHARGING);
    return result;
  };
  function abort() {
    if (tapCharging || owner === fire && powerAtStart) send(EVENT_SECONDARY | EVENT_CANCEL);
    tapCharging = false;
    powerAtStart = false;
    if (owner === fire) delete touches[triggerId];
    if (owner === fire) owner = null;
    cancel.hidden = true;
    cancel.className = tap ? '' : 'cancel';
    fire.textContent = fireLabel();
  }
  const directions = ['Right','Left','Forward','Back'].map((name, i) =>
    button(name, () => latch(latched ^ 1 << i), pad));
  function latch(bits) {
    latched = bits;
    directions.forEach((b,i) => b.setAttribute('aria-pressed', !!(bits & 1 << i)));
    steer();
  }
  button('Stop', () => latch(0), pad);
  for (const [name,x,y] of [['←',-1,0],['→',1,0],['↑',0,-1],['↓',0,1]]) {
    button(name, () => look(x * .06, y * .06), pad).setAttribute('aria-label', 'Aim ' + (x ? x < 0 ? 'left' : 'right' : y < 0 ? 'up' : 'down'));
  }
  function shootSelected() {
    if (highPower && charges()) {
      if (!tapCharging) {
        start = performance.now();
        tapCharging = send(EVENT_SECONDARY | EVENT_PRESS) == ANSWER_CHARGING;
        cancel.hidden = !tapCharging;
      } else {
        send(EVENT_SECONDARY);
        tapCharging = false;
        cancel.hidden = true;
      }
    } else if (!tapCharging) send(EVENT_PRESS);
    fire.textContent = fireLabel();
  }
  const light = button('Light', () => e.weapon_accessory(0) && toggle('light'), pad);
  // The mode switch selects High Power, or the scope on a weapon without a charge.
  const power = button('', () => {
    if (tapCharging) abort();
    highPower = !highPower;
    // Rust owns the scope; Power on a charged weapon stays a fire mode here.
    if (!charges()) send(EVENT_SCOPE);
    labels();
    announce(charges() ? highPower ? 'High Power selected' : 'Normal selected' : highPower ? 'Scope on' : 'Scope off');
  }, pad);
  power.className = 'power';
  function labels() {
    const [name, on, off] = charges() ? ['Power', 'High Power', 'Normal'] : ['Scope', 'On', 'Off'];
    power.setAttribute('aria-pressed', highPower);
    power.setAttribute('aria-label', (charges() ? 'Rifle power: ' : 'Scope: ') + (highPower ? on : off));
    power.textContent = name + '\n' + (highPower ? on : off);
    // Rust lists the active mode's accessories. Switching applies them.
    const lit = e.weapon_accessory(0);
    if (!lit) input.light = false;
    light.disabled = !lit;
    light.setAttribute('aria-pressed', input.light);
    swap.textContent = 'Weapon\n' + weapons[input.slot].name;
    picks.forEach((b, k) => b.setAttribute('aria-pressed', k == input.slot));
    fire.textContent = fireLabel();
  }
  function fireLabel() {
    if (tapCharging) return 'Release High Power';
    const high = highPower && charges();
    return tap ? 'Fire ' + (high ? 'High Power' : 'Normal') : 'Fire\n' + (high ? 'High\nPower' : 'Normal');
  }
  // Rust refuses a switch to the weapon already held. The new weapon
  // starts in its normal mode.
  function equip(slot) {
    slot = (slot + weapons.length) % weapons.length;
    if (slot == input.slot) return;
    abort();
    if (!e.weapon_select(slot, performance.now())) return;
    input.slot = slot;
    highPower = scopeHeld = false;
    returnToAim();
    labels();
    announce(weapons[slot].name);
  }
  // Tap controls cycle weapons from the pad. Drag controls put one button
  // per weapon above Fire, under the right thumb.
  const swap = button('', () => equip(input.slot + 1), pad);
  swap.className = 'power swap';
  const arms = add('div');
  arms.className = 'arms';
  const picks = weapons.map(({name}, k) => button(name, () => equip(k), arms));
  function activate() {
    if (owner == null) {
      returnToAim();
      shootSelected();
    }
  }
  const fire = button('Fire', ev => {
    // A physical drag was already resolved at pointerup.
    if (tap || (!ev.detail && !ev.pointerType)) activate();
  });
  function reload() {
    abort();
    returnToAim();
    send(EVENT_RELOAD);
  }
  const tools = [light, power, button('Reload', reload, pad), swap];
  // Secondary touches may never synthesize a click. Keep keyboard activation.
  for (const b of [action, cancel, ...tools, ...picks]) {
    const click = b.onclick;
    b.onpointerdown = ev => {
      if (!ev.button) {
        ev.preventDefault();
        click();
      }
    };
    b.onclick = ev => {
      if (!ev?.detail) click();
    };
  }
  function layout() {
    pad.className = tap ? 'pad tap' : 'pad';
    pad.hidden = fire.hidden = !tap && !navigator.maxTouchPoints;
    for (const b of pad.children) b.hidden = !tap && !tools.includes(b);
    swap.hidden = !tap;
    arms.hidden = tap || !navigator.maxTouchPoints;
    fire.id = tap ? '' : 'fire';
    (tap ? pad : document.body).append(fire);
    labels();
    latch(0);
  }
  layout();
  fps.onchange();
  function reset() {
    for (const key in keys) keys[key] = 0;
    held.fill(0);
    movement = 0;
    for (const id in touches) delete touches[id];
    latch(0);
    owner = null;
    scopeHeld = false;
    abort();
    stick.hidden = true;
    status.textContent = '';
    noticeUntil = input.charge = 0;
    input.firedAt = -Infinity;
    if (tap) fire.textContent = fireLabel();
    send(EVENT_RESET);
  }
  window.onpagehide = reset;
  window.onblur = () => {
    reset();
    away = true;
    sync();
  };
  const back = window.onfocus = () => {
    away = false;
    sync();
  };
  document.onvisibilitychange = () => {
    if (document.hidden) reset();
    sync();
  };
  function showMenu() {
    if (menu.open) return;
    reset();
    if (document.pointerLockElement) document.exitPointerLock();
    menu.showModal();
    sync();
    option.focus();
  }
  document.onpointerlockchange = () => {
    if (document.pointerLockElement == c) relock = true;
    else showMenu();
  };
  c.tabIndex = 0;
  function resume() {
    audio.unlock();
    landscape();
    tap = option.checked;
    try { localStorage.trigger = JSON.stringify([tap]); } catch {}
    layout();
    menu.close();
    sync();
    announce(tap ? 'Tap controls' : 'Drag Fire to aim');
    c.focus();
    if (relock && !tap) c.requestPointerLock()?.catch(() => {});
    relock = false;
  }
  button('Resume', resume, menu);
  menu.oncancel = resume;
  function returnToAim() {
    if (input.inspect) send(EVENT_AIM);
    input.inspect = false;
    input.dirty = true;
  }
  function toggle(key) {
    input[key] = !input[key];
    input.dirty = true;
    // Inspect lowers the scope, so Rust hears when it starts and ends.
    if (key == 'inspect') send(input.inspect ? EVENT_INSPECT : EVENT_AIM);
    if (input.inspect) {
      abort();
      owner = null;
      send(EVENT_RESET);
    }
    light.setAttribute('aria-pressed', input.light);
  }
  c.oncontextmenu = fire.oncontextmenu = ev => ev.preventDefault();
  c.onmousedown = ev => {
    // A scope is held on the secondary button and leaves the trigger free.
    if (ev.button == 2 && scopes()) scopeHeld = true, send(EVENT_SECONDARY | EVENT_PRESS);
    else if (document.pointerLockElement == c && owner == null && (ev.button == 0 || ev.button == 2)) {
      owner = ev.button;
      returnToAim();
      send(EVENT_PRESS | owner);
    }
  };
  window.onmouseup = ev => {
    if (ev.button == 2 && scopeHeld) scopeHeld = false, send(EVENT_SECONDARY);
    if (typeof owner == 'number' && owner === ev.button) {
      send(owner);
      owner = null;
    }
  };
  window.onkeydown = (ev) => {
    back(); // input proves the focus, even without its event
    const playing = !ev.target || ev.target == c || ev.target == document.body;
    if (ev.code == 'Escape' || (ev.code == 'KeyP' && (menu.open || playing))) {
      ev.preventDefault();
      if (!ev.repeat) menu.open ? resume() : showMenu();
      return;
    }
    if (input.paused || !playing) return;
    if (!ev.repeat && ev.code == 'KeyR') reload();
    if (!ev.repeat && ev.code == 'KeyF' && e.weapon_accessory(0)) toggle('light');
    if (!ev.repeat && ev.code == 'KeyI') toggle('inspect');
    if (!ev.repeat && ev.code == 'KeyQ') equip(input.slot + 1);
    if (!ev.repeat && /^Digit[1-9]$/.test(ev.code) && ev.code[5] <= weapons.length) equip(ev.code[5] - 1);
    const bit = bindings[ev.code];
    if (bit !== undefined && !keys[ev.code] && ++held[bit] == 1) movement |= 1 << bit;
    keys[ev.code] = 1;
    steer();
    if (ev.code == 'KeyE' && !ev.repeat) interact();
  };
  window.onkeyup = (ev) => {
    const bit = bindings[ev.code];
    if (keys[ev.code] && bit !== undefined && --held[bit] == 0) movement &= ~(1 << bit);
    keys[ev.code] = 0;
    steer();
  };
  // Pointer and touch movement reaches Rust at once, in radians at 1x, with
  // its timestamp. Rust divides by the scope's zoom at that time.
  window.onmousemove = (ev) => {
    if (document.pointerLockElement) look(ev.movementX * .0025, ev.movementY * .0025);
  };
  // One switch per wheel gesture: trackpads send many small events.
  let wheelAt = 0;
  window.onwheel = (ev) => {
    const now = performance.now();
    if (document.pointerLockElement != c || !ev.deltaY || now - wheelAt < 300) return;
    wheelAt = now;
    equip(input.slot + Math.sign(ev.deltaY));
  };
  // Track roles by origin. Pointer IDs (including zero) can arrive in any order.
  let triggerId;
  function begin(ev, surface) {
    back();
    if (input.paused || ev.button || surface == fire && tap) return;
    audio.unlock();
    if (surface == c && ev.pointerType == 'mouse') {
      c.focus();
      if (!tap && !document.pointerLockElement) c.requestPointerLock();
      return;
    }
    const {pointerId:id, clientX:x, clientY:y} = ev;
    const left = surface == c && x < innerWidth / 2;
    if (touches[id] || Object.values(touches).some(t => t[4] == left)) return;
    if (surface == fire) {
      if (owner != null) return;
      ev.preventDefault();
      cancel.className = 'cancel';
      owner = fire;
      triggerId = id;
      powerAtStart = highPower && charges();
      start = performance.now();
      returnToAim();
      cancel.hidden = false;
      if (powerAtStart) send(EVENT_SECONDARY | EVENT_PRESS);
    } else if (!document.fullscreenElement) landscape();
    // The screenshot tool dispatches synthetic events with no active pointer.
    if (ev.isTrusted !== false) surface.setPointerCapture(id);
    touches[id] = [x,y,x,y,left];
    if (left) {
      stick.hidden = false;
      stick.style.left = x + 'px';
      stick.style.top = y + 'px';
      knob.style.transform = '';
    }
  }
  function move(ev) {
    const t = touches[ev.pointerId];
    if (!t) return;
    const x = ev.clientX, y = ev.clientY;
    if (t[4]) {
      const dx = x - t[2], dy = y - t[3], k = Math.max(1, Math.hypot(dx,dy) / 50);
      knob.style.transform = 'translate(' + dx/k*.4 + 'px,' + dy/k*.4 + 'px)';
    } else {
      look((x - t[0]) * .006, (y - t[1]) * .006);
      if (owner == fire && triggerId == ev.pointerId) {
        const r = cancel.getBoundingClientRect();
        cancel.className = x >= r.left && x <= r.right && y >= r.top && y <= r.bottom ? 'cancel armed' : 'cancel';
      }
    }
    t[0] = x;
    t[1] = y;
    steer();
  }
  function finish(ev, up) {
    const id = ev.pointerId, t = touches[id];
    if (!t) return;
    if (up) move(ev);
    delete touches[id];
    if (t[4]) stick.hidden = true;
    steer();
    if (owner !== fire || id !== triggerId) return;
    if (!up || cancel.className.includes('armed')) return abort();
    send(powerAtStart ? EVENT_SECONDARY : EVENT_PRESS);
    owner = null;
    powerAtStart = false;
    cancel.hidden = true;
  }
  for (const surface of [c,fire]) {
    surface.onpointerdown = ev => begin(ev,surface);
    surface.onpointermove = move;
    surface.onpointerup = ev => finish(ev,true);
    surface.onpointercancel = surface.onlostpointercapture = ev => finish(ev,false);
  }
  if (!seen && navigator.maxTouchPoints) showMenu();
  sync();
  return input;
}
