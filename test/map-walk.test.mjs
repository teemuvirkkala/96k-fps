import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {drive} from './frame.mjs';
import {readLayout} from '../tools/layout.mjs';

// The compiled Rust simulation walks the catalog maps (#155). A development
// build (feature `map-walk`, never in the page) loads a map's structural
// records in place of the level. The test then drives `frame` with the
// forward key and yaw, as the browser does, and reads the eye it returns.
const target = 'target/map-walk';
const messages = execFileSync('cargo', ['build', '--locked', '--release', '--features', 'map-walk',
  '--target-dir', target, '--message-format=json-render-diagnostics'], {encoding: 'utf8'});
const {out_dir} = messages.trim().split('\n').map(line => JSON.parse(line))
  .find(m => m.reason === 'build-script-executed');
const layout = readLayout(readFileSync(join(out_dir, 'layout.rs'), 'utf8'));
const maps = JSON.parse(readFileSync('assets/maps/catalog.json', 'utf8')).maps;
const EYE = 1.65, SPEED = 4.5, DT = .05, FORWARD = 1 << 2;

// Room centres and connector ends, in metres, from the build's listing.
function listing(id) {
  const text = readFileSync(join(out_dir, id + '.txt'), 'utf8');
  const point = s => s.slice(1, -1).split(',').map(v => +v / 100);
  const rooms = {}, links = [];
  for (const [, index, name, at] of text.matchAll(/^ROOM +(\d+) +id=(\S+) .*?at=(\(\S+\))/gm))
    rooms[name] = {index: +index, at: point(at)};
  const byIndex = Object.fromEntries(Object.entries(rooms).map(([name, r]) => [r.index, name]));
  for (const [, kind, from, to, start, dir, rest] of
    text.matchAll(/^(CORRIDOR|STAIRS|RAMP|BRIDGE) +from=(\d+)\.\S+ +to=(\d+)\.\S+ +start=(\(\S+\)) +dir=(\(\S+\))([^]*?)(?=^\S)/gm)) {
    const s = point(start), d = point(dir).map(v => v * 100);
    const end = rest.match(/end=(\(\S+\))/)?.[1];
    const run = +rest.match(/run=(\d+)/)?.[1] / 100;
    const e = end ? point(end) : [s[0] + d[0] * run, s[1] + d[1] * run, s[2]];
    links.push({kind, from: byIndex[from], to: byIndex[to], start: s, end: e});
  }
  return {rooms, links};
}

function game(id) {
  const wasm = readFileSync(join(target, 'wasm32-unknown-unknown/release/game.wasm'));
  const e = drive(new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports);
  assert.ok(e.init(256) > 0);
  const map = listing(id);
  let yaw = 0, f;
  const feet = () => [f[layout.FRAME_EYE_START], -f[layout.FRAME_EYE_START + 2], f[layout.FRAME_EYE_START + 1] - EYE];
  const frame = (keys, stick, dyaw) => {
    e.step(DT, keys, 0, stick, dyaw, 0, 1);
    f = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_FRAME), layout.FRAME_LEN);
  };
  return {
    map,
    feet,
    load(at) {
      assert.ok(e.map_load(maps.indexOf(id), ...at) > 0);
      yaw = 0;
      frame(0, 0, 0);
    },
    // Turn toward `to` and hold forward, easing in with the stick at the end.
    walk(to, check = () => {}) {
      for (let i = 0; i < 400; i++) {
        const p = feet(), dx = to[0] - p[0], dy = to[1] - p[1], d = Math.hypot(dx, dy);
        if (d < .01) return p;
        const turn = Math.atan2(dx, dy) - yaw;
        yaw += turn;
        if (d > SPEED * DT) frame(FORWARD, 0, turn);
        else frame(0, d / (SPEED * DT), turn);
        check(feet());
      }
      assert.fail(`blocked walking to ${to} at ${feet()}`);
    },
  };
}

const near = (a, b, what) => assert.ok(Math.abs(a - b) < .02, `${what}: ${a} vs ${b}`);

// Walk room to room along `stops`, through each connector's two ends. On a
// climb, the feet are halfway up at its midpoint and level at each end.
function route(g, stops) {
  const {rooms, links} = g.map;
  g.load(rooms[stops[0]].at);
  for (let i = 1; i < stops.length; i++) {
    const [a, b] = [stops[i - 1], stops[i]];
    const link = links.find(l => l.from === a && l.to === b || l.from === b && l.to === a);
    const [p, q] = link.from === a ? [link.start, link.end] : [link.end, link.start];
    near(g.walk(p)[2], p[2], `at ${a}'s doorway`);
    const mid = p.map((v, k) => (v + q[k]) / 2);
    near(g.walk(mid)[2], mid[2], `${link.kind.toLowerCase()} midpoint ${a} → ${b}`);
    near(g.walk(q)[2], q[2], `at ${b}'s doorway`);
    near(g.walk(rooms[b].at)[2], rooms[b].at[2], `in ${b}`);
  }
}

// Themes' scatters reach the wasm as runs (ADR-0092). What it makes of them
// must be what the host placed and checked, record for record.
test('the wasm expands every catalog map to the host\'s records', () => {
  const e = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(join(target, 'wasm32-unknown-unknown/release/game.wasm')))).exports;
  let runs = 0;
  for (const [i, id] of maps.entries()) {
    const host = readFileSync(join(out_dir, id + '.parts')), bytes = 34;
    for (let run = 0; run < 2; run++) {
      const n = e.map_records(i);
      assert.equal(n * bytes, host.length, id);
      assert.ok(host.equals(Buffer.from(e.memory.buffer, e.map_records_at(), n * bytes)), id);
    }
    runs += readFileSync(join(out_dir, id + '.records'), 'utf8').split('Run {').length - 1;
  }
  assert.ok(runs > 0, 'some catalog map has a run');
});

test('freight: both routes up and down the stairs and the ramp, in both directions', () => {
  const g = game('freight');
  // The map's own walls confine the body: fork's east opening is sealed.
  g.load(g.map.rooms.fork.at);
  assert.throws(() => g.walk([5, 0]), /blocked walking to 5,0 at 2.6/);
  for (const stops of [['fork', 'a', 'b', 'join'], ['fork', 'cargo', 'join']]) {
    route(g, stops);
    route(g, [...stops].reverse());
  }
});

test('overpass: the lower path and the deck cross without transfer; the stairs join them', () => {
  const g = game('overpass');
  const {rooms} = g.map;
  // Below: west to east under the deck, at the lower floor all the way.
  g.load(rooms.w.at);
  g.walk(rooms.e.at, p => near(p[2], 0, 'under the deck'));
  g.walk(rooms.w.at, p => near(p[2], 0, 'back under the deck'));
  // Above: south to north over the same point, on the deck all the way.
  g.load(rooms.s.at);
  g.walk(rooms.n.at, p => near(p[2], 4, 'on the deck'));
  g.walk(rooms.s.at, p => near(p[2], 4, 'back on the deck'));
  // The stairs and the corridor join the floors, both ways.
  route(g, ['w', 'e', 'ne', 'n']);
  route(g, ['n', 'ne', 'e', 'w']);
});
