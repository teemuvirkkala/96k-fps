import test from 'node:test';
import assert from 'node:assert/strict';
import {createInput} from '../src/input.js';
import {weapons} from '../src/weapons.js';

// Drive the real handlers without a renderer. Blur can arrive without any
// keyup, pointerup, pointercancel or lostpointercapture event.
function setup(t) {
  const elements = [];
  let time = 0;
  const fields = {};
  const element = () => ({
    children: [], append(...nodes) { this.children.push(...nodes); elements.push(...nodes); },
    focus() {}, setAttribute(k,v) { this[k] = String(v); },
    getBoundingClientRect() { return {left:80,right:140,top:10,bottom:54}; },
    style: {}, cloneNode: element, querySelector: k => fields[k] ??= element(), setPointerCapture(id) { this.capture = id; },
    showModal() { this.open = true; }, close() { this.open = false; }, blur() {},
  });
  const canvas = element();
  const env = {
    window: {}, performance: {now: () => time}, localStorage: {trigger: "[false,false]"}, navigator: {maxTouchPoints: 2}, innerWidth: 800,
    document: {createElement: element, body: {append: (...nodes) => elements.push(...nodes)},
      fullscreenElement: canvas, pointerLockElement: null},
  };
  for (const [key, value] of Object.entries(env)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {configurable: true, value});
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
  const events = [];
  // Rules as RULES in src/gameplay.rs gives them: Splitrail, Longrail, Launcher.
  const rules = [[30, 10, 3000, 3000, 0, 700, 1], [10, 0, 3000, 0, 900, 700, 1], [30, 0, 3000, 0, 1500, 900, 5]];
  const input = createInput(canvas, {interact: () => events.push(['door']), weapon_event: (...event) => events.push(event),
    weapon_rule: (slot, field) => rules[slot]?.[field] ?? 0,
    weapon_select: (slot, at) => (events.push(['select', slot, at]), true)}, '0', '', '');
  const button = name => elements.find(el => el.textContent === name);
  return {canvas, input, button, fire: button('Fire\nNormal'), fields, tick: ms => time += ms, events};
}

const pointer = (pointerId, clientX = 0, clientY = 0) =>
  ({pointerId, pointerType: 'touch', button: 0, clientX, clientY, preventDefault() {}});

test('blur clears held keys, stick, look deltas and mouse fire without release events', t => {
  const {canvas, input, events} = setup(t);
  window.onkeydown({code: 'KeyW'});
  canvas.onpointerdown(pointer(1, 100, 100));
  canvas.onpointermove(pointer(1, 100, 40));
  canvas.onpointerdown(pointer(2, 600, 100));
  canvas.onpointermove(pointer(2, 640, 130));
  document.pointerLockElement = canvas;
  window.onmousemove({movementX: 10, movementY: 10});
  canvas.onmousedown({button: 0});
  assert.ok(input.movement & 4 && input.touches[1] && input.lookX && input.lookY);
  assert.equal(events.at(-1)[0], 1);
  window.onblur();
  assert.equal(input.movement, 0);
  assert.deepEqual(Object.keys(input.touches), []);
  canvas.onpointermove(pointer(2, 680, 150));
  assert.deepEqual([input.lookX, input.lookY], [0, 0]);
  assert.equal(events.at(-1)[0], 8);
  window.onkeydown({code: 'KeyW'});
  assert.ok(input.movement & 4);
});

test('movement aliases share an action until the last held key is released', t => {
  const {input} = setup(t);
  window.onkeydown({code: 'KeyD'});
  window.onkeydown({code: 'ArrowRight'});
  assert.equal(input.movement, 1);
  window.onkeyup({code: 'KeyD'});
  assert.equal(input.movement, 1);
  window.onkeyup({code: 'ArrowRight'});
  assert.equal(input.movement, 0);
  window.onkeydown({code: 'ArrowUp'});
  window.onkeydown({code: 'KeyW'});
  assert.equal(input.movement, 4);
  window.onblur();
  assert.equal(input.movement, 0);
  window.onkeyup({code: 'KeyW'});
  assert.equal(input.movement, 0);
});

test('pointer cancellation clears a movement stick touch', t => {
  const {canvas, input} = setup(t);
  canvas.onpointerdown(pointer(3, 100, 100));
  canvas.onpointermove(pointer(3, 100, 40));
  assert.ok(input.touches[3]);
  canvas.onpointercancel(pointer(3, 100, 40));
  assert.deepEqual(Object.keys(input.touches), []);
});

