// A walk through the built level in Node, for tools/mcp.mjs: the page's own Wasm, the
// timestamped calls that src/applications/game/input.js makes, and what the frame then says. It decides no
// rule, and reads the state with the layout of the build. See docs/wasm-preview.md.
import {drive, place} from './drive.mjs';
import {readLamps} from './lamps.mjs';
import {readLayout} from './layout.mjs';
import {keptBuilds} from './two-builds.mjs';
import {checkPlace, findPlace, hostNames} from './view-level.mjs';

const WAYS = {right: 1, left: 2, forward: 4, back: 8}; // the keys of walk() in src/applications/game/lib.rs
const FRAME = 1000 / 120; // milliseconds: one frame for each tick of src/modules/movement/clock.rs
const EYE = 165, LONGEST = 600_000, MOST = 200; // centimetres, milliseconds, actions
const STEP = 50; // centimetres between the places to try in a room
const FLICKERS = 4; // more changes than these are one line for the lamp
const ROOM = 9900; // bytes of a reply

// The one word that says what an action does, or an error that names the mistake.
function kindOf(action, i) {
  const fail = message => { throw new Error(`actions[${i}]: ${message}`); };
  if (action === null || typeof action !== 'object' || Array.isArray(action)) fail('must be an object');
  const own = {walk: ['way'], turn: [], aim: [], shoot: ['power'], open: [], wait: []}, kinds = Object.keys(own).filter(kind => Object.hasOwn(action, kind));
  if (kinds.length !== 1) fail(`must have one of ${Object.keys(own).join(', ')}`);
  const [kind] = kinds, value = action[kind], unknown = Object.keys(action).find(key => key !== kind && !own[kind].includes(key));
  if (unknown !== undefined) fail(`${unknown} is unknown for ${kind}`);
  if (['walk', 'shoot', 'wait'].includes(kind) && !(value >= 0 && value <= LONGEST)) fail(`${kind} must be 0 to ${LONGEST} ms`);
  if (kind === 'turn' && !Number.isFinite(value)) fail('turn must be a number of degrees');
  if (kind === 'aim' && !Number.isFinite(value) && !(Array.isArray(value) && value.length === 3 && value.every(Number.isFinite))) fail('aim must be a number of degrees or [x, y, z]');
  if (kind === 'open' && value !== true) fail('open must be true');
  if (action.way !== undefined && !Object.hasOwn(WAYS, action.way)) fail(`way is ${JSON.stringify(action.way)}, must be one of ${Object.keys(WAYS).join(', ')}`);
  if (action.power !== undefined && typeof action.power !== 'boolean') fail('power must be true or false');
  return kind;
}

const radians = degrees => degrees * Math.PI / 180, degrees = radians => Math.round(radians * 1800 / Math.PI) / 10 || 0;
const point = cm => `(${cm.map(v => Math.round(v) || 0).join(', ')})`;
const centimetres = ([x, y, z]) => [x * 100, -z * 100, y * 100]; // from render metres

// A new game with the player's feet in the place `from` of findPlace(). In a room without
// a place of its own, they stand on the first free floor on the way across it: a door
// frame may fill the middle of a side.
function start(raw, F, layout, from) {
  if (!from) return drive(raw);
  const memory = new Uint8Array(raw.memory.buffer), fresh = memory.slice(), turn = radians(from.heading);
  // Collision pushes a body out of what it stands in.
  const tried = (at, wait) => {
    memory.set(fresh);
    const e = drive(raw);
    place(e, at.map(v => v / 100));
    if (!wait) return e;
    for (let i = 0; i < 10; i++) e.step(.01, 0, 0, 0);
    const [x, z] = [0, 2].map(k => 100 * F[layout.FRAME_EYE_START + k]), feet = 100 * F[layout.FRAME_EYE_START + 1] - EYE;
    return Math.hypot(x - at[0], -z - at[1]) < 1 && (!from.across || Math.abs(feet - at[2]) < 1);
  };
  for (let along = 0; along <= from.across; along += STEP) {
    const at = [from.at[0] + along * Math.sin(turn), from.at[1] + along * Math.cos(turn), from.at[2]];
    if (tried(at, true)) return tried(at, false);
  }
  throw new Error(from.across ? 'from.room: no free floor on the way across it, so give a place in it with at' : `from.at: something solid is at ${point(from.at)}`);
}

