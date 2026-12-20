import {createAudio} from './audio.js';
export function createInput(c, e, bytes, cyan, hot, resetStats = () => {}) {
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
    button,dialog,select,#d,.status{background:#10242d;color:#8ff;border:1px solid;font:bold 14px/1.4 monospace}
    button,select,#d{min-width:44px;min-height:44px;border-radius:8px;box-sizing:border-box}
    :focus-visible{outline:3px solid white;box-shadow:0 0 0 6px black}
    button[aria-pressed=true],.armed{background:#ffbf56;color:#081820}
    dialog{max-width:min(42ch,78vw);max-height:75vh;color:white;overflow:auto}
    dialog::backdrop{background:#000a}
    label{display:flex;align-items:center;gap:8px;min-height:44px;padding:4px 0}
    input{width:24px;height:24px;accent-color:#8ff}
    .bar button:first-child{font:bold 20px sans-serif}
    .bar button{padding:2px 4px}
    .pad.tap button{padding:1px;font-size:12px}
    .pad.tap button:nth-child(-n+9){width:44px;height:44px;font-size:10px}
    .pad.tap button:nth-child(n+6):nth-child(-n+9){font-size:20px}
    .pad.tap button:nth-child(n+10){grid-column:span 2}
    .pad.tap button:last-child{grid-column:span 3}
    .rotate{position:fixed;inset:0;background:#081820;color:#8ff;display:grid;place-items:center;font:bold 16px monospace;z-index:10}
    .bar,.pad,.status,#fire,.stick{position:fixed}
    .bar,.pad{display:flex;gap:6px}
    .bar{left:max(8px,env(safe-area-inset-left));top:max(8px,env(safe-area-inset-top))}
    #d{top:max(8px,env(safe-area-inset-top));right:max(8px,env(safe-area-inset-right));padding:12px 4px;font-size:12px}
    .door{position:fixed;right:calc(9vw + env(safe-area-inset-right));bottom:calc(12vh + 104px + env(safe-area-inset-bottom));padding:4px}
    .power{white-space:pre-line;font-size:12px;line-height:1.15}
    .cancel{position:fixed;right:calc(9vw + 100px + env(safe-area-inset-right));bottom:calc(12vh + env(safe-area-inset-bottom))}
    button{touch-action:manipulation;user-select:none}
    #h{top:56px;pointer-events:none}
    .pad{bottom:max(8px,env(safe-area-inset-bottom));left:max(8px,env(safe-area-inset-left))}
    .status:empty{border:0;padding:0}
    .status{top:calc(54px + max(8px,env(safe-area-inset-top)));left:max(8px,env(safe-area-inset-left));padding:2px;pointer-events:none;color:#ffbf56}
    #fire{width:clamp(74px,20vmin,88px);aspect-ratio:1;border:2px solid #8ff;border-radius:50%;right:calc(9vw + env(safe-area-inset-right));bottom:calc(12vh + env(safe-area-inset-bottom));color:white;touch-action:none;user-select:none;white-space:pre-line}
    .stick{border:2px solid white;border-radius:50%;width:40px;height:40px;margin:-22px;background:#10242d88;pointer-events:none}
    .stick div{margin:11px;background:#8ff;width:18px;height:18px;border-radius:50%}
    .pad.tap{display:grid;grid-template-columns:repeat(9,44px);max-width:92vw;max-height:45vh;overflow:auto;padding:6px}
    @media(max-width:359px){#d{font-size:11px}.bar{gap:4px}}
    [hidden]{display:none!important}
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
    Drag Fire to aim and release to shoot. The Power switch selects Normal (one round) or High Power (ten rounds). Hold Fire for three seconds until Ready for High Power. Tap Cancel or slide onto it and lift to abort. Reload takes three seconds.
    <label><input type=checkbox> Tap controls</label>
    Toggle movement or Stop. Aim in steps. For High Power, activate Fire once to charge and again at Ready to release.
    <h2>About</h2>We count every byte in the final HTML including the loader, code and shaders. ${bytes} of 98,304 bytes.<p></p>`;
  const option = menu.querySelector('input');
  option.checked = tap;
  const mute = button('Mute sound', () => mute.setAttribute('aria-pressed', audio.toggle()), menu);
  mute.setAttribute('aria-pressed', false);
  const pause = button('II', showMenu, bar);
  pause.setAttribute('aria-label', 'Pause');
  const action = button('', () => e.interact(), navigator.maxTouchPoints ? document.body : bar);
  if (navigator.maxTouchPoints) action.className = 'door';
  action.hidden = true;
  const cancel = button('Cancel', () => abort(), bar);
  cancel.hidden = true;
  const stick = add('div'), knob = add('div', stick);
  stick.className = 'stick';
  stick.hidden = true;
  // owner is a mouse button number or the draggable trigger.
  let prompt = 0, movement = 0, latched = 0, owner, relock, highPower = false, powerAtStart = false;
  let start = 0, tapCharging = false;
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
    if (portrait.matches) {
      reset();
      resetStats();
    }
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
    audio, touches, lookX: 0, lookY: 0, ammo: 30,
    light: false, inspect: false, dirty: true, kickPower: 0, firedAt: -Infinity, charge: 0,
    get movement() { return movement | latched; },
    get paused() { return menu.open || !rotate.hidden; },
    consumeLook() { input.lookX = input.lookY = 0; },
    setDoorPrompt(value) {
      if (prompt == value) return;
      prompt = value;
      action.hidden = !prompt;
      action.textContent = (navigator.maxTouchPoints ? '' : '[E] ') + (prompt > 0 ? 'Open' : 'Close');
    },
    feedback(now, ammo, value) {
      const charging = tapCharging || owner === fire && powerAtStart;
      const charge = ammo && charging && now - start < TAP_MS ? 0 : value;
      const message = !ammo ? 'Cooling' : charge == 1 ? 'Ready' : charge ? 'Charging' :
        charging && ammo < 10 ? 'Need 10' : now < noticeUntil ? notice : '';
      // The tap panel can cover the rifle's ammo readout in portrait.
      const text = tap ? ammo + ' / 30' + (message ? ' · ' + message : '') : message;
      if (status.textContent != text) status.textContent = text;
      return charge;
    },
  };
  const send = kind => {
    input.dirty = true;
    audio.trigger(kind, e.weapon_event(kind, performance.now()));
  };
  function abort() {
    if (tapCharging || owner === fire && powerAtStart) send(6);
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
  }
  button('Stop', () => latch(0), pad);
  for (const [name,x,y] of [['←',-1,0],['→',1,0],['↑',0,-1],['↓',0,1]]) {
    button(name, () => {
      input.lookX += x * .06;
      input.lookY += y * .06;
    }, pad).setAttribute('aria-label', 'Aim ' + (x ? x < 0 ? 'left' : 'right' : y < 0 ? 'up' : 'down'));
  }
  function shootSelected() {
    if (highPower) {
      if (!tapCharging) {
        if (input.ammo < 10) return announce('Need 10');
        tapCharging = true;
        start = performance.now();
        send(3);
        cancel.hidden = false;
      } else {
        send(2);
        if (performance.now() - start < 3000) announce('Charge cancelled');
        tapCharging = false;
        cancel.hidden = true;
      }
    } else if (!tapCharging) send(1);
    fire.textContent = fireLabel();
  }
  const light = button('Light', () => toggle('light'), pad);
  const power = button('', () => {
    if (tapCharging) abort();
    highPower = !highPower;
    power.setAttribute('aria-pressed', highPower);
    power.setAttribute('aria-label', 'Rifle power: ' + (highPower ? 'High Power' : 'Normal'));
    power.textContent = highPower ? 'Power\nHigh Power' : 'Power\nNormal';
    announce(highPower ? 'High Power selected' : 'Normal selected');
    fire.textContent = fireLabel();
  }, pad);
  power.className = 'power';
  power.setAttribute('aria-pressed', false);
  power.setAttribute('aria-label', 'Rifle power: Normal');

  power.textContent = 'Power\nNormal';
  function fireLabel() {
    if (tapCharging) return 'Release High Power';
    return tap ? 'Fire ' + (highPower ? 'High Power' : 'Normal') : 'Fire\n' + (highPower ? 'High\nPower' : 'Normal');
  }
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
    send(16);
  }
  const tools = [light, power, button('Reload', reload, pad)];
  // Secondary touches may never synthesize a click. Keep keyboard activation.
  for (const b of [action, cancel, ...tools]) {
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
    fire.id = tap ? '' : 'fire';
    (tap ? pad : document.body).append(fire);
    fire.textContent = fireLabel();
    latch(0);
  }
  layout();
  function reset() {
    for (const key in keys) keys[key] = 0;
    held.fill(0);
    movement = 0;
    latch(0);
    for (const id in touches) delete touches[id];
    input.consumeLook();
    owner = null;
    abort();
    stick.hidden = true;
    status.textContent = '';
    noticeUntil = input.charge = 0;
    input.firedAt = -Infinity;
    if (tap) fire.textContent = fireLabel();
    send(8);
  }
  window.onblur = window.onpagehide = reset;
  document.onvisibilitychange = () => { if (document.hidden) reset(); };
  function showMenu() {
    if (menu.open) return;
    reset();
    resetStats();
    if (document.pointerLockElement) document.exitPointerLock();
    menu.showModal();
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
    announce(tap ? 'Tap controls' : 'Drag Fire to aim');
    c.focus();
    if (relock && !tap) c.requestPointerLock()?.catch(() => {});
    relock = false;
  }
  button('Resume', resume, menu);
  menu.oncancel = resume;
  function returnToAim() {
    input.inspect = false;
    input.dirty = true;
  }
  function toggle(key) {
    input[key] = !input[key];
    input.dirty = true;
    if (input.inspect) {
      abort();
      owner = null;
      send(8);
    }
    light.setAttribute('aria-pressed', input.light);
  }
  c.oncontextmenu = fire.oncontextmenu = ev => ev.preventDefault();
  c.onmousedown = ev => {
    if (document.pointerLockElement == c && owner == null && (ev.button == 0 || ev.button == 2)) {
      owner = ev.button;
      returnToAim();
      send(1 | owner);
    }
  };
  window.onmouseup = ev => {
    if (typeof owner == 'number' && owner === ev.button) {
      send(owner);
      owner = null;
    }
  };
  window.onkeydown = (ev) => {
    const playing = !ev.target || ev.target == c || ev.target == document.body;
    if (ev.code == 'Escape' || (ev.code == 'KeyP' && (menu.open || playing))) {
      ev.preventDefault();
      if (!ev.repeat) menu.open ? resume() : showMenu();
      return;
    }
    if (input.paused || !playing) return;
    if (!ev.repeat && ev.code == 'KeyR') reload();
    if (!ev.repeat && ev.code == 'KeyF') toggle('light');
    if (!ev.repeat && ev.code == 'KeyI') toggle('inspect');
    const bit = bindings[ev.code];
    if (bit !== undefined && !keys[ev.code] && ++held[bit] == 1) movement |= 1 << bit;
    keys[ev.code] = 1;
    if (ev.code == 'KeyE' && !ev.repeat) e.interact();
  };
  window.onkeyup = (ev) => {
    const bit = bindings[ev.code];
    if (keys[ev.code] && bit !== undefined && --held[bit] == 0) movement &= ~(1 << bit);
    keys[ev.code] = 0;
  };
  // Pointer and touch movement accumulates until the next game frame.
  window.onmousemove = (ev) => {
    if (document.pointerLockElement) input.lookX += ev.movementX * .0025, input.lookY += ev.movementY * .0025;
  };
  // Track roles by origin. Pointer IDs (including zero) can arrive in any order.
  let triggerId;
  function begin(ev, surface) {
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
      powerAtStart = highPower;
      start = performance.now();
      returnToAim();
      cancel.hidden = false;
      if (powerAtStart) {
        if (input.ammo < 10) announce('Need 10');
        else send(3);
      }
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
      input.lookX += (x - t[0]) * .006;
      input.lookY += (y - t[1]) * .006;
      if (owner == fire && triggerId == ev.pointerId) {
        const r = cancel.getBoundingClientRect();
        cancel.className = x >= r.left && x <= r.right && y >= r.top && y <= r.bottom ? 'cancel armed' : 'cancel';
      }
    }
    t[0] = x;
    t[1] = y;
  }
  function finish(ev, up) {
    const id = ev.pointerId, t = touches[id];
    if (!t) return;
    if (up) move(ev);
    delete touches[id];
    if (t[4]) stick.hidden = true;
    if (owner !== fire || id !== triggerId) return;
    if (!up || cancel.className.includes('armed')) return abort();
    if (powerAtStart) {
      if (input.ammo < 10) announce('Need 10');
      else send(2);
    } else send(1);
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
  return input;
}