test('pause and resume discard a queued charged shot and movement', t => {
  const {input, fire, events, tick, button} = setup(t);
  button('Power\nNormal').onclick();
  window.onkeydown({code: 'KeyA'});
  fire.onpointerdown(pointer(1));
  tick(3000);
  fire.onpointerup({...pointer(1), type: 'pointerup'});
  assert.deepEqual(events.map(x => x[0]), [3, 2]);
  const pause = {code: 'KeyP', preventDefault() {}};
  window.onkeydown(pause);
  assert.ok(input.paused);
  window.onkeydown(pause);
  assert.ok(!input.paused && !(input.movement & 2));
  assert.equal(events.at(-1)[0], 8);
});

test('keyboard and touch toggle light, I inspects, firing returns to aim', t => {
  const {input, button, fire} = setup(t);
  window.onkeydown({code: 'KeyF'});
  assert.equal(input.light, true);
  button('Light').onclick();
  assert.equal(input.light, false);
  window.onkeydown({code: 'KeyI'});
  assert.equal(input.inspect, true);
  window.onkeydown({code: 'KeyI'});
  assert.equal(input.inspect, false);
  window.onkeydown({code: 'KeyI'});
  fire.onpointerdown(pointer(9));
  assert.equal(input.inspect, false);
});

for (const ms of [0,249,250,1000,2999,3000,3500]) {
  test('High Power release at ' + ms + ' ms', t => {
    const {fire, tick, events, input, canvas, button} = setup(t);
    button('Power\nNormal').onclick();
    canvas.onpointerdown(pointer(1,100,100));
    fire.onpointerdown(pointer(0,600,100));
    assert.equal(fire.capture, 0);
    canvas.onpointerdown(pointer(2,700,200));
    assert.equal(input.touches[2], undefined);
    fire.onpointermove(pointer(0,350,100));
    tick(ms);
    fire.onpointerup(pointer(0,300,120));
    fire.onlostpointercapture(pointer(0));
    fire.onclick({detail:1});
    assert.ok(input.touches[1]);
    assert.ok(Math.abs(input.lookX + 1.8) < 1e-6);
    assert.equal(input.lookY, .12);
    assert.deepEqual(events.map(x => x[0]), [3,2]);
    assert.equal(events.at(-1)[1], ms);
  });
}

test('cancel target, capture loss and backgrounding discard late releases', t => {
  const {fire, events, button} = setup(t);
  button('Power\nNormal').onclick();
  fire.onpointerdown(pointer(1));
  fire.onpointerup(pointer(1,100,20));
  fire.onpointerdown(pointer(2));
  fire.onlostpointercapture(pointer(2));
  fire.onpointerdown(pointer(3));
  document.hidden = true;
  document.onvisibilitychange();
  fire.onpointerup(pointer(3));
  assert.deepEqual(events.map(x => x[0]), [3,6,3,6,3,8]);
});

test('Normal waits for release and fires once even after a long hold', t => {
  const {fire, tick, events, button} = setup(t);
  button('II').onclick();
  button('Resume').onclick();
  fire.onpointerdown(pointer(1));
  tick(5000);
  assert.deepEqual(events.map(x => x[0]), [8]);
  fire.onpointerup(pointer(1));
  assert.deepEqual(events.map(x => x[0]), [8,1]);
});

test('tap controls let one pointer move and aim during a charge', t => {
  const {input, fields, events, button, tick} = setup(t);
  button('II').onclick();
  fields.input.checked = true;
  button('Resume').onclick();
  button('Forward').onclick();
  button('Power\nNormal').onclick();
  button('Fire High Power').onclick({detail:1});
  button('→').onclick();
  assert.ok(input.movement & 4);
  assert.ok(input.lookX > 0);
  tick(3000);
  button('Release High Power').onclick({detail:0});
  button('Stop').onclick();
  assert.equal(input.movement,0);
  assert.deepEqual(events.map(x => x[0]), [8,3,2]);
  window.onblur();
  assert.equal(button('Power\nHigh Power')['aria-pressed'], 'true');
});

test('hidden charge feedback never masks cooldown and look cannot steal Fire', t => {
  const {canvas, fire, input, events, button} = setup(t);
  button('Power\nNormal').onclick();
  canvas.onpointerdown(pointer(0,500,40));
  fire.onpointerdown(pointer(2));
  canvas.onpointerup(pointer(0,700,200));
  assert.deepEqual(events, []);
  fire.onpointerdown(pointer(1));
  assert.equal(input.feedback(249,30,.083),0);
  assert.equal(input.feedback(250,30,.083),.083);
  assert.equal(input.feedback(100,0,.8),.8);
  fire.onpointercancel(pointer(1));
  assert.deepEqual(events.map(x => x[0]), [3,6]);
});

