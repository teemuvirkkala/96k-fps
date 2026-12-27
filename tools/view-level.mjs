// The built level from any place, next to another revision if asked, for tools/mcp.mjs.
// tools/view.mjs draws, as for `npm run view`, and tools/two-builds.mjs builds both sides
// apart from the working tree. See docs/wasm-preview.md.
import {readFileSync} from 'node:fs';
import {placeIn, roomsOf, standIn} from './preview/maps.mjs';
import {keptBuilds} from './two-builds.mjs';
import {findPlaywright, openBrowser} from './view.mjs';

const CATALOG = new URL('../assets/weapons/catalog.json', import.meta.url);

const INSET = 50; // centimetres from a room's side, where a player can stand
const number = value => value.toLocaleString('en-US');

// The rooms and the ways between them, by the number that a lamp's list and the frame use.
export function hostNames(listing) {
  const rooms = roomsOf(listing).map(({id}) => id), end = text => text.replace(/^\d+/, room => rooms[room]);
  return [...rooms, ...[...listing.matchAll(/^(?:JOIN|LIFT|WINDOW|CORRIDOR|STAIRS|RAMP) +from=(\S+) +to=(\S+)/gm)].map(([, from, to]) => `${end(from)}>${end(to)}`)];
}

// Refuses what is no place, before anything is built. path: its name in an error.
export function checkPlace(place, path) {
  const fail = (field, message) => { throw new Error(`${path}${field}: ${message}`); };
  if (place === null || typeof place !== 'object' || Array.isArray(place)) fail('', 'must be an object with room or at');
  const {room, at, turn, heading, pitch} = place, names = ['room', 'at', 'turn', 'heading', 'pitch'];
  const unknown = Object.keys(place).find(key => !names.includes(key));
  if (unknown !== undefined) fail('.' + unknown, `unknown, must be one of ${names.join(', ')}`);
  if (room === undefined && at === undefined) fail('', 'needs room or at');
  if (room !== undefined && typeof room !== 'string') fail('.room', 'must be a string');
  if (at !== undefined && !(Array.isArray(at) && at.length === 3 && at.every(Number.isFinite))) fail('.at', 'must be [x, y, z] in map centimetres');
  if (turn !== undefined && ![0, 1, 2, 3].includes(turn)) fail('.turn', 'must be 0 to 3');
  if (turn !== undefined && heading !== undefined) fail('.turn', 'not together with heading');
  if (heading !== undefined && at === undefined) fail('.heading', 'needs at: across a room, use turn');
  if (heading !== undefined && !Number.isFinite(heading)) fail('.heading', 'must be a number of degrees');
  if (pitch !== undefined && !(Math.abs(pitch) <= 85)) fail('.pitch', 'must be -85 to 85 degrees');
}

// Where a checked place is in the built level: the feet in map centimetres, the heading in
// degrees clockwise from north and the pitch in degrees up. across: how far the room goes on
// ahead, or 0 for a place given with `at`.
export function findPlace({room: id, at, turn = 0, heading = (360 - 90 * turn) % 360, pitch = 0}, path, listing) {
  const rooms = roomsOf(listing), room = rooms.find(room => room.id === id);
  if (id !== undefined && !room) throw new Error(`${path}.room: unknown ${JSON.stringify(id)}, must be one of ${rooms.map(({id}) => id).join(', ')}`);
  if (at) return {at: room ? placeIn(room, at) : at, heading, pitch, across: 0};
  return {at: standIn(room, turn, INSET), heading, pitch, across: room.size[turn % 2 ? 0 : 1] - 2 * INSET};
}

const radians = degrees => degrees * Math.PI / 180;
const centimetres = ([x, y, z]) => `(${[x, -z, y].map(v => Math.round(v * 100) || 0).join(', ')})`;

function lampLines(lamps) {
  return [`lamps: ${lamps.map(({light}) => light).join(', ') || 'none'}`, ...lamps.map(({light, power, at}) => `  ${light}: power ${power.toFixed(2)}, at ${centimetres(at)}`)];
}

