import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {drive} from './frame.mjs';
import {boltRadius, recoilAt, spreadAt} from '../src/applications/game/bolt.js';

const module = new WebAssembly.Module(readFileSync(new URL('../dist/game.wasm', import.meta.url)));
function setup() {
  const w = drive(new WebAssembly.Instance(module).exports);
  return {event: w.weapon_event, frame(now) {
    const bits = w.draw(now);
    return {ammo: bits >>> 22 & 127, shot: !!(bits & 1 << 21),
      power: (bits >>> 11 & 1023) / 1000, charge: (bits & 1023) / 1000};
  }};
}

test('a tap between frames fires once and holding does not repeat', () => {
  const {event, frame} = setup();
  event(1,10);
  event(0,24);
  assert.deepEqual(frame(30), {shot:true, ammo:29, power:0, charge:0});
  assert.equal(frame(31).shot, false);
  event(1,40);
  assert.equal(frame(40).ammo,28);
  assert.equal(frame(500).shot,false);
});

test('release at three seconds costs ten, early or cancelled release costs nothing', () => {
  const {event, frame} = setup();
  event(3,0);
  assert.equal(frame(1500).charge,.5);
  event(2,2999);
  assert.equal(frame(3000).shot,false);
  event(3,3000);
  event(6,6000);
  assert.equal(frame(6000).shot,false);
  event(3,6000);
  assert.equal(frame(9000).charge,1);
  event(2,9000);
  assert.deepEqual(frame(9000),{shot:true,ammo:20,power:1,charge:0});
});

test('30 shots, no charge below ten, cooldown survives lost focus', () => {
  const {event, frame} = setup();
  for(let i=1;i<=30;i++) {
    event(1,i);
    event(0,i);
    assert.equal(frame(i).ammo,30-i);
    if(i===21) {
      event(3,i);
      assert.equal(frame(i+1).charge,0);
      event(2,i+1);
    }
  }
  event(8,31);
  event(1,32);
  assert.deepEqual(frame(1530),{shot:false,ammo:0,power:0,charge:.5});
  assert.equal(frame(3029).ammo,0);
  assert.equal(frame(3030).ammo,30);
});

test('focus loss cancels a charge but keeps an accepted shot', () => {
  const {event, frame} = setup();
  event(1,0);
  frame(1);
  event(1,10);
  event(8,11);
  assert.deepEqual(frame(12),{shot:true,ammo:28,power:0,charge:0});
  event(3,100);
  event(8,2100);
  event(2,4100);
  assert.deepEqual(frame(4100),{shot:false,ammo:28,power:0,charge:0});
});

test('Unified taps work below ten rounds and full release spends the last ten', () => {
  for (const remaining of [1,9,10]) {
    const {event, frame} = setup();
    for (let i=0; i<30-remaining; i++) {
      event(1,i);
      frame(i);
    }
    event(3,100);
    if (remaining < 10) {
      event(6,200);
      event(1,200);
      event(0,200);
    } else event(2,3100);
    const shot = frame(3100);
    assert.equal(shot.shot,true);
    assert.equal(shot.ammo,remaining < 10 ? remaining-1 : 0);
    assert.equal(shot.power,remaining == 10 ? 1 : 0);
  }
});

test('manual reload cancels charge and refills after three seconds', () => {
  const {event,frame} = setup();
  event(1,0);
  assert.equal(frame(1).ammo,29);
  event(3,10);
  event(16,100);
  event(16,200);
  assert.equal(frame(3099).ammo,0);
  event(2,3100);
  assert.deepEqual(frame(3100),{ammo:30,shot:false,power:0,charge:0});
});

test('normal bolts stay 7.62 mm across while charged bolts expand', () => {
  for (const distance of [0, 1, 60]) assert.equal(boltRadius(0, distance) * 2, .00762);
  assert.ok(boltRadius(1, 0) < boltRadius(1, 1));
  assert.equal(boltRadius(1, 60), .52);
});

