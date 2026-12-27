import {readRecipe} from './weapon-source.js';
import {tracks, accessories} from './weapon-data.js';
import {CATALOG, CHARGED, MODE, WARP, id as isId, isObject} from './weapon-fields.js';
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

// A ring needs the circle of tools/pack-weapons.mjs, which only the shared mesh is given.
const ring = () => { throw new Error('a ring must be in assemblies.json'); };

export function catalog(read = readRecipe) {
  const {version, modes, ...gun} = read('catalog');
  check(version === 1, 'catalog.json version');
  check(Array.isArray(modes), 'catalog.json modes');
  const builders = {optic, brake, launcher};
  return {...gun, modes: modes.map((id, i) => {
    check(isId(id), 'catalog.json modes[' + i + ']');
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

// What a mode has if neither it nor one that it extends says it.
const DEFAULTS = Object.fromEntries(Object.entries(MODE).flatMap(([name, of]) => of[1] === undefined ? [] : [[name, of[1]]]));

export function resolveModes({capacity, reload, base, modes, equipped}) {
  check(CATALOG.capacity(capacity), 'capacity');
  check(CATALOG.reload(reload), 'reload');
  check(CATALOG.equipped(equipped), 'equipped');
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
    const m = {...DEFAULTS, ...lookup(id, id)};
    const valid = (field, ok) => check(ok, id + '.' + field);
    // Whether a field alone is as the table says.
    const fits = field => [MODE[field]].flat()[0](m[field]);
    valid('name', fits('name'));
    valid('cost', fits('cost') && m.cost <= capacity);
    valid('energy', fits('energy') && m.energy <= capacity);
    valid('damage', fits('damage'));
    valid('piercing', fits('piercing'));
    valid('headshot', m.headshot === undefined || fits('headshot') && m.headshot >= m.damage);
    const high = m.secondary === 'High Power';
    valid('charged', high ? isObject(m.charged) && Object.entries(CHARGED).every(([name, ok]) => ok(m.charged[name])) &&
      Object.keys(m.charged).length === 2 : m.charged === undefined);
    valid('accessories', fits('accessories') && m.accessories.includes('scope') === (m.secondary === 'Scope'));
    for (const field of ['caliber', 'charge', 'cycle', 'equip', 'zoom', 'speed']) valid(field, fits(field));
    valid('secondary', m.secondary === 'Scope' ? !m.charge && !m.cost :
      m.secondary === 'High Power' && m.charge && m.cost && m.zoom === 1);
    const cue = Object.keys(cues).indexOf(m.cue);
    const track = Object.keys(tracks).indexOf(m.kick?.[0]);
    valid('cue', cue >= 0);
    valid('kick', fits('kick'));
    valid('omit', m.omit === undefined);
    valid('parts', m.parts === undefined || Array.isArray(m.parts) && m.parts.every(Array.isArray));
    valid('warps', m.warps === undefined || Array.isArray(m.warps));
    valid('base', m.base === undefined || Array.isArray(m.base));
    let row;
    try { row = compose({...m, headshot: m.headshot ?? m.damage, cue, kick: [track, m.kick[1]],
      accessories: m.accessories.reduce((bits, name) => bits | 1 << accessories.indexOf(name), 0)}); }
    catch (err) { throw new Error(id + '.assemblies ' + err.message); }
    valid('muzzle', row.muzzle === undefined || MODE.muzzle[0](row.muzzle));
    row.warps.forEach((op, i) => valid('warps[' + i + ']', WARP(op) &&
      Math.round(op[3]*1e5) !== Math.round(op[4]*1e5)));
    rows.set(id, row);
  }
  return ids.map((id, i) => {
    check(rows.has(id), i ? 'equipped[' + (i - 1) + ']' : 'base');
    return rows.get(id);
  });
}