// Plays checked actions on a build of keptBuilds() and returns {at, what, text} for each
// change, `what` being a value of `watch` or nothing, and the last state in a line.
function play({wasm, layout: source, lamps: written, listing}, from, actions) {
  // tools/drive.mjs takes the layout from there.
  const layout = Object.assign(globalThis, readLayout(source)), sizes = JSON.parse(written), hosts = hostNames(listing);
  const raw = new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports;
  if (!raw.init(256)) throw new Error('the level does not start');
  const F = new Float32Array(raw.memory.buffer, raw.ptr(layout.PTR_FRAME), layout.FRAME_LEN);
  const e = start(raw, F, layout, from), started = e.now, events = [];
  const words = new Uint32Array(e.memory.buffer, e.ptr(layout.PTR_LAMPS), sizes.words);
  const energy = () => e.weapon_hud() & 255, shield = () => F[layout.SHIELD] === 1 ? 'ready' : `${Math.round(100 * F[layout.SHIELD])}%`;
  const eye = () => centimetres(F.slice(layout.FRAME_EYE_START, layout.FRAME_EYE_START + 3)), feet = () => eye().map((v, k) => k === 2 ? v - EYE : v);
  // The camera's last row looks ahead.
  const ahead = () => [3, 7, 11].map(k => F[layout.FRAME_VIEW_START + k]), heading = ([x, , z]) => Math.atan2(x, -z), pitch = ([x, y, z]) => Math.atan2(y, Math.hypot(x, z));
  const room = () => hosts[F[layout.ROOM]];
  const shining = ({here}) => `lamps ${here.join(', ') || 'none'} shine here`;
  let time = 0, frames = 0, was;

  const state = () => {
    const {lamps, lists} = readLamps(words, sizes);
    return {room: room(), here: lists[F[layout.ROOM]], lamps, prompt: F[layout.DOOR_ACTION], height: F[layout.DOOR_HEIGHT], place: F[layout.PLACE],
      damage: [0, 1].map(k => F[layout.DOOR_DAMAGE + k]), health: F[layout.HEALTH], boost: e.boost_time() > 0};
  };
  // What a frame says that the one before did not. at: its time, a whole tick.
  const compare = (at, weapon) => {
    const now = state(), say = (what, text) => events.push({at, what, text}), bits = (slot, texts) => texts.forEach(([bit, text], i) => { if (F[slot] & bit) say(...text, i); });
    if (now.room !== was.room) say('rooms', `enters ${now.room} at ${point(feet())}`);
    if (now.here.join() !== was.here.join()) say('lamps', shining(now));
    now.lamps.forEach(({light, power, broken}, i) => {
      if (broken && !was.lamps[i].broken) say('lamps', `lamp ${light} breaks`);
      else if (!power !== !was.lamps[i].power && now.here.includes(light)) events.push({at, what: 'lamps', lamp: light, on: !!power});
    });
    if (weapon >>> layout.STATE_SHOT & 1) say('shots', `fires${weapon >>> layout.STATE_POWER & layout.STATE_FRACTION_MASK ? ' High Power' : ''}, ${energy()} shots left`);
    const hits = new Float32Array(e.memory.buffer, e.projectile_event_ptr(), e.projectile_event_count() * 5);
    for (let i = 0; i < hits.length; i += 5) say('shots', `hits ${point(centimetres(hits.subarray(i, i + 3)))} with ${hits[i + 3]} damage${hits[i + 4] ? ' and destroys it' : ''}`);
    // The page draws only the lift that is near, so a jump is another one.
    const step = Math.sign(now.height - was.height), jump = Math.abs(now.height - was.height) > .5;
    now.moving = jump ? 0 : step;
    if (!jump && now.moving !== was.moving) say('doors', now.moving ? `the lift ${now.moving > 0 ? 'rises' : 'comes down'}` : now.height ? `the lift stands ${Math.round(now.height * 100)} cm up` : 'the lift is shut');
    if (now.prompt !== was.prompt) say('doors', {[-1]: 'a door in reach can be closed', 0: 'no door in reach', 1: 'a door in reach can be opened', 2: 'a lock in reach can be hacked', 3: 'the lock is open'}[now.prompt]);
    now.damage.forEach((v, k) => { if (v > was.damage[k]) say('doors', `${['the lift', 'the door slab'][k]} has taken ${Math.round(v * 100)} damage`); });
    if (now.place !== was.place) say('doors', {[layout.PLACE_LEVEL]: 'the whole level is there', [layout.PLACE_SEALED]: 'sealed in the airlock, the level is gone',
      [layout.PLACE_GROWN]: 'the island is ready to load', [layout.PLACE_OPEN]: 'the outer door works'}[now.place]);
    bits(layout.HACK_EVENTS, [[layout.HACK_TOOK, ['doors', 'lock: a node is taken']], [layout.HACK_TRACED, ['doors', 'lock: a trace starts']],
      [layout.HACK_FAILED, ['doors', 'lock: thrown out']], [layout.HACK_SOLVED, ['doors', 'lock: solved']]]);
    now.reloading = weapon >>> layout.STATE_RELOADING & 1;
    if (now.reloading !== was.reloading) say('shots', now.reloading ? 'reloads' : 'has reloaded');
    const health = `health ${now.health}`;
    bits(layout.SUIT_EVENTS, [[layout.SHIELD_BROKEN, ['suit', `shield broken, ${health}`]], [layout.SHIELD_READY, ['suit', 'shield ready']],
      [layout.HEALTH_LOST, ['suit', `health lost, ${health}`]], [layout.HEALTH_RESTORED, ['suit', `health restored, ${health}`]]]);
    if (now.boost !== was.boost) say('suit', now.boost ? 'speed boost' : 'the speed boost ends');
    bits(layout.ENEMY_EVENTS, [[layout.CRAWLER_WARNS, ['enemies', 'crawler warns']], [layout.CRAWLER_CHARGES, ['enemies', 'crawler charges']],
      [layout.CRAWLER_STOPS, ['enemies', 'crawler stops']], [layout.CRAWLER_DIES, ['enemies', 'crawler dies']]]);
    if (F[layout.WORLD_CHANGES] & layout.RESTARTED) events.push({at, text: `the level starts again at ${point(feet())}`});
    was = now;
  };
  const until = end => {
    // Half a tick late, so that each frame holds one whole tick.
    for (let at; (at = (frames + .5) * FRAME) <= end; frames++) {
      // The page loads the island and says so.
      if (was.place === layout.PLACE_GROWN) e.island_shown(started + at);
      compare(Math.floor(frames * FRAME + 1e-6), e.draw(started + at));
    }
    time = end;
  };
  const press = kind => {
    const answer = e.weapon_event(kind, started + time);
    const text = {[layout.ANSWER_IGNORED]: kind & layout.EVENT_PRESS && 'the trigger does nothing yet', [layout.ANSWER_CHARGING]: 'charges', [layout.ANSWER_CANCELLED]: 'the charge was too short',
      [layout.ANSWER_INSUFFICIENT]: 'too little energy for this shot'}[answer];
    if (text) events.push({at: Math.floor(time), what: 'shots', text});
  };

  e.draw(started);
  was = {...state(), moving: 0, reloading: 0};
  if (from) e.look(radians(from.heading) - heading(ahead()), pitch(ahead()) - radians(from.pitch), started);
  e.draw(started);
  events.push({at: 0, text: `starts at ${point(feet())} in ${was.room}`}, {at: 0, what: 'lamps', text: shining(was)});
  for (const action of actions) {
    const at = started + time;
    switch (action.kind) {
      case 'walk':
        e.walk(WAYS[action.way ?? 'forward'], 0, 0, at);
        until(time + action.walk);
        e.walk(0, 0, 0, started + time);
        e.draw(started + time);
        events.push({at: Math.floor(time), text: `has walked to ${point(feet())}`});
        break;
      case 'turn':
        e.look(radians(action.turn), 0, at);
        break;
      case 'aim':
        if (Array.isArray(action.aim)) {
          e.draw(at);
          const [x, y, z] = eye().map((v, k) => action.aim[k] - v), to = [x, z, -y];
          e.look(Math.atan2(Math.sin(heading(to) - heading(ahead())), Math.cos(heading(to) - heading(ahead()))), pitch(ahead()) - pitch(to), at);
        } else e.look(0, -radians(action.aim), at);
        break;
      case 'shoot': {
        const trigger = action.power ? layout.EVENT_SECONDARY : 0;
        press(trigger | layout.EVENT_PRESS);
        until(time + action.shoot);
        press(trigger);
        break;
      }
      case 'open':
        e.interact(at);
        break;
      case 'wait':
        until(time + action.wait);
    }
  }
  // The last action shows, and the eye catches up with the feet.
  const end = Math.floor(time);
  until(time + 2 * FRAME);
  const view = ahead(), down = !F[layout.HEALTH];
  return {events, last: `${end} ms  ends ${down ? 'at 0 HP' : `at ${point(feet())}`} in ${room()}, heading ${(degrees(heading(view)) + 360) % 360}°, pitch ${degrees(pitch(view))}°, ` +
    `health ${F[layout.HEALTH]}, shield ${shield()}, ${energy()} shots left`};
}

