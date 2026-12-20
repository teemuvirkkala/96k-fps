import {tracks, cues} from './weapon-data.js';
import {optic, brake, mounted} from './attachments.js';
import {baseNames} from './splitrail.js';

export function compose({base = baseNames, additions = [], ...mode}) {
  if (!base.includes('receiver') || new Set(base).size !== base.length ||
      base.some(name => !baseNames.includes(name))) throw new Error('invalid base assemblies');
  const omit = baseNames.flatMap((name, i) => base.includes(name) ? [] : [i]);
  const extra = mounted(additions);
  if (mode.muzzle && extra.muzzle) throw new Error('duplicate muzzle');
  return {...mode, warps: mode.warps ?? [], parts: [...(mode.parts ?? []), ...extra.parts],
    muzzle: mode.muzzle ?? extra.muzzle, ...(omit.length ? {omit} : {})};
}

export function catalog() {
  return {
    capacity: 30, reload: 3000, base: 'splitrail', equipped: ['longrail'],
    modes: [
      {id: 'splitrail', name: 'SPLITRAIL', secondary: 'High Power', kick: ['standard', 120], cue: 'shot',
        cost: 10, charge: 3000, cycle: 0, equip: 700, speed: 125, zoom: 1,
        warps: []},
      // Twice the Splitrail's bolt speed, and a 10x scope.
      {id: 'longrail', name: 'LONGRAIL', secondary: 'Scope', kick: ['sniper', 420], cue: 'sniper',
        cost: 0, charge: 0, cycle: 900, equip: 700, speed: 250, zoom: 10,
        warps: [
          [1, 2, 0, .4, 1.4, .7],      // slim the fore end to 70 % width
          [1, 1, 0, .6, 1.6, .86],     // and lower it
          [0, 0, 0, .85, 1.95, 1.6],   // stretch the coil section into a long barrel
          [0, 0, 0, -1.3, -2.1, -.45], // lengthen the stock
        ],
        additions: [
          {at: [-1.2, 1.25, 0], assembly: optic({length: 3.5, radius: .15, lens: .2,
            mounts: [[1.05, .2], [2.1, .18]]})},
          {at: [4.8, .18, 0], assembly: brake({length: .42, radius: .085, rings: 3, spacing: .11})},
        ]},
    ],
  };
}

function check(ok, path) {
  if (!ok) throw new Error('Invalid weapon field ' + path);
}
const uint = (x, max = 65535) => Number.isInteger(x) && x >= 0 && x <= max;
const axis = x => uint(x, 2);
const coordinate = x => Number.isFinite(x) && Math.abs(x) <= 8;

export function resolveModes({capacity, reload, base, modes, equipped}) {
  check(uint(capacity, 127) && capacity, 'capacity');
  check(uint(reload) && reload, 'reload');
  check(Array.isArray(equipped) && equipped.length <= 3, 'equipped');
  check(Array.isArray(modes), 'modes');
  const ids = [base, ...equipped];
  check(new Set(ids).size === ids.length, 'equipped duplicate');
  const byId = new Map(), resolved = new Map(), visiting = new Set();
  for (const [i, mode] of modes.entries()) {
    check(typeof mode?.id === 'string' && mode.id && !byId.has(mode.id), 'modes[' + i + '].id');
    byId.set(mode.id, mode);
  }
  // Inheritance is shallow. Replace whole lists to retain explicit operation order.
  function lookup(id, path) {
    check(byId.has(id), path + ' unknown ' + id);
    check(!visiting.has(id), path + ' cycle ' + id);
    if (resolved.has(id)) return resolved.get(id);
    visiting.add(id);
    const mode = byId.get(id);
    const result = mode.extends === undefined ? mode :
      {...lookup(mode.extends, id + '.extends'), ...mode};
    visiting.delete(id);
    resolved.set(id, result);
    return result;
  }
  const rows = new Map();
  for (const id of byId.keys()) {
    const m = lookup(id, id);
    const valid = (field, ok) => check(ok, id + '.' + field);
    valid('name', typeof m.name === 'string' && m.name.length);
    valid('cost', uint(m.cost, capacity));
    for (const key of ['charge', 'cycle', 'equip']) valid(key, uint(m[key]) && (key !== 'equip' || m[key]));
    valid('zoom', Number.isFinite(m.zoom) && m.zoom >= 1);
    valid('speed', Number.isFinite(m.speed) && m.speed > 0);
    valid('secondary', m.secondary === 'Scope' ? !m.charge && !m.cost :
      m.secondary === 'High Power' && m.charge && m.cost && m.zoom === 1);
    const cue = Object.keys(cues).indexOf(m.cue);
    const track = Object.keys(tracks).indexOf(m.kick?.[0]);
    valid('cue', cue >= 0);
    valid('kick', track >= 0 && m.kick[0] !== 'spread' && m.kick.length === 2 && uint(m.kick[1]) && m.kick[1]);
    valid('omit', m.omit === undefined);
    valid('parts', m.parts === undefined || Array.isArray(m.parts) && m.parts.every(Array.isArray));
    valid('warps', m.warps === undefined || Array.isArray(m.warps));
    valid('base', m.base === undefined || Array.isArray(m.base));
    let row;
    try { row = compose({...m, cue, kick: [track, m.kick[1]]}); }
    catch (err) { throw new Error(id + '.assemblies ' + err.message); }
    valid('muzzle', row.muzzle === undefined || Array.isArray(row.muzzle) && row.muzzle.length === 3 && row.muzzle.every(coordinate));
    row.warps.forEach((op, i) => valid('warps[' + i + ']', Array.isArray(op) && op.length === 6 &&
      uint(op[0], 1) && axis(op[1]) && axis(op[2]) && op.slice(3).every(coordinate) &&
      Math.round(op[3]*1e5) !== Math.round(op[4]*1e5)));
    rows.set(id, row);
  }
  return ids.map((id, i) => {
    check(rows.has(id), i ? 'equipped[' + (i - 1) + ']' : 'base');
    return rows.get(id);
  });
}
