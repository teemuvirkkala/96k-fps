// Checks weapons for check_recipes with the compilers that the build runs, on a copy
// of the recipes and of the compilers themselves, which read what is next to them.
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {inFolder} from '../recipe-tree.mjs';

const KIND = 'weapons/', SHARED = ['catalog', 'assemblies', 'finishes'];

// The file and the field in a message, such as `Invalid weapon field longrail.damage`,
// where the fields of the catalog stand alone, or `Invalid assemblies.json display[2].at`.
function mistakeOf(text, tree) {
  const said = text.replace(/^Invalid (weapon field )?/, ''), [, id, dot, rest] = /^([a-z][\w-]*)(\.json:?|\.)? ?([\w[\].-]*)/.exec(said) ?? [];
  const own = id && (tree.has(KIND + id) || dot?.startsWith('.json'));
  if (!own && said === text) return {file: '', message: text};
  const file = `assets/${KIND}${own ? id : 'catalog'}.json`, first = /^[\w-]*/.exec(rest ?? '')[0];
  const field = !own ? /^[\w[\].-]*/.exec(said)[0] : dot === '.json:' ? '' :
    // Rows are named by their assembly.
    id === 'assemblies' && Object.hasOwn(tree.read(KIND + id).assemblies ?? {}, first) ? 'assemblies.' + rest : rest;
  // It says no more than which field is wrong, but a cue is a name in another document.
  const cue = own && rest === 'cue' && tree.read(KIND + id).cue;
  return {file: field ? `${file}: ${field}` : file, message: typeof cue === 'string' ? `unknown cue "${cue}", must be one of ${JSON.parse(cuesOf(tree)).join(', ')}` : text};
}

// The cues that a weapon may name, as text.
const cuesOf = tree => { try { return JSON.stringify(tree.read('sounds/cues').cues.map(({id}) => id)); } catch { /* None. */ } };

// The weapon and those that it extends, up to one that does not exist.
function family(id, tree) {
  const ids = new Set();
  for (; typeof id === 'string' && !ids.has(id) && tree.has(KIND + id); id = tree.read(KIND + id).extends) ids.add(id);
  return [...ids];
}

// The compiler stops at the first mistake. Alone, each weapon may have one of its own.
async function eachWeapon(modes, tree, load) {
  const mistakes = new Map();
  try {
    const {catalog, resolveModes} = await load('src/applications/game/weapon-catalog.js'), {compile} = await load('tools/pack-weapons.mjs');
    for (const id of modes.toSorted((a, b) => family(a, tree).length - family(b, tree).length)) {
      const own = family(id, tree);
      if (own.some(id => mistakes.has(id))) continue;
      const read = path => path === 'catalog' ? {...tree.read(KIND + path), base: id, equipped: [], modes: own} : tree.read(KIND + path);
      try { compile({modes: resolveModes(catalog(read)), compact: true}); } catch (error) { mistakes.set(id, error.message); }
    }
  } catch { /* A shared document has the mistake, and the build says it. */ }
  return [...mistakes.values()];
}

// tree: what to check, where kinds with mistakes of their own (`refused`) are as on disk.
// tried: the tree with all changes. changed: its paths that differ from the files.
export const checkWeapons = ({tree, tried, disk, changed, refused}) => refused.includes('sounds') && cuesOf(tried) !== cuesOf(disk) ?
  {mistakes: [], skipped: 'the changes give the weapons other cues to name, and those have mistakes'} : inFolder(tree, async folder => {
  const load = path => import(pathToFileURL(join(folder, path)));
  const said = error => error.message.replaceAll(folder + '/', ''), found = [];
  const document = path => { try { return tree.read(KIND + path); } catch { /* The compiler says it. */ } };
  const modes = Array.isArray(document('catalog')?.modes) ? document('catalog').modes : [], lost = modes.filter(id => typeof id === 'string' && !tree.has(KIND + id));
  let files;
  if (lost.length) {
    const known = tree.paths('weapons').map(path => path.slice(KIND.length)).filter(id => !SHARED.includes(id)).join(', ');
    found.push(...lost.map(id => ({file: `assets/${KIND}catalog.json: modes[${modes.indexOf(id)}]`, message: `unknown weapon "${id}", must be one of ${known}`})));
  } else {
    try {
      const {compileWeapons, glassAxis} = await load('tools/compile-weapons.mjs'), {catalog, resolveModes} = await load('src/applications/game/weapon-catalog.js');
      files = compileWeapons();
      glassAxis(resolveModes(catalog()));
    } catch (error) {
      const first = mistakeOf(said(error), tree), each = (await eachWeapon(modes, tree, load)).map(message => mistakeOf(message, tree));
      // A mistake that a weapon inherits is only that of the other one.
      const own = each.length && !SHARED.some(id => first.file.startsWith(`assets/${KIND}${id}.json`));
      found.push(...own ? each : [first, ...each.filter(({message}) => message !== first.message)]);
    }
  }
  // The finishes are checked on their own, so both may have a mistake.
  try {
    (await load('tools/weapon-finishes.mjs')).finishConstants();
  } catch (error) {
    const mistake = mistakeOf(said(error), tree);
    if (!found.some(({message}) => message === mistake.message)) found.push(mistake);
  }
  // These are in the sounds, whose own check says them.
  if (found.some(({message}) => message.startsWith('assets/sounds/'))) return {mistakes: [], skipped: 'the sounds have mistakes'};
  if (found.length) return {mistakes: found};
  const {slots, vertices} = JSON.parse(files['weapons-preview.json']), {MAX_VERTICES} = await load('tools/pack-weapons.mjs');
  return {mistakes: [], sizes: [{path: '/weapons', bytes: files['weapons.bin'].length, note: `${slots} equipped weapons together`}], limits: [{what: 'weapon vertices', used: vertices, limit: MAX_VERTICES}],
    warnings: changed.filter(path => path.startsWith(KIND) && ![...SHARED, ...modes].includes(path.slice(KIND.length)) && tree.has(path))
      .map(path => ({code: 'not_listed', path: '/' + path, message: `/${KIND}catalog/modes does not list ${path.slice(KIND.length)}, so nothing compiled it. preview_weapon does`}))};
});
