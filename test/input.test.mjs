import test from 'node:test';
import assert from 'node:assert/strict';
import {createInput} from '../src/applications/game/input.js';
import {weapons} from '../src/applications/game/weapons.js';
import {readFileSync} from 'node:fs';
import {drive} from './frame.mjs';

// Drive the real handlers without a renderer. Blur can arrive without any
// keyup, pointerup, pointercancel or lostpointercapture event.
function setup(t, engine, storage, page = {}, loading) {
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
    window: page, performance: {now: () => time}, localStorage: {trigger: "[false,false]", ...storage}, navigator: {maxTouchPoints: 2}, innerWidth: 800, devicePixelRatio: 3,
    document: {createElement: element, body: {append: (...nodes) => elements.push(...nodes)},
      fullscreenElement: canvas, pointerLockElement: null},
  };
  for (const [key, value] of Object.entries(env)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {configurable: true, value});
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
  // Look deltas Rust receives: [yaw, pitch, at], radians at 1x. Held movement:
  // [keys, stick right, stick forward, at]. Clock changes: [name, at].
  const events = [], looks = [], stats = [], walks = [], clock = [];
  // Rules as RULES in src/applications/game/gameplay.rs gives them: Splitrail, Longrail, Launcher.
  // Field 13 lists accessories: bit 0 flashlight, bit 1 scope.
  const rules = [[30, 10, 3000, 3000, 0, 700, 1], [30, 0, 3000, 0, 900, 700, 3], [30, 0, 3000, 0, 1500, 900, 15]];
  const accessories = [1, 3, 3];
  // Stand-in for Rust's answers: charging on a secondary press, else accepted.
  // `answer` overrides the next result, for example 4 for too little energy.
  let slot = 0;
  const reply = {answer: 0};
  const input = createInput(canvas, {interact: at => events.push(['door', at]),
    walk: (...held) => walks.push(held), pause: at => clock.push(['pause', at]), resume: at => clock.push(['resume', at]),
    weapon_event: (...event) => {
      events.push(event);
      const answer = reply.answer;
      reply.answer = 0;
      return answer || (event[0] == 3 ? 2 : 1);
    },
    weapon_rule: (k, field) => rules[k]?.[field] ?? 0,
    weapon_accessory: bit => !!(accessories[slot] >> bit & 1),
    weapon_select: (k, at) => (events.push(['select', k, at]), slot = k, true),
    look: (...l) => looks.push(l), ...engine}, '0', '', '', undefined, undefined, on => stats.push(on), undefined, loading);
  const button = name => elements.find(el => el.textContent === name);
  return {canvas, input, button, fire: button('Fire\nNormal'), fields, stats, tick: ms => time += ms, events, reply, accessories, looks, walks, clock,
    keys: () => walks.at(-1)?.[0] ?? 0,
    look: () => looks.reduce(([x, y], [dx, dy]) => [x + dx, y + dy], [0, 0])};
}

const pointer = (pointerId, clientX = 0, clientY = 0) =>
  ({pointerId, pointerType: 'touch', button: 0, clientX, clientY, preventDefault() {}});

test('blur clears held keys, stick, look deltas and mouse fire without release events', t => {
  const {canvas, input, events, looks, keys, walks} = setup(t);
  window.onkeydown({code: 'KeyW'});
  canvas.onpointerdown(pointer(1, 100, 100));
  canvas.onpointermove(pointer(1, 100, 40));
  canvas.onpointerdown(pointer(2, 600, 100));
  canvas.onpointermove(pointer(2, 640, 130));
  document.pointerLockElement = canvas;
  window.onmousemove({movementX: 10, movementY: 10});
  canvas.onmousedown({button: 0});
  assert.ok(keys() & 4 && walks.at(-1)[2] > 0 && looks.length == 2);
  assert.equal(events.at(-1)[0], 1);
  const before = walks.length;
  window.onblur();
  assert.deepEqual(walks.slice(before), [[0, 0, 0, 0]], 'everything held ends in one call');
  assert.deepEqual(Object.keys(input.touches), []);
  canvas.onpointermove(pointer(2, 680, 150));
  assert.equal(looks.length, 2, 'a released touch no longer aims');
  assert.equal(events.at(-1)[0], 8);
  window.onkeydown({code: 'KeyW'});
  assert.ok(keys() & 4);
});