test('charged shots kick harder and take longer to settle', () => {
  assert.ok(recoilAt(0, 1) > recoilAt(0, 0));
  for (const power of [0, 1]) {
    assert.ok(recoilAt(0, power) > recoilAt(60, power));
    assert.ok(recoilAt(60, power) > 0);
    assert.equal(recoilAt(300, power), 0);
  }
  assert.equal(recoilAt(120, 0), 0);
  assert.ok(recoilAt(120, 1) > 0);
});

test('motion uses absolute timestamps and keeps rail feedback under reduced motion', () => {
  for (const fps of [30, 60, 144]) {
    for (let frame = 0; frame < fps; frame++) {
      const ms = frame * 1000 / fps;
      recoilAt(ms, 1);
      spreadAt(ms / 3000);
    }
    assert.equal(recoilAt(45, 0), 6.5 / 16);
    assert.equal(recoilAt(140, 1), 1);
    assert.equal(recoilAt(45, 0, true), 0);
    assert.deepEqual([0,.25,.5,.75,1].map(spreadAt), [0,.125,.5,.875,1]);
  }
});

// RULES in src/applications/game/gameplay.rs and the recipes in src/applications/game/weapons.js.
import {weapons, warp} from '../src/applications/game/weapons.js';
import {splitrail} from '../src/applications/game/splitrail.js';
function armory() {
  const w = drive(new WebAssembly.Instance(module).exports);
  return {w, frame(now) {
    const bits = w.draw(now);
    return {slot: bits >>> 29, ammo: bits >>> 22 & 127, shot: !!(bits & 1 << 21), charge: (bits & 1023) / 1000};
  }, tap(at) { w.weapon_event(1, at); w.weapon_event(0, at); }};
}

test('every recipe has a rules row, a sound and a kick track', () => {
  const {w} = armory();
  assert.equal(w.weapon_rule(weapons.length, 0), 0, 'no rules row without a recipe');
  weapons.forEach((recipe, k) => {
    assert.ok(w.weapon_rule(k, 0) > 0 && w.weapon_rule(k, 5) > 0);
    assert.ok(recipe.cue < w.cue_count());
    assert.ok(recipe.zoom >= 1 && recipe.speed > 0);
    assert.ok(recipe.secondary == 'Scope' ? w.weapon_rule(k, 3) == 0 : w.weapon_rule(k, 3) > 0);
    assert.ok(recoilAt(0, 0, false, recipe.kick) > 0 && recoilAt(recipe.kick[1], 0, false, recipe.kick) == 0);
  });
  assert.deepEqual(warp(0, [1, 2, 3]), [1, 2, 3], 'the Splitrail is the base mesh');
  assert.deepEqual([0, 1, 3, 4, 5].map(f => w.weapon_rule(1, f)), [30, 0, 0, 900, 700]);
});

test('compiled rules provide projectile speeds, energy, damage and piercing', () => {
  const w = drive(new WebAssembly.Instance(module).exports);
  assert.deepEqual([0,1,2].map(slot => w.weapon_rule(slot, 7)), [125,250,40]);
  assert.equal(w.weapon_rule(0, 1), 10);
  // Energy, damage, piercing, charged damage and piercing, head damage.
  const stats = slot => [6, 8, 9, 10, 11, 12].map(f => w.weapon_rule(slot, f));
  assert.deepEqual(stats(0), [1, 3, 0, 100, 2, 3]);
  assert.deepEqual(stats(1), [3, 10, 1, 0, 0, 50]);
  assert.deepEqual(stats(2), [15, 200, 3, 0, 0, 200]);
  // Charge travels at half its mode's compiled speed.
  assert.equal(w.weapon_rule(0, 7) / 2, 62.5);
  assert.equal(w.weapon_rule(1, 7), 250);
  assert.equal(w.weapon_rule(2, 7), 40);
});