// The weapons in the order of their keys, from the text of assets/weapons/catalog.json.
function carried(text) {
  const {base, equipped} = JSON.parse(text);
  return [base, ...equipped];
}

function checkWeapon(weapon, weapons) {
  if (weapon !== undefined && !weapons.includes(weapon)) throw new Error(`weapon: unknown ${JSON.stringify(weapon)}, must be one of ${weapons.join(', ')}`);
}

const countLine = ({means}) => `${means.room.toFixed(2)} shadings per pixel of the screen for the room, ${means.gun.toFixed(2)} for the pixels of the gun`;

// Returns texts and pictures (PNG) in the order to show them. revision: draw that one too.
// weapon, pose: hold this weapon (the first if not given) in a pose of holdGun() in tools/view.mjs.
export async function viewLevel({places, revision, count = false, weapon, pose}) {
  places.forEach((place, i) => checkPlace(place, `places[${i}]`));
  // Again for each side, but this comes before a build.
  checkWeapon(weapon, carried(readFileSync(CATALOG, 'utf8')));
  const playwright = findPlaywright('view_level');
  const built = await keptBuilds('diagnostics', [{}, ...revision === undefined ? [] : [{revision}]], 'view_level');
  // The same places on both sides, also where a room has moved.
  const [{listing}] = built, found = places.map((place, i) => findPlace(place, `places[${i}]`, listing));
  const at = found.map(({at: [x, y, z], heading, pitch}) => [x / 100, -y / 100, radians(heading), radians(pitch), z / 100]);
  const posed = (weapon ?? pose) !== undefined, held = posed ? `, ${weapon ?? carried(built[0].catalog)[0]}, pose ${pose ?? 'rest'}` : '';
  const browser = await openBrowser(playwright), hosts = hostNames(listing), {ROOM} = JSON.parse(built[0].layout), png = data => Buffer.from(data, 'base64');
  try {
    const [now, old] = await Promise.all(built.map(async ({name, html, install, layout, lamps, catalog}) => {
      try {
        const weapons = carried(catalog), id = weapon ?? weapons[0];
        checkWeapon(id, weapons);
        const gun = posed ? {weapon: id, slot: weapons.indexOf(id), slots: weapons.length, pose: pose ?? 'rest'} : undefined;
        return await browser.look({html, install, layout: JSON.parse(layout), sizes: lamps && JSON.parse(lamps)}, {at, count, gun});
      } catch (error) {
        throw new Error(`${name} cannot be drawn: ${error.message}`);
      }
    }));
    const parts = [];
    for (const [i, {at, heading, pitch}] of found.entries()) {
      const {picture, frame, lamps, count: shaded} = now[i], before = old?.[i];
      const lines = [`place ${i + 1}: ${hosts[frame[ROOM]]}, feet at (${at.map(v => Math.round(v)).join(', ')}), heading ${heading}°, pitch ${pitch}°${held}`, ...lampLines(lamps)];
      if (shaded) lines.push(countLine(shaded));
      const pictures = shaded ? [['how often the room is shaded', shaded.maps.room], ['how often the gun is shaded', shaded.maps.gun]] : [];
      if (before) {
        const {name} = built[1], own = before.lamps && lampLines(before.lamps);
        if (!own) lines.push(`${name} has no list of lamps for each room to compare`);
        else if (own.join() !== lampLines(lamps).join()) lines.push(`${name} has other ${own.join('\n')}`);
        if (shaded) lines.push(`${name}: ${countLine(before.count)}`);
        const {count, most, of, box, picture: apart} = await browser.compare(before.picture, picture);
        lines.push(count ? `${number(count)} of ${number(of)} pixels differ from ${name}, by ${most} of 255 at most, in x ${box[0]}..${box[2]}, y ${box[1]}..${box[3]}` : `0 pixels differ from ${name}`);
        if (count) pictures.unshift([name, before.picture], ['the difference: black is none, white the most', apart]);
      }
      parts.push(lines.join('\n'), png(picture), ...pictures.flatMap(([title, data]) => [`place ${i + 1}, ${title}`, png(data)]));
    }
    return parts;
  } finally {
    await browser.close();
  }
}
