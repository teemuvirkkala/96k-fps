// Maps in, listings, budgets and pictures out.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {applyChanges} from '../changes.mjs';
import {mapPicture} from '../map-picture.mjs';
import {budget, section} from '../maps.mjs';
import {load} from './crate.mjs';
import {ID, jsonFiles, readDocument} from './documents.mjs';
import {compileDraft, compiled} from './drafts.mjs';
import {enemies} from './enemies.mjs';

// The folder of each list in assets/maps/catalog.json.
const MAP_FOLDERS = {maps: '', templates: 'rooms/', assemblies: 'assemblies/', fixtures: 'fixtures/', themes: 'themes/'};

const isEnemy = id => id.startsWith('enemies/') && ID.test(id.slice(8));
const readMap = id => readDocument(isEnemy(id) ? id : 'maps/' + id);
const knownMaps = () => [...jsonFiles('assets/maps'), ...enemies().map(id => 'enemies/' + id)];

// The documents of a call: `source` with the changes on top.
const mapDocuments = ({source, changes}) => applyChanges(changes, {source, known: knownMaps(), read: readMap,
  isNew: id => isEnemy(id) || Object.values(MAP_FOLDERS).some(folder => id.startsWith(folder) && /^[\w-]+$/.test(id.slice(folder.length)))});

// Compiles every map and returns each listing by its map's id, or that of `map`
// alone. source: whole documents by path without .json that stand in for those in
// assets/maps, where a new one must be in the source's catalog, or for
// assets/enemies as enemies/<id>, where a new one just counts.
function compileListings(map, source) {
  const ids = Object.keys(source), known = knownMaps();
  for (const [list, folder] of Object.entries(MAP_FOLDERS)) {
    const names = source.catalog?.[list];
    if (Array.isArray(names)) known.push(...names.filter(name => /^[\w-]+$/.test(name)).map(name => folder + name).filter(id => !known.includes(id)));
  }
  known.sort();
  const stray = ids.find(id => !known.includes(id) && !isEnemy(id));
  if (stray !== undefined) throw new Error(`source: unknown document ${JSON.stringify(stray)}, must be one of ${known.join(', ')}`);
  const report = ({built, error}) => {
    if (error) throw error;
    if (map !== undefined && !built.maps.includes(map)) throw new Error(`map: unknown ${JSON.stringify(map)}, must be one of ${built.maps.join(', ')}`);
    return new Map(built.maps.filter(id => map === undefined || id === map).map(id => [id, readFileSync(join(built.out_dir, id + '.txt'), 'utf8')]));
  };
  if (ids.length) return compileDraft(Object.fromEntries(ids.map(id => [isEnemy(id) ? id : 'maps/' + id, source[id]])), report);
  return report(compiled());
}

// The budget of every map, or of `map` alone with the `sections` of its listing.
// changes: as for applyChanges(), on top of `source`.
export function checkMaps({map, sections = [], source, changes} = {}) {
  if (sections.length && map === undefined) throw new Error('sections: needs map');
  return [...compileListings(map, mapDocuments({source, changes}))].map(([id, listing]) =>
    ({id, budget: budget(listing), sections: [...new Set(sections)].map(name => ({name, records: section(listing, name)}))}));
}

// The place and size of each record of one kind in a listing, in centimetres.
const triple = text => text.split(',').map(Number);
const places = (listing, kind) => [...listing.matchAll(new RegExp(`^${kind} .*`, 'gm'))].map(([line]) => {
  const field = name => new RegExp(` ${name}=\\(?([^\\s)]+)`).exec(line)?.[1];
  return {id: field('id'), at: triple(field('at')), size: triple(field('size') ?? ''), turn: +(field('turn') ?? 0),
    flare: +(field('flare') ?? 0), bevel: +(field('bevel') ?? 0), record: field('record')};
});

