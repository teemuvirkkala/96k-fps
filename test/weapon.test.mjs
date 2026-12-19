import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const module = new WebAssembly.Module(readFileSync(new URL('../dist/game.wasm', import.meta.url)));
function setup() {
  const w = new WebAssembly.Instance(module).exports;
  return {event: w.weapon_event, frame(now) {
    const bits = w.weapon_update(now);
    return {ammo: bits >>> 22, shot: !!(bits & 1 << 21),
      power: (bits >>> 11 & 1023) / 1000, charge: (bits & 2047) / 1000};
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

test('focus loss cancels pending shots and charges without restoring ammo', () => {
  const {event, frame} = setup();
  event(1,0);
  frame(1);
  event(1,10);
  event(8,11);
  assert.equal(frame(12).shot,false);
  event(3,100);
  event(8,2100);
  event(2,4100);
  assert.deepEqual(frame(4100),{shot:false,ammo:29,power:0,charge:0});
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
  event(2,3100);
  assert.equal(frame(3099).ammo,0);
  assert.deepEqual(frame(3100),{ammo:30,shot:false,power:0,charge:0});
});