// Changes of a lamp's light, many of one tick in a line, and one line for a lamp that flickers.
function lampChanges(events) {
  const changes = events.filter(({lamp}) => lamp !== undefined), flickers = [...Map.groupBy(changes, ({lamp}) => lamp)].filter(([, those]) => those.length > FLICKERS);
  const tubes = new Set(flickers.map(([lamp]) => lamp)), single = changes.filter(({lamp}) => !tubes.has(lamp));
  return [...[...Map.groupBy(single, ({at, on}) => `${at} ${on}`).values()].map(those => ({at: those[0].at, what: 'lamps',
    text: `lamp${those.length > 1 ? 's' : ''} ${those.map(({lamp}) => lamp).join(', ')} ${those.length > 1 ? 'go' : 'goes'} ${those[0].on ? 'on' : 'dark'}`})),
  ...flickers.map(([lamp, those]) => ({at: those[0].at, what: 'lamps', text: `lamp ${lamp} flickers, ${those.length} changes until ${those.at(-1).at} ms`}))];
}

// from: a place as for viewLevel(), or the start of the level. watch: only these, of
// rooms, lamps, doors, shots, suit and enemies.
export async function walkLevel({from, actions, watch}) {
  if (from) checkPlace(from, 'from');
  if (actions.length > MOST) throw new Error(`actions: at most ${MOST}`);
  const checked = actions.map((action, i) => ({...action, kind: kindOf(action, i)}));
  const total = checked.reduce((sum, {walk = 0, shoot = 0, wait = 0}) => sum + walk + shoot + wait, 0);
  if (total > LONGEST) throw new Error(`actions: take ${total} ms, at most ${LONGEST}`);
  const [built] = await keptBuilds('page', [{}], 'walk_level');
  const {events, last} = play(built, from && findPlace(from, 'from', built.listing), checked);
  const lines = [...events.filter(({lamp}) => lamp === undefined), ...lampChanges(events)].filter(({what}) => !what || (watch?.includes(what) ?? true))
    .sort((a, b) => a.at - b.at).map(({at, text}) => `${at} ms  ${text}`);
  const size = lines => lines.reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0);
  // The start and the end say most.
  if (size([...lines, last]) > ROOM) {
    let left = 0;
    const middle = () => Math.floor(lines.length / 2);
    while (size([...lines, last]) > ROOM - 100) lines.splice(middle(), 1), left++;
    lines.splice(middle(), 0, `(${left} lines left out: watch less, or walk a shorter way)`);
  }
  return [...lines, last].join('\n');
}