// The structural records of a listing, 17 numbers each as in <id>.parts, and the
// cargo, which rooms.rs makes into boxes only for the level in the page. Cargo with a mesh
// states its record.
// Exported for the test that compares them with the page's mesh.
export function mapRecords(listing) {
  const parts = [...listing.matchAll(/^Part \{.*/gm)].map(([line]) => line.match(/-?\d+/g).map(Number));
  const cargo = places(listing, 'CARGO').map(({at: [x, y, z], size: [w, l, h], bevel, record}) => record ? triple(record) :
    [0, 0, x - Math.trunc(w / 2), y - Math.trunc(l / 2), z, w, l, h, 0, 0, 0, 0, 5, -1, 5, 6 | (bevel && 16), -1]);
  return [...parts, ...cargo];
}

// The streams of the meshes in a listing, by the numbers that its records give them.
export const meshStreams = listing => new Map([...listing.matchAll(/^MESH .* number=(\d+) .* stream=(\S+)/gm)].map(([, number, stream]) => [+number, triple(stream)]));

// Where the player starts in the spawn room's frame: src/maps.rs has the rules.
function spawnAt(map, read) {
  const {extends: base, spawn, spawnAt: at} = read(map);
  return at ?? (base === undefined || spawn !== undefined ? [0, 0, 0] : spawnAt(base, read));
}

const WALL = 20, EYE = 165; // a wall's thickness and the player's eye height
const turned = ([x, y], turn) => [[x, y], [-y, x], [-x, -y], [y, -x]][turn % 4];
const metres = list => list.map(cm => cm / 100);

// The rooms of a listing, in centimetres.
export const roomsOf = listing => places(listing, 'ROOM');

// Where to stand to look across a room, `turn` quarter turns counterclockwise from
// north: in the middle of the side behind, `inset` from it. At the centre, half of the
// room would be behind the eye.
export function standIn({at: [x, y, z], size}, turn = 0, inset = 0) {
  const [across, along] = turned([0, inset - size[turn % 2 ? 0 : 1] / 2], turn);
  return [x + across, y + along, z];
}

// A place in a room as its map writes it: from the middle of the floor, and turned
// with the room.
export function placeIn({at, turn}, [x, y, z]) {
  const [across, along] = turned([x, y], turn);
  return [at[0] + across, at[1] + along, at[2] + z];
}

// The tops of the walls, which have no faces there: footprints for the view from
// above. A wall stands on or just below a floor, so what hangs over a doorway is
// none, and the doorway stays open.
function wallTops(records, floors) {
  const tops = [];
  for (const [kind, turn, x, y, z, w, l, h, offset, width, sill, , , , top] of records) {
    if (kind > 1 || top >= 0 || h < 200 || !floors.has(z) && !floors.has(z + WALL)) continue;
    const spans = kind === 1 && width > 0 && sill === 0 ? [[0, offset], [offset + width, w]] : [[0, w]];
    for (const [from, to] of spans) {
      const [a, b] = [turned([from, 0], turn), turned([to, l], turn)];
      if (to > from) tops.push(metres([x + Math.min(a[0], b[0]), y + Math.min(a[1], b[1]), x + Math.max(a[0], b[0]), y + Math.max(a[1], b[1]), z + h]));
    }
  }
  return tops;
}

// A picture of a map, or of one room: from above without ceilings, or from inside
// the room. source, changes: as for checkMaps.
export function previewMap({map, room, view = 'above', turn, source, changes}) {
  if (view === 'inside' && room === undefined) throw new Error('view: inside needs room');
  if (view !== 'inside' && turn !== undefined) throw new Error('turn: needs view inside');
  const documents = mapDocuments({source, changes}), listing = compileListings(map, documents).get(map), rooms = roomsOf(listing);
  const shown = rooms.find(({id}) => id === room);
  if (room !== undefined && !shown) throw new Error(`room: unknown ${JSON.stringify(room)}, must be one of ${rooms.map(({id}) => id).join(', ')}`);
  const records = mapRecords(listing), mesh = load().previewMap(records.flat(), meshStreams(listing));
  let box, eye;
  if (shown) {
    // The room with its walls, and a vault's sides where they lean out.
    const half = [0, 1].map(k => shown.size[k] / 2 + WALL + (shown.turn % 2 === k ? shown.flare : 0)), [x, y, z] = shown.at;
    box = metres([x - half[0], y - half[1], z - WALL, x + half[0], y + half[1], z + shown.size[2] + WALL]);
    const [ex, ey] = standIn(shown, turn);
    if (view === 'inside') eye = metres([ex, ey, z + EYE]);
  }
  const read = id => documents[id] ?? readMap(id);
  const first = rooms[+/^SPAWN +(\d+)/m.exec(listing)[1]], start = turned(spawnAt(map, read), first.turn).map((v, k) => first.at[k] + v);
  const marks = [{kind: 'start', text: 'start', at: start}, ...places(listing, 'LIFT').map(({at}) => ({kind: 'lift', text: 'lift', at})),
    ...places(listing, 'DOOR').map(({id, at}) => ({kind: 'door', text: id, at}))].map(mark => ({...mark, at: metres(mark.at)}));
  const inBox = ({at}) => !box || [0, 1].every(k => at[k] >= box[k] && at[k] <= box[k + 3]);
  return {count: mesh.count, ...mapPicture(mesh, eye ? {box, eye, turn} : {box, marks: marks.filter(inBox),
    cuts: wallTops(records, new Set(rooms.map(({at}) => at[2]))),
    rooms: (shown ? [shown] : rooms).map(({id, at}) => ({text: id, at: metres(at)}))})};
}