test('door and cancel accept a second finger without a synthesized click', t => {
  const {input,canvas,button,events,fire} = setup(t);
  canvas.onpointerdown(pointer(1,50,100));
  for (const prompt of [1,-1]) {
    input.setDoorPrompt(prompt);
    const door = button(prompt > 0 ? 'Open' : 'Close');
    door.onpointerdown(pointer(2));
    door.onclick({detail:1});
    assert.ok(input.touches[1]);
  }
  fire.onpointerdown(pointer(2));
  button('Cancel').onpointerdown(pointer(3));
  fire.onpointerup(pointer(2));
  button('Power\nNormal').onpointerdown(pointer(3));
  fire.onpointerdown(pointer(2));
  button('Cancel').onpointerdown(pointer(3));
  fire.onpointerup(pointer(2));
  button('Reload').onpointerdown(pointer(3));
  assert.deepEqual(events.map(x => x[0]), ['door','door',3,6,16]);
});

test('pause menu exposes a keyboard-operable mute toggle across resumes', t => {
  const {button} = setup(t);
  const mute = button('Mute sound');
  assert.equal(mute['aria-pressed'], 'false');
  button('II').onclick();
  mute.onclick();
  button('Resume').onclick();
  button('II').onclick();
  assert.equal(mute['aria-pressed'], 'true');
  mute.onclick();
  assert.equal(mute['aria-pressed'], 'false');
});

test('Q and the Weapon button switch, and the Longrail turns Power into Scope', t => {
  const {input, events, button, canvas} = setup(t);
  window.onkeydown({code: 'KeyQ'});
  assert.deepEqual(events.at(-1).slice(0, 2), ['select', 1]);
  assert.equal(input.slot, 1);
  assert.ok(button('Scope\nOff') && button('Weapon\nLONGRAIL'));
  button('Scope\nOff').onclick();
  assert.equal(input.scoped, true);
  assert.ok(button('Fire\nNormal'), 'firing stays normal through the scope');
  button('Weapon\nLONGRAIL').onclick();
  assert.equal(input.slot, 2 % weapons.length, 'Weapon cycles to the next recipe');
  window.onkeydown({code: 'Digit1'});
  assert.equal(input.slot, 0);
  assert.equal(input.scoped, false);
  assert.ok(button('Power\nNormal'));
  const switches = events.filter(x => x[0] == 'select').length;
  window.onkeydown({code: 'Digit1'});
  assert.equal(events.filter(x => x[0] == 'select').length, switches, 'selecting the held weapon does nothing');
});

test('holding the secondary button scopes the Longrail without a trigger event', t => {
  const {input, events, canvas} = setup(t);
  window.onkeydown({code: 'Digit2'});
  events.splice(0);
  document.pointerLockElement = canvas;
  canvas.onmousedown({button: 2});
  assert.equal(input.scoped, true);
  canvas.onmousedown({button: 0});
  window.onmouseup({button: 2});
  assert.equal(input.scoped, false);
  assert.deepEqual(events.map(x => x[0]), [1]);
  input.zoom = 4;
  window.onmousemove({movementX: 40, movementY: 0});
  assert.equal(input.lookX, 40 * .0025 / 4, 'aim slows down by the zoom');
});

test('drag controls show one weapon button per recipe above Fire', t => {
  const {input, button, events} = setup(t);
  const long = button('LONGRAIL'), split = button('SPLITRAIL');
  assert.equal(button('Weapon\nSPLITRAIL').hidden, true, 'the pad does not cycle weapons');
  assert.equal(split['aria-pressed'], 'true');
  long.onpointerdown({button: 0, preventDefault() {}});
  assert.equal(input.slot, 1, 'a second finger switches without a synthesized click');
  assert.deepEqual([split['aria-pressed'], long['aria-pressed']], ['false', 'true']);
  long.onclick({detail: 1});
  assert.equal(events.filter(x => x[0] == 'select').length, 1);
});

test('desktop and touch select the launcher and report a shot short of energy', t => {
  const {input, events, button, canvas} = setup(t);
  window.onkeydown({code: 'Digit3'});
  assert.deepEqual(events.at(-1).slice(0, 2), ['select', 2]);
  assert.ok(button('Scope\nOff') && button('LAUNCHER')['aria-pressed'] === 'true');
  window.onkeydown({code: 'Digit1'});
  button('LAUNCHER').onpointerdown({button: 0, preventDefault() {}});
  assert.equal(input.slot, 2, 'the touch button selects it');
  input.ammo = 4;
  document.pointerLockElement = canvas;
  canvas.onmousedown({button: 0});
  window.onmouseup({button: 0});
  assert.equal(events.filter(x => x[0] === 1).length, 1, 'Rust decides; the press is still sent');
  input.feedback(0, 4, 0);
  assert.ok(button('Need 5'), 'the status line names the energy a shot needs');
});