test('movement aliases share an action until the last held key is released', t => {
  const {keys} = setup(t);
  window.onkeydown({code: 'KeyD'});
  window.onkeydown({code: 'ArrowRight'});
  assert.equal(keys(), 1);
  window.onkeyup({code: 'KeyD'});
  assert.equal(keys(), 1);
  window.onkeyup({code: 'ArrowRight'});
  assert.equal(keys(), 0);
  window.onkeydown({code: 'ArrowUp'});
  window.onkeydown({code: 'KeyW'});
  assert.equal(keys(), 4);
  window.onblur();
  assert.equal(keys(), 0);
  window.onkeyup({code: 'KeyW'});
  assert.equal(keys(), 0);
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
  const {input, fire, events, tick, button, keys} = setup(t);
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
  assert.ok(!input.paused && !(keys() & 2));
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
    const {fire, tick, events, input, canvas, button, look} = setup(t);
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
    assert.ok(Math.abs(look()[0] + 1.8) < 1e-6);
    assert.ok(Math.abs(look()[1] - .12) < 1e-9);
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
  const {fields, events, button, tick, looks, keys} = setup(t);
  button('II').onclick();
  fields.input.checked = true;
  button('Resume').onclick();
  button('Forward').onclick();
  button('Power\nNormal').onclick();
  button('Fire High Power').onclick({detail:1});
  button('→').onclick();
  assert.ok(keys() & 4);
  assert.deepEqual(looks, [[.06, 0, 0]], 'one unscaled step; Rust applies the zoom');
  tick(3000);
  button('Release High Power').onclick({detail:0});
  button('Stop').onclick();
  assert.equal(keys(),0);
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
  assert.equal(input.feedback(249,30,30,0,.083),0);
  assert.equal(input.feedback(250,30,30,0,.083),.083);
  assert.equal(input.feedback(100,0,30,1,.8),.8);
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

test('Show FPS and Show HUD apply at once, persist, and the hidden pause button still pauses', t => {
  const {input, fields, stats, button} = setup(t);
  assert.ok(!fields['#fps'].checked, 'the FPS counter starts off');
  assert.equal(fields['#hud'].checked, true, 'the HUD starts on');
  assert.ok(!input.full, 'full resolution starts off');
  assert.deepEqual(stats.map(Boolean), [false]);
  assert.equal(document.body.className, '');
  fields['#fps'].checked = true;
  fields['#fps'].onchange();
  fields['#hud'].checked = false;
  fields['#hud'].onchange();
  assert.deepEqual(stats.slice(-1), [true]);
  assert.equal(input.hud, false, 'drawGun skips the crosshair');
  assert.equal(document.body.className, 'nohud');
  assert.equal(input.full, fields['#full'].checked, 'the other options leave the resolution alone');
  fields['#full'].checked = true;
  fields['#mirror'].checked = false;
  fields['#full'].onchange();
  assert.equal(input.full, true);
  assert.equal(localStorage.view, '[true,false,true,false]');
  assert.equal(input.mirror, false, 'reflections start off');
  fields['#mirror'].checked = true;
  fields['#mirror'].onchange();
  assert.equal(input.mirror, true);
  assert.equal(localStorage.view, '[true,false,true,true]');
  // CSS only fades the pause bar under .nohud: the button keeps its handler.
  button('II').onclick();
  assert.ok(input.paused, 'the transparent pause button opens the menu');
  fields['#hud'].checked = true;
  fields['#hud'].onchange();
  assert.equal(document.body.className, '');
});

test('saved view options load; a short or malformed value keeps the HUD on', t => {
  let {input, fields, stats} = setup(t, undefined, {view: '[true]'});
  assert.ok(input.hud && fields['#hud'].checked && fields['#fps'].checked);
  assert.deepEqual(stats, [true]);
  assert.equal(input.full, false, 'a value saved before 0.59.0 keeps the default resolution');
  ({input} = setup(t, undefined, {view: '[false,true,true]'}));
  assert.equal(input.full, true);
  assert.equal(input.mirror, false, 'a value saved before 0.61.0 keeps reflections off');
  ({input} = setup(t, undefined, {view: '[false,true,false,true]'}));
  assert.equal(input.mirror, true);
  ({input, stats} = setup(t, undefined, {view: '{'}));
  assert.ok(input.hud && !stats[0]);
  assert.equal(document.body.className, '');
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
  assert.equal(events.at(-1)[0], 128, 'Rust latches the scope');
  assert.ok(button('Fire\nNormal'), 'firing stays normal through the scope');
  button('Weapon\nLONGRAIL').onclick();
  assert.equal(input.slot, 2 % weapons.length, 'Weapon cycles to the next recipe');
  window.onkeydown({code: 'Digit1'});
  assert.equal(input.slot, 0);
  button('Power\nNormal').onclick();
  assert.notEqual(events.at(-1)[0], 128, 'Power on a charged weapon is a fire mode');
  button('Power\nHigh Power').onclick();
  assert.ok(button('Power\nNormal'));
  const switches = events.filter(x => x[0] == 'select').length;
  window.onkeydown({code: 'Digit1'});
  assert.equal(events.filter(x => x[0] == 'select').length, switches, 'selecting the held weapon does nothing');
});

test('holding the secondary button scopes the Longrail and leaves the trigger free', t => {
  const {events, canvas, looks, tick} = setup(t);
  window.onkeydown({code: 'Digit2'});
  events.splice(0);
  document.pointerLockElement = canvas;
  tick(5);
  canvas.onmousedown({button: 2});
  canvas.onmousedown({button: 0});
  tick(5);
  window.onmousemove({movementX: 40, movementY: 0});
  window.onmouseup({button: 2});
  window.onmouseup({button: 2});
  assert.deepEqual(events.map(x => x.slice(0, 2)), [[3, 5], [1, 5], [2, 10]], 'one press, one release');
  assert.deepEqual(looks, [[40 * .0025, 0, 10]], 'raw delta and time; Rust divides by its zoom');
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
  const {input, events, button, canvas, reply} = setup(t);
  window.onkeydown({code: 'Digit3'});
  assert.deepEqual(events.at(-1).slice(0, 2), ['select', 2]);
  assert.ok(button('Scope\nOff') && button('LAUNCHER')['aria-pressed'] === 'true');
  window.onkeydown({code: 'Digit1'});
  button('LAUNCHER').onpointerdown({button: 0, preventDefault() {}});
  assert.equal(input.slot, 2, 'the touch button selects it');
  document.pointerLockElement = canvas;
  reply.answer = 4;
  canvas.onmousedown({button: 0});
  window.onmouseup({button: 0});
  assert.equal(events.filter(x => x[0] === 1).length, 1, 'Rust decides; the press is still sent');
  input.feedback(0, 0, 2, 0, 0);
  assert.ok(button('Need 15'), 'the status line names the energy a shot needs');
  assert.ok(!button('Cooling'), 'zero affordable shots is not cooling');
});

test('a refused charge and an early release report Rust\'s answer, not a prediction', t => {
  const {button, events, reply, tick} = setup(t);
  button('II').onclick();
  button('Resume').onclick();
  button('Power\nNormal').onclick();
  reply.answer = 4;
  button('Fire\nHigh\nPower').onclick({detail: 0});
  assert.ok(!button('Release High Power'), 'no charge without energy');
  button('Fire\nHigh\nPower').onclick({detail: 0});
  tick(1000);
  reply.answer = 3;
  button('Release High Power').onclick({detail: 0});
  assert.deepEqual(events.map(x => x[0]), [8, 3, 3, 2]);
});

test('the active mode\'s accessories decide whether Light works', t => {
  const {input, button, accessories} = setup(t);
  window.onkeydown({code: 'KeyF'});
  assert.equal(input.light, true);
  accessories[1] = 2;
  window.onkeydown({code: 'Digit2'});
  assert.equal(input.light, false, 'switching applies the new list');
  assert.equal(button('Light').disabled, true);
  window.onkeydown({code: 'KeyF'});
  button('Light').onclick();
  assert.equal(input.light, false);
  window.onkeydown({code: 'Digit1'});
  assert.equal(button('Light').disabled, false);
  window.onkeydown({code: 'KeyF'});
  assert.equal(input.light, true);
});

const rust = () => drive(new WebAssembly.Instance(new WebAssembly.Module(readFileSync('dist/game.wasm'))).exports);

// The issue's mixed-mode example through real input handlers and the
// production Wasm rules: Rust answers, the status line presents.
for (const device of ['mouse', 'drag', 'tap']) {
  test('mixed modes share energy through ' + device + ' input', t => {
    const w = rust();
    const {input, button, canvas, fields, fire, tick} = setup(t, w);
    if (device == 'tap') {
      button('II').onclick();
      fields.input.checked = true;
      button('Resume').onclick();
    }
    document.pointerLockElement = canvas;
    const view = () => {
      const bits = w.draw(performance.now()), hud = w.weapon_hud();
      return [bits >>> 22 & 127, hud & 255, hud >> 8, bits >>> 10 & 1];
    };
    const status = () => input.feedback(performance.now(), ...view().slice(1), 0) ?? 0;
    const firing = button(device == 'tap' ? 'Fire Normal' : 'Fire\nNormal') ?? fire;
    function shoot(high, hold = 3000) {
      if (device == 'mouse') {
        canvas.onmousedown({button: high ? 2 : 0});
        if (high) tick(hold);
        window.onmouseup({button: high ? 2 : 0});
      } else if (device == 'drag') {
        fire.onpointerdown(pointer(1, 600, 100));
        if (high) tick(hold);
        fire.onpointerup(pointer(1, 600, 100));
      } else {
        firing.onclick({detail: 1});
        if (high && button('Release High Power')) {
          tick(3000);
          button('Release High Power').onclick({detail: 1});
        }
      }
    }
    tick(10000);
    window.onkeydown({code: 'Digit2'});
    tick(700);
    shoot();
    assert.deepEqual(view(), [27, 9, 10, 0], 'Longrail');
    window.onkeydown({code: 'Digit3'});
    tick(900);
    shoot();
    assert.deepEqual(view(), [12, 0, 2, 0], 'launcher');
    tick(1500);
    shoot();
    status();
    assert.ok(button('Need 15') || button('0 / 2 · Need 15'), 'a short shot is refused and named');
    assert.ok(!button('Cooling') && !button('0 / 2 · Cooling'), 'no automatic reload');
    window.onkeydown({code: 'Digit1'});
    assert.deepEqual(view(), [12, 12, 30, 0], 'base');
    tick(700);
    if (device != 'mouse') button('Power\nNormal').onclick();
    shoot(true);
    assert.deepEqual(view(), [2, 2, 30, 0], 'High Power');
    tick(100);
    shoot(true, 0);
    status();
    assert.ok(button('Need 10') || button('2 / 30 · Need 10'), 'another charge is refused');
    assert.deepEqual(view(), [2, 2, 30, 0]);
    if (device != 'mouse') button('Power\nHigh Power').onclick();
    for (const left of [1, 0]) {
      tick(10);
      shoot();
      assert.deepEqual(view(), [left, left, 30, +!left]);
    }
    status();
    assert.ok(button('Cooling') || button('0 / 30 · Cooling'));
  });
}

// Issue #230: Rust fires on acceptance, so Cancel must act before the release.
test('on touch, Cancel or blur before release fires nothing and costs nothing in Rust', t => {
  const w = rust();
  w.init(256);
  w.draw(0, 2);
  const {button, fire, tick} = setup(t, w);
  const state = () => [w.draw(performance.now(), 2) >>> 22 & 127, w.projectile_count()];
  const press = () => (fire.onpointerdown(pointer(1, 600, 100)), tick(3000));
  for (const power of ['Normal', 'High Power']) {
    if (power != 'Normal') button('Power\nNormal').onclick();
    press();
    fire.onpointerup(pointer(1, 100, 20)); // lifted on Cancel
    press();
    button('Cancel').onpointerdown(pointer(2));
    fire.onpointerup(pointer(1, 600, 100));
    press();
    window.onblur();
    fire.onpointerup(pointer(1, 600, 100));
    assert.deepEqual(state(), [30, 0], power);
  }
  press();
  fire.onpointerup(pointer(1, 600, 100));
  assert.deepEqual(state(), [20, 1], 'a release fires');
});

// Issue #231: Rust owns the clock and hears each change of what the player
// holds once, with its own time.
test('keys, latches and the stick reach Rust once per change', t => {
  const {canvas, button, fields, tick, walks, events, input} = setup(t);
  tick(5); window.onkeydown({code: 'KeyW'});
  tick(5); window.onkeydown({code: 'KeyW', repeat: true});
  tick(5); window.onkeydown({code: 'ArrowUp'});
  tick(5); window.onkeyup({code: 'KeyW'});
  tick(5); window.onkeyup({code: 'ArrowUp'});
  assert.deepEqual(walks.splice(0), [[4, 0, 0, 5], [0, 0, 0, 25]], 'aliases and repeats change nothing');
  canvas.onpointerdown(pointer(1, 100, 100));
  assert.deepEqual(walks, [], 'a stick at rest is not a change');
  tick(5); canvas.onpointermove(pointer(1, 125, 60));
  canvas.onpointermove(pointer(1, 125, 60));
  tick(5); window.onkeydown({code: 'KeyD'});
  tick(5); canvas.onpointerup(pointer(1, 125, 60));
  tick(5); window.onkeyup({code: 'KeyD'});
  assert.deepEqual(walks.splice(0), [[0, .5, .8, 30], [1, .5, .8, 35], [1, 0, 0, 40], [0, 0, 0, 45]]);
  tick(5); window.onkeydown({code: 'KeyE'});
  window.onkeydown({code: 'KeyE', repeat: true});
  input.setDoorPrompt(1);
  tick(5); button('Open').onpointerdown(pointer(2));
  button('Open').onclick({detail: 1});
  assert.deepEqual(events.filter(x => x[0] == 'door'), [['door', 50], ['door', 55]]);
  button('II').onclick();
  fields.input.checked = true;
  button('Resume').onclick();
  tick(5); button('Forward').onclick();
  tick(5); button('Left').onclick();
  tick(5); button('Stop').onclick();
  assert.deepEqual(walks, [[4, 0, 0, 60], [6, 0, 0, 65], [0, 0, 0, 70]]);
});

test('menu, blur, a hidden page and portrait stop the clock together and once', t => {
  const portrait = {matches: false};
  const {input, button, clock, walks, tick} = setup(t, undefined, undefined, {matchMedia: () => portrait});
  const turn = matches => { portrait.matches = matches; portrait.onchange(); };
  const hide = hidden => { document.hidden = hidden; document.onvisibilitychange(); };
  const changed = (expected, what) => {
    assert.deepEqual(clock.splice(0), expected, what);
    tick(10);
  };
  tick(10);
  changed([], 'it runs from the start');
  window.onkeydown({code: 'KeyW'});
  window.onblur();
  changed([['pause', 20]], 'blur');
  assert.ok(input.paused);
  assert.deepEqual(walks.at(-1), [0, 0, 0, 20], 'the release arrives before the pause');
  hide(true);
  hide(false);
  changed([], 'hidden while blurred');
  window.onfocus();
  changed([['resume', 40]], 'focus');
  hide(true);
  changed([['pause', 50]], 'hidden');
  hide(false);
  changed([['resume', 60]], 'shown');
  turn(true);
  changed([['pause', 70]], 'portrait');
  button('II').onclick();
  window.onblur();
  turn(false);
  window.onfocus();
  changed([], 'the menu still holds it');
  button('Resume').onclick();
  changed([['resume', 90]], 'the last reason ends');
  // Some browsers deliver input without a focus event first.
  window.onblur();
  changed([['pause', 100]], 'blur again');
  window.onkeydown({code: 'KeyW'});
  changed([['resume', 110]], 'a key proves the focus');
  assert.ok(!input.paused);
});

test('a phone that starts in portrait starts with the clock stopped', t => {
  const portrait = {matches: true}, {clock} = setup(t, undefined, undefined, {matchMedia: () => portrait});
  assert.deepEqual(clock, [['pause', 0]]);
  portrait.matches = false;
  portrait.onchange();
  assert.deepEqual(clock.at(-1), ['resume', 0]);
});

test('the first visit goes straight into the game, without the menu', t => {
  const {input, clock, button} = setup(t, undefined, {trigger: undefined});
  assert.ok(!input.paused);
  assert.ok(!clock.some(([name]) => name == 'pause'));
  button('Resume').onclick(); // the menu is there for later
});

test('nothing moves or shoots until the loading screen ends', t => {
  const {canvas, input, events, looks, walks, clock, fire, keys} = setup(t, undefined, undefined, {}, true);
  assert.ok(input.paused);
  assert.deepEqual(clock, [['pause', 0]]);
  const hold = () => {
    window.onkeydown({code: 'KeyW'});
    canvas.onpointerdown(pointer(1, 600, 100));
    canvas.onpointermove(pointer(1, 640, 130));
    canvas.onpointerup(pointer(1, 640, 130));
    fire.onpointerdown(pointer(2));
    fire.onpointerup(pointer(2));
  };
  hold();
  window.onblur();
  window.onfocus();
  assert.ok(input.paused, 'the focus alone does not start it');
  assert.ok(!keys() && !looks.length && !events.some(([kind]) => kind == 1), 'nothing reached Rust');
  walks.length = 0;
  input.play();
  assert.ok(!input.paused);
  assert.deepEqual(clock.at(-1), ['resume', 0]);
  hold();
  assert.ok(keys() & 4 && looks.length && events.some(([kind]) => kind == 1));
});