test('switching waits for equip and shares energy in both directions', () => {
  const {w, frame, tap} = armory();
  tap(10);
  frame(10);
  tap(11);
  assert.equal(frame(12).ammo, 28);
  assert.ok(!w.weapon_select(0, 20), 'already held');
  assert.ok(w.weapon_select(1, 100));
  assert.deepEqual(frame(100), {slot: 1, ammo: 28, shot: false, charge: 0});
  tap(799);
  assert.equal(frame(799).shot, false, 'no shot before the switch ends');
  tap(800);
  assert.deepEqual(frame(800), {slot: 1, ammo: 25, shot: true, charge: 0});
  tap(1699);
  assert.equal(frame(1699).shot, false, 'one shot every 900 ms');
  tap(1700);
  assert.equal(frame(1700).ammo, 22);
  w.weapon_select(0, 2000);
  assert.equal(frame(2000).ammo, 22);
  w.weapon_select(1, 2100);
  assert.equal(frame(2100).ammo, 22);
});

test('the Longrail ignores the secondary trigger and empties the shared pool', () => {
  const {w, frame, tap} = armory();
  w.weapon_select(1, 0);
  assert.ok(!w.weapon_event(3, 1000), 'no charge');
  w.weapon_event(2, 4500);
  assert.equal(frame(4500).shot, false);
  for (let i = 0; i < 10; i++) {
    tap(5000 + i * 900);
    assert.equal(frame(5000 + i * 900).ammo, 27 - 3 * i);
  }
  const empty = 5000 + 9 * 900;
  w.weapon_select(0, empty + 100);
  assert.equal(frame(empty + 1500).charge, .5);
  assert.equal(frame(empty + 3000).ammo, 30);
});

test('a switch drops a pending charge', () => {
  const {w, frame} = armory();
  w.weapon_event(3, 0);
  w.weapon_select(1, 3000);
  w.weapon_select(0, 3100);
  w.weapon_event(2, 4000);
  assert.deepEqual(frame(4000), {slot: 0, ammo: 30, shot: false, charge: 0});
});

test('manual reload keeps its deadline when switching attachments', () => {
  const {w, frame, tap} = armory();
  w.weapon_select(1, 0);
  tap(700);
  assert.equal(frame(700).ammo, 27);
  w.weapon_event(16, 800);
  w.weapon_select(0, 900);
  tap(2300);
  assert.deepEqual(frame(2300), {slot: 0, ammo: 0, shot: false, charge: .5});
  w.weapon_select(1, 2500);
  assert.equal(frame(3799).ammo, 0);
  assert.equal(frame(3800).ammo, 30);
});

test('the base recipe expands into named assemblies without a renderer', () => {
  const ring = n => Array.from({length: n}, () => [0, 0]);
  const base = splitrail(ring);
  assert.deepEqual(splitrail(ring), base);
  assert.equal(base.length, 15);
  assert.ok(base.every(assembly => assembly.length));
  for (const [op, ...args] of base.flat()) {
    assert.ok(['plate', 'block', 'bevel', 'tube', 'cable'].includes(op));
    assert.ok(args.flat().every(Number.isFinite));
  }
});

test('the launcher shares the pool, refuses a short shot and keeps the reload deadline', () => {
  const {w, tap} = armory();
  const k = weapons.findIndex(mode => mode.name === 'LAUNCHER');
  const frame = now => {
    const bits = w.draw(now), hud = w.weapon_hud();
    return {slot: bits >>> 29, energy: bits >>> 22 & 127, shot: !!(bits & 1 << 21),
      cooling: !!(bits & 1 << 10), count: hud & 255, capacity: hud >> 8};
  };
  // No magazine of its own: the gun's capacity and reload, 15 units a shot.
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map(f => w.weapon_rule(k, f)), [30, 0, 3000, 0, 1500, 900, 15]);
  assert.ok(w.weapon_select(k, 0));
  assert.deepEqual(frame(0), {slot: k, energy: 30, shot: false, cooling: false, count: 2, capacity: 2});
  tap(899);
  assert.equal(frame(899).shot, false, 'no shot before the switch ends');
  tap(900);
  assert.deepEqual(frame(900), {slot: k, energy: 15, shot: true, cooling: false, count: 1, capacity: 2});
  tap(2399);
  assert.equal(frame(2399).shot, false, 'one shot every 1500 ms');
  tap(2400);
  assert.deepEqual(frame(2400), {slot: k, energy: 0, shot: true, cooling: true, count: 0, capacity: 2});
  assert.equal(frame(5399).energy, 0);
  assert.equal(frame(5400).energy, 30, 'an empty pool reloads');
  tap(6000);
  frame(6000);
  w.weapon_select(1, 6100);
  tap(6800);
  assert.equal(frame(6800).energy, 12);
  w.weapon_select(k, 6900);
  assert.equal(w.weapon_event(1, 7800), 4, 'twelve units cannot fire');
  assert.deepEqual(frame(7800), {slot: k, energy: 12, shot: false, cooling: false, count: 0, capacity: 2});
  assert.equal(w.weapon_event(3, 7900), 0, 'the secondary trigger does not charge');
  w.weapon_event(16, 8000);
  w.weapon_select(1, 8100);
  w.weapon_select(k, 8200);
  assert.equal(frame(10999).energy, 0);
  assert.equal(frame(11000).energy, 30, 'switching leaves the reload deadline alone');
});

