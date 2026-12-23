import {readRecipe} from './weapon-source.js';
import {tracks, accessories} from './weapon-data.js';
import {cues} from './sound-cues.js';
import {optic, brake, launcher, mounted} from './attachments.js';
import {baseNames} from './splitrail.js';
import {positional} from './weapon-rows.js';

export function compose({base = baseNames, additions = [], ...mode}) {
  if (!base.includes('receiver') || new Set(base).size !== base.length ||
      base.some(name => !baseNames.includes(name))) throw new Error('invalid base assemblies');
  const omit = baseNames.flatMap((name, i) => base.includes(name) ? [] : [i]);
  const extra = mounted(additions);
  if (mode.muzzle && extra.muzzle) throw new Error('duplicate muzzle');
  return {...mode, warps: mode.warps ?? [], parts: [...(mode.parts ?? []), ...extra.parts],
    muzzle: mode.muzzle ?? extra.muzzle, ...(omit.length ? {omit} : {})};
}

// A ring needs the circle of tools/wrc1.mjs, which only the shared mesh is given.
const ring = () => { throw new Error('a ring must be in assemblies.json'); };

export function catalog(read = readRecipe) {
  const {version, modes, ...gun} = read('catalog');
  check(version === 1, 'catalog.json version');
  check(Array.isArray(modes), 'catalog.json modes');
  const builders = {optic, brake, launcher};
  return {...gun, modes: modes.map((id, i) => {
    check(typeof id === 'string' && /^[a-z][a-z0-9_-]*$/.test(id), 'catalog.json modes[' + i + ']');
    const {version, ...mode} = read(id);
    check(version === 1, id + '.json version');
    check(mode.id === id, id + '.json id');
    if (mode.parts !== undefined) mode.parts = positional(mode.parts, id + '.json parts', ring);
    if (mode.additions !== undefined) {
      check(Array.isArray(mode.additions), id + '.additions');
      mode.additions = mode.additions.map((mount, j) => {
        const path = id + '.additions[' + j + ']';
        const {at, assembly, parameters} = mount ?? {};
        check(typeof assembly === 'string' && Object.hasOwn(builders, assembly), path + '.assembly');
        try {
          return {at, assembly: builders[assembly](parameters)};
        } catch (error) {
          throw new Error(path + '.parameters: ' + error.message, {cause: error});
        }
      });
    }
    return mode;
  })};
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
    // Defaults: one unit per uncharged shot, no piercing, a 7.62 mm bolt, no accessories.
    const m = {energy: 1, piercing: 0, caliber: .00762, accessories: [], ...lookup(id, id)};
    const valid = (field, ok) => check(ok, id + '.' + field);
    valid('name', typeof m.name === 'string' && m.name.length);
    valid('cost', uint(m.cost, capacity));
    valid('energy', uint(m.energy, capacity) && m.energy);
    valid('damage', uint(m.damage) && m.damage);
    valid('piercing', uint(m.piercing, 15));
    valid('headshot', m.headshot === undefined || uint(m.headshot) && m.headshot >= m.damage);
    const high = m.secondary === 'High Power';
    valid('charged', high ? uint(m.charged?.damage) && m.charged.damage && uint(m.charged.piercing, 15) &&
      Object.keys(m.charged).length === 2 : m.charged === undefined);
    valid('accessories', Array.isArray(m.accessories) && new Set(m.accessories).size === m.accessories.length &&
      m.accessories.every(name => accessories.includes(name)) &&
      m.accessories.includes('scope') === (m.secondary === 'Scope'));
    valid('caliber', Number.isFinite(m.caliber) && m.caliber > 0 && m.caliber <= .2);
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
    try { row = compose({...m, headshot: m.headshot ?? m.damage, cue, kick: [track, m.kick[1]],
      accessories: m.accessories.reduce((bits, name) => bits | 1 << accessories.indexOf(name), 0)}); }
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
