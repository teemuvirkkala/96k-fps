// Maps in, listings, budgets and pictures out.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {mapPicture} from '../map-picture.mjs';
import {budget, section} from '../maps.mjs';
import {untried} from '../recipe-tree.mjs';
import {load} from './crate.mjs';
import {idsOf, needsChanges} from './documents.mjs';
import {compileDraft, compiled} from './drafts.mjs';

// The folder of each list in assets/maps/catalog.json.
const MAP_FOLDERS = {maps: '', templates: 'rooms/', assemblies: 'assemblies/', fixtures: 'fixtures/', themes: 'themes/'};
const isEnemy = id => /^enemies\/[a-z][a-z0-9_-]{0,31}$/.test(id);

// Refuses a document in `source` that the catalog of the maps does not list. An enemy
// just counts.
function refuseStray(source, {disk, tried}) {
  const known = [...idsOf(disk, 'maps'), ...disk.paths('enemies')], catalog = tried.read('maps/catalog');
  for (const [list, folder] of Object.entries(MAP_FOLDERS)) {
    const names = catalog[list];
    if (Array.isArray(names)) known.push(...names.filter(name => /^[\w-]+$/.test(name)).map(name => folder + name).filter(id => !known.includes(id)));
  }
  known.sort();
  const stray = Object.keys(source).find(id => !known.includes(id) && !isEnemy(id));
  if (stray !== undefined) throw new Error(`source: unknown document ${JSON.stringify(stray)}, must be one of ${known.join(', ')}`);
}

// Compiles every map of a tree and returns each listing by its map's id, or that of
// `map` alone. saved: whether the tree is as on disk, where a build may have them already.
function compileListings(map, tree, saved) {
  const report = ({built, error}) => {
    if (error) throw error;
    if (map !== undefined && !built.maps.includes(map)) throw new Error(`map: unknown ${JSON.stringify(map)}, must be one of ${built.maps.join(', ')}`);
    return new Map(built.maps.filter(id => map === undefined || id === map).map(id => [id, readFileSync(join(built.out_dir, id + '.txt'), 'utf8')]));
  };
  return saved ? report(compiled()) : compileDraft(tree, report);
}

// The listings of a call. trees: from tryRecipes(), with `source` in them.
function listingsOf(map, trees, source) {
  if (source) refuseStray(source, trees);
  return compileListings(map, trees.tried, !trees.changed.length);
}

// The budget of a listing with these `sections` of it.
export const reportOf = (id, listing, sections = []) => ({id, budget: budget(listing), sections: [...new Set(sections)].map(name => ({name, records: section(listing, name)}))});

// The budget of every map, or of `map` alone with the `sections` of its listing.
export function checkMaps({map, sections = [], source} = {}, trees = untried()) {
  if (sections.length && map === undefined) throw new Error('sections: needs map');
  return [...listingsOf(map, trees, source)].map(([id, listing]) => reportOf(id, listing, sections));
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

// What the picture of a map or a room of it shows, from its listing.
function sceneOf(map, room, listing, tree) {
  const rooms = roomsOf(listing), shown = rooms.find(({id}) => id === room), records = mapRecords(listing);
  if (room !== undefined && !shown) return {rooms};
  const read = id => tree.read('maps/' + id);
  const first = rooms[+/^SPAWN +(\d+)/m.exec(listing)[1]], start = turned(spawnAt(map, read), first.turn).map((v, k) => first.at[k] + v);
  const marks = [{kind: 'start', text: 'start', at: start}, ...places(listing, 'LIFT').map(({at}) => ({kind: 'lift', text: 'lift', at})),
    ...places(listing, 'DOOR').map(({id, at}) => ({kind: 'door', text: id, at}))].map(mark => ({...mark, at: metres(mark.at)}));
  return {rooms, shown, marks, mesh: load().previewMap(records.flat(), meshStreams(listing)), cuts: wallTops(records, new Set(rooms.map(({at}) => at[2])))};
}

// The pictures of some scenes of one map, all from the same place in its frame, or in
// that of the room if there is one, and at the same scale.
function draw(scenes, view, turn) {
  const [{shown}] = scenes;
  if (!shown) {
    const options = ({rooms, marks, cuts}) => ({marks, cuts, rooms: rooms.map(({id, at}) => ({text: id, at: metres(at)}))});
    const alone = scenes.map(scene => mapPicture(scene.mesh, options(scene))), frame = alone.map(({frame}) => frame).reduce((a, b) => a.map((v, k) => k < 2 ? Math.min(v, b[k]) : Math.max(v, b[k])));
    return scenes.map((scene, i) => frame.every((v, k) => v === alone[i].frame[k]) ? alone[i] : mapPicture(scene.mesh, {...options(scene), frame}));
  }
  // The room with its walls, and a vault's sides where they lean out. The largest counts.
  const half = [0, 1].map(k => Math.max(...scenes.map(({shown}) => shown.size[k] / 2 + WALL + (shown.turn % 2 === k ? shown.flare : 0))));
  const high = Math.max(...scenes.map(({shown}) => shown.size[2])), least = [0, 1].map(k => Math.min(...scenes.map(({shown}) => shown.size[k])));
  return scenes.map(({mesh, marks, cuts, shown: {id, at: [x, y, z]}}) => {
    const box = metres([x - half[0], y - half[1], z - WALL, x + half[0], y + half[1], z + high + WALL]);
    if (view === 'inside') {
      // From the edge of the smallest, which is inside the others too.
      const [ex, ey] = standIn({at: [x, y, z], size: least}, turn);
      return mapPicture(mesh, {box, eye: metres([ex, ey, z + EYE]), turn});
    }
    const inBox = ({at}) => [0, 1].every(k => at[k] >= box[k] && at[k] <= box[k + 3]);
    return mapPicture(mesh, {box, marks: marks.filter(inBox), cuts, rooms: [{text: id, at: metres([x, y, z])}]});
  });
}

// A picture of a map, or of one room: from above without ceilings, or from inside the
// room. trees, source: as for checkMaps(). before: the one on disk too, if there is one.
export function previewMap({map, room, view = 'above', turn, source, changes, before = false}, trees = untried()) {
  if (view === 'inside' && room === undefined) throw new Error('view: inside needs room');
  if (view !== 'inside' && turn !== undefined) throw new Error('turn: needs view inside');
  if (before) needsChanges({source, changes});
  const {disk, tried} = trees, after = sceneOf(map, room, listingsOf(map, trees, source).get(map), tried);
  if (!after.mesh) throw new Error(`room: unknown ${JSON.stringify(room)}, must be one of ${after.rooms.map(({id}) => id).join(', ')}`);
  let old;
  if (before) {
    const listed = disk.read('maps/catalog').maps;
    if (Array.isArray(listed) && listed.includes(map)) try {
      old = sceneOf(map, room, compileListings(map, disk).get(map), disk);
    } catch (error) {
      throw new Error('before: ' + error.message, {cause: error});
    }
  }
  const pair = [after, ...old?.mesh ? [old] : []], [now, was] = draw(pair, view, turn).map((one, i) => ({count: pair[i].mesh.count, ...one}));
  return {...now, isNew: before && !was, before: was};
}