test('mixed modes share one pool and display shots of the active mode', () => {
  const {w} = armory();
  const k = weapons.findIndex(mode => mode.name === 'LAUNCHER');
  const view = now => {
    const bits = w.draw(now), hud = w.weapon_hud();
    return [bits >>> 22 & 127, hud & 255, hud >> 8, !!(bits & 1 << 10)];
  };
  assert.deepEqual(view(0), [30, 30, 30, false]);
  w.weapon_select(1, 0);
  assert.equal(w.weapon_event(1, 700), 1);
  w.weapon_event(0, 700);
  assert.deepEqual(view(700), [27, 9, 10, false], 'Longrail: 27 energy shows 9');
  w.weapon_select(k, 800);
  assert.equal(w.weapon_event(1, 1700), 1);
  w.weapon_event(0, 1700);
  assert.deepEqual(view(1700), [12, 0, 2, false], 'launcher: 12 energy, no automatic reload');
  w.weapon_select(0, 1800);
  assert.deepEqual(view(1800), [12, 12, 30, false], 'the base shows energy without a refill');
  assert.equal(w.weapon_event(3, 2500), 2, 'charging');
  assert.deepEqual(view(4000), [12, 12, 30, false], 'charging costs nothing');
  assert.equal(w.weapon_event(2, 5500), 1, 'full release accepted');
  assert.deepEqual(view(5500), [2, 2, 30, false]);
  assert.equal(w.weapon_event(3, 5600), 4, 'another charge is refused');
  w.weapon_event(2, 8600);
  for (const [at, left] of [[8700, 1], [8800, 0]]) {
    assert.equal(w.weapon_event(1, at), 1);
    w.weapon_event(0, at);
    assert.deepEqual(view(at), [left, left, 30, !left]);
  }
});

test('a cancelled or early charge costs nothing and says so', () => {
  const {w, frame} = armory();
  assert.equal(w.weapon_event(3, 0), 2);
  assert.equal(w.weapon_event(2, 2999), 3, 'early release');
  assert.equal(w.weapon_event(3, 3000), 2);
  assert.equal(w.weapon_event(6, 9000), 3, 'cancel');
  assert.equal(frame(9000).ammo, 30);
  assert.equal(w.weapon_event(2, 9100), 0, 'nothing to release');
});

test('Rust lists each mode\'s accessories and applies the active list on switching', () => {
  const {w} = armory();
  assert.deepEqual([0, 1, 2].map(slot => w.weapon_rule(slot, 13)), [1, 3, 3]);
  assert.deepEqual([0, 1].map(bit => !!w.weapon_accessory(bit)), [true, false], 'Normal: flashlight only');
  w.weapon_select(1, 0);
  assert.deepEqual([0, 1].map(bit => !!w.weapon_accessory(bit)), [true, true]);
  w.weapon_select(0, 10);
  assert.equal(w.weapon_accessory(1), 0);
});

test('heavy bolts keep their caliber; charged plasma still expands', () => {
  const k = weapons.findIndex(mode => mode.name === 'LAUNCHER');
  for (const distance of [0, 10]) assert.equal(boltRadius(0, distance, weapons[k].caliber), .045);
  assert.equal(boltRadius(1, 60, weapons[k].caliber), .52);
  assert.deepEqual(weapons.map(mode => mode.caliber), [.00762, .00762, .09]);
});
